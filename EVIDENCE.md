# MiniChat 3.1.0 verification evidence

Last updated: 25 December 2026. Public record without Discord tokens or raw private message content. Local screenshots, logs and test profiles are excluded by `.gitignore` and were removed after verification.

## Release identity

| Artifact | SHA-256 | Size / notes |
| --- | --- | --- |
| `src/MiniChat.js` (source and installed plugin) | `B6CCF3AAECCC26475C0ABA9674968B00CECBBD67D88AFB1634BC09BDADA9A2EA` | 55,574 bytes, version 3.1.0, author RawryJuuju |
| Rust `MiniChatHelper.exe` final | `6C3603F0A782FD151B16468D9ECE6C0A770C764DF7431131F42BBC58CC220466` | 3,662,336 bytes, version 3.1.0, optimized Rust 1.100.1 build |
| `WebView2Loader.dll` x64 | `86545B66CDB0603BC26B626FB9AD610CB6E71F28D468F5EA66DF23B03DDA96D5` | 160,880 bytes, from pinned `webview2-com-sys 0.39.1` crate |
| Installed app folder | n/a | 4 files including LICENSE and notices, **3,827,362 bytes (3.65 MiB)** |
| Cargo lockfile | n/a | 417 packages after removing Tauri `tray-icon` and `image-png` features |

Final normal helper: version 3.1.0, runtime `rust-tauri-webview2`, hidden attach supervisor PID 2904, server child PID 18136, `windows=[]`, preferences zoom index 2 (100%). Discord was left at the channel the user navigated to. Final runtime data under `%APPDATA%\MiniChatHelper` was 10,222 bytes after clearing WebView2 cache. The previous Electron install was 324,712,478 bytes; the earlier Rust 3.0.0 install was 4,031,650 bytes.

## Automated verification

- JavaScript/Node: **53/53 passing** (`npm test`, Node 24): 34 plugin, 6 markdown, 13 helper contract tests. `npm run check`: clean for plugin, renderer, markdown, emoji catalog and Tauri bridge.
- Rust: **7/7 unit tests passing** (`cargo test --manifest-path helper/Cargo.toml --locked`) on the lifecycle implementation. Total: **60 automated checks**.
- `cargo fmt --manifest-path helper/Cargo.toml -- --check`: clean.
- `cargo clippy --manifest-path helper/Cargo.toml --all-targets --locked -- -D warnings`: clean after final polling change.
- RustSec: `cargo audit --file helper/Cargo.lock`, cargo-audit 0.23.0: **0 vulnerabilities, exit 0**, scanned 417 dependencies. Three `unmaintained` warnings remain from the previous audit: `zbus_names 4.3.5` (RUSTSEC-2026-0371), `zvariant 5.15.1` (RUSTSEC-2026-0370), `zvariant_derive 5.15.1` (RUSTSEC-2026-0372). `cargo tree --target x86_64-pc-windows-gnu -i` reports nothing for them: they are Unix/Linux desktop transitive dependencies not in the Windows build graph.
- New contract coverage: helper has no `TrayIconBuilder`, `tauri::tray`, `TrayIconEvent`, `tray.png`, `create_tray`, tray Cargo features or Quit menu; `helper/icons/tray.png` deleted. Exactly one `Command::new(&executable).arg("--serve")` call exists, with stdin/stdout/stderr null and outside every Tauri command; no cmd/PowerShell/shell/eval usage. Constants, mutex, process-name list, missing-Discord exit path and attach mode are asserted. Reply tests assert `replyTo.authorId` plumbing, `isReplyToMe` compares IDs with `selfId`, `.reply-to-me` is added only for matching replies, and both themes define amber variables.
- GitHub Actions CI result for the 3.1.0 commit is recorded on the repository Actions page and in the final delivery message.

## Live verification: iconless Discord-attached lifecycle

