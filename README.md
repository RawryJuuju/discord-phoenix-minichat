# MiniChat for Discord Phoenix

MiniChat gives Discord Phoenix more than one chat surface at a time. Click **MiniChat** in a channel or DM header and the conversation pops out into its own compact, always-on-top window. Open several channels side by side, reply, react with Discord emojis, and zoom the content without resizing the window.

Built for **Discord Phoenix (Rust)** running through **Sunbird**, with a tiny local Electron helper. Tested on Windows x64 with Sunbird 0.8.7 (prerelease).

**Version 2.5.1** | **54 automated tests passing** | [MIT License](LICENSE) | Author: RawryJuuju

## Features

- **Always-on-top pop-outs.** One independent window per channel or DM. Multiple windows can stay open together.
- **Send and edit messages.** Inline send composer with Enter to send and Shift+Enter for a new line, edit your own messages inline, and delete with confirmation.
- **Real replies.** Hover a message and choose Reply. The reply banner shows the author and snippet. Sent replies use Discord's `message_reference`, and incoming replies render with the reply preview above the message header, like Discord.
- **Discord emoji reactions.**
  - Hover toolbar has the quick 😹 reaction for one-click toggling.
  - The smile button opens a **Discord emoji picker** with a search box.
  - Includes 1,914 standard Unicode emojis grouped into Discord-style categories.
  - Loads the current server's custom emojis (static and animated) from Discord's Phoenix cache, including a matching image for each emoji.
  - Recently used emojis stay at the top for the current window session.
  - Existing reaction chips are clickable to add or remove your own reaction.
- **Display zoom buttons.** Title bar magnifier-minus and magnifier-plus buttons scale the web contents only: text, avatars, controls and composer. The OS window position and size do not change. Levels: 80%, 90%, 100%, 110%, 125%, 150%. The level is remembered across pop-outs and helper restarts.
- **English interface.** All visible UI strings, tooltips, statuses, error messages, tray labels and documentation are in English.
- **Theme and settings.** Choose Light or Dark window theme, message history count 20 to 100, and whether pop-outs stay always on top. Defaults: 50 messages, always on top, Light.
- **Markdown and media.** Bold, italic, strikethrough, underline, inline code, code blocks, spoilers, block quotes, links, custom emoji in messages, attachments and embeds get compact native-styled rendering.
- **Mentions and typing.** Mention autocomplete for server members, and live typing indicators from other users.
- **Reliable helper lifecycle.** Reconnects after a helper restart or Discord reload while a pop-out is open. Window bounds are restored per channel. The helper exits cleanly from its tray menu, and pop-outs close when Discord or the plugin disappears.

## Architecture

```text
Discord Phoenix + Sunbird
  MiniChat.js (plugin)
    - header button per current channel
    - reads messages through Discord HTTP and gateway events
    - renderer commands via a localhost bridge
          |
          | HTTP on 127.0.0.1:37821, X-MiniChat-Token header
          v
  MiniChatHelper.exe (Electron)
    - frameless always-on-top BrowserWindow per channel
    - preload contextBridge with channel-scoped IPC
    - renderer in companion/app/ (HTML, CSS, DOM JavaScript)
    - Discord CDN custom emoji images fetched directly in the renderer
```

- `src/MiniChat.js`: Sunbird plugin. Requires permissions `gateway discord http` and Sunbird `>= 2026.12.21.2130-8e0c24c29`. It also reads Phoenix's local SQLite cache for member autocomplete and server emoji lists through `phoenix.stores.sql`.
- `companion/`: Electron helper source. `main.js` owns windows, IPC, HTTP bridge, zoom and persisted preferences. `preload.js` exposes a narrow context-isolated API. `app/` contains the renderer and bundled standard emoji catalog.
- `tests/`: Node test suites with a mock Sunbird host and helper transport. No live Discord credentials or network needed.

MiniChat does not ask for or store Discord credentials. The helper token is a local loopback handshake value, not a Discord credential. The helper binds to loopback only, and its debug endpoints are disabled unless `MINICHAT_HELPER_DEBUG=1` is set before launch. MiniChat contains no analytics or telemetry. Standard emoji data is bundled locally; server custom emoji images are loaded from Discord's CDN.

