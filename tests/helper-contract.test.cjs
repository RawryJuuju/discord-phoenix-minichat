"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8");
const plugin = read("src", "MiniChat.js");
const rust = read("helper", "src", "main.rs");
const bridge = read("helper", "app", "tauri-bridge.js");
const renderer = read("helper", "app", "renderer.js");
const html = read("helper", "app", "index.html");
const style = read("helper", "app", "style.css");
const emojiData = read("helper", "app", "discord-emojis.js");
const pkg = JSON.parse(read("package.json"));
const tauri = JSON.parse(read("helper", "tauri.conf.json"));
const capability = JSON.parse(read("helper", "capabilities", "default.json"));
const cargo = read("helper", "Cargo.toml");
const cargoLock = read("helper", "Cargo.lock");

test("plugin and Rust helper share version 3.3.0, author, port and loopback token", () => {
  assert.equal(pkg.version, "3.3.0");
  assert.equal(pkg.author, "RawryJuuju");
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.repository.url, "git+https://github.com/RawryJuuju/discord-phoenix-minichat.git");
  assert.equal(tauri.version, "3.3.0");
  assert.match(cargo, /^name = "minichat-helper"$/m);
  assert.match(cargo, /^version = "3\.3\.0"$/m);
  assert.match(cargo, /^authors = \["RawryJuuju"\]$/m);
  assert.match(plugin, /@version 3\.3\.0/);
  assert.match(plugin, /@author RawryJuuju/);
  assert.match(plugin, /@permissions gateway discord http/);
  assert.match(plugin, /HELPER_BASE = "http:\/\/127\.0\.0\.1:37821"/);
  assert.match(rust, /const HOST: &str = "127\.0\.0\.1";/);
  assert.match(rust, /const DEFAULT_PORT: u16 = 37821;/);
  const pluginToken = plugin.match(/HELPER_TOKEN = "([^"]+)"/)[1];
  const rustToken = rust.match(/const DEFAULT_TOKEN: &str = "([^"]+)"/)[1];
  assert.equal(pluginToken, rustToken);
  assert.ok(pluginToken.length >= 16);
  assert.match(rust, /const VERSION: &str = env!\("CARGO_PKG_VERSION"\);/);
  assert.match(cargoLock, /name = "tauri"\nversion = "2\./);
  assert.match(cargoLock, /name = "tiny_http"/);
  assert.doesNotMatch(cargo, /electron|tauri\s*=\s*\{[^}]*version\s*=\s*"3/);
});

test("Tauri config and capability use least privilege and strict CSP", () => {
  assert.equal(tauri.productName, "MiniChatHelper");
  assert.equal(tauri.identifier, "com.rawryjuuju.minichat.helper");
  assert.equal(tauri.build.frontendDist, "app");
  assert.equal(tauri.app.withGlobalTauri, true);
  assert.deepEqual(tauri.app.windows, []);
  assert.equal(tauri.bundle.active, false);
  const csp = tauri.app.security.csp;
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /object-src 'none'|default-src 'none'/);
  assert.match(csp, /connect-src ipc: http:\/\/ipc\.localhost/);
  assert.doesNotMatch(csp, /unsafe-eval/);
  assert.equal(csp.includes('*'), false);
  assert.equal(capability.identifier, "default");
  assert.deepEqual(capability.windows, ["minichat-*"]);
  assert.deepEqual(capability.permissions.slice().sort(), [
    "core:event:allow-listen",
    "core:event:allow-unlisten",
    "core:window:allow-start-dragging",
  ]);
  const caps = fs.readdirSync(path.join(root, "helper", "capabilities"));
  assert.deepEqual(caps, ["default.json"]);
  assert.doesNotMatch(JSON.stringify(capability), /shell|fs:|http:|process|dialog|core:default/);
});

