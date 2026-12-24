# MiniChat for Discord Phoenix

MiniChat gives Discord Phoenix more than one chat surface at a time. Click **MiniChat** in a channel or DM header and the conversation pops out into its own compact, always-on-top window. Keep several channels open, reply, react with Discord emojis, and zoom the display without resizing the native window.

Built for **Discord Phoenix (Rust)** through **Sunbird**. As of **3.3.0**, the helper is a lightweight **Rust + Tauri 2** executable rendering through the system **Microsoft Edge WebView2**. It has **no tray icon** and its server lifecycle follows Discord: it starts with Discord and exits when Discord closes. Electron and Node.js are no longer part of the runtime.

**Version 3.3.0** | **64 automated checks passing** | **MIT License** | **Author: RawryJuuju**

## Features

- **Always-on-top pop-outs.** One independent window per channel or DM, with multiple windows supported at once.
- **The same chat features as 2.5.1.** Send and edit messages inline, delete with confirmation, reply with Discord `message_reference`, see reply previews above the heading, mention autocomplete, typing indicators, markdown, attachments and embeds.
- **Discord emoji reactions.**
  - Quick one-click 😹 reaction on the hover toolbar.
  - Smile button opens a searchable **Discord emoji picker** with **1,914 standard Unicode emojis** bundled in a compact local catalog.
  - Loads the current server's cached custom emojis from Phoenix, including static and animated CDN images.
  - Recently used emojis appear first in the same window session; reaction chips remain clickable.
- **Discord-native chat UI.** The pop-out follows the Discord desktop chat layout shown in the user's reference: compact full-bleed message rows, 40 px avatars with a 16 px gutter, stacked name/timestamp line, role-colored usernames, 15 px chat type, softer scrollbars, tighter reply connectors, Discord-like composer and matching picker surfaces. Light theme uses the reference's soft lavender palette (`#dcdffb` background, `#19191d` text, `#cbd0f3` header), and Dark keeps Discord's `#313338` surfaces. Server tag pills were removed in 3.3.0 on request: usernames keep their role colors and no tag metadata is sent to the renderer.
- **Mention and reply highlights.** A direct `@mention` of your account gets a yellow highlighted row (`#f5e7b0` in Light, warm amber tint in Dark) with a bold 4 px amber rail on the left. The highlight is decided by the message `mentions` user IDs or a literal `<@yourId>` / `<@!yourId>` token, not by a display-name match. A plain reply to one of your messages without a direct mention keeps the subtle lavender `#dedaec` reply-only tint from the reference, with no rail or chip. Replies to other people stay normal.
- **Clickable reply preview with emoji.** The curved preview is a real button: click it and MiniChat scrolls to the original message in the loaded history, centers it where possible and flashes it. If the original is older than the loaded message window, a short status explains that it is outside loaded history. Reply snippets render through the same escaping markdown pipeline as message content, so standard emoji and Discord custom emoji (`<:name:id>` and animated `<a:name:id>`) show as images instead of raw tags. The snippet truncator counts an emoji token as one character and never cuts it midway.
- **Display zoom, not window resize.** Title bar magnifier-minus and magnifier-plus scale only the WebView contents. Levels: 80%, 90%, 100%, 110%, 125%, 150%. The choice is persisted in preferences.
- **Discord-attached, iconless lifecycle.** In 3.1.0 the tray icon and tray menu are gone. A tiny hidden supervisor waits for `Discord.exe`; while Discord runs it launches the real helper, and about two seconds after Discord exits the helper exits itself and WebView2 children close. The supervisor stays hidden with zero windows and relaunches the helper the next time Discord opens.
- **Sunbird follows Discord too.** Sunbird's launcher starts the injected runtime inside Discord and exits; the runtime lives and dies with Discord. Its separate orange tray icon is disabled with Sunbird's own `tray_icon=false` setting in `launcher.conf`. The tested machine's Discord shortcuts and pinned taskbar shortcut now launch `sunbird.exe`, so opening Discord also loads Sunbird and MiniChat.
- **Light and Dark theme, configurable history count, always-on-top toggle** through Sunbird plugin settings.
- **English interface and documentation.**

## Architecture

