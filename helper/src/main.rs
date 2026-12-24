#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! MiniChat native helper: Rust owns the loopback bridge, window lifecycle,
//! persisted settings, Discord-attached process lifecycle and zoom. The
//! renderer is a local bundled WebView2 page with a minimal event/drag
//! capability set and channel-scoped commands.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use subtle::ConstantTimeEq;
use tauri::webview::{PageLoadEvent, PageLoadPayload};
use tauri::{
    AppHandle, Emitter, EventTarget, Manager, RunEvent, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tiny_http::{Header, Request, Response, Server};
use url::Url;

const VERSION: &str = env!("CARGO_PKG_VERSION");
const HOST: &str = "127.0.0.1";
const DEFAULT_PORT: u16 = 37821;
const DEFAULT_TOKEN: &str = "mc2_local_7f3a9d5e4b1c8a62";
const MAX_BODY: usize = 4 * 1024 * 1024;
const MAX_QUEUE: usize = 512;
const MAX_TEXT_BYTES: usize = 32 * 1024;
const MAX_REQUEST_ID: usize = 128;
const MAX_EMOJI_BYTES: usize = 512;
const MAX_URL_BYTES: usize = 4096;
const ZOOM_STEPS: [f64; 6] = [0.8, 0.9, 1.0, 1.1, 1.25, 1.5];
const DEFAULT_ZOOM_INDEX: usize = 2;
const LABEL_PREFIX: &str = "minichat-";
const POLL_STALE_AFTER: Duration = Duration::from_secs(20);
const DISCORD_EXIT_GRACE: Duration = Duration::from_secs(2);
const SUPERVISOR_MUTEX: &str = "Local\\MiniChatHelperAttachSupervisor";
const SUPERVISOR_POLL: Duration = Duration::from_millis(1500);
const DISCORD_CHECK_EVERY_TICKS: u32 = 6;
const SUPERVISOR_SPAWN_COOLDOWN: Duration = Duration::from_secs(5);
const SUPERVISOR_FORCE_EXIT_AFTER: Duration = Duration::from_secs(12);

#[derive(Clone, Debug)]
struct Config {
    port: u16,
    token: String,
    data_dir: PathBuf,
    stdio: bool,
}

impl Config {
    fn from_env() -> Self {
        let port = std::env::var("MINICHAT_HELPER_PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .filter(|p| *p != 0)
            .unwrap_or(DEFAULT_PORT);
        let token = std::env::var("MINICHAT_HELPER_TOKEN")
            .ok()
            .filter(|v| (16..=256).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_graphic()))
            .unwrap_or_else(|| DEFAULT_TOKEN.to_string());
        let data_dir = std::env::var_os("MINICHAT_HELPER_DATA")
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join("MiniChatHelper"))
            })
            .unwrap_or_else(|| std::env::temp_dir().join("MiniChatHelper"));
        let stdio = std::env::var("MINICHAT_HELPER_STDIO").ok().as_deref() == Some("1");
        Self {
            port,
            token,
            data_dir,
            stdio,
        }
    }

    fn log_path(&self) -> PathBuf {
        self.data_dir.join("helper.log")
    }

    fn bounds_path(&self) -> PathBuf {
        self.data_dir.join("windows.json")
    }

    fn prefs_path(&self) -> PathBuf {
        self.data_dir.join("preferences.json")
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
struct Bounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ZoomInfo {
    index: usize,
    factor: f64,
    percent: u32,
    min: usize,
    max: usize,
}

#[derive(Debug)]
struct Data {
    windows: HashSet<String>,
    states: HashMap<String, Value>,
    closing_by_plugin: HashSet<String>,
    queue: VecDeque<Value>,
    always_on_top: bool,
    last_poll_at: Instant,
    bounds_cache: HashMap<String, Bounds>,
    bounds_dirty: bool,
    zoom_index: usize,
    shutting_down: bool,
}

struct Inner {
    config: Config,
    data: Mutex<Data>,
}

impl Inner {
    fn new(config: Config) -> Self {
        let _ = fs::create_dir_all(&config.data_dir);
        let zoom_index = load_zoom_index(&config.prefs_path());
        let bounds_cache = load_bounds(&config.bounds_path());
        Self {
            config,
            data: Mutex::new(Data {
                windows: HashSet::new(),
                states: HashMap::new(),
                closing_by_plugin: HashSet::new(),
                queue: VecDeque::new(),
                always_on_top: true,
                last_poll_at: Instant::now(),
                bounds_cache,
                bounds_dirty: false,
                zoom_index,
                shutting_down: false,
            }),
        }
    }
}

fn lock(shared: &Inner) -> MutexGuard<'_, Data> {
    shared
        .data
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn log(shared: &Inner, message: impl AsRef<str>) {
    let line = format!("{} {}", now_ms(), message.as_ref());
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(shared.config.log_path())
    {
        let _ = writeln!(file, "{line}");
    }
    if shared.config.stdio {
        println!("{line}");
    }
}

fn attach_log(config: &Config, message: impl AsRef<str>) {
    let line = format!("{} attach: {}", now_ms(), message.as_ref());
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(config.log_path())
    {
        let _ = writeln!(file, "{line}");
    }
    if config.stdio {
        println!("{line}");
    }
}

fn write_atomic(path: &PathBuf, text: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension(format!("tmp-{}", std::process::id()));
    fs::write(&tmp, text)?;
    match fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(_) => {
            fs::write(path, text)?;
            let _ = fs::remove_file(&tmp);
            Ok(())
        }
    }
}

fn load_zoom_index(path: &PathBuf) -> usize {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|value| value.get("zoomIndex").and_then(Value::as_u64))
        .map(|index| index as usize)
        .filter(|index| *index < ZOOM_STEPS.len())
        .unwrap_or(DEFAULT_ZOOM_INDEX)
}

fn load_bounds(path: &PathBuf) -> HashMap<String, Bounds> {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<HashMap<String, Bounds>>(&text).ok())
        .map(|mut map| {
            map.retain(|channel, bounds| {
                valid_channel_id(channel) && bounds.width > 0 && bounds.height > 0
            });
            map
        })
        .unwrap_or_default()
}

fn save_bounds(shared: &Inner, map: &HashMap<String, Bounds>) {
    match serde_json::to_string_pretty(map) {
        Ok(text) => {
            if let Err(err) = write_atomic(&shared.config.bounds_path(), &text) {
                log(shared, format!("bounds save failed {}", err));
            }
        }
        Err(err) => log(shared, format!("bounds serialize failed {}", err)),
    }
}

fn save_zoom_index(shared: &Inner, index: usize) {
    let text = serde_json::to_string_pretty(&json!({ "zoomIndex": index })).unwrap_or_default();
    if let Err(err) = write_atomic(&shared.config.prefs_path(), &text) {
        log(shared, format!("preferences save failed {}", err));
    }
}

fn valid_channel_id(value: &str) -> bool {
    (5..=25).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_digit())
}