1. Sunbird config `%LOCALAPPDATA%\Discord\phoenix\sunbird\launcher.conf` changed from `tray_icon=true` to `tray_icon=false`; `auto_start=true` was already set and HKCU Run already had `Sunbird=C:\Users\sabak\AppData\Local\Sunbird\sunbird.exe`. Public Sunbird source (`sunbird-tools/sunbird`, `crates/ui-desktop/src/windows.rs`, `crates/runtime-desktop/src/lib.rs` and `config.rs`) confirms `show_icon` comes from `config::load().tray_icon`; when false, `sync_icon` calls `Shell_NotifyIconW(NIM_DELETE)` and never `NIM_ADD`. The hidden `SunbirdTrayWindow` message window still exists by design, so its presence alone is not an icon. No Sunbird binary was patched.
2. Retargeted Discord Start Menu shortcuts and pinned taskbar shortcut to `%LOCALAPPDATA%\Sunbird\sunbird.exe` with empty arguments, working directory `%LOCALAPPDATA%\Sunbird`, and `%LOCALAPPDATA%\Discord\app.ico,0` as the displayed icon. Updated both MiniChat Helper shortcuts (Startup and Start Menu) to pass `--attach`. Original `.lnk` files were backed up in `%TEMP%` during the change.
3. Installed 3.1.0 executable and plugin, stopped the 3.0.0 helper, and started `MiniChatHelper.exe --attach` hidden. It started server child `--serve`; health returned version 3.1.0. A second `--attach` invocation exited immediately (named mutex); process count stayed at two. Win32 `EnumWindows` found zero `tray_icon_app`, `Sunbird`, or MiniChat-titled windows owned by either new helper process. The previous helper had owned a `tray_icon_app` window.
4. Closed Discord with `Stop-Process -Force`. Within 6 seconds: helper log showed `discord closed, helper stopping`, `helper stopping`, `attach: helper child exited`; the server port was unreachable; all WebView2 children were gone; only the hidden supervisor (about 8.4 MB working set) remained.
5. Started Discord through the **retargeted pinned taskbar shortcut**. Sunbird launched Discord (new PID, Phoenix build 2.0.102170), and the supervisor detected it and started a new helper child automatically. Log showed `attach: helper child started` and `helper started version=3.1.0 port=37821`; health returned version 3.1.0. Same result was repeated after installing the final polling-optimized binary: Discord closed at 00:33:47, helper exited, reopened via pinned shortcut, supervisor PID 5908 started child PID 7340.
6. Verified plugin 3.1.0 loads after restart by finding the injected Discord header button `MiniChat` through CUA and invoking it. Health then returned `windows:["1578418467135029278"]`; helper log showed `window opened`, `state messages=0 loading=true`, `window shown`, `renderer loaded`, `state messages=50 loading=false`. Closed via native `WM_CLOSE`; log showed `window closed by user`, health returned `windows=[]`, WebView2 children exited, server stayed alive. Final binary repeated this handshake successfully (supervisor 5908, child 7340, then closed). Test pop-outs were closed; Discord was not sent any message.
7. Removed five stale `HKCU\Control Panel\NotifyIconSettings` records for the old Electron path, old isolated test helper, old installed helper tooltip/path entries and the old Sunbird tooltip. This registry cleanup does not replace the actual icon removal: the new helper creates no tray window at all, and Sunbird source confirms `NIM_DELETE` with `tray_icon=false`.

## Live verification: reply-to-you highlight

An isolated release 3.1.0 instance ran on alternate port 37823 with a temporary data directory and a test-only WebView2 remote-debugging environment. Normal installed helper used no test flags. Synthetic state `selfId=100000000000000001` contained two rows from another author: one replying to that self ID with snippet `my original message`, one replying to a different author ID. No real private message was displayed or published.

- DOM: two `.message` rows. First class `message has-reply reply-to-me`; second class `message has-reply` only. `document.querySelectorAll('.message.reply-to-me').length === 1`.
- Light theme computed styles: highlighted row `background-color: rgba(240, 178, 50, 0.18)`, `box-shadow: rgb(217, 154, 18) 3px 0px 0px 0px inset`; reply author `@RawryJuuju` color `rgb(107, 71, 0)`, amber chip background `rgba(240, 178, 50, 0.27)`. Ordinary reply row background `rgba(0, 0, 0, 0)`, no shadow, author `@Alice` blurred-purple `rgb(61, 75, 196)`.
- Dark theme computed styles: highlighted row background `rgba(240, 178, 50, 0.11)`, amber rail `rgb(240, 178, 50) 3px 0px 0px 0px inset`, reply author color `rgb(255, 223, 158)`; ordinary adjacent reply row background `rgba(0, 0, 0, 0)`.
- Captured local screenshots in both themes showed a warm amber tinted reply row with a left amber rail and amber `@RawryJuuju` chip; the adjacent `@Alice` reply stayed normal. Screenshots were removed with the temporary directory. Plugin test fixtures assert `authorId` is included on reply previews for both referenced and local cached messages.

## Resource measurements for 3.1.0

