# MiniChat for Discord Phoenix

MiniChat gives Discord Phoenix more than one chat surface at a time. Click **MiniChat** in a channel or DM header and the conversation pops out into its own compact, always-on-top window. Keep several channels open, reply, react with Discord emojis, and zoom the display without resizing the native window.

Built for **Discord Phoenix (Rust)** through **Sunbird**. As of **3.0.0**, the helper is a lightweight **Rust + Tauri 2** executable rendering through the system **Microsoft Edge WebView2**. Electron and Node.js are no longer part of the runtime.

**Version 3.0.0** | **58 automated checks passing** | **MIT License** | **Author: RawryJuuju**

## Features

- **Always-on-top pop-outs.** One independent window per channel or DM, with multiple windows supported at once.
- **The same chat features as 2.5.1.** Send and edit messages inline, delete with confirmation, reply with Discord `message_reference`, see reply previews above the heading, mention autocomplete, typing indicators, markdown, attachments and embeds.
- **Discord emoji reactions.**
  - Quick one-click 😹 reaction on the hover toolbar.
  - Smile button opens a searchable **Discord emoji picker** with **1,914 standard Unicode emojis** bundled in a compact local catalog.
  - Loads the current server's cached custom emojis from Phoenix, including static and animated CDN images.
  - Recently used emojis appear first in the same window session; reaction chips remain clickable.
- **Display zoom, not window resize.** Title bar magnifier-minus and magnifier-plus scale only the WebView contents. Levels: 80%, 90%, 100%, 110%, 125%, 150%. The choice is persisted in preferences.
- **Light and Dark theme, configurable history count, always-on-top toggle** through Sunbird plugin settings.
- **Rust-owned window and data plumbing.** Loopback bridge, renderer commands, window bounds, zoom, tray icon and quit action all live in one native executable.
- **English interface and documentation.**

The interface was live-verified in 2.5.0 and preserved for 3.0.0. The 3.0.0 Rust build was verified with a synthetic state and the real Discord channel header, including rendered messages, send-result events, emoji picker results, quick reactions, standard 🔥 selection, custom emoji rendering, display zoom, user close and plugin close.

## Architecture

```text
Discord Phoenix (Rust host) + Sunbird plugin loader
  src/MiniChat.js  (JavaScript plugin, required by Sunbird's plugin API)
    - MiniChat header button for the current channel
    - reads Discord messages using Sunbird's gateway + HTTP API
    - pushes local bridge commands for send, reply, react, edit, delete, emoji lists
          |
          | HTTP on 127.0.0.1:37821 only, X-MiniChat-Token header
          v
  MiniChatHelper.exe  (Rust 3.0.0, Tauri 2 + WebView2)
    - loopback bridge with strict Host/token checks, body limit and route allowlist
    - one native WebView2 window per channel, frameless + always on top
    - tray icon, Quit, zoom, saved bounds, single-instance lock
    - minimal capability set: event listen/unlisten + title bar dragging
          |
          | Tauri commands (window label gives the channel identity) / events
          v
  helper/app/  bundled local HTML + CSS + JavaScript UI
    - renderer.js, markdown.js, discord-emojis.js, style.css
    - tauri-bridge.js exposes only the narrow frozen window.minichat API
```

Key points:

- The plugin stays JavaScript because Sunbird's installed plugin API is JavaScript. Replacing the helper with Rust does not change that boundary.
- The Rust helper is a single native process at rest. WebView2 processes start only when a pop-out opens and exit after the last one closes; the tray helper stays alive.
- The helper contains **no Node.js, no Electron, no Chromium binary, no npm runtime dependencies**.
- The Rust HTTP bridge never calls Discord. Only the plugin talks to Discord. The helper reads no Discord tokens.

## Requirements

- Windows 10 or 11, x64.
- Microsoft Edge WebView2 Evergreen Runtime. Verified with WebView2 `159.0.4402.78`, already installed on the test machine. Tauri uses the shared system runtime, not a bundled browser.
- Discord Phoenix through Sunbird. Verified with Sunbird 0.8.7 prerelease.
- Node.js 22 or newer only to run JavaScript tests. There are no npm runtime packages.
- Rust stable and a Windows C compiler to build the helper. Local build verified with `rustc 1.100.1`; CI builds with stable Rust on Windows.

## Install from source

### 1. Install the plugin

```powershell
$plugins = Join-Path $env:LOCALAPPDATA 'Discord\phoenix\sunbird\plugins'
New-Item -ItemType Directory -Force -Path $plugins | Out-Null
Copy-Item .\src\MiniChat.js (Join-Path $plugins 'MiniChat.js') -Force
```

Adjust the path if your Sunbird install stores plugins elsewhere. Launch Discord through Sunbird, not through Discord.exe directly.

### 2. Build the Rust helper

```powershell
Set-Location .\helper
cargo build --release --locked
```