## Requirements

- Windows 10 or 11, x64.
- Discord Phoenix with Sunbird plugin loader. Developed and verified against Sunbird 0.8.7 and loader `2026.12.23.1730-8c0f8bf4c-pre.1798047049`.
- Node.js and npm for tests and building the helper (developed with Node 24, Electron 45.8.2, Electron Packager 20.3.1).
- The plugin and helper must be the same MiniChat version (currently 2.5.1).

## Build and install from source

### 1. Install the plugin

Copy `src/MiniChat.js` into the Sunbird plugins folder used by your Discord Phoenix install:

```powershell
$plugins = Join-Path $env:LOCALAPPDATA 'Discord\phoenix\sunbird\plugins'
New-Item -ItemType Directory -Force -Path $plugins | Out-Null
Copy-Item .\src\MiniChat.js (Join-Path $plugins 'MiniChat.js') -Force
```

Adjust the path if your Sunbird install stores plugins elsewhere. Launch Discord through Sunbird, not through the Discord executable directly.

### 2. Build and install the helper

```powershell
Set-Location .\companion
npm ci
npm run package
```

The unpacked app is written to `companion\dist\MiniChatHelper-win32-x64`. The packaging step runs `scripts/prune-dist.cjs`, which removes the Electron locale packs other than `en-US.pak` because the interface is English only. Install it in your user profile and start it:

```powershell
$appDir = Join-Path $env:LOCALAPPDATA 'MiniChatHelper\app'
New-Item -ItemType Directory -Force -Path $appDir | Out-Null
Copy-Item .\dist\MiniChatHelper-win32-x64\* $appDir -Recurse -Force
Start-Process (Join-Path $appDir 'MiniChatHelper.exe')
```

To start the helper automatically with Windows, create a shortcut to `MiniChatHelper.exe` in `shell:startup`. The helper places a tray icon with **Quit**; closing a pop-out does not stop the helper.

For helper development you can run it directly from the repo without packaging:

```powershell
Set-Location .\companion
npm ci
npm start
```

### 3. Open a pop-out

Open a Discord channel or DM through Sunbird, then click the **MiniChat** button in its header. Clicking it again while the pop-out is open focuses that window.

## Using the pop-out

Title bar buttons from left to right:

1. **Open in Discord and close pop-out**: jump to the real Discord channel, then close the helper window.
2. **Reload messages**.
3. **Zoom out**: shrink display content one level.
4. **Zoom in**: enlarge display content one level.
5. **Minimize**.
6. **Close pop-out**.

Hover a message for actions:

- **Reply**: attaches a reply preview banner above the composer; cancel with the banner's close button or Escape.
- **Quick reaction 😹**: toggle `:joy_cat:`.
- **Choose a Discord emoji**: opens the searchable picker. Search with a name such as `fire`, `joy_cat` or a server emoji name. Pick a standard emoji or a custom server emoji. Recently used emojis appear first next time. Escape, the picker close button, or clicking outside closes it.
- **Edit message** and **Delete message** appear for your own messages.

Zoom is display-only. At 110% the CSS viewport shrinks from 500 to about 455 CSS pixels while the native window stays 500 by 450 physical pixels. The buttons disable at the minimum and maximum levels. The current percentage appears in the button tooltip and briefly in the bottom status line after a change. Zoom level is saved in `%APPDATA%\MiniChatHelper\preferences.json`; per-channel window bounds live in `windows.json`.

## Plugin settings

Open Discord's Sunbird plugin settings for MiniChat.

| Setting | Values | Default |
| --- | --- | --- |
| Message count | 20 to 100, step 10 | 50 |
| Always on top | On or Off | On |
| MiniChat window theme | Light or Dark | Light |

## Helper files and environment