Memory from `Win32_Process` working set and private bytes; Task Manager-style private WS from `Win32_PerfFormattedData_PerfProc_Process.WorkingSetPrivate`; CPU from kernel+user time over 15 seconds, reported as percent of one core.

| State | Processes | Working set | Private commit | Task Manager private WS | CPU, one core |
| --- | ---: | ---: | ---: | ---: | ---: |
| Idle, clean profile, first 3.1.0 polling (600 ms / 250 ms) | 2 | 20.1 MB | 3.8 MB | 2.7 MB | 4.03% |
| **Idle, final polling (1500 ms)** | **2** | **19.9 MB** | **3.8 MB** | **2.7 MB** | **0.83%** |
| One real pop-out, active channel and voice/media load, pre-final polling cadence only | 8 | 381.2 MB | 217.9 MB | 85.8 MB | 15.32% |

Final idle breakdown: supervisor PID 5908 8.4 MB WS / 1.5 MB private / 0.417% one core; server PID 2796 11.5 MB / 2.3 MB / 0.417%. After the last verification restart the two final processes were supervisor PID 2904 (8.47 MB WS / 1.56 MB private) and server PID 18136 (11.78 / 2.41). After closing a real pop-out and before final cache cleanup, server memory was 25.1 MB WS / 5.6 MB private with zero WebView2 children; supervisor was 7.5 / 1.4 MB.

One-pop-out sample per process (WS / private commit MB): attach supervisor 7.6 / 1.4; Rust server 23.4 / 5.7; WebView2 browser 117.8 / 35.6; GPU 70.2 / 105.5; renderer 88.0 / 47.5; network utility 39.5 / 11.8; storage utility 17.6 / 7.0; crashpad 17.1 / 3.4. Task Manager private WS: supervisor 0.1, server 2.0, browser 20.0, GPU 25.8, renderer 30.9, network 4.8, storage 0.7, crashpad 1.5 = 85.8 MB total. The one-window sample was taken while Discord was actively playing audio and loading a live channel, so CPU 15.32% is not comparable to quiet samples and memory varies with what loaded. WebView2 remains the dominant multi-process cost.

Disk and runtime: final installed folder 3.65 MiB vs Electron 309.7 MiB and Rust 3.0.0 3.85 MiB. Final executable 3,662,336 bytes vs 3,866,624 in 3.0.0. After cache cleanup runtime files totaled 10,222 bytes. Real pop-out runs created 10.8 to 36.6 MB of WebView2 profile/cache; the final 10.8 MB cache was removed before leaving supervisor 2904 and server 18136 running.

CPU optimization: first 3.1.0 build called the process-name snapshot in watcher every 600 ms and server every 250 ms, costing about 4% of one core idle. Final changed both to about 1500 ms (`SUPERVISOR_POLL=1500 ms`; server checks on every sixth 250 ms tick). Measured idle CPU fell to 0.83% of one core. It is not zero because both hidden processes watch for Discord lifecycle changes. Lifecycle closure/reopen and real pop-out handshake were retested on the final binary.

## Residual risk and notes

- No software is proven vulnerability-free. This audit covers MiniChat's Rust/JS code, Tauri capability/CSP setup, removed debug routes, reply-highlight spoof resistance and point-in-time RustSec results. WebView2 and Sunbird/Discord Phoenix remain third-party components outside this repository.
- Three cargo-audit unmaintained warnings remain in the lockfile for Unix-only transitive crates; none are compiled for the Windows target. Lockfile still scanned.
- Local release was compiled with Rust stable GNU Windows toolchain plus WinLibs because the host lacked the MSVC C++ workload. GNU ld printed `.rsrc merge failure: multiple non-default manifests`; the resulting executable showed correct icon, WebView2 window, topmost state and lifecycle behavior. GitHub CI builds the same commit with standard Windows MSVC.
- The hidden attach supervisor remains running after Discord closes (about 8 MB working set) to catch the next launch. This is intentional, invisible and has no tray icon. If a user launches raw Discord.exe directly rather than the retargeted shortcut, Sunbird injection and MiniChat do not attach automatically.
- Sunbird `tray_icon=false` removes the notification icon but still creates its hidden `SunbirdTrayWindow`; disabling the tray also removes its right-click DevTools menu. Ctrl+Shift+X and User Settings remain.
- The installed Sunbird launcher/config and Discord shortcuts are user-machine changes outside git. Backups of changed shortcuts and notification-icon registry values were kept only under `%TEMP%`.
- The reply highlight is visual only. It does not alter read state, notifications or Discord's own display settings.
