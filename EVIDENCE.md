# MiniChat 3.0.0 verification evidence

Last updated: 24 December 2026. Public record without Discord tokens or raw private message content. Local screenshots, logs and test profiles are excluded by `.gitignore` and were removed after verification.

## Release identity

| Artifact | SHA-256 | Size / notes |
| --- | --- | --- |
| `src/MiniChat.js` (source and installed plugin) | `AE3C5EFE146DF17AB6ABB440A3CA6939C7B2549908AE7D8D2C49C261BEECDED5` | 55,488 bytes, version 3.0.0, author RawryJuuju |
| Rust `MiniChatHelper.exe` | `8B6B8E302FB2D492E8C133C079F632176CCD48AFB71190584ECBCDD86CCD6648` | 3,866,624 bytes, version 3.0.0, Rust stable 1.100.1 release build |
| `WebView2Loader.dll` x64 | `86545B66CDB0603BC26B626FB9AD610CB6E71F28D468F5EA66DF23B03DDA96D5` | 160,880 bytes, from pinned `webview2-com-sys 0.39.1` crate |
| Installed app folder | n/a | 4 files including LICENSE and notices, **4,031,650 bytes (3.85 MiB)** |

Final normal helper after cleanup: version 3.0.0, runtime `rust-tauri-webview2`, PID 17644, one process, `windows=[]`, `preferences.json` zoom index 2 (100%). Discord left in the user's regular text channel. The previous Electron app folder (324,712,478 bytes) was replaced.

## Automated verification

- JavaScript/Node: **51/51 passing** (`npm test`, Node 24): 34 plugin, 6 markdown, 11 helper contract tests. `npm run check`: clean for plugin, renderer, markdown, emoji catalog and Tauri bridge.
- Rust: **7/7 unit tests passing** (`cargo test --manifest-path helper/Cargo.toml --locked`).
- Total automated checks: **58 passing**.
- `cargo fmt --manifest-path helper/Cargo.toml -- --check`: clean.
- `cargo clippy --manifest-path helper/Cargo.toml --all-targets --locked -- -D warnings`: clean.
- RustSec: `cargo audit --file helper/Cargo.lock`, cargo-audit 0.23.0, advisory database loaded 1,691 advisories, scanned 423 lockfile dependencies: **0 vulnerabilities, exit 0**. Three `unmaintained` warnings: `zbus_names 4.3.5` (RUSTSEC-2026-0371), `zvariant 5.15.1` (RUSTSEC-2026-0370), `zvariant_derive 5.15.1` (RUSTSEC-2026-0372). `cargo tree --target x86_64-pc-windows-gnu -i zbus_names` and `... -i zvariant` report nothing to print, so these Unix/Linux desktop transitive crates are not in the Windows build graph. They remain recorded as non-Windows lockfile warnings rather than suppressed.
- GitHub Actions workflow updated to run Node checks on Windows (22, 24) plus Rust fmt, clippy with `-D warnings`, unit tests and release build. Final CI result is on the repository Actions page and summarized in the final delivery.

## Live verification of the Rust renderer bridge

For renderer DOM and IPC observation, a debug-profile GNU build ran in an isolated data directory on alternate port 37823 with a test-only WebView2 remote-debugging environment. None of these test flags are part of the normal installed helper. The production release was then verified separately on port 37821 without test flags.