fn valid_snowflake(value: &str) -> bool {
    (5..=25).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_digit())
}

fn valid_request_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_REQUEST_ID
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

fn valid_free_id(value: &str, max: usize) -> bool {
    !value.is_empty() && value.len() <= max && !value.chars().any(|c| c.is_control())
}

fn window_label(channel_id: &str) -> String {
    format!("{LABEL_PREFIX}{channel_id}")
}

fn channel_from_label(label: &str) -> Option<&str> {
    label
        .strip_prefix(LABEL_PREFIX)
        .filter(|value| valid_channel_id(value))
}

fn zoom_info(index: usize) -> ZoomInfo {
    let clamped = index.min(ZOOM_STEPS.len() - 1);
    let factor = ZOOM_STEPS[clamped];
    ZoomInfo {
        index: clamped,
        factor,
        percent: (factor * 100.0).round() as u32,
        min: 0,
        max: ZOOM_STEPS.len() - 1,
    }
}

fn next_zoom_index(current: usize, delta: isize) -> usize {
    (current as isize + delta).clamp(0, ZOOM_STEPS.len() as isize - 1) as usize
}

fn token_matches(expected: &str, received: &str) -> bool {
    if expected.len() != received.len() {
        return false;
    }
    bool::from(expected.as_bytes().ct_eq(received.as_bytes()))
}

fn enqueue(data: &mut Data, value: Value) -> bool {
    if data.queue.len() >= MAX_QUEUE {
        return false;
    }
    data.queue.push_back(value);
    true
}

fn parse_json_object(bytes: &[u8]) -> Result<Value, &'static str> {
    if bytes.is_empty() {
        return Ok(Value::Object(Map::new()));
    }
    match serde_json::from_slice::<Value>(bytes) {
        Ok(Value::Object(map)) => Ok(Value::Object(map)),
        Ok(_) => Err("body_must_be_object"),
        Err(_) => Err("invalid_json"),
    }
}

fn sanitize_query(query: &str) -> String {
    query.chars().filter(|c| !c.is_control()).take(40).collect()
}

fn emit_channel(
    app: &AppHandle,
    shared: &Inner,
    channel: &str,
    event: &str,
    payload: Value,
) -> bool {
    if !lock(shared).windows.contains(channel) {
        return false;
    }
    app.emit_to(
        EventTarget::webview_window(window_label(channel)),
        event,
        payload,
    )
    .is_ok()
}

fn reveal_window(window: &WebviewWindow, shared: &Inner) {
    let Some(channel) = channel_from_label(window.label()).map(str::to_owned) else {
        return;
    };
    let top = lock(shared).always_on_top;
    let was_visible = window.is_visible().unwrap_or(false);
    if !was_visible {
        let _ = window.show();
    }
    let _ = window.set_always_on_top(top);
    if !was_visible {
        log(
            shared,
            format!("window shown {} alwaysOnTop {}", channel, top),
        );
    }
}

fn apply_zoom(app: &AppHandle, shared: &Inner, channel: &str) {
    let factor = zoom_info(lock(shared).zoom_index).factor;
    if let Some(window) = app.get_webview_window(&window_label(channel)) {
        if let Err(err) = window.set_zoom(factor) {
            log(shared, format!("set_zoom failed {} {}", channel, err));
        }
    }
}

fn broadcast_zoom(app: &AppHandle, shared: &Inner, info: &ZoomInfo) {
    let channels: Vec<String> = lock(shared).windows.iter().cloned().collect();
    for channel in channels {
        apply_zoom(app, shared, &channel);
        let _ = app.emit_to(
            EventTarget::webview_window(window_label(&channel)),
            "zoom-changed",
            *info,
        );
    }
}

fn change_zoom(app: &AppHandle, shared: &Inner, delta: isize) -> ZoomInfo {
    let info = {
        let mut data = lock(shared);
        let next = next_zoom_index(data.zoom_index, delta);
        if next == data.zoom_index {
            return zoom_info(data.zoom_index);
        }
        data.zoom_index = next;
        zoom_info(next)
    };
    save_zoom_index(shared, info.index);
    broadcast_zoom(app, shared, &info);
    log(
        shared,
        format!(
            "display zoom changed {}% window bounds untouched",
            info.percent
        ),
    );
    info
}

fn monitor_rects(app: &AppHandle) -> Vec<(f64, f64, f64, f64)> {
    let mut rects = Vec::new();
    if let Ok(monitors) = app.available_monitors() {
        for monitor in monitors {
            let scale = monitor.scale_factor();
            let pos = monitor.position().to_logical::<f64>(scale);
            let size = monitor.size().to_logical::<f64>(scale);
            rects.push((pos.x, pos.y, size.width, size.height));
        }
    }
    rects
}

fn bounds_visible(bounds: Bounds, monitors: &[(f64, f64, f64, f64)]) -> bool {
    monitors.iter().any(|(x, y, width, height)| {
        let visible_x =
            (bounds.x as f64 + bounds.width as f64).min(x + width) - (bounds.x as f64).max(*x);
        let visible_y =
            (bounds.y as f64 + bounds.height as f64).min(y + height) - (bounds.y as f64).max(*y);
        visible_x >= 120.0 && visible_y >= 80.0
    })
}

fn bounds_for(app: &AppHandle, data: &Data, channel_id: &str) -> Bounds {
    let monitors = monitor_rects(app);
    if let Some(saved) = data.bounds_cache.get(channel_id) {
        if bounds_visible(*saved, &monitors) {
            return Bounds {
                x: saved.x,
                y: saved.y,
                width: saved.width.clamp(320, 10_000),
                height: saved.height.clamp(260, 10_000),
            };
        }
    }
    let area = monitors
        .first()
        .copied()
        .unwrap_or((0.0, 0.0, 1366.0, 768.0));
    let (area_x, area_y, area_w, area_h) = area;
    let width = 500.0;
    let height = 450.0;
    let cascade = data.windows.len().min(6) as f64 * 28.0;
    Bounds {
        x: (area_x + area_w - width - 24.0 - cascade)
            .max(area_x)
            .round() as i32,
        y: (area_y + 78.0 + cascade)
            .min(area_y + area_h - height)
            .round() as i32,
        width: width as u32,
        height: height as u32,
    }
}