| Item | Location |
| --- | --- |
| Helper runtime data | `%APPDATA%\MiniChatHelper` (override with `MINICHAT_HELPER_DATA`) |
| Window bounds per channel | `%APPDATA%\MiniChatHelper\windows.json` |
| Display zoom preference | `%APPDATA%\MiniChatHelper\preferences.json` |
| Helper log | `%APPDATA%\MiniChatHelper\helper.log` |
| Helper HTTP endpoint | `http://127.0.0.1:37821` |
| Auth header | `X-MiniChat-Token` (local loopback handshake only) |

Debug-only environment variables for local diagnostics: `MINICHAT_HELPER_DEBUG=1` enables localhost debug endpoints and `MINICHAT_HELPER_STDIO=1` mirrors logs to stdout. Never enable debug mode on a shared or untrusted machine. Production builds run without them; debug paths return HTTP 404.

## Tests

From the repository root, with Node.js installed:

```powershell
npm run check
npm test
```

- `npm test`: **54 tests passing** in Node's built-in test runner. Tests need only Node.js; companion dependencies are not required.
  - 34 plugin tests: manifest and settings, open and multiple windows, message send, replies and reply validation, invalid input, helper unavailable and recovery, retry after Discord is not ready, typing, mention autocomplete, reactions including custom server emoji, edit, delete, jump, refresh and trickle updates.
  - 6 markdown and HTML sanitization tests.
  - 14 helper contract tests: preload API and channel isolation, close and restart handling, always-on-top, reply layout, single quick reaction, display zoom buttons and persistence, Discord emoji picker wiring, bundled catalog size, English UI copy, author metadata, and packaging locale pruning.
- `npm run check`: syntax check for the plugin, main process, preload, renderer, markdown renderer, bundled emoji catalog and packaging prune script.
- CI runs the same checks on Windows with Node.js 22 and 24; no secrets or live Discord credentials are needed.
- The test harness uses a fake Phoenix host, in-memory helper bridge, fake Discord HTTP responses, fake guild emojis and fake members. It does not touch your Discord account.

Live verification for 2.5.0 was done on Windows in a test server: opened a pop-out from the channel header, sent a temporary message, opened the picker, saw both standard categories and the server's custom emoji, selected standard 🔥 and custom `:1_:` reactions, saw both appear with `me=true`, captured the picker, removed both reactions through the reaction chips, then deleted the temporary message. The helper restarted normally afterward and reported zero open windows. Zoom was also verified live: changing 100% to 110% moved `devicePixelRatio` from 1 to 1.1 and CSS width from 390 to 355 while the OS bounds stayed 390 x 583. See [EVIDENCE.md](EVIDENCE.md) for the detailed verification record.

Version 2.5.1 is a cleanup release. The packaged helper was launched normally after rebuilding, opened one pop-out through the Discord header, returned resource data, closed the pop-out cleanly and finished with zero open windows. The full emoji and reply flows were not repeated live in 2.5.1 because their code paths were unchanged and covered by the 54 automated tests; the detailed live picker pass below belongs to 2.5.0. Automated checks and source-only tests passed after removing local build output and dev dependencies.

## Resource usage

Measured on 24 December 2026 with the installed packaged helper 2.5.1 on Windows x64, Electron 45.8.2, with Discord open in a regular text channel using the default 50-message window. Values are approximate and fluctuate with GPU drivers, open media and chat activity. Memory was sampled after a settle period, CPU over a 15-second idle window.

| State | Processes | Working set | Private commit | CPU |
| --- | ---: | ---: | ---: | ---: |
| Helper idle, no pop-outs | 3 | 133.0 MB | 64.3 MB | 0.10% of one core |
| One pop-out open | 4 | 339.1 MB | 210.0 MB | 1.14% of one core |

For the one-window state, Windows Task Manager's Memory-style private working set totaled **117.7 MB**. That is usually the number users compare against in Task Manager. The larger 339.1 MB figure is total working set including shared pages; 210.0 MB is private committed memory. Some shared pages can appear in more than one process row.

One-window breakdown:

| Process | Working set | Private commit |
| --- | ---: | ---: |
| Main helper | 95.8 MB | 33.1 MB |
| GPU process | 97.4 MB | 114.9 MB |
| Renderer, the chat window | 108.9 MB | 49.9 MB |
| Utility / network process | 37.0 MB | 12.1 MB |