test("static HTML keeps a locked-down CSP, no inline script, and loads only bundled scripts", () => {
  const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/);
  assert.ok(meta, "missing CSP meta");
  assert.match(meta[1], /default-src 'none'/);
  assert.match(meta[1], /script-src 'self'/);
  assert.match(meta[1], /connect-src ipc: http:\/\/ipc\.localhost/);
  assert.doesNotMatch(meta[1], /unsafe-eval/);
  assert.match(html, /<header class="titlebar" data-tauri-drag-region>/);
  const scripts = [...html.matchAll(/<script([^>]*)>/g)].map((match) => match[1]);
  assert.deepEqual(scripts.map((attrs) => (attrs.match(/src="([^"]+)"/) || [])[1]), [
    "discord-emojis.js",
    "markdown.js",
    "tauri-bridge.js",
    "renderer.js",
  ]);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i);
  assert.doesNotMatch(html, /\son[a-z]+\s*=|nodeIntegration|preload\.js|ipcRenderer|http:\/\/[^"]+\.js/);
  const files = fs.readdirSync(path.join(root, "helper", "app")).sort();
  assert.deepEqual(files, [
    "discord-emojis.js",
    "index.html",
    "markdown.js",
    "renderer.js",
    "style.css",
    "tauri-bridge.js",
  ]);
});