fn remember_bounds(app: &AppHandle, shared: &Inner, channel: &str) {
    let Some(window) = app.get_webview_window(&window_label(channel)) else {
        return;
    };
    if window.is_minimized().unwrap_or(true) {
        return;
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let Ok(position) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.inner_size() else {
        return;
    };
    let pos = position.to_logical::<f64>(scale);
    let size = size.to_logical::<f64>(scale);
    let bounds = Bounds {
        x: pos.x.round() as i32,
        y: pos.y.round() as i32,
        width: (size.width.round() as u32).max(320),
        height: (size.height.round() as u32).max(260),
    };
    let mut data = lock(shared);
    data.bounds_cache.insert(channel.to_string(), bounds);
    data.bounds_dirty = true;
}

fn apply_window_options(app: &AppHandle, shared: &Inner, channel: &str, state: &Value) {
    let top = {
        let mut data = lock(shared);
        if let Some(value) = state.get("alwaysOnTop").and_then(Value::as_bool) {
            data.always_on_top = value;
        }
        data.always_on_top
    };
    let Some(window) = app.get_webview_window(&window_label(channel)) else {
        return;
    };
    let _ = window.set_always_on_top(top);
    if let Some(label) = state
        .pointer("/channel/label")
        .and_then(Value::as_str)
        .or_else(|| state.pointer("/channel/name").and_then(Value::as_str))
    {
        let label: String = label
            .chars()
            .filter(|c| !c.is_control())
            .take(120)
            .collect();
        let _ = window.set_title(&format!("MiniChat - {label}"));
    }
}

#[derive(Serialize)]
struct WindowResult {
    ok: bool,
    existing: bool,
}

fn create_window(
    app: &AppHandle,
    shared: &Arc<Inner>,
    channel_id: &str,
) -> Result<WindowResult, String> {
    let label = window_label(channel_id);
    let already_open = lock(shared).windows.contains(channel_id);
    if already_open {
        if let Some(window) = app.get_webview_window(&label) {
            let top = lock(shared).always_on_top;
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_always_on_top(top);
            let _ = window.set_focus();
        }
        return Ok(WindowResult {
            ok: true,
            existing: true,
        });
    }

    let bounds = {
        let data = lock(shared);
        bounds_for(app, &data, channel_id)
    };
    let top = lock(shared).always_on_top;
    let app_for_build = app.clone();
    let shared_for_build = shared.clone();
    let channel_for_build = channel_id.to_string();
    let label_for_build = label.clone();
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    app.run_on_main_thread(move || {
        let result = build_window(
            &app_for_build,
            &shared_for_build,
            &channel_for_build,
            &label_for_build,
            bounds,
            top,
        );
        let _ = tx.send(result);
    })
    .map_err(|err| err.to_string())?;
    rx.recv_timeout(Duration::from_secs(15))
        .map_err(|_| "window_build_timeout".to_string())??;
    let always_top = lock(shared).always_on_top;
    log(
        shared,
        format!(
            "window opened {} bounds {:?} alwaysOnTop {}",
            channel_id, bounds, always_top
        ),
    );
    Ok(WindowResult {
        ok: true,
        existing: false,
    })
}

fn build_window(
    app: &AppHandle,
    shared: &Arc<Inner>,
    channel: &str,
    label: &str,
    bounds: Bounds,
    top: bool,
) -> Result<(), String> {
    let shared_for_load = shared.clone();
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("MiniChat")
        .inner_size(bounds.width as f64, bounds.height as f64)
        .min_inner_size(320.0, 260.0)
        .position(bounds.x as f64, bounds.y as f64)
        .resizable(true)
        .minimizable(true)
        .maximizable(true)
        .decorations(false)
        .always_on_top(top)
        .visible(false)
        .zoom_hotkeys_enabled(false)
        .browser_extensions_enabled(false)
        .devtools(false)
        .data_directory(shared.config.data_dir.join("WebView2"))
        .on_navigation(|url| url.scheme() == "http" && url.host_str() == Some("tauri.localhost"))
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_page_load(move |window, payload: PageLoadPayload<'_>| {
            if matches!(payload.event(), PageLoadEvent::Finished) {
                apply_zoom(
                    &window.app_handle().clone(),
                    &shared_for_load,
                    channel_from_label(window.label()).unwrap_or(""),
                );
                reveal_window(&window, &shared_for_load);
                log(
                    &shared_for_load,
                    format!("renderer loaded {}", window.label()),
                );
            }
        })
        .build()
        .map_err(|err| err.to_string())?;

    lock(shared).windows.insert(channel.to_string());
    let current = lock(shared).states.get(channel).cloned();
    if let Some(state) = current {
        let _ = window.emit("state", state);
    }
    let app_for_events = app.clone();
    let shared_for_events = shared.clone();
    let channel_for_events = channel.to_string();
    window.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            remember_bounds(&app_for_events, &shared_for_events, &channel_for_events);
        }
        WindowEvent::Destroyed => {
            let shared = &shared_for_events;
            let channel = &channel_for_events;
            let (was_open, requested_by_plugin, shutting_down) = {
                let mut data = lock(shared);
                let was_open = data.windows.remove(channel);
                let requested = data.closing_by_plugin.remove(channel);
                (was_open, requested, data.shutting_down)
            };
            if was_open && !requested_by_plugin && !shutting_down {
                let mut data = lock(shared);
                enqueue(
                    &mut data,
                    json!({ "type": "closed", "channelId": channel, "ts": now_ms() }),
                );
                log(shared, format!("window closed by user {channel}"));
            }
        }
        _ => {}
    });

    let app_fallback = app.clone();
    let shared_fallback = shared.clone();
    let label_fallback = label.to_string();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        let app_inner = app_fallback.clone();
        let _ = app_fallback.run_on_main_thread(move || {
            if let Some(window) = app_inner.get_webview_window(&label_fallback) {
                if !window.is_visible().unwrap_or(true) {
                    reveal_window(&window, &shared_fallback);
                }
            }
        });
    });

    let initial_state = lock(shared)
        .states
        .get(channel)
        .cloned()
        .unwrap_or(Value::Null);
    apply_window_options(app, shared, channel, &initial_state);
    apply_zoom(app, shared, channel);
    Ok(())
}

fn close_window(app: &AppHandle, shared: &Inner, channel: &str, by_plugin: bool) -> bool {
    let exists = lock(shared).windows.contains(channel);
    if !exists {
        return false;
    }
    {
        let mut data = lock(shared);
        if by_plugin {
            data.closing_by_plugin.insert(channel.to_string());
        } else {
            data.closing_by_plugin.remove(channel);
        }
    }
    if let Some(window) = app.get_webview_window(&window_label(channel)) {
        let _ = window.close();
    }
    true
}

fn close_all_windows(app: &AppHandle, shared: &Inner, by_plugin: bool) {
    let channels: Vec<String> = {
        let mut data = lock(shared);
        let channels: Vec<String> = data.windows.iter().cloned().collect();
        if by_plugin {
            for channel in &channels {
                data.closing_by_plugin.insert(channel.clone());
            }
        }
        channels
    };
    for channel in channels {
        if let Some(window) = app.get_webview_window(&window_label(&channel)) {
            let _ = window.close();
        }
    }
}

fn mark_shutting_down(shared: &Inner) {
    lock(shared).shutting_down = true;
}

fn flush_bounds(shared: &Inner) {
    let snapshot = {
        let mut data = lock(shared);
        if !data.bounds_dirty {
            None
        } else {
            data.bounds_dirty = false;
            Some(data.bounds_cache.clone())
        }
    };
    if let Some(map) = snapshot {
        save_bounds(shared, &map);
    }
}