```text
Startup shortcut: MiniChatHelper.exe --attach   (hidden, iconless supervisor)
  waits for Discord.exe
       |
       | launches while Discord is alive; server exits about 2 s after Discord exits
       v
MiniChatHelper.exe --serve   (Rust 3.3.0, Tauri 2 + WebView2, no tray)
  - loopback bridge with strict Host/token checks, body limit and route allowlist
  - one native WebView2 window per channel, frameless + always on top
  - zoom, saved bounds, single-instance lock
  - minimal capability set: event listen/unlisten + title bar dragging
       ^
       | Tauri commands (window label gives channel identity) / events
       |
helper/app/  bundled local HTML + CSS + JavaScript UI
  renderer.js, markdown.js, discord-emojis.js, style.css, tauri-bridge.js
       ^
       | loopback HTTP on 127.0.0.1:37821 + token, only while sessions exist
       |
src/MiniChat.js  (Sunbird JavaScript plugin, required by Sunbird's plugin API)
  - MiniChat header button for the current channel
  - reads Discord messages using Sunbird's gateway + HTTP API
  - resolves author role colors from Phoenix's cached guild roles and cached member role IDs
  - marks direct mentions of the current user and supplies original message IDs for reply jumps
  - keeps Discord custom emoji tokens intact in reply snippets for safe markdown rendering
  - pushes local bridge commands for send, reply, react, edit, delete, emoji lists
```

Key points:

- The plugin stays JavaScript because Sunbird's installed plugin API is JavaScript. Replacing the helper with Rust does not change that boundary.
- The helper binary has two hidden modes. `--attach` is the small supervisor at sign-in. `--serve` is the actual WebView2 helper. It has no console window and no tray icon. Running the executable without arguments also starts server mode directly.
- The helper contains **no Node.js, no Electron, no Chromium binary, no npm runtime dependencies**. Tauri's `tray-icon` and `image-png` features were removed in 3.1.0.
- The Rust HTTP bridge never calls Discord. Only the plugin talks to Discord. The helper reads no Discord tokens.
- The supervisor is intentional and remains running after Discord exits so it can detect the next launch. It has no UI and no network listener. With Discord open and no pop-outs, Task Manager shows two hidden `MiniChatHelper.exe` processes: the supervisor and its server child.

## Requirements

- Windows 10 or 11, x64.
- Microsoft Edge WebView2 Evergreen Runtime. Verified with WebView2 `159.0.4402.78`, already installed on the test machine. Tauri uses the shared system runtime, not a bundled browser.
- Discord Phoenix through Sunbird. Verified with Sunbird 0.8.7 prerelease.
- Node.js 22 or newer only to run JavaScript tests. There are no npm runtime packages.
- Rust stable and a Windows C compiler to build the helper. Local build verified with `rustc 1.100.1`; CI builds with stable Rust on Windows MSVC.

## Install from source

### 1. Install the plugin

```powershell
$plugins = Join-Path $env:LOCALAPPDATA 'Discord\phoenix\sunbird\plugins'
New-Item -ItemType Directory -Force -Path $plugins | Out-Null
Copy-Item .\src\MiniChat.js (Join-Path $plugins 'MiniChat.js') -Force
```

Adjust the path if your Sunbird install stores plugins elsewhere. Launch Discord through Sunbird, not through raw Discord.exe.

### 2. Build the Rust helper

```powershell
Set-Location .\helper
cargo build --release --locked
```

Output: `helper\target\release\minichat-helper.exe`. If your compiler emits the file directly, rename or copy it to `MiniChatHelper.exe` when installing. On Windows GNU toolchains the binary links dynamically to Microsoft's WebView2 loader, so copy the x64 `WebView2Loader.dll` shipped in the pinned `webview2-com-sys` crate beside it. The reference install uses four files totaling about **3.65 MiB**.

### 3. Install and start the helper

Close any older MiniChatHelper first, then replace the old app folder (the previous Electron build was about 310 MiB; the Rust 3.3.0 install is about 3.65 MiB):