1. Opened a synthetic channel `123456789012345678`. WebView2 loaded `http://tauri.localhost/`; helper log recorded `window opened`, `window shown`, `renderer loaded`. A subsequent watchdog test (plugin polling stopped) closed the window after 20 seconds and the helper remained alive in the tray after a previous exit-on-last-window bug was fixed and retested.
2. The narrow bridge existed as a frozen `window.minichat` with exactly the 21 expected API keys (16 async invokes, 5 event listeners). CSP did not block Tauri IPC. A synthetic state with one message rendered `RawryJuuju`, timestamp, and `Rust helper renderer is working.`; title changed to `MiniChat · Rust test channel`; zoom labels were `Zoom out (100%)` / `Zoom in (100%)`.
3. Typed `Hello from the Rust helper` and clicked send. Renderer showed `Sending...`; Node UTF-8 poller received command `{type:"send",channelId:"123456789012345678",text:"Hello from the Rust helper",replyToMessageId:"",requestId:"wmy1ni8vj_1"}`. Posting `/send-result` with that request ID delivered the event; renderer cleared input and displayed `Sent`.
4. Emoji picker: clicking the smile button queued `{type:"emojis",requestId:"em2"}`. Renderer showed `Loading server emojis...`, 1,914 standard choices and categories. Posting `/emoji-result` with a custom emoji entry produced a `SERVER EMOJIS` section and custom button. Search `fire` narrowed to the expected choices. Selecting `:fire:` produced browser reaction command `{type:"react",emoji:"🔥",messageId:"123456789012345679",requestId:"r8"}`. Quick 😹 produced `{emoji:"😹"}`. Earlier PowerShell logging displayed emoji as `??`; the UTF-8 Node poller proved the actual bridge payload was correct UTF-8.
5. Zoom: at 100%, `innerWidth=439`, `devicePixelRatio=1`. Clicking zoom-in wrote `{"zoomIndex":3}`, status `Display size 110%`, titles `Zoom out (110%)` / `Zoom in (110%)`, and CSS viewport `innerWidth=399`, `devicePixelRatio=1.1`. Clicking zoom-out returned 100%, preferences `zoomIndex=2`, `innerWidth=492` (the visible window had moved or resized earlier during the test session from outside the zoom buttons; source not investigated). Native `GetWindowRect` immediately before and after the 110→100 zoom change was identical (`-2,106,508x437` in that session) and `windows.json` was unchanged by zoom. Zoom never calls a native resize API; it only calls Tauri `set_zoom`.
6. Clicking the renderer close button destroyed the window, queued `{type:"closed",channelId:"123456789012345678"}`, and the helper stayed alive (PID 18384). Reopening then calling plugin `/close` returned `{"closed":true,"ok":true}`; command log line count stayed 8 before and after, confirming plugin-requested close is not misreported as user close. `/open` again focused/opened correctly.
7. Security probes on isolated instance: `/health` without token 403; wrong token 403; correct token with `Host: evil.example` 403; bad channel `../bad` 400; removed `/debug/eval` 404 even while debug binary; JSON body over 4 MiB returned 413 `{"error":"body_too_large","ok":false}`. Unit tests cover constant-time token compare, Host allowlist, queue cap, request/message/emoji/query limits and saved-bounds validation.
8. An accidental watchdog exit exposed a real lifecycle bug: Tauri exits when the last window closes unless prevented. Rust now calls `api.prevent_exit()` in `RunEvent::ExitRequested` when `shutting_down` is false (set only by tray Quit). Retest confirmed only one helper process remains after all pop-outs close. Tray menu Quit was not exercised interactively in final normal mode; the process was restarted for cleanup instead.

## Live verification of installed release and resource measurements

Installed final Rust executable plus WebView2 loader in `%LOCALAPPDATA%\MiniChatHelper\app`, updated the Sunbird plugin to 3.0.0, restarted Discord through Sunbird, and opened a real pop-out through the Discord header button.

- Helper log: window opened at saved bounds with `alwaysOnTop true`, `window shown`, `renderer loaded`, state `messages=0 loading=true`, then state `messages=50 loading=false`. Native `GetWindowText` gave `MiniChat - ⭐┃inner-chat`, `IsWindowVisible=True`, `WS_EX_TOPMOST=True`.
- Normal installed helper without test flags: health `{"app":"minichat-helper","ok":true,"runtime":"rust-tauri-webview2","version":"3.0.0","pid":4260,"windows":[... ]}`. `/debug/eval`, `/debug/bounds`, `/debug/state` all 404; no token 403; bad Host 403.
- Closing via native `WM_CLOSE` logged `window closed by user 1422974312033292389`; helper health returned `windows=[]` and PID stayed alive. All WebView2 children exited. Discord main window stayed in the regular channel.
- Cleanup: stopped helper, removed the 10.39 MB test WebView2 profile under app data, removed the 31.56 MB default test profile from LocalAppData, removed isolated temp files, restarted installed helper normally as PID 17644. Final runtime data 1,111 bytes (helper.log, preferences.json, windows.json). Old Electron runtime caches/profile entries were removed during migration, retaining only saved bounds and zoom preferences.