fn owner_for(window: &WebviewWindow) -> Result<String, String> {
    channel_from_label(window.label())
        .map(str::to_owned)
        .ok_or_else(|| "unrecognized_window".to_string())
}

fn require_open(data: &Data, channel: &str) -> Result<(), String> {
    if data.windows.contains(channel) {
        Ok(())
    } else {
        Err("window_not_open".to_string())
    }
}

#[tauri::command]
fn mini_get_state(window: WebviewWindow, shared: State<'_, Arc<Inner>>) -> Result<Value, String> {
    let channel = owner_for(&window)?;
    let data = lock(shared.inner());
    Ok(json!({
        "state": data.states.get(&channel).cloned(),
        "version": VERSION
    }))
}

#[tauri::command]
fn mini_get_zoom(window: WebviewWindow, shared: State<'_, Arc<Inner>>) -> Result<ZoomInfo, String> {
    owner_for(&window)?;
    Ok(zoom_info(lock(shared.inner()).zoom_index))
}

#[tauri::command]
fn mini_zoom_in(
    window: WebviewWindow,
    app: AppHandle,
    shared: State<'_, Arc<Inner>>,
) -> Result<(), String> {
    owner_for(&window)?;
    change_zoom(&app, shared.inner(), 1);
    Ok(())
}

#[tauri::command]
fn mini_zoom_out(
    window: WebviewWindow,
    app: AppHandle,
    shared: State<'_, Arc<Inner>>,
) -> Result<(), String> {
    owner_for(&window)?;
    change_zoom(&app, shared.inner(), -1);
    Ok(())
}

#[tauri::command]
fn mini_send(
    window: WebviewWindow,
    shared: State<'_, Arc<Inner>>,
    text: String,
    request_id: String,
    reply_to_message_id: String,
) -> Result<(), String> {
    let channel = owner_for(&window)?;
    if text.len() > MAX_TEXT_BYTES {
        return Err("message_too_large".to_string());
    }
    if !valid_request_id(&request_id) {
        return Err("bad_request_id".to_string());
    }
    if !reply_to_message_id.is_empty() && !valid_snowflake(&reply_to_message_id) {
        return Err("bad_reply_target".to_string());
    }
    let mut data = lock(shared.inner());
    require_open(&data, &channel)?;
    enqueue(
        &mut data,
        json!({
            "type": "send", "channelId": channel, "text": text,
            "replyToMessageId": reply_to_message_id, "requestId": request_id, "ts": now_ms()
        }),
    );
    Ok(())
}

#[tauri::command]
fn mini_refresh(window: WebviewWindow, shared: State<'_, Arc<Inner>>) -> Result<(), String> {
    let channel = owner_for(&window)?;
    let mut data = lock(shared.inner());
    require_open(&data, &channel)?;
    enqueue(
        &mut data,
        json!({ "type": "refresh", "channelId": channel, "ts": now_ms() }),
    );
    Ok(())
}

#[tauri::command]
fn mini_close(
    window: WebviewWindow,
    app: AppHandle,
    shared: State<'_, Arc<Inner>>,
) -> Result<(), String> {
    let channel = owner_for(&window)?;
    if !close_window(&app, shared.inner(), &channel, false) {
        return Err("window_not_open".to_string());
    }
    Ok(())
}

#[tauri::command]
fn mini_minimize(window: WebviewWindow, shared: State<'_, Arc<Inner>>) -> Result<(), String> {
    let channel = owner_for(&window)?;
    require_open(&lock(shared.inner()), &channel)?;
    window.minimize().map_err(|err| err.to_string())
}

#[tauri::command]
fn mini_jump(
    window: WebviewWindow,
    shared: State<'_, Arc<Inner>>,
    request_id: String,
) -> Result<(), String> {
    let channel = owner_for(&window)?;
    if !valid_request_id(&request_id) {
        return Err("bad_request_id".to_string());
    }
    let mut data = lock(shared.inner());
    require_open(&data, &channel)?;
    enqueue(
        &mut data,
        json!({ "type": "jump", "channelId": channel, "requestId": request_id, "ts": now_ms() }),
    );
    Ok(())
}

#[tauri::command]
fn mini_react(
    window: WebviewWindow,
    shared: State<'_, Arc<Inner>>,
    message_id: String,
    emoji: String,
    request_id: String,
) -> Result<(), String> {
    let channel = owner_for(&window)?;
    if !valid_snowflake(&message_id) {
        return Err("bad_message_id".to_string());
    }
    if !valid_request_id(&request_id) {
        return Err("bad_request_id".to_string());
    }
    if !valid_free_id(&emoji, MAX_EMOJI_BYTES) {
        return Err("bad_emoji".to_string());
    }
    let mut data = lock(shared.inner());
    require_open(&data, &channel)?;
    enqueue(
        &mut data,
        json!({
            "type": "react", "channelId": channel, "messageId": message_id,
            "emoji": emoji, "requestId": request_id, "ts": now_ms()
        }),
    );
    Ok(())
}

#[tauri::command]
fn mini_edit(
    window: WebviewWindow,
    shared: State<'_, Arc<Inner>>,
    message_id: String,
    text: String,
    request_id: String,
) -> Result<(), String> {
    let channel = owner_for(&window)?;
    if !valid_snowflake(&message_id) {
        return Err("bad_message_id".to_string());
    }
    if !valid_request_id(&request_id) {
        return Err("bad_request_id".to_string());
    }
    if text.len() > MAX_TEXT_BYTES {
        return Err("message_too_large".to_string());
    }
    let mut data = lock(shared.inner());
    require_open(&data, &channel)?;
    enqueue(
        &mut data,
        json!({
            "type": "edit", "channelId": channel, "messageId": message_id,
            "text": text, "requestId": request_id, "ts": now_ms()
        }),
    );
    Ok(())
}

#[tauri::command]
fn mini_delete(
    window: WebviewWindow,
    shared: State<'_, Arc<Inner>>,
    message_id: String,
    request_id: String,
) -> Result<(), String> {
    let channel = owner_for(&window)?;
    if !valid_snowflake(&message_id) {
        return Err("bad_message_id".to_string());
    }
    if !valid_request_id(&request_id) {
        return Err("bad_request_id".to_string());
    }
    let mut data = lock(shared.inner());
    require_open(&data, &channel)?;
    enqueue(
        &mut data,
        json!({
            "type": "delete", "channelId": channel, "messageId": message_id,
            "requestId": request_id, "ts": now_ms()
        }),
    );
    Ok(())
}

#[tauri::command]
fn mini_typing(window: WebviewWindow, shared: State<'_, Arc<Inner>>) -> Result<(), String> {
    let channel = owner_for(&window)?;
    let mut data = lock(shared.inner());
    require_open(&data, &channel)?;
    enqueue(
        &mut data,
        json!({ "type": "typing", "channelId": channel, "ts": now_ms() }),
    );
    Ok(())
}