```powershell
$appDir = Join-Path $env:LOCALAPPDATA 'MiniChatHelper\app'
New-Item -ItemType Directory -Force -Path $appDir | Out-Null
Copy-Item .\helper\target\release\minichat-helper.exe (Join-Path $appDir 'MiniChatHelper.exe') -Force
Copy-Item .\LICENSE, .\THIRD_PARTY_NOTICES.md $appDir -Force

# WebView2 loader for a GNU-built executable:
$loader = Get-ChildItem "$env:USERPROFILE\.cargo\registry\src" -Recurse -Filter 'WebView2Loader.dll' |
  Where-Object { $_.FullName -match '\\x64\\' } | Select-Object -First 1
Copy-Item $loader.FullName (Join-Path $appDir 'WebView2Loader.dll') -Force
```

Create two shortcuts named **MiniChat Helper** with target `%LOCALAPPDATA%\MiniChatHelper\app\MiniChatHelper.exe` and argument **`--attach`**:

- one in `shell:startup`, so the hidden supervisor starts at sign-in;
- one in the Start Menu for manual start or recovery.

```powershell
$shell = New-Object -ComObject WScript.Shell
$appDir = Join-Path $env:LOCALAPPDATA 'MiniChatHelper\app'
foreach ($dir in @([Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('Programs'))) {
  $sc = $shell.CreateShortcut((Join-Path $dir 'MiniChat Helper.lnk'))
  $sc.TargetPath = Join-Path $appDir 'MiniChatHelper.exe'
  $sc.Arguments = '--attach'
  $sc.WorkingDirectory = $appDir
  $sc.Save()
}
```

No tray menu exists anymore. Close Discord to stop MiniChat; or stop the hidden helper processes from Task Manager if you need to terminate it while Discord stays open. The supervisor consumes about 8 MB working set and the server about 12 MB with no pop-outs.

### 4. Make Sunbird and Discord launch together

The tested machine uses Sunbird's own configuration at `%LOCALAPPDATA%\Discord\phoenix\sunbird\launcher.conf`. With Discord closed, set:

```ini
auto_start=true
tray_icon=false
```

`auto_start=true` keeps Sunbird's normal sign-in launch (its Run entry is `Sunbird`). `tray_icon=false` tells Sunbird's injected runtime not to register its orange notification icon; Sunbird still creates its hidden message window but removes and never adds the Shell icon while this setting is false. Sunbird's DevTools menu is then reachable with its keyboard shortcut (Ctrl+Shift+X) or User Settings instead of the tray.

Point normal Discord shortcuts at Sunbird's launcher so clicking Discord also loads Sunbird, Phoenix and the plugin:

```powershell
$launcher = Join-Path $env:LOCALAPPDATA 'Sunbird\sunbird.exe'
$discordIcon = Join-Path $env:LOCALAPPDATA 'Discord\app.ico,0'
$shell = New-Object -ComObject WScript.Shell
$links = @(
  (Join-Path ([Environment]::GetFolderPath('Programs')) 'Discord.lnk'),
  (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\Discord.lnk')
)
foreach ($link in $links) {
  if (-not (Test-Path $link)) { continue }
  $sc = $shell.CreateShortcut($link)
  $sc.TargetPath = $launcher
  $sc.Arguments = ''
  $sc.WorkingDirectory = Split-Path $launcher
  $sc.IconLocation = $discordIcon
  $sc.Save()
}
```

Back up shortcuts or use `shell:startup`, Start Menu and the taskbar pin's properties if you prefer doing it by hand. Opening the raw installed `Discord.exe` directly bypasses Sunbird injection, so use the Discord shortcut/pin. On the verified machine the Start Menu Discord shortcuts and pinned taskbar Discord shortcut were retargeted; their displayed icon stays the Discord icon. Sunbird's Start Menu shortcuts were left intact.

### 5. Open a pop-out

Open a Discord channel or DM through Sunbird, then click **MiniChat** in its header. Clicking it again while the pop-out exists focuses the existing window. Thread views do not have the MiniChat header button.

## Using the pop-out

Title bar from left to right:

1. **Open in Discord and close pop-out**
2. **Reload messages**
3. **Zoom out**
4. **Zoom in**
5. **Minimize window**
6. **Close pop-out**