Output: `helper\target\release\minichat-helper.exe`. If your compiler emits the file directly, rename or copy it to `MiniChatHelper.exe` when installing. On Windows GNU toolchains the binary links dynamically to Microsoft's WebView2 loader, so copy the x64 `WebView2Loader.dll` shipped in the pinned `webview2-com-sys` crate beside it. The reference install uses four files totaling about 3.85 MiB.

### 3. Install and start the helper

Close any older Electron MiniChatHelper first, then replace the old app folder (the previous Electron build was about 310 MiB; the Rust install is about 3.85 MiB):

```powershell
$appDir = Join-Path $env:LOCALAPPDATA 'MiniChatHelper\app'
New-Item -ItemType Directory -Force -Path $appDir | Out-Null
Copy-Item .\helper\target\release\minichat-helper.exe (Join-Path $appDir 'MiniChatHelper.exe') -Force
Copy-Item .\LICENSE, .\THIRD_PARTY_NOTICES.md $appDir -Force

# WebView2 loader for a GNU-built executable:
$loader = Get-ChildItem "$env:USERPROFILE\.cargo\registry\src" -Recurse -Filter 'WebView2Loader.dll' |
  Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -First 1
Copy-Item $loader.FullName (Join-Path $appDir 'WebView2Loader.dll') -Force

Start-Process (Join-Path $appDir 'MiniChatHelper.exe')
```

Start Menu and Startup shortcuts named **MiniChat Helper** continue to work because the installed executable path is unchanged. To start automatically with Windows, create a shortcut to `MiniChatHelper.exe` in `shell:startup`. The helper has a tray menu with **Quit**. Closing the last pop-out leaves the helper running in the tray.

### 4. Open a pop-out

Open a Discord channel or DM through Sunbird, then click **MiniChat** in its header. Clicking it again while the pop-out exists focuses the existing window.

## Using the pop-out

Title bar from left to right:

1. **Open in Discord and close pop-out**
2. **Reload messages**
3. **Zoom out**
4. **Zoom in**
5. **Minimize window**
6. **Close pop-out**

Hover a message for **Reply**, quick 😹, **Choose a Discord emoji**, **Edit message** and **Delete message** where allowed. In the picker, search names like `fire`, `joy_cat` or a server emoji name. Escape, the close button or clicking outside dismisses it. Zoom tooltips show the active percentage and the bottom status briefly announces `Display size 110%`-style changes; the six supported steps are 80, 90, 100, 110, 125 and 150 percent.

Window drag uses Tauri's `data-tauri-drag-region` on the title bar. The renderer never resizes or repositions the window itself.

## Resource usage, measured on Windows x64

Final installed Rust helper **3.0.0**, Electron **2.5.1** for comparison. Both samples used the same regular text channel with a 50-message window, after settling, CPU over 15 seconds. Memory numbers are approximate and vary with GPU drivers, updates and chat activity.

| Helper | State | Processes | Working set | Private commit | Task Manager-style memory | CPU |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Electron 2.5.1 | idle, no pop-outs | 3 | 133.0 MB | 64.3 MB | not sampled | 0.10% |
| Electron 2.5.1 | one pop-out | 4 | 339.1 MB | 210.0 MB | 117.7 MB | 1.14% |
| **Rust 3.0.0** | **idle, no pop-outs** | **1** | **13.4 MB** | **2.5 MB** | about **2 MB** after closing | 0.00% |
| **Rust 3.0.0** | **one pop-out** | **7 including WebView2** | **371.0 MB** | **187.1 MB** | **101.0 MB** | 1.77% |

Rust one-window breakdown:

| Process (owned by helper) | Working set | Private commit | Task Manager-style private WS |
| --- | ---: | ---: | ---: |
| Rust main `MiniChatHelper.exe` | 25.1 MB (13.4 idle) | 5.6 MB (2.5 idle) | 3.6 MB (2.1 after close) |
| WebView2 browser process | 106.6 MB | 30.4 MB | 23.2 MB |
| WebView2 GPU process | 79.4 MB | 86.6 MB | 32.3 MB |
| WebView2 renderer | 81.1 MB | 42.5 MB | 30.4 MB |
| WebView2 network utility | 41.4 MB | 11.6 MB | 6.9 MB |
| WebView2 storage utility | 19.3 MB | 7.0 MB | 2.7 MB |
| WebView2 crashpad handler | 18.1 MB | 3.4 MB | 2.0 MB |
| **Total** | **371.0 MB** | **187.1 MB** | **101.0 MB** |

What changed:

- **Tray idle cost:** from 3 processes and 133 MB working set to **1 process and 13.4 MB**, about 90% less working set and 96% less private commit. After a window closes, WebView2 children exit; the helper retained 23.9 MB working set (Task Manager private WS about 2.1 MB) in the observed sample until the OS trims it.
- **One open pop-out:** Task Manager-style memory dropped from **117.7 MB to 101.0 MB**, roughly 14% less; private commit dropped from 210.0 MB to 187.1 MB. Total working set is **higher** (371 vs 339 MB) because WebView2 spreads shared pages across more processes. CPU in the idle sample was slightly higher and varies by run. WebView2 is still a multi-process Chromium engine, so one open window is not tiny just because the helper is Rust.
- **Disk:** installed helper **3.85 MiB** (4,031,650 bytes including license notices and loader) versus **309.7 MiB** for Electron 2.5.1, about **98.8% smaller**. Native executable 3,866,624 bytes; WebView2 loader 160,880 bytes. No bundled Chromium, locale packs or Node runtime.
- **Runtime data:** fresh start used about **1.1 KB** under `%APPDATA%\MiniChatHelper` (log and settings). One open channel generated about **10.9 MB** of WebView2 profile/cache under that folder; this is not part of the installed footprint and can be cleared when the helper is stopped.
- **Biggest gain:** tray idle RAM and disk size. Per-window RAM improved moderately; a pure native non-WebView GUI would be needed for a dramatic further per-window reduction, at the cost of rebuilding the entire HTML renderer.

Measurements used `Win32_Process` for working set and private commit, and `Win32_PerfFormattedData_PerfProc_Process.WorkingSetPrivate` for Task Manager-style memory. WebView2 children were found by recursively following process parents from the installed Rust executable.

## Security and dependency checks

The Rust helper is hardened for version 3.0.0:

- No Node.js, Electron or npm runtime dependencies. No bundled browser engine. This removes the Electron preload/sandbox surface entirely.
- Loopback bridge binds `127.0.0.1` only. Constant-time token check. Host allowlist (`127.0.0.1:<port>` or `localhost:<port>`) blocks DNS rebinding. No CORS headers.
- Route allowlist only. The old Electron `/debug/eval`, `/debug/screenshot`, `/debug/mouse`, `/debug/topmost`, `/debug/state` and `/debug/bounds` routes are **removed**. There is no JavaScript eval or screenshot bridge.
- JSON object bodies limited to 4 MiB; renderer command queue capped at 512; text, request ID, message ID, emoji and autocomplete query lengths validated in Rust.
- Every renderer command derives its channel from Tauri's window label. The renderer cannot pass a channel ID or act on another pop-out.
- Tauri capability grants only `core:event:allow-listen`, `core:event:allow-unlisten` and `core:window:allow-start-dragging` to `minichat-*` windows. No shell, filesystem, HTTP, dialog or process permissions.
- CSP: `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src https: http: data:; media-src https: http:; connect-src ipc: http://ipc.localhost; font-src 'self'`. No `unsafe-eval`, no wildcard script, no remote script. Tauri devtools, extensions and zoom hotkeys are off.
- Navigation is restricted to bundled `http://tauri.localhost`; new windows and downloads are denied. External HTTP(S) links open with `ShellExecuteW` only after URL validation.
- Markdown output escapes first; message/embed HTML receives only sanitized renderer output; links carry `rel="noopener noreferrer"` and clicks are intercepted.
- WebView2 profile is stored under `%APPDATA%\MiniChatHelper\WebView2` for predictable cleanup.

Supply-chain results for the final 3.0.0 source:

- `cargo fmt --manifest-path helper/Cargo.toml -- --check`: clean.
- `cargo clippy --manifest-path helper/Cargo.toml --all-targets --locked -- -D warnings`: clean.
- `cargo audit --file helper/Cargo.lock`: **0 vulnerabilities**. Three `unmaintained` warnings were reported for `zbus_names 4.3.5`, `zvariant 5.15.1` and `zvariant_derive 5.15.1` (RustSec 2026-0370/0371/0372). `cargo tree --target x86_64-pc-windows-gnu -i <crate>` says these crates are not in the Windows dependency graph; they come through Unix/Linux desktop dependencies in Tauri's lockfile. No Windows build or runtime code uses them. The 423-package lockfile, including these non-Windows transitive entries, is still scanned by cargo-audit.
- No Windows-targeted vulnerability advisory was reported. This is a point-in-time audit, not a guarantee of zero future vulnerabilities. Keep WebView2 and Rust dependencies updated.

Details and reporting guidance: [SECURITY.md](SECURITY.md). Third-party licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Tests

From the repository root, with Node.js installed for the contract tests:

```powershell
npm run check
npm test
```

- JavaScript/Node checks: **51 passing**.
  - 34 plugin tests: manifest, settings, open/multiple windows, send, reply validation and reference payload, invalid input, helper unavailable/recovery, retry, typing, mention autocomplete, reactions, custom emoji lists, edit, delete, jump, refresh, trickle updates.
  - 6 markdown/HTML sanitization tests, including link hardening.
  - 11 helper contract tests: version/author, Tauri/CSP/capability least privilege, bundled-only scripts, frozen narrow bridge, Rust command authorization, removed debug routes, body/queue bounds, reply wiring, emoji picker/zoom preservation, compact catalog, English copy, safe HTML sinks and Rust unit-test coverage.