test("Tauri bridge exposes the narrow API and derives channel ownership in Rust", () => {
  const apis = [
    "getState", "send", "refresh", "close", "minimize", "zoomIn", "zoomOut", "getZoom", "jump",
    "react", "edit", "remove", "typing", "autocomplete", "listEmojis", "openExternal",
    "onState", "onSendResult", "onAutocompleteResult", "onEmojiResult", "onZoomChanged",
  ];
  for (const api of apis) assert.ok(bridge.includes(api + ":"), "bridge missing " + api);
  const invoked = [...bridge.matchAll(/invoke\('([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(invoked.sort(), [
    "mini_autocomplete", "mini_close", "mini_delete", "mini_edit", "mini_get_state", "mini_get_zoom",
    "mini_jump", "mini_list_emojis", "mini_minimize", "mini_open_external", "mini_react",
    "mini_refresh", "mini_send", "mini_typing", "mini_zoom_in", "mini_zoom_out",
  ]);
  const events = [...bridge.matchAll(/\bon\('([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(events, ["state", "send-result", "autocomplete-result", "emoji-result", "zoom-changed"]);
  assert.doesNotMatch(bridge, /channelId|channel_id|ipcRenderer|eval\(|fetch\(|XMLHttpRequest/);
  assert.match(bridge, /Object\.defineProperty\(window, 'minichat', \{ value: api, writable: false, configurable: false, enumerable: true \}\);/);
  assert.match(bridge, /Object\.freeze\(api\)/);
  assert.equal((bridge.match(/Object\.freeze\(api\)/g) || []).length, 1);

  const handler = rust.match(/\.invoke_handler\(tauri::generate_handler!\[(.*?)\]\)/s);
  assert.ok(handler, "missing invoke handler");
  const rustCommands = [...handler[1].matchAll(/\b(mini_[a-z_]+)\b/g)].map((match) => match[1]).sort();
  assert.deepEqual(rustCommands, invoked.sort());
  const commandFns = [...rust.matchAll(/#\[tauri::command\]\s+fn\s+(mini_[a-z_]+)/g)].map((match) => match[1]).sort();
  assert.deepEqual(commandFns, invoked.sort());
  assert.ok((rust.match(/owner_for\(&window\)\?/g) || []).length >= invoked.length, "every command must authorize the invoking window");
  for (const section of rust.split("#[tauri::command]").slice(1)) {
    const header = section.slice(0, section.indexOf(") ->") + 1);
    assert.doesNotMatch(header, /channel_id|channelId|window_label|label\s*:/, "renderer must not choose its channel");
  }
  for (const source of [renderer, bridge, html]) {
    assert.doesNotMatch(source, /\brequire\(|\bimport\s+.*from\b|ipcRenderer|nodeIntegration|__TAURI__\.shell|__TAURI__\.fs/);
  }
  assert.doesNotMatch(bridge.slice(0, bridge.indexOf("const api")), /channelId|channel_id/);
});

test("Rust helper hardens localhost bridge, body limits, input validation, and removes debug eval routes", () => {
  for (const route of ["/health", "/windows", "/open", "/state", "/send-result", "/autocomplete-result", "/emoji-result", "/close", "/close-all", "/commands"]) {
    assert.ok(rust.includes(`"${route}"`), "missing bridge route " + route);
  }
  for (const removed of ["/debug/eval", "/debug/screenshot", "/debug/mouse", "/debug/topmost", "/debug/state", "/debug/bounds"]) {
    assert.ok(!rust.includes(removed), "debug route should not exist: " + removed);
  }
  assert.doesNotMatch(rust, /executeJavaScript|webContents\.sendInputEvent|capturePage|MINICHAT_HELPER_DEBUG/);
  assert.match(rust, /const HOST: &str = "127\.0\.0\.1";/);
  assert.match(rust, /const MAX_BODY: usize = 4 \* 1024 \* 1024;/);
  assert.match(rust, /const MAX_QUEUE: usize = 512;/);
  assert.match(rust, /const MAX_TEXT_BYTES: usize = 32 \* 1024;/);
  assert.match(rust, /fn token_matches\(expected: &str, received: &str\) -> bool/);
  assert.match(rust, /expected\.as_bytes\(\)\.ct_eq\(received\.as_bytes\(\)\)/);
  assert.match(rust, /fn host_allowed\(host: Option<&str>, port: u16\) -> bool/);
  assert.match(rust, /"forbidden_host"/);
  assert.match(rust, /fn valid_channel_id\(value: &str\) -> bool/);
  assert.match(rust, /fn valid_snowflake\(value: &str\) -> bool/);
  assert.match(rust, /fn valid_request_id\(value: &str\) -> bool/);
  assert.match(rust, /fn read_body\(request: &mut Request\)/);
  assert.match(rust, /"body_too_large"/);
  assert.match(rust, /body_must_be_object/);
  assert.match(rust, /fn sanitize_query\(query: &str\) -> String/);
  assert.match(rust, /fn enqueue\(data: &mut Data, value: Value\) -> bool/);
  assert.match(rust, /if data\.queue\.len\(\) >= MAX_QUEUE/);
  assert.match(rust, /devtools\(false\)/);
  assert.match(rust, /browser_extensions_enabled\(false\)/);
  assert.match(rust, /zoom_hotkeys_enabled\(false\)/);
  assert.match(rust, /WebviewUrl::App\("index\.html"\.into\(\)\)/);
  assert.match(rust, /\.on_navigation\(\|url\|/);
  assert.match(rust, /url\.host_str\(\) == Some\("tauri\.localhost"\)/);
  assert.match(rust, /\.on_new_window\(\|_, _\| tauri::webview::NewWindowResponse::Deny\)/);
  assert.match(rust, /\.on_download\(\|_, _\| false\)/);
  assert.match(rust, /\.data_directory\(shared\.config\.data_dir\.join\("WebView2"\)\)/);
  assert.match(rust, /\.incognito\(|\.data_directory\(/);
  assert.match(rust, /matches!\(parsed\.scheme\(\), "http" \| "https"\)/);
  assert.match(rust, /ShellExecuteW/);
  // The only child process is the helper's own --serve process, launched by the hidden attach supervisor.
  assert.equal((rust.match(/Command::new\(/g) || []).length, 1);
  assert.match(rust, /Command::new\(&executable\)\s*\.arg\("--serve"\)\s*\.stdin\(Stdio::null\(\)\)\s*\.stdout\(Stdio::null\(\)\)\s*\.stderr\(Stdio::null\(\)\)\s*\.spawn\(\)/);
  assert.doesNotMatch(rust, /cmd\.exe|powershell|pwsh|\/c\b|eval\(|\.execute\(/i);
});

test("helper is iconless and attached to Discord lifecycle rather than the tray", () => {
  assert.doesNotMatch(rust, /TrayIconBuilder|tauri::tray|TrayIconEvent|tray\.png|create_tray|"Quit"/);
  assert.doesNotMatch(cargo, /tray-icon|image-png/);
  assert.equal(fs.existsSync(path.join(root, "helper", "icons", "tray.png")), false);
  assert.match(rust, /const SUPERVISOR_MUTEX: &str = "Local\\\\MiniChatHelperAttachSupervisor";/);
  assert.match(rust, /fn run_attach_supervisor\(\)/);
  assert.match(rust, /const DISCORD_EXIT_GRACE: Duration = Duration::from_secs\(2\);/);
  assert.match(rust, /win32::discord_running\(\)/);
  assert.match(rust, /"Discord\.exe"/);
  assert.match(rust, /"DiscordPTB\.exe"/);
  assert.match(rust, /if missing_since\.elapsed\(\) >= DISCORD_EXIT_GRACE/);
  assert.match(rust, /mark_shutting_down\(&shared\);\s*flush_bounds\(&shared\);\s*log\(&shared, "discord closed, helper stopping"\);\s*app\.exit\(0\);/);
  assert.match(rust, /arg == "--attach"/);
  assert.match(rust, /"discord closed, helper stopping"/);
  assert.match(rust, /CreateToolhelp32Snapshot/);
  assert.match(rust, /CreateMutexW/);
  // Reviews can distinguish the intentional object ownership from arbitrary process execution.
  assert.doesNotMatch(rust, /#\[tauri::command\][\s\S]{0,300}Command::new/);
});

test("reply path remains wired from renderer through Tauri bridge and Rust to message_reference", () => {
  assert.match(renderer, /title: 'Reply'/);
  assert.match(renderer, /ui\.replyTo = \{/);
  assert.match(renderer, /api\.send\(text, requestId, replyToMessageId\)/);
  assert.match(bridge, /send: \(text, requestId, replyToMessageId\) => invoke\('mini_send', \{\s*text,\s*requestId,\s*replyToMessageId: replyToMessageId \|\| '',\s*\}\)/);
  assert.match(rust, /"type": "send",\s*"channelId": channel, "text": text,\s*"replyToMessageId": reply_to_message_id, "requestId": request_id/);
  assert.match(rust, /if !reply_to_message_id\.is_empty\(\) && !valid_snowflake\(&reply_to_message_id\)/);
  assert.match(plugin, /payload\.message_reference = \{ message_id: replyToMessageId, fail_if_not_exists: false \};/);
  assert.match(renderer, /Reply sent/);
  assert.match(renderer, /replying to @/i);
  assert.match(style, /\.message\.has-reply \{ display: grid; grid-template-columns: 40px minmax\(0, 1fr\);/);
  assert.match(style, /\.reply \{ grid-column: 1 \/ -1;/);
});

test("reply-only tint and direct @mention highlight use separate native styles", () => {
  assert.match(plugin, /authorId: ref\.author && typeof ref\.author\.id === "string" \? ref\.author\.id : "",/);
  assert.match(plugin, /function messageMentionsSelf\(message\)/);
  assert.match(plugin, /if \(messageMentionsSelf\(message\)\) out\.mentionsMe = true;/);
  assert.match(renderer, /function isReplyToMe\(message\)/);
  assert.match(renderer, /function isMentioningMe\(message\)/);
  assert.match(renderer, /message\.mentionsMe === true/);
  assert.match(renderer, /message\.replyTo\.authorId === ui\.data\.selfId/);
  assert.match(renderer, /if \(isMentioningMe\(message\)\) cls\.push\('mentions-me'\);\s*else if \(isReplyToMe\(message\)\) cls\.push\('reply-to-me'\);/);
  assert.match(style, /--mentioned-bg: #dedaec;/);
  assert.match(style, /--mentioned-bg: rgba\(240, 178, 50, 0\.09\);/);
  assert.match(style, /--mentioned-hover: #d5d0e6;/);
  assert.match(style, /--mention-highlight-bg: #f5e7b0;/);
  assert.match(style, /--mention-highlight-hover: #f0dc93;/);
  assert.match(style, /--mention-highlight-bg: rgba\(240, 178, 50, 0\.16\);/);
  assert.match(style, /--mention-highlight-accent: #f0b232;/);
  assert.match(style, /\.message\.reply-to-me \{ background: var\(--mentioned-bg\); \}/);
  assert.match(style, /\.message\.reply-to-me:hover, \.message\.reply-to-me:focus-within \{ background: var\(--mentioned-hover\); \}/);
  assert.match(style, /\.message\.mentions-me \{ background: var\(--mention-highlight-bg\); box-shadow: inset 4px 0 0 var\(--mention-highlight-accent\); \}/);
  assert.match(style, /\.message\.mentions-me:hover, \.message\.mentions-me:focus-within \{ background: var\(--mention-highlight-hover\); \}/);
  assert.doesNotMatch(style, /reply-me-bg|reply-me-accent|reply-me-text|reply-mention-bg/);
  assert.doesNotMatch(style, /\.message\.reply-to-me[^{}]*\{[^{}]*box-shadow/);
  assert.doesNotMatch(renderer, /message\.replyTo\.authorName ===|replyTo\.authorName === ui\.data/);
});

test("Discord-native chat styling keeps lavender palette and role colors, removes server tags, and renders reply emoji safely", () => {
  assert.match(style, /--bg: #dcdffb;/);
  assert.match(style, /--bg: #313338;/);
  assert.match(style, /--text: #19191d;/);
  assert.match(style, /--reply-snippet: #19191d;/);
  assert.match(style, /--bg-header: #cbd0f3;/);
  assert.match(style, /\.message \{\s*display: flex; gap: 16px;/);
  assert.match(style, /padding: 2px 52px 2px 16px;/);
  assert.match(style, /\.message:not\(\.grouped\) \{ margin-top: 17px; \}/);
  assert.match(style, /\.author \{\s*font-size: 15px; font-weight: 600;/);
  assert.match(style, /color: var\(--author-color, var\(--author-default\)\);/);
  assert.match(style, /\.msg-content \{ font-size: 15px; line-height: 1\.375;/);
  assert.match(style, /\.message\.has-reply \{ display: grid; grid-template-columns: 40px minmax\(0, 1fr\);/);
  assert.match(style, /\.reply \{\s*grid-column: 1 \/ -1; display: flex;/);
  assert.match(style, /\.reply-hook \{\s*flex: 0 0 26px; width: 26px; height: 23px;/);
  assert.match(style, /border-top: 2px solid var\(--reply-line\); border-right: 2px solid var\(--reply-line\);/);
  assert.match(style, /border-top-right-radius: 10px;/);
  assert.match(style, /\.reply-author \{ font-weight: 500; color: var\(--author-color, var\(--author-default\)\); white-space: nowrap; \}/);
  assert.match(style, /\.reply-snippet \{ color: var\(--reply-snippet\); font-weight: 500;/);
  assert.match(style, /\.reply-snippet \.emoji \{ width: 18px; height: 18px; vertical-align: -4px;/);
  assert.match(style, /--composer-bg: #e9ebff;/);
  assert.match(style, /font-family: var\(--font\);/);
  assert.match(style, /\.theme-light \{[\s\S]*?--bg: #dcdffb;[\s\S]*?--mentioned-bg: #dedaec;/);
  assert.match(style, /\.theme-dark \{[\s\S]*?--bg: #313338;[\s\S]*?--mentioned-bg: rgba\(240, 178, 50, 0\.09\);/);
  assert.match(plugin, /function roleColorMap\(roles\)/);
  assert.match(plugin, /function memberRoleColor\(message, session\)/);
  assert.match(plugin, /async function ensureGuildRoles\(session\)/);
  assert.match(plugin, /FROM guilds WHERE k = '0' \|\| \? LIMIT 1/);
  assert.match(plugin, /async function ensureMemberRoles\(session, messages\)/);
  assert.match(plugin, /FROM members WHERE k LIKE '0' \|\| \? \|\| ':%' AND json_extract\(v,'\$\.user_id'\) IN/);
  assert.match(plugin, /phoenix\.stores\.sql\.apply\(phoenix\.stores, \[sql, guildId\]\.concat\(need\)\)/);
  assert.match(plugin, /await ensureGuildRoles\(session\);/);
  assert.match(plugin, /await ensureMemberRoles\(session, session\.messages\);/);
  assert.match(plugin, /session\.memberRoles\[message\.author\.id\] \|\| \[\]/);
  assert.match(plugin, /if \(color\) reply\.authorColor = color;/);
  assert.match(plugin, /if \(authorColor\) normalizedAuthor\.color = authorColor;/);
  assert.match(renderer, /isHexColor\(replyTo\.authorColor\)/);
  assert.match(renderer, /isHexColor\(message\.author\.color\)/);
  assert.doesNotMatch(renderer, /authorName ===|author\.name.*color|color.*author\.name/);
  // Server tag pills were removed on request; only the role color stays.
  assert.doesNotMatch(style, /guild-tag|--guild-tag/);
  assert.doesNotMatch(renderer, /guildTag|guild-tag|svgIcon\('guild'\)/);
  assert.doesNotMatch(plugin, /primaryGuildTag|guildTag|primary_guild/);
  assert.match(renderer, /if \(snippet\) line\.append\(h\('span', \{ class: 'reply-snippet', html: renderMarkdown\(snippet\) \}\)\);/);
});

test("clicking a reply preview jumps to the original message in the loaded window", () => {
  assert.match(plugin, /messageId: typeof ref\.id === "string" \? ref\.id : \(message\.message_reference/);
  assert.match(plugin, /function truncateReplySnippet\(content, max\)/);
  assert.match(plugin, /var token = \/\^<a\?:\[A-Za-z0-9_~\]\{1,32\}:\\d\{1,24\}>\//);
  assert.match(plugin, /if \(content\) return truncateReplySnippet\(content, 100\);/);
  assert.match(renderer, /function jumpToRepliedMessage\(messageId\)/);
  assert.match(renderer, /h\('button', \{\s*type: 'button',\s*class: 'reply',\s*title: targetId \? 'Jump to replied message' : 'Reply preview',\s*dataset: \{ replyToId: targetId \},\s*onClick: \(\) => jumpToRepliedMessage\(targetId\),/);
  assert.match(renderer, /target\.scrollIntoView\(\{ block: 'center', behavior: reduceMotion \? 'auto' : 'smooth' \}\);/);
  assert.match(renderer, /target\.classList\.add\('reply-jump-target'\);/);
  assert.match(renderer, /showStatus\('Replied message is outside the loaded history\.', 'error', 2800\);/);
  assert.match(style, /\.message\.reply-jump-target \{ animation: reply-target-flash 1\.7s ease-out; \}/);
  assert.match(style, /\.reply:hover \.reply-author \{ text-decoration: underline;/);
});

test("quick reaction, Discord emoji picker, and display zoom remain present in the Rust build", () => {
  assert.match(renderer, /const QUICK_REACTION = '😹'/);
  assert.match(renderer, /function quickReact\(messageId\)/);
  assert.match(renderer, /sendReaction\(messageId, QUICK_REACTION\)/);
  assert.doesNotMatch(renderer, /REACTION_PRESETS|toggleReactionPicker|chooseReaction|reactionPickerFor/);
  assert.doesNotMatch(html, /reaction-picker/);
  assert.doesNotMatch(style, /\.reaction-picker/);
  assert.match(html, /id="emoji-picker"/);
  assert.match(html, /id="emoji-search"/);
  assert.match(html, /src="discord-emojis\.js"/);
  assert.match(renderer, /title: 'Choose a Discord emoji'/);
  assert.match(renderer, /function openEmojiPicker\(messageId\)/);
  assert.match(renderer, /function renderEmojiPicker\(\)/);
  assert.match(renderer, /function chooseEmojiReaction\(entry\)/);
  assert.match(renderer, /api\.listEmojis\(requestId\)/);
  assert.match(renderer, /api\.onEmojiResult\(onEmojiResult\)/);
  assert.match(bridge, /listEmojis: \(requestId\) => invoke\('mini_list_emojis', \{ requestId \}\)/);
  assert.match(rust, /"type": "emojis", "channelId": channel, "requestId": request_id/);
  assert.match(rust, /"emoji-result"/);
  assert.match(renderer, /window\.MiniEmojiData/);
  assert.match(renderer, /Server emojis/);
  assert.match(renderer, /No emojis match/);
  assert.match(renderer, /title: ':' \+ entry\.name \+ ':', 'aria-label': ':' \+ entry\.name \+ ':'.*\r?\n\s+text: entry\.char,/);

  assert.match(html, /id="zoom-out-btn"/);
  assert.match(html, /id="zoom-in-btn"/);
  for (const name of ["zoomIn", "zoomOut", "getZoom", "onZoomChanged"]) assert.ok(bridge.includes(name + ":"));
  assert.match(rust, /const ZOOM_STEPS: \[f64; 6\] = \[0\.8, 0\.9, 1\.0, 1\.1, 1\.25, 1\.5\];/);
  assert.match(rust, /fn change_zoom\(app: &AppHandle, shared: &Inner, delta: isize\) -> ZoomInfo/);
  assert.match(rust, /window\.set_zoom\(factor\)/);
  assert.match(rust, /"zoom-changed"/);
  assert.match(renderer, /function applyZoomInfo\(info, announce\)/);
  assert.match(renderer, /els\.zoomOut\.disabled = atMin/);
  assert.match(style, /\.icon-btn:disabled \{ opacity: 0\.32; cursor: default; \}/);
});

test("bundled standard emoji catalog is large, licensed, and compact", () => {
  assert.match(emojiData, /iamcal\/emoji-data/);
  assert.match(emojiData, /"c":"😹","n":"joy_cat"/);
  assert.ok((emojiData.match(/"n":/g) || []).length > 1500);
  assert.equal((emojiData.match(/"n":/g) || []).length, 1914);
  assert.equal(emojiData.includes('"a":[]'), false, "empty alias arrays should stay removed");
  const notices = read("THIRD_PARTY_NOTICES.md");
  assert.match(notices, /Copyright \(c\) 2013 Cal Henderson/);
  assert.match(notices, /Tauri/);
  assert.doesNotMatch(notices, /Electron Packager/);
});

test("all active interface copy and project documentation are English", () => {
  for (const text of [html, renderer, rust, plugin, bridge]) {
    assert.doesNotMatch(text, /Memuat|Membalas|Menyimpan|Menghapus|Mengirim|Pesan terbaru|Tutup pop-out|Perkecil tampilan|Perbesar tampilan|Jumlah pesan|Selalu di atas|Gagal mengirim|Pesan terlalu panjang/);
  }
  for (const text of ["Loading channel...", "Open in Discord and close pop-out", "Reload messages", "Zoom out", "Zoom in", "Minimize window", "Close pop-out", "Cancel reply", "Write a message", "Send message (Enter)"]) {
    assert.ok(html.includes(text), "missing English HTML label: " + text);
  }
  for (const text of ["Today", "Yesterday", "Reply sent", "Message edited", "Message deleted", "Reaction sent", "Display size ", "Could not connect to MiniChat Helper."]) {
    assert.ok(renderer.includes(text), "missing English renderer label: " + text);
  }
  for (const text of ["Message count", "Always on top", "MiniChat window theme", "Failed to load:", "Message is too long."]) {
    assert.ok(plugin.includes(text), "missing English plugin copy: " + text);
  }
  assert.ok(rust.includes("discord closed, helper stopping"));
  assert.ok(rust.includes("helper child started pid="));
  assert.match(renderer, /DateTimeFormat\('en-US'/);
  for (const name of ["README.md", "EVIDENCE.md", "SECURITY.md", "THIRD_PARTY_NOTICES.md"]) {
    assert.doesNotMatch(read(name), /\b(?:yang|dan|untuk|dengan|tidak|belum|sudah|adalah|dari|pada|dalam|untuk)\b/i, name + " has Indonesian text");
  }
  assert.equal(/[—]/.test(read("README.md") + read("EVIDENCE.md") + read("SECURITY.md") + read("THIRD_PARTY_NOTICES.md")), false);
});

test("renderer uses only the escaping markdown renderer or fixed SVG markup as HTML sinks", () => {
  const markdown = read("helper", "app", "markdown.js");
  assert.match(markdown, /escapeHtml/);
  assert.match(markdown, /function sanitizeUrl|escapeHtml/);
  const htmlKeys = [...renderer.matchAll(/\bhtml:\s*([^}]+)\}/g)].map((match) => match[1].trim());
  assert.deepEqual(htmlKeys, ["renderMarkdown(embed.description)", "renderMarkdown(snippet)", "renderMarkdown(message.content)"]);
  assert.match(renderer, /else if \(key === 'html'\) node\.innerHTML = value;/);
  assert.match(renderer, /span\.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' \+ \(icons\[kind\] \|\| icons\.file\) \+ '<\/svg>';/);
  assert.doesNotMatch(renderer, /insertAdjacentHTML|outerHTML\s*=|document\.write|eval\(|new Function/);
  assert.match(renderer, /referrerPolicy = 'no-referrer'/);
  assert.match(markdown, /rel="noopener noreferrer"/);
});

test("Rust unit tests cover boundary validation and persistence", () => {
  const testCount = (rust.match(/#\[test\]/g) || []).length;
  assert.ok(testCount >= 7, "expected at least 7 Rust unit tests");
  for (const name of ["channel_ids_and_window_labels_are_strict", "token_check_is_exact", "zoom_steps_clamp_and_persist", "request_ids_message_ids_and_query_are_bounded", "json_body_validation_is_strict", "host_and_queue_limits_are_enforced", "saved_bounds_are_validated_and_clamped"]) {
    assert.ok(rust.includes("fn " + name), "missing Rust unit test " + name);
  }
});