Hover a message for **Reply**, quick 😹, **Choose a Discord emoji**, **Edit message** and **Delete message** where allowed. In the picker, search names like `fire`, `joy_cat` or a server emoji name. Escape, the close button or clicking outside dismisses it. Zoom tooltips show the active percentage and the bottom status briefly announces `Display size 110%`-style changes; the six supported steps are 80, 90, 100, 110, 125 and 150 percent.

There are three distinct row states. Normal messages sit on lavender. A reply to one of your messages without a direct mention gets the subtle darker lavender reply-only tint (`#dedaec`). A message that directly mentions you gets the yellow mention highlight (`#f5e7b0`) and a bold 4 px amber rail at the far left. A direct mention takes precedence over the reply-only tint. The mention check uses the message `mentions` user IDs or the literal numeric `<@yourId>` / `<@!yourId>` token; reply-only highlighting compares the reply target's `authorId` with the plugin-provided `selfId`. Authored display names never decide either highlight. The sender's own message saying your name is not a mention.

Click or press Enter on any reply preview to jump to its original message. The renderer finds the `.message` node by `replyTo.messageId`, smooth-scrolls it to the center when motion is allowed, and flashes it for about 1.7 seconds. If the target is not in the currently loaded history window, MiniChat shows `Replied message is outside the loaded history.` instead of silently doing nothing. The reply preview is keyboard focusable and shows an underline cue on the role-colored author name when hovered.

Usernames use the highest colored role from the member's role list, resolved against Phoenix's local cached guild roles (with a REST roles fallback if the cache is unavailable). Members without a colored role use the default strong text color. Server tags are intentionally ignored in 3.3.0: the plugin does not send `primary_guild` tag text and the renderer has no pill, emblem or tag markup. Role colors are the only username decoration. Discord profile badges, guild badge artwork and avatar decorations are not replicated.

Reply snippets are rendered with `renderMarkdown(snippet)` into a `.reply-snippet` span, not with plain `textContent`. The markdown renderer escapes all HTML first, then turns only whitelisted custom emoji tokens into CDN `<img class="emoji">` elements. Standard Unicode emoji render in the normal font. Reply emoji use an 18 px box so they fit the compact 24 px preview line.

Window drag uses Tauri's `data-tauri-drag-region` on the title bar. The renderer never resizes or repositions the window itself.

## Resource usage, measured on Windows x64

Final installed Rust helper **3.3.0**, earlier Rust **3.2.0** / **3.1.0** / **3.0.0** and Electron **2.5.1** for comparison. Memory numbers are approximate and vary with GPU drivers, updates, chat history and active voice/media.

| Helper build | State | Processes | Working set | Private commit | Task Manager-style private WS | CPU |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Electron 2.5.1 | idle, no pop-outs | 3 | 133.0 MB | 64.3 MB | not sampled | 0.10% |
| Electron 2.5.1 | one pop-out | 4 | 339.1 MB | 210.0 MB | 117.7 MB | 1.14% |
| Rust 3.0.0 | idle tray helper | 1 | 13.4 MB | 2.5 MB | about 2.1 MB after close | 0.00% |
| Rust 3.0.0 | one pop-out | 7 | 371.0 MB | 187.1 MB | 101.0 MB | 1.77% |
| Rust 3.1.0 | idle supervisor + server, clean profile | 2 | 19.9 MB | 3.8 MB | 2.7 MB | 0.83% of one core |
| Rust 3.1.0 | one real pop-out, active channel load | 8 | 381.2 MB | 217.9 MB | 85.8 MB | 15.32% under load |
| Rust 3.2.0 | idle supervisor + server, clean profile after UI verification | 2 | 19.2 MB | 3.8 MB | 1.6 MB | 1.3% of one core |
| **Rust 3.3.0** | **idle supervisor + server, clean profile after mention and reply verification** | **2** | **17.5 MB** | **3.7 MB** | **1.4 MB** | **1.3% of one core** |

Rust 3.2.0 did not add a renderer process or a new engine; it embedded a slightly larger HTML/CSS/JS bundle (+2.0 KB plugin, CSS/renderer changes) and resolved role colors and guild tags from existing local caches. One-pop-out memory remains in the same WebView2-dominated 371 to 381 MB working-set range measured on 3.1.0. Rust 3.2.0 idle breakdown: attach supervisor 8.1 MB WS / 1.5 MB private commit; server 11.1 MB / 2.3 MB; Task Manager private WS total 1.6 MB; CPU 1.3% of one core in the 12-second sample. CPU varies with background load and scheduler sampling; earlier 3.1.0 samples were 0.83% to 1.3%.