#[tauri::command]
fn mini_autocomplete(
    window: WebviewWindow,
    shared: State<'_, Arc<Inner>>,
    query: String,
    request_id: String,
) -> Result<(), String> {
    let channel = owner_for(&window)?;
    if !valid_request_id(&request_id) {
        return Err("bad_request_id".to_string());
    }
    let mut data = lock(shared.inner());
    require_open(&data, &channel)?;
    enqueue(
        &mut data,
        json!({
            "type": "autocomplete", "channelId": channel, "query": sanitize_query(&query),
            "requestId": request_id, "ts": now_ms()
        }),
    );
    Ok(())
}

#[tauri::command]
fn mini_list_emojis(
    window: WebviewWindow,
    shared: State<'_, Arc<Inner>>,
    request_id: String,
) -> Result<(), String> {
    let channel = owner_for(&window)?;
    if !valid_request_id(&request_id) {
        return Err("bad_request_id".to_string());
    }
    let mut data = lock(shared.inner());
    require_open(&data, &channel)?;
    enqueue(
        &mut data,
        json!({
            "type": "emojis", "channelId": channel, "requestId": request_id, "ts": now_ms()
        }),
    );
    Ok(())
}

#[cfg(windows)]
fn open_external(url: &str) -> bool {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: isize,
            operation: *const u16,
            file: *const u16,
            parameters: *const u16,
            directory: *const u16,
            show_cmd: i32,
        ) -> isize;
    }
    fn wide(value: &str) -> Vec<u16> {
        OsStr::new(value)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }
    let op = wide("open");
    let file = wide(url);
    unsafe {
        ShellExecuteW(
            0,
            op.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        ) > 32
    }
}

#[cfg(not(windows))]
fn open_external(_url: &str) -> bool {
    false
}

#[tauri::command]
fn mini_open_external(window: WebviewWindow, url: String) -> Result<(), String> {
    owner_for(&window)?;
    if url.len() > MAX_URL_BYTES {
        return Err("url_too_long".to_string());
    }
    let parsed = Url::parse(&url).map_err(|_| "bad_url".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("forbidden_scheme".to_string());
    }
    if !open_external(parsed.as_str()) {
        return Err("open_failed".to_string());
    }
    Ok(())
}

fn respond_json(request: Request, status: u16, payload: &Value) {
    let text = serde_json::to_string(payload)
        .unwrap_or_else(|_| "{\"ok\":false,\"error\":\"internal\"}".to_string());
    let mut response = Response::from_string(text).with_status_code(status);
    for (name, value) in [
        ("Content-Type", "application/json; charset=utf-8"),
        ("Cache-Control", "no-store"),
        ("X-Content-Type-Options", "nosniff"),
    ] {
        if let Ok(header) = Header::from_bytes(name.as_bytes(), value.as_bytes()) {
            response = response.with_header(header);
        }
    }
    let _ = request.respond(response);
}

fn read_body(request: &mut Request) -> Result<Value, (u16, &'static str)> {
    if request
        .body_length()
        .map(|len| len > MAX_BODY)
        .unwrap_or(false)
    {
        return Err((413, "body_too_large"));
    }
    let reader = request.as_reader();
    let mut limited = reader.take((MAX_BODY + 1) as u64);
    let mut bytes = Vec::new();
    limited
        .read_to_end(&mut bytes)
        .map_err(|_| (400, "invalid_body"))?;
    if bytes.len() > MAX_BODY {
        return Err((413, "body_too_large"));
    }
    parse_json_object(&bytes).map_err(|err| (400, err))
}

fn header_value(request: &Request, name: &'static str) -> Option<String> {
    request
        .headers()
        .iter()
        .find(|header| header.field.equiv(name))
        .map(|header| header.value.as_str().to_string())
}

fn host_allowed(host: Option<&str>, port: u16) -> bool {
    let Some(host) = host else {
        return false;
    };
    let host = host.to_ascii_lowercase();
    host == format!("127.0.0.1:{port}") || host == format!("localhost:{port}")
}