### Memory samples

`Win32_Process.WorkingSetSize` and `.PrivatePageCount`; Task Manager-style private working set from `Win32_PerfFormattedData_PerfProc_Process.WorkingSetPrivate`. WebView2 children found by recursive parent PID from installed helper. CPU over 15 seconds.

| Build | State | Procs | Working set | Private commit | Task Manager-style private WS | CPU |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Electron 2.5.1 | idle | 3 | 133.0 MB | 64.3 MB | not sampled | 0.10% |
| Electron 2.5.1 | one pop-out | 4 | 339.1 MB | 210.0 MB | 117.7 MB | 1.14% |
| **Rust 3.0.0** | **idle fresh** | **1** | **13.4 MB** | **2.5 MB** | not sampled fresh | 0.00% |
| **Rust 3.0.0** | **one real pop-out** | **7** | **371.0 MB** | **187.1 MB** | **101.0 MB** | 1.77% |
| Rust 3.0.0 | after close, children gone | 1 | 23.9 MB | 5.4 MB | 2.1 MB | not sampled |

Rust one-window per-process values (WS / private commit / Task-Manager private WS MB): Rust main 25.1 / 5.6 / 3.6; WebView2 browser 106.6 / 30.4 / 23.2; GPU 79.4 / 86.6 / 32.3; renderer 81.1 / 42.5 / 30.4; network utility 41.4 / 11.6 / 6.9; storage utility 19.3 / 7.0 / 2.7; crashpad 18.1 / 3.4 / 2.0. Sum: 371.0 / 187.1 / 101.0 MB. One total working-set row rounded from process sums; per-row sums may differ by 0.1 MB.

Interpretation: Rust removes nearly all tray baseline and almost all disk footprint, but WebView2 remains a multi-process Chromium engine. Task Manager one-window memory improved about 14% (117.7 → 101.0 MB) and private commit about 11%; total working set rose 339 → 371 MB due to shared pages. CPU sample was not improved. Disk: 309.7 MiB → 3.85 MiB installed (about 98.8% smaller). These are single-machine samples and not guarantees.

## Residual risk and notes

- No software can be proven vulnerability-free. This audit covers MiniChat's own Rust/JS code, its Tauri capability/CSP setup, removed Electron debug surface, and point-in-time RustSec results. WebView2 is a Microsoft-maintained OS component outside the repository and should stay updated through Windows/Edge.
- Three cargo-audit unmaintained warnings remain in the lockfile for Unix-only transitive crates; none are compiled for the Windows target. Full lockfile still scanned.
- Local release was compiled with Rust stable GNU Windows toolchain plus WinLibs because the host lacked the MSVC C++ workload. GNU ld printed `.rsrc merge failure: multiple non-default manifests`; resulting executable had correct icon/runtime behavior, but standard Windows CI uses stable MSVC and is the reference toolchain. Local GNU warning is recorded for transparency.
- WebView2 profile/cache is stored under `%APPDATA%\MiniChatHelper\WebView2`; one used channel created about 10.9 MB profile/cache. It was removed in final cleanup; it will be recreated when a pop-out next opens.
- Tray Quit was not clicked interactively on final build; unit/lifecycle code sets shutting_down then calls exit, and normal process stop/restart works. `prevent_exit` path was verified by watchdog/zero-window retest.
- File uploads remain blocked by Sunbird's JavaScript API boundary, as documented in README. Rust helper does not change that limitation.