Final Rust 3.3.0 idle breakdown over 12 seconds after all verification: attach supervisor PID 7676 7.3 MB WS / 1.4 MB private / 0.52% of one core; server PID 16332 10.2 MB WS / 2.3 MB private / 0.78% of one core. Total **17.5 MB WS, 3.7 MB private commit, 1.4 MB Task Manager private WS, 1.3% of one core**. The helper still has two processes and the same WebView2 engine; 3.3.0 removes tag markup, adds a click handler and small mention/emoji checks, and adds no dependency or process. No separate quiet one-window memory sample was collected for 3.3.0; the live pop-out was under active Discord channel load while DOM, reply-jump and screenshot checks ran.

Rust 3.1.0 idle breakdown: hidden attach supervisor 8.4 MB working set / 1.5 MB private commit / 1.0 MB Task Manager private WS; server child 11.5 MB / 2.3 MB / 1.7 MB. With one pop-out open the active-load sample was: attach supervisor 7.6 MB WS / 1.4 MB private; server 23.4 / 5.7; WebView2 browser 117.8 / 35.6; GPU 70.2 / 105.5; renderer 88.0 / 47.5; network utility 39.5 / 11.8; storage utility 17.6 / 7.0; crashpad 17.1 / 3.4. Task Manager-style private WS values for that sample: watcher 0.1, server 2.0, browser 20.0, GPU 25.8, renderer 30.9, network 4.8, storage 0.7, crashpad 1.5 = 85.8 MB.

Notes on these samples:

- **Tray idle cost:** the visible helper is dramatically lighter than Electron (about 90% lower working set at 3.0.0). In 3.1.0 the tray icon is gone; two hidden processes cost about 19.9 MB working set and 2.7 MB Task Manager private WS together. The watcher adds a small fixed cost in exchange for auto-start/auto-exit with Discord.
- **One open pop-out:** Task Manager-style memory was 85.8 to 101 MB across Rust samples, below Electron's 117.7 MB. Working set was higher (371 to 381 MB vs 339 MB) because WebView2 spreads shared pages across more processes. WebView2 is still a multi-process Chromium engine, so one open window is not tiny just because the helper is Rust.
- **CPU:** the first 3.1.0 build polled process snapshots every 600 ms or 250 ms and sampled at roughly 4.03% of one core while idle. The final build checks every 1.5 seconds and sampled between **0.83% and 1.3% of one core** across 12 to 15 second samples; that is roughly one tenth of one percent of total CPU on an 8-thread machine. It is nonzero because the supervisor watches for Discord starting and the server watches for Discord exiting. The one-window CPU sample was collected while Discord was actively playing audio and loading a live channel, so it is not comparable to the quiet 3.0.0 sample. WebView rendering dominates CPU while a pop-out is open.
- **Disk:** installed helper **3.65 MiB** (3,828,386 bytes including license notices and loader) versus **309.7 MiB** for Electron 2.5.1, about **98.8% smaller**. Rust executable **3,663,360 bytes (3.49 MiB)**; WebView2 loader 160,880 bytes. No bundled Chromium, locale packs, tray PNG or Node runtime.
- **Runtime data:** after clearing the WebView2 cache at the end of 3.3.0 verification, `%APPDATA%\MiniChatHelper` used **19,971 bytes** (log, preferences, saved bounds, including verification history). Real pop-out runs generated between **10.8 and 55.3 MB** of WebView2 profile/cache under `WebView2\` depending on what loaded; the final **51.5 MB** cache was cleared. It is not part of the installed footprint.
- **Biggest gain:** idle RAM and disk size. Per-window memory is moderately lower; a pure native non-WebView GUI would be needed for a dramatic further per-window reduction.

Measurements used `Win32_Process` for working set and private commit, and `Win32_PerfFormattedData_PerfProc_Process.WorkingSetPrivate` for Task Manager-style memory. WebView2 children were found by recursively following process parents from the installed Rust executable.

## Security and dependency checks

The Rust helper is hardened for version 3.3.0:

- No Node.js, Electron or npm runtime dependencies. No bundled browser engine and no tray-icon feature. This removes the Electron preload/sandbox surface and the old tray menu entirely.
- Loopback bridge binds `127.0.0.1` only. Constant-time token check. Host allowlist (`127.0.0.1:<port>` or `localhost:<port>`) blocks DNS rebinding. No CORS headers.
- Route allowlist only. The old Electron `/debug/eval`, `/debug/screenshot`, `/debug/mouse`, `/debug/topmost`, `/debug/state` and `/debug/bounds` routes are **removed**. There is no JavaScript eval or screenshot bridge.
- JSON object bodies limited to 4 MiB; renderer command queue capped at 512; text, request ID, message ID, emoji and autocomplete query lengths validated in Rust.
- Every renderer command derives its channel from Tauri's window label. The renderer cannot pass a channel ID or act on another pop-out.
- Tauri capability grants only `core:event:allow-listen`, `core:event:allow-unlisten` and `core:window:allow-start-dragging` to `minichat-*` windows. No shell, filesystem, HTTP, dialog or process permissions.
- CSP: `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src https: http: data:; media-src https: http:; connect-src ipc: http://ipc.localhost; font-src 'self'`. No `unsafe-eval`, no wildcard script, no remote script. Tauri devtools, extensions and zoom hotkeys are off.
- Navigation is restricted to bundled `http://tauri.localhost`; new windows and downloads are denied. External HTTP(S) links open with `ShellExecuteW` only after URL validation.
- Markdown output escapes first; message/embed/reply-snippet HTML receives only sanitized renderer output; links carry `rel="noopener noreferrer"` and clicks are intercepted. Reply preview click targets only search existing `.message` nodes by `data-id`; no selectors or URLs come from the click path.
- The `--attach` supervisor can spawn only **its own executable** with the fixed argument `--serve`, with stdin/stdout/stderr set to null. The single child-process call site is outside every Tauri command and covered by contract tests. A named local mutex prevents duplicate supervisors; a cooldown limits respawns; a stalled child is stopped 12 seconds after Discord disappears.
- Discord detection is a read-only Toolhelp process-name snapshot (`Discord.exe`, `DiscordPTB.exe`, `DiscordCanary.exe`, `DiscordDevelopment.exe`), checked by the supervisor every 1.5 seconds and by server housekeeping every sixth 250 ms tick. The supervisor has no UI, no network listener and no registry writes.
- WebView2 profile is stored under `%APPDATA%\MiniChatHelper\WebView2` for predictable cleanup.

Supply-chain results for the final 3.3.0 source:

- `cargo fmt --manifest-path helper/Cargo.toml -- --check`: clean.
- `cargo clippy --manifest-path helper/Cargo.toml --all-targets --locked -- -D warnings`: clean.
- `cargo audit --file helper/Cargo.lock`: **0 vulnerabilities**. Three `unmaintained` warnings were reported for `zbus_names 4.3.5`, `zvariant 5.15.1` and `zvariant_derive 5.15.1` (RustSec 2026-0370/0371/0372). `cargo tree --target x86_64-pc-windows-gnu -i <crate>` says these crates are not in the Windows dependency graph; they come through Unix/Linux desktop dependencies in Tauri's lockfile. No Windows build or runtime code uses them. The 417-package lockfile, including these non-Windows transitive entries, is still scanned by cargo-audit.
- No Windows-targeted vulnerability advisory was reported. This is a point-in-time audit, not a guarantee of zero future vulnerabilities. Keep WebView2 and Rust dependencies updated.

Details and reporting guidance: [SECURITY.md](SECURITY.md). Third-party licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Tests

From the repository root, with Node.js installed for the contract tests:

```powershell
npm run check
npm test
```