fn handle_http(app: &AppHandle, shared: &Arc<Inner>, mut request: Request) {
    let method = request.method().as_str().to_ascii_uppercase();
    let raw_url = request.url().to_string();
    let token_ok = header_value(&request, "x-minichat-token")
        .map(|value| token_matches(&shared.config.token, &value))
        .unwrap_or(false);
    if !token_ok {
        return respond_json(request, 403, &json!({ "ok": false, "error": "forbidden" }));
    }
    let host = header_value(&request, "host");
    if !host_allowed(host.as_deref(), shared.config.port) {
        return respond_json(
            request,
            403,
            &json!({ "ok": false, "error": "forbidden_host" }),
        );
    }
    let parsed = match Url::parse(&format!("http://{HOST}{raw_url}")) {
        Ok(url) => url,
        Err(_) => return respond_json(request, 400, &json!({ "ok": false, "error": "bad_url" })),
    };
    let path = parsed.path().to_string();
    let body = if method == "POST" {
        match read_body(&mut request) {
            Ok(value) => value,
            Err((status, error)) => {
                return respond_json(request, status, &json!({ "ok": false, "error": error }))
            }
        }
    } else {
        json!({})
    };

    match (method.as_str(), path.as_str()) {
        ("GET", "/health") => {
            let channels: Vec<String> = lock(shared).windows.iter().cloned().collect();
            respond_json(
                request,
                200,
                &json!({
                    "ok": true, "app": "minichat-helper", "runtime": "rust-tauri-webview2",
                    "version": VERSION, "pid": std::process::id(), "windows": channels
                }),
            );
        }
        ("GET", "/windows") => {
            let channels: Vec<String> = lock(shared).windows.iter().cloned().collect();
            respond_json(request, 200, &json!({ "ok": true, "channels": channels }));
        }
        ("POST", "/open") => {
            let channel = body.get("channelId").and_then(Value::as_str).unwrap_or("");
            if !valid_channel_id(channel) {
                return respond_json(
                    request,
                    400,
                    &json!({ "ok": false, "error": "bad_channel" }),
                );
            }
            lock(shared).last_poll_at = Instant::now();
            match create_window(app, shared, channel) {
                Ok(result) => respond_json(
                    request,
                    200,
                    &serde_json::to_value(result).unwrap_or_else(|_| json!({ "ok": true })),
                ),
                Err(err) => {
                    log(shared, format!("window open failed {channel} {err}"));
                    respond_json(
                        request,
                        500,
                        &json!({ "ok": false, "error": "window_failed" }),
                    );
                }
            }
        }
        ("POST", "/state") => {
            let channel = body.get("channelId").and_then(Value::as_str).unwrap_or("");
            if !valid_channel_id(channel) {
                return respond_json(
                    request,
                    400,
                    &json!({ "ok": false, "error": "bad_channel" }),
                );
            }
            if !lock(shared).windows.contains(channel) {
                return respond_json(
                    request,
                    404,
                    &json!({ "ok": false, "error": "window_not_open" }),
                );
            }
            let Some(mut state) = body.get("state").filter(|value| value.is_object()).cloned()
            else {
                return respond_json(request, 400, &json!({ "ok": false, "error": "bad_state" }));
            };
            if let Some(map) = state.as_object_mut() {
                map.insert("channelId".to_string(), json!(channel));
                map.insert("helperVersion".to_string(), json!(VERSION));
            }
            {
                let mut data = lock(shared);
                data.last_poll_at = Instant::now();
                data.states.insert(channel.to_string(), state.clone());
            }
            apply_window_options(app, shared, channel, &state);
            if let Some(window) = app.get_webview_window(&window_label(channel)) {
                if window.is_visible().unwrap_or(false) {
                    let top = lock(shared).always_on_top;
                    let _ = window.set_always_on_top(top);
                }
            }
            let messages = state
                .get("messages")
                .and_then(Value::as_array)
                .map(|list| list.len() as i64)
                .unwrap_or(-1);
            log(
                shared,
                format!(
                    "state {channel} alwaysOnTop={} theme={} messages={messages} loading={}",
                    state.get("alwaysOnTop").unwrap_or(&Value::Null),
                    state
                        .get("theme")
                        .and_then(Value::as_str)
                        .unwrap_or("unknown"),
                    state.get("loading").unwrap_or(&Value::Null)
                ),
            );
            let delivered = emit_channel(app, shared, channel, "state", state);
            respond_json(request, 200, &json!({ "ok": true, "delivered": delivered }));
        }
        ("POST", "/send-result") | ("POST", "/autocomplete-result") | ("POST", "/emoji-result") => {
            let channel = body.get("channelId").and_then(Value::as_str).unwrap_or("");
            let request_id = body.get("requestId").and_then(Value::as_str).unwrap_or("");
            let ok = body.get("ok").and_then(Value::as_bool).unwrap_or(false);
            let error = body.get("error").and_then(Value::as_str).map(str::to_owned);
            let delivered = if path == "/send-result" {
                emit_channel(
                    app,
                    shared,
                    channel,
                    "send-result",
                    json!({
                        "requestId": request_id, "ok": ok, "error": error
                    }),
                )
            } else {
                let items = body
                    .get("items")
                    .and_then(Value::as_array)
                    .cloned()
                    .unwrap_or_default();
                let event = if path == "/emoji-result" {
                    "emoji-result"
                } else {
                    "autocomplete-result"
                };
                emit_channel(
                    app,
                    shared,
                    channel,
                    event,
                    json!({
                        "requestId": request_id, "ok": ok, "items": items, "error": error
                    }),
                )
            };
            respond_json(request, 200, &json!({ "ok": true, "delivered": delivered }));
        }
        ("POST", "/close") => {
            let channel = body.get("channelId").and_then(Value::as_str).unwrap_or("");
            let closed = valid_channel_id(channel) && close_window(app, shared, channel, true);
            respond_json(request, 200, &json!({ "ok": true, "closed": closed }));
        }
        ("POST", "/close-all") => {
            lock(shared).states.clear();
            close_all_windows(app, shared, true);
            respond_json(request, 200, &json!({ "ok": true }));
        }
        ("GET", "/commands") => {
            let (commands, channels) = {
                let mut data = lock(shared);
                data.last_poll_at = Instant::now();
                let commands: Vec<Value> = data.queue.drain(..).collect();
                (
                    commands,
                    data.windows.iter().cloned().collect::<Vec<String>>(),
                )
            };
            respond_json(
                request,
                200,
                &json!({ "ok": true, "commands": commands, "windows": channels }),
            );
        }
        _ => respond_json(request, 404, &json!({ "ok": false, "error": "not_found" })),
    }
}

fn serve_http(server: Server, app: AppHandle, shared: Arc<Inner>) {
    for request in server.incoming_requests() {
        if lock(&shared).shutting_down {
            break;
        }
        handle_http(&app, &shared, request);
    }
}

fn housekeeping_loop(app: AppHandle, shared: Arc<Inner>) {
    let mut ticks: u32 = 0;
    let mut discord_missing_since: Option<Instant> = None;
    loop {
        std::thread::sleep(Duration::from_millis(250));
        if lock(&shared).shutting_down {
            break;
        }
        ticks = ticks.wrapping_add(1);
        flush_bounds(&shared);
        // Process snapshots cost real CPU on a busy machine; check Discord
        // about every 1.5 seconds instead of on every housekeeping tick.
        if ticks.is_multiple_of(DISCORD_CHECK_EVERY_TICKS) {
            if win32::discord_running() {
                discord_missing_since = None;
            } else {
                let missing_since = *discord_missing_since.get_or_insert_with(Instant::now);
                if missing_since.elapsed() >= DISCORD_EXIT_GRACE {
                    mark_shutting_down(&shared);
                    flush_bounds(&shared);
                    log(&shared, "discord closed, helper stopping");
                    app.exit(0);
                    break;
                }
            }
        }
        if !ticks.is_multiple_of(20) {
            continue;
        }
        let stale_channels: Option<Vec<String>> = {
            let mut data = lock(&shared);
            if !data.windows.is_empty() && data.last_poll_at.elapsed() > POLL_STALE_AFTER {
                let channels: Vec<String> = data.windows.iter().cloned().collect();
                data.states.clear();
                data.queue.clear();
                for channel in &channels {
                    data.closing_by_plugin.insert(channel.clone());
                }
                log(
                    &shared,
                    "watchdog: plugin stopped polling, closing pop-outs",
                );
                Some(channels)
            } else {
                None
            }
        };
        if let Some(channels) = stale_channels {
            for channel in channels {
                close_window(&app, &shared, &channel, true);
            }
        }
    }
}

fn tcp_bridge_up(addr: &str) -> bool {
    addr.parse::<std::net::SocketAddr>()
        .map(|socket| {
            std::net::TcpStream::connect_timeout(&socket, Duration::from_millis(150)).is_ok()
        })
        .unwrap_or(false)
}