- Rust checks, from `helper/` or with `--manifest-path helper/Cargo.toml`:
  ```powershell
  cargo fmt -- --check
  cargo clippy --all-targets --locked -- -D warnings
  cargo test --locked
  ```
  **7 Rust unit tests** cover channel/label validation, constant-time token match, zoom clamp/persistence, request/message/emoji/query validation, JSON body validation, Host allowlist and queue cap, and saved-bounds validation. Total: **58 checks**. Clippy and formatter must be installed for those two commands (`rustup component add clippy rustfmt`).

GitHub Actions CI passed for release commit `9d6fd7e` (run 51607993096): Node.js 22 and 24 contract checks plus the Rust job for fmt, clippy with warnings denied, unit tests and optimized release build on Windows MSVC. The release target was also live-tested locally with the GNU build described above.

## Known limitations

- **File uploads, drag-and-drop, pasted images and voice notes remain unsupported.** The installed Sunbird JavaScript plugin API lacks the raw binary request/response body needed for multipart Discord uploads (upstream issues #725 and #967). This is independent of helper language.
- Windows x64 only. The helper uses Windows WebView2 and `ShellExecuteW`; macOS/Linux require a different renderer integration and are not supported.
- One open pop-out still uses roughly 101 MB Task Manager memory because WebView2's multi-process engine dominates. Only the tray helper and installed disk footprint become dramatically lighter.
- No pure native UI replacement: HTML/CSS/JS UI is retained inside WebView2 for feature parity. A native egui/Slint port would be a separate project.
- No thread panel, voice call controls, general emoji management, GIF picker or full Discord embed component coverage.
- Standard emoji picker has 1,914 base emojis; skin-tone variants are not expanded. Server custom emojis depend on Phoenix's cached `guild_emojis` row for the current guild.
- Dark theme and some settings appearance paths are covered by contract/plugin tests; the latest full live picker pass used Light theme.

## Repository layout

```text
.
├─ src/MiniChat.js                  Sunbird plugin (JavaScript)
├─ helper/
│  ├─ Cargo.toml / Cargo.lock       Pinned Rust dependencies
│  ├─ build.rs
│  ├─ tauri.conf.json               Tauri 2 config, CSP, app identity
│  ├─ capabilities/default.json     Minimal WebView permission set
│  ├─ icons/icon.ico, tray.png
│  ├─ src/main.rs                   Rust bridge, window lifecycle, tray, zoom, commands, unit tests
│  └─ app/
│     ├─ index.html                 Bundled pop-out markup + CSP
│     ├─ style.css                  Light/Dark themes + picker + zoom
│     ├─ renderer.js                Chat renderer + emoji picker
│     ├─ markdown.js                Sanitizing markdown renderer
│     ├─ tauri-bridge.js            Narrow frozen window.minichat API
│     └─ discord-emojis.js          Bundled standard emoji catalog
├─ tests/                           Node plugin + contract + markdown tests
├─ .github/workflows/ci.yml         Node 22/24 + Rust CI
├─ README.md, EVIDENCE.md, SECURITY.md, THIRD_PARTY_NOTICES.md, LICENSE
```

## Version history

- **3.0.0**: Rust + Tauri 2 + WebView2 helper replaces Electron. Local bridge, window ownership, queue/body limits, CSP/capabilities and navigation restrictions implemented in Rust. Old debug eval routes removed. Installed footprint down from ~310 MiB to ~3.85 MiB; idle helper RAM down from 133 MB working set to 13.4 MB. UI and features preserved from 2.5.x.
- **2.5.1**: English-only cleanup release, author RawryJuuju, dead CSS/icon removed, locale pruning, resource measurements. Last Electron release.
- **2.5.0**: English interface, searchable Discord emoji picker with standard + custom server emojis, quick 😹.
- **2.4.0**: Display zoom buttons, persistent zoom, window bounds untouched.
- **2.3.0**: Reply preview layout above header, single quick 😹.
- **2.2.0**: Replies using Discord message reference.
- **2.1.0**: Close/reopen reliability, minimize, jump, reactions, inline edit/delete, typing, mention autocomplete, reconnect and topmost fixes.
- **1.x**: Initial prototype.

Old Electron screenshots and logs were local-only and were removed during the 3.0.0 migration.

## Credits and license

MIT License, copyright RawryJuuju. See [LICENSE](LICENSE), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [EVIDENCE.md](EVIDENCE.md). Built with Rust, Tauri, WebView2 and emoji-data (MIT). Not affiliated with Discord.