- JavaScript/Node checks: **57 passing**.
  - 36 plugin tests: manifest, settings, open/multiple windows, send, reply validation and reference payload, invalid input, helper unavailable/recovery, retry, typing, mention autocomplete, reactions, custom emoji lists, edit, delete, jump, refresh, trickle updates, role color enrichment from cached guild roles and member role IDs, direct mention detection by user ID or raw token, reply `messageId` forwarding, and custom emoji token preservation/truncation in reply snippets.
  - 6 markdown/HTML sanitization tests, including link hardening.
  - 15 helper contract tests: version/author, Tauri/CSP/capability least privilege, bundled-only scripts, frozen narrow bridge, Rust command authorization, removed debug routes, body/queue bounds, reply wiring, reply-only versus direct-mention highlight logic and computed theme tokens, clickable reply jump wiring, Discord-native palette/layout/role color/reply connector coverage, removal of server tags and guild tag data, safe reply emoji markdown sink, attachment supervisor and absence of tray, emoji picker/zoom preservation, compact catalog, English copy, safe HTML sinks and Rust unit-test coverage.
- Rust checks, from `helper/` or with `--manifest-path helper/Cargo.toml`:
  ```powershell
  cargo fmt -- --check
  cargo clippy --all-targets --locked -- -D warnings
  cargo test --locked
  ```
  **7 Rust unit tests** cover channel/label validation, constant-time token match, zoom clamp/persistence, request/message/emoji/query validation, JSON body validation, Host allowlist and queue cap, and saved-bounds validation. Total: **64 checks**. Clippy and formatter must be installed for those two commands (`rustup component add clippy rustfmt`).

GitHub Actions CI runs Node.js 22 and 24 checks plus a Windows MSVC Rust job for fmt, clippy, unit tests and optimized build.

## Known limitations