// The `--attach` process is a tiny, iconless supervisor started at sign-in.
// It stays hidden while Windows is open, launches the real helper only while
// Discord.exe is alive, and waits silently for the next Discord launch.
fn run_attach_supervisor() {
    let config = Config::from_env();
    let _ = fs::create_dir_all(&config.data_dir);
    let Some(_mutex) = win32::acquire_supervisor_mutex(SUPERVISOR_MUTEX) else {
        return;
    };
    let executable = match std::env::current_exe() {
        Ok(path) => path,
        Err(error) => {
            attach_log(&config, format!("cannot locate helper executable: {error}"));
            return;
        }
    };
    let bridge = format!("{HOST}:{}", config.port);
    let mut child: Option<Child> = None;
    let mut last_spawn: Option<Instant> = None;
    let mut discord_missing_since: Option<Instant> = None;
    attach_log(
        &config,
        format!(
            "supervisor started pid={} waiting for Discord",
            std::process::id()
        ),
    );
    loop {
        if let Some(running) = child.as_mut() {
            match running.try_wait() {
                Ok(Some(_)) => {
                    child = None;
                    discord_missing_since = None;
                    last_spawn = Some(Instant::now());
                    attach_log(&config, "helper child exited");
                }
                Ok(None) => {}
                Err(_) => {}
            }
        }
        let discord = win32::discord_running();
        let bridge_up = if child.is_some() {
            true
        } else {
            tcp_bridge_up(&bridge)
        };
        if discord {
            discord_missing_since = None;
            let cooled_down = last_spawn
                .map(|at| at.elapsed() >= SUPERVISOR_SPAWN_COOLDOWN)
                .unwrap_or(true);
            if child.is_none() && !bridge_up && cooled_down {
                let spawned = Command::new(&executable)
                    .arg("--serve")
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn();
                match spawned {
                    Ok(process) => {
                        attach_log(
                            &config,
                            format!("helper child started pid={}", process.id()),
                        );
                        child = Some(process);
                        last_spawn = Some(Instant::now());
                    }
                    Err(error) => {
                        attach_log(&config, format!("helper child spawn failed: {error}"));
                        last_spawn = Some(Instant::now());
                    }
                }
            }
        } else if let Some(running) = child.as_mut() {
            let missing_since = *discord_missing_since.get_or_insert_with(Instant::now);
            if missing_since.elapsed() >= SUPERVISOR_FORCE_EXIT_AFTER {
                let _ = running.kill();
                let _ = running.wait();
                child = None;
                discord_missing_since = None;
                last_spawn = Some(Instant::now());
                attach_log(&config, "helper child stopped after Discord exit");
            }
        } else {
            discord_missing_since = None;
        }
        std::thread::sleep(SUPERVISOR_POLL);
    }
}

#[cfg(windows)]
mod win32 {
    use std::ffi::{c_void, OsString};
    use std::os::windows::ffi::{OsStrExt, OsStringExt};

    const ERROR_ALREADY_EXISTS: u32 = 183;
    const TH32CS_SNAPPROCESS: u32 = 0x0000_0002;
    const DISCORD_PROCESS_NAMES: [&str; 4] = [
        "Discord.exe",
        "DiscordPTB.exe",
        "DiscordCanary.exe",
        "DiscordDevelopment.exe",
    ];

    #[repr(C)]
    struct ProcessEntry32W {
        dw_size: u32,
        cnt_usage: u32,
        th32_process_id: u32,
        th32_default_heap_id: usize,
        th32_module_id: u32,
        cnt_threads: u32,
        th32_parent_process_id: u32,
        pc_pri_class_base: i32,
        dw_flags: u32,
        sz_exe_file: [u16; 260],
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(
            lp_mutex_attributes: *mut c_void,
            b_initial_owner: i32,
            lp_name: *const u16,
        ) -> *mut c_void;
        fn GetLastError() -> u32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
        fn CreateToolhelp32Snapshot(dw_flags: u32, th32_process_id: u32) -> *mut c_void;
        fn Process32FirstW(h_snapshot: *mut c_void, lppe: *mut ProcessEntry32W) -> i32;
        fn Process32NextW(h_snapshot: *mut c_void, lppe: *mut ProcessEntry32W) -> i32;
    }

    pub struct MutexGuard(*mut c_void);

    impl Drop for MutexGuard {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    pub fn acquire_supervisor_mutex(name: &str) -> Option<MutexGuard> {
        let wide: Vec<u16> = std::ffi::OsStr::new(name)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let handle = unsafe { CreateMutexW(std::ptr::null_mut(), 0, wide.as_ptr()) };
        if handle.is_null() {
            return None;
        }
        if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
            unsafe {
                CloseHandle(handle);
            }
            return None;
        }
        Some(MutexGuard(handle))
    }

    pub fn discord_running() -> bool {
        let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
        if snapshot.is_null() || snapshot == (-1isize as *mut c_void) {
            return false;
        }
        let mut entry: ProcessEntry32W = unsafe { std::mem::zeroed() };
        entry.dw_size = std::mem::size_of::<ProcessEntry32W>() as u32;
        let mut found = false;
        let mut more = unsafe { Process32FirstW(snapshot, &mut entry) } != 0;
        while more {
            let end = entry
                .sz_exe_file
                .iter()
                .position(|&unit| unit == 0)
                .unwrap_or(entry.sz_exe_file.len());
            let raw_name = OsString::from_wide(&entry.sz_exe_file[..end]);
            let name = raw_name.to_string_lossy();
            if DISCORD_PROCESS_NAMES
                .iter()
                .any(|candidate| name.eq_ignore_ascii_case(candidate))
            {
                found = true;
                break;
            }
            more = unsafe { Process32NextW(snapshot, &mut entry) } != 0;
        }
        unsafe {
            CloseHandle(snapshot);
        }
        found
    }
}

#[cfg(not(windows))]
mod win32 {
    use super::*;
    pub struct MutexGuard;
    pub fn acquire_supervisor_mutex(_name: &str) -> Option<MutexGuard> {
        None
    }
    pub fn discord_running() -> bool {
        false
    }
}