An open pop-out therefore costs roughly **118 MB in Task Manager terms**, or about **206 MB more total working set than an idle helper** in this sample. Most of the cost is Electron's multi-process runtime rather than MiniChat's own code. Every additional pop-out adds another renderer process; a second window was not measured.

Disk footprint after cleanup: installed helper about **309.7 MiB** (324.7 MB, down from 375.3 MB before locale pruning), plugin about **54 KiB**, and fresh helper runtime data about **1.4 MB**. The main 239 MB executable is the Electron runtime. The packaged locale pruning saves about 48.3 MB and does not affect the English interface.

## Known limitations

- **No file uploads yet.** MiniChat cannot send attachments, drag-and-drop files, paste images, or record voice notes. The installed Sunbird JavaScript plugin API does not expose raw binary request/response bodies needed for multipart Discord uploads. Related upstream reports: Sunbird issue #725 and #967. Text, embeds, reactions and message management work.
- Sunbird's plugin API is prerelease and may change. `@min-sunbird` and permissions in the plugin header document the tested API surface.
- No thread panel, voice call controls, full emoji management, GIF picker or complete Discord component renderer. Messages render a compact subset of markdown and embeds.
- Reply live tests targeted the tester's own message; replies to other accounts use the same `message_reference` payload.
- Not verified live on macOS or Linux. The packaged helper target is Windows x64.
- Standard Unicode emoji list is bundled from emoji-data (1,914 base emojis). Skin tone variants are not expanded in the grid; Discord accepts the base emoji plus standard variation selectors if sent through the API. The picker shows custom emojis cached by Phoenix for the current server; if the cache has no row for that server, only standard emojis appear.
- Theme Dark and some appearance details are covered by contract tests; the latest full live pass was on the Light theme.

## Repository layout

```text
.
├─ src/MiniChat.js             Sunbird plugin
├─ scripts/prune-dist.cjs      Removes non-English Electron locale packs from packaged output
├─ companion/
│  ├─ main.js                  Electron main process, bridge, zoom, persistence
│  ├─ preload.js               Context bridge API
│  ├─ app/index.html           Pop-out markup
│  ├─ app/style.css            Light and Dark themes, picker and zoom styles
│  ├─ app/renderer.js          Chat renderer and emoji picker
│  ├─ app/markdown.js          Sanitizing markdown renderer
│  ├─ app/discord-emojis.js    Bundled standard emoji catalog
│  └─ package.json             Electron packaging scripts
├─ tests/                      Node test suites and fake Phoenix harness
├─ LICENSE                     MIT
├─ THIRD_PARTY_NOTICES.md      Third-party attribution
└─ SECURITY.md                 Reporting and security notes
```

## Version history

- **2.5.1**: Author set to RawryJuuju. Dead legacy reaction-picker CSS, an unused packaged icon, and unused placeholder callback arguments were removed. Empty alias arrays were dropped from the bundled emoji catalog, and packaging now removes 54 unused non-English Electron locale packs. No chat feature behavior changed. Added resource usage measurements and 54th automated test.
- **2.5.0**: English interface and docs. Searchable Discord emoji picker with 1,914 standard emojis, server custom emojis from Phoenix cache, recent emojis and optional quick 😹. New `mini:list-emojis` bridge and `emoji-result` helper endpoint.
- **2.4.0**: Display zoom buttons in the title bar, six levels, persisted preference, no window resizing.
- **2.3.0**: Reply preview layout above the message header with a small avatar and hook; single quick 😹 reaction.
- **2.2.0**: Replies using `message_reference`.
- **2.1.0**: Close/reopen reliability, minimize, jump to real chat, reaction chips, inline edit/delete, typing, mention autocomplete, reconnect and topmost fixes.
- **1.x**: Initial plugin and helper prototype.

Some internal verification notes, screenshots and logs are kept out of this public repository because they contain local machine details or real chat content. No Discord tokens or user messages are committed.

## Credits and license

MIT License. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Standard emoji data comes from [iamcal/emoji-data](https://github.com/iamcal/emoji-data) (MIT). Built with Electron and Electron Packager. Not affiliated with Discord.