- **File uploads, drag-and-drop, pasted images and voice notes remain unsupported.** The installed Sunbird JavaScript plugin API lacks the raw binary request/response body needed for multipart Discord uploads (upstream issues #725 and #967). This is independent of helper language.
- Windows x64 only. The helper uses Windows WebView2, Win32 process snapshots and `ShellExecuteW`; macOS/Linux require a different renderer integration and are not supported.
- One open pop-out still uses roughly 85 to 101 MB Task Manager memory because WebView2's multi-process engine dominates. Only idle and installed disk footprint are dramatically lighter than Electron.
- The hidden attach supervisor remains after Discord closes so it can catch the next launch. If Discord is opened by raw `Discord.exe` or a mechanism that bypasses the shortcuts, Sunbird injection and MiniChat will not attach automatically; use the Discord shortcut or pin.
- Sunbird's `tray_icon=false` removes its icon but not its hidden tray message window. That is normal Sunbird behavior; the icon is what matters here. The setting also hides Sunbird's right-click DevTools menu; use Ctrl+Shift+X or User Settings.
- No pure native UI replacement: HTML/CSS/JS UI is retained inside WebView2 for feature parity. A native egui/Slint port would be a separate project.
- No thread panel, voice call controls, general emoji management, GIF picker or full Discord embed component coverage.
- Standard emoji picker has 1,914 base emojis; skin-tone variants are not expanded. Server custom emojis depend on Phoenix's cached `guild_emojis` row for the current guild.
- The reply-to-you highlight is a local visual hint based on reply reference author IDs; it does not mark messages as read or change Discord's own mention settings.
- Role colors need the message's `member.roles` list plus a guild roles map. Discord channel messages normally include partial `member.roles`; Phoenix's cached guild object supplies colors. If roles are unavailable (DM, missing cache, failed REST fallback), usernames fall back safely to default text. Gradients and role-specific badge artwork are not reproduced.
- Server tag pills, emblems and `primary_guild` enrichment were removed on request in 3.3.0. Only role-colored names remain. Discord profile effect badges, guild badge artwork, avatar decorations, server boost badges and display-name gradients are still not replicated.
- Reply click jumps only to messages inside the loaded history window (currently the latest 50 messages). If the original is older, MiniChat shows a status message and does not fetch older pages or open Discord. Clicking a link inside a reply snippet may both open the link and jump to the replied message.
- Direct mention highlighting requires mention metadata in the raw Discord message or a literal user mention token. `@everyone` / `@here` and role mentions do not count as a direct personal mention. The highlight is local presentation only and never marks messages read or changes Discord settings.
- The reference's custom lavender theme is built into Light. Other Discord client themes are not sampled dynamically; Dark remains the Discord default dark palette with a subtle amber reply-only tint and a stronger amber-tinted direct mention highlight.

## Repository layout

```text
.
├─ src/MiniChat.js                  Sunbird plugin (JavaScript)
├─ helper/
│  ├─ Cargo.toml / Cargo.lock       Pinned Rust dependencies
│  ├─ build.rs
│  ├─ tauri.conf.json               Tauri 2 config, CSP, app identity
│  ├─ capabilities/default.json     Minimal WebView permission set
│  ├─ icons/icon.ico                Application icon only
│  ├─ src/main.rs                   Rust bridge, windows, hidden attach supervisor, zoom, commands, tests
│  └─ app/
│     ├─ index.html                 Bundled pop-out markup + CSP
│     ├─ style.css                  Light/Dark themes, picker, zoom, reply-to-you highlight
│     ├─ renderer.js                Chat renderer + emoji picker
│     ├─ markdown.js                Sanitizing markdown renderer
│     ├─ tauri-bridge.js            Narrow frozen window.minichat API
│     └─ discord-emojis.js          Bundled standard emoji catalog
├─ tests/                           Node plugin + contract + markdown tests
├─ .github/workflows/ci.yml         Node 22/24 + Rust CI
├─ README.md, EVIDENCE.md, SECURITY.md, THIRD_PARTY_NOTICES.md, LICENSE
```

## Version history

- **3.3.0**: Direct @mention highlight with yellow row tint and bold left amber rail; reply-only tint stays lavender without rail. Server tag pills and `primary_guild` enrichment removed, leaving only role-colored usernames. Reply preview is now a keyboard-focusable button that scrolls to and flashes the original loaded message. Reply snippets render through escaping markdown, showing standard and custom/animated Discord emojis instead of raw `<a:name:id>` tags. Added mention ID detection, `replyTo.messageId`, emoji-safe truncation and contract coverage. 64 automated checks.
- **3.2.0**: Discord-native UI overhaul. Soft lavender Light theme and native mention-row tint replace the amber rail/chip; full-bleed compact rows, 40 px avatars, 15 px typography, curved reply connector, role-colored usernames from cached guild roles, primary guild tag pills and emblem, cohesive header/composer/picker. Plugin enriches author/reply colors and server tags; renderer highlights reply-to-you with the native mentioned tint. 62 automated checks.
- **3.1.0**: Iconless MiniChat (`tray-icon` feature and tray asset removed). Hidden `--attach` supervisor starts the helper when Discord opens and the server exits when Discord closes. Sunbird tray icon disabled through `launcher.conf tray_icon=false`; Discord shortcuts retargeted to Sunbird. Replies to your own messages get Discord-style amber mention highlight, including `replyTo.authorId` plumbing. 60 automated checks.
- **3.0.0**: Rust + Tauri 2 + WebView2 helper replaces Electron. Local bridge, window ownership, queue/body limits, CSP/capabilities and navigation restrictions implemented in Rust. Old debug eval routes removed. Installed footprint down from ~310 MiB to ~3.8 MiB; idle helper RAM down from 133 MB working set to 13.4 MB. UI and features preserved from 2.5.x.
- **2.5.1**: English-only cleanup release, author RawryJuuju, dead CSS/icon removed, locale pruning, resource measurements. Last Electron release.
- **2.5.0**: English interface, searchable Discord emoji picker with standard + custom server emojis, quick 😹.
- **2.4.0**: Display zoom buttons, persistent zoom, window bounds untouched.
- **2.3.0**: Reply preview layout above header, single quick 😹.
- **2.2.0**: Replies using Discord message reference.
- **2.1.0**: Close/reopen reliability, minimize, jump, reactions, inline edit/delete, typing, mention autocomplete, reconnect and topmost fixes.
- **1.x**: Initial prototype.

Old Electron screenshots and logs were local-only and were removed during the 3.0.0 migration.

## Credits and license

MIT License, copyright RawryJuuju. See [LICENSE](LICENSE), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [EVIDENCE.md](EVIDENCE.md). Built with Rust, Tauri, WebView2 and emoji-data (MIT). Sunbird and Discord Phoenix are separate projects by their respective authors. Not affiliated with Discord.