fn focus_newest_window(app: &AppHandle) {
    let Some(state) = app.try_state::<Arc<Inner>>() else {
        return;
    };
    let Some(channel) = lock(state.inner()).windows.iter().next().cloned() else {
        return;
    };
    if let Some(window) = app.get_webview_window(&window_label(&channel)) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_always_on_top(lock(state.inner()).always_on_top);
        let _ = window.set_focus();
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|arg| arg == "--attach") {
        run_attach_supervisor();
        return;
    }
    let config = Config::from_env();
    let shared = Arc::new(Inner::new(config));
    let builder = tauri::Builder::default()
        .manage(shared.clone())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_newest_window(app)
        }))
        .invoke_handler(tauri::generate_handler![
            mini_get_state,
            mini_get_zoom,
            mini_zoom_in,
            mini_zoom_out,
            mini_send,
            mini_refresh,
            mini_close,
            mini_minimize,
            mini_jump,
            mini_react,
            mini_edit,
            mini_delete,
            mini_typing,
            mini_autocomplete,
            mini_list_emojis,
            mini_open_external
        ])
        .setup(move |app| {
            let shared = app.state::<Arc<Inner>>().inner().clone();
            let handle = app.handle().clone();
            let bind = format!("{HOST}:{}", shared.config.port);
            let server = Server::http(bind.as_str()).map_err(|err| {
                log(&shared, format!("server failed {err}"));
                std::io::Error::new(
                    std::io::ErrorKind::AddrInUse,
                    "MiniChat helper bridge could not bind loopback port",
                )
            })?;
            log(
                &shared,
                format!(
                    "helper started version={VERSION} port={} pid={}",
                    shared.config.port,
                    std::process::id()
                ),
            );
            let app_server = handle.clone();
            let shared_server = shared.clone();
            std::thread::spawn(move || serve_http(server, app_server, shared_server));
            let app_house = handle.clone();
            let shared_house = shared.clone();
            std::thread::spawn(move || housekeeping_loop(app_house, shared_house));
            Ok(())
        });

    let app = match builder.build(tauri::generate_context!()) {
        Ok(app) => app,
        Err(err) => {
            log(&shared, format!("tauri build failed {err}"));
            std::process::exit(1);
        }
    };
    app.run(move |app_handle, event| match event {
        RunEvent::ExitRequested { api, .. } => {
            if let Some(state) = app_handle.try_state::<Arc<Inner>>() {
                let shutting_down = lock(state.inner()).shutting_down;
                if !shutting_down {
                    // Stay available while Discord runs, even with zero pop-outs.
                    api.prevent_exit();
                    return;
                }
                flush_bounds(state.inner());
            } else {
                api.prevent_exit();
            }
        }
        RunEvent::Exit => {
            if let Some(state) = app_handle.try_state::<Arc<Inner>>() {
                flush_bounds(state.inner());
                log(state.inner(), "helper stopping");
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT: AtomicU64 = AtomicU64::new(0);

    fn test_shared() -> Arc<Inner> {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("minichat-rs-test-{}-{id}", std::process::id()));
        Arc::new(Inner::new(Config {
            port: DEFAULT_PORT,
            token: DEFAULT_TOKEN.to_string(),
            data_dir: dir,
            stdio: false,
        }))
    }

    #[test]
    fn channel_ids_and_window_labels_are_strict() {
        assert!(valid_channel_id("815678983408451594"));
        assert!(!valid_channel_id("123"));
        assert!(!valid_channel_id("../815678983408451594"));
        assert!(!valid_channel_id("81567898340845159x"));
        let label = window_label("815678983408451594");
        assert_eq!(channel_from_label(&label), Some("815678983408451594"));
        assert_eq!(channel_from_label("main"), None);
        assert_eq!(channel_from_label("minichat-../../evil"), None);
    }

    #[test]
    fn token_check_is_exact() {
        assert!(token_matches(DEFAULT_TOKEN, DEFAULT_TOKEN));
        assert!(!token_matches(DEFAULT_TOKEN, "mc2_local_7f3a9d5e4b1c8a63"));
        assert!(!token_matches(DEFAULT_TOKEN, "short"));
        assert!(!token_matches(DEFAULT_TOKEN, ""));
    }

    #[test]
    fn zoom_steps_clamp_and_persist() {
        assert_eq!(zoom_info(DEFAULT_ZOOM_INDEX).percent, 100);
        assert_eq!(next_zoom_index(0, -1), 0);
        assert_eq!(
            next_zoom_index(ZOOM_STEPS.len() - 1, 1),
            ZOOM_STEPS.len() - 1
        );
        assert_eq!(zoom_info(99).percent, 150);
        let shared = test_shared();
        save_zoom_index(&shared, 3);
        assert_eq!(load_zoom_index(&shared.config.prefs_path()), 3);
        fs::write(shared.config.prefs_path(), "{\"zoomIndex\":99}").unwrap();
        assert_eq!(
            load_zoom_index(&shared.config.prefs_path()),
            DEFAULT_ZOOM_INDEX
        );
        fs::write(shared.config.prefs_path(), "not json").unwrap();
        assert_eq!(
            load_zoom_index(&shared.config.prefs_path()),
            DEFAULT_ZOOM_INDEX
        );
        let _ = fs::remove_dir_all(&shared.config.data_dir);
    }

    #[test]
    fn request_ids_message_ids_and_query_are_bounded() {
        assert!(valid_request_id("r12_ab-c.9"));
        assert!(!valid_request_id(""));
        assert!(!valid_request_id("bad id with spaces"));
        assert!(!valid_request_id(&"a".repeat(MAX_REQUEST_ID + 1)));
        assert!(valid_snowflake("1585643078180405350"));
        assert!(!valid_snowflake("1585643078180405350\n"));
        assert!(!valid_snowflake("abc"));
        let query = "x".repeat(100);
        assert_eq!(sanitize_query(&query).chars().count(), 40);
        assert!(!sanitize_query("ab\ncd").contains('\n'));
        assert!(!valid_free_id("bad\nemoji", MAX_EMOJI_BYTES));
    }

    #[test]
    fn json_body_validation_is_strict() {
        assert!(parse_json_object(b"").unwrap().is_object());
        assert!(parse_json_object(b"{\"channelId\":\"123\"}")
            .unwrap()
            .is_object());
        assert_eq!(parse_json_object(b"[]").unwrap_err(), "body_must_be_object");
        assert_eq!(
            parse_json_object(b"null").unwrap_err(),
            "body_must_be_object"
        );
        assert_eq!(parse_json_object(b"{bad").unwrap_err(), "invalid_json");
    }

    #[test]
    fn host_and_queue_limits_are_enforced() {
        assert!(host_allowed(Some("127.0.0.1:37821"), 37821));
        assert!(host_allowed(Some("LOCALHOST:37821"), 37821));
        assert!(!host_allowed(Some("evil.example:37821"), 37821));
        assert!(!host_allowed(Some("127.0.0.1:4000"), 37821));
        assert!(!host_allowed(None, 37821));
        let shared = test_shared();
        let mut data = lock(&shared);
        for i in 0..MAX_QUEUE {
            assert!(enqueue(
                &mut data,
                json!({ "type": "refresh", "channelId": "12345", "ts": i })
            ));
        }
        assert!(!enqueue(
            &mut data,
            json!({ "type": "refresh", "channelId": "12345", "ts": 999 })
        ));
        assert_eq!(data.queue.len(), MAX_QUEUE);
        drop(data);
        let _ = fs::remove_dir_all(&shared.config.data_dir);
    }

    #[test]
    fn saved_bounds_are_validated_and_clamped() {
        let shared = test_shared();
        let mut map = HashMap::new();
        map.insert(
            "123456".to_string(),
            Bounds {
                x: -20,
                y: 20,
                width: 200,
                height: 100,
            },
        );
        map.insert(
            "bad-key".to_string(),
            Bounds {
                x: 0,
                y: 0,
                width: 500,
                height: 450,
            },
        );
        save_bounds(&shared, &map);
        let loaded = load_bounds(&shared.config.bounds_path());
        assert_eq!(loaded.len(), 1);
        assert!(bounds_visible(
            *loaded.get("123456").unwrap(),
            &[(0.0, 0.0, 1366.0, 768.0)]
        ));
        assert!(!bounds_visible(
            Bounds {
                x: 5000,
                y: 5000,
                width: 500,
                height: 450
            },
            &[(0.0, 0.0, 1366.0, 768.0)]
        ));
        let _ = fs::remove_dir_all(&shared.config.data_dir);
    }
}
