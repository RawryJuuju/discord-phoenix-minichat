# MiniChat 2.5.1 verification evidence

Last updated: 24 December 2026. This public record contains no Discord tokens or private message content. Local screenshots, raw logs and build caches are not committed.

## Release identity

| Artifact | SHA-256 | Notes |
| --- | --- | --- |
| `src/MiniChat.js` and installed plugin | `5CA67F4C6152D93F5693326DA174DD50CC8DD87937F3E3A7DF5AC63B636D788C` | 55,488 bytes, version 2.5.1, author RawryJuuju |
| Packaged `MiniChatHelper.exe` | `B9FEDC33A735582738177A105CDABBCCDE3C81CD683490B447078E07FA9E7F21` | rebuilt for 2.5.1 |
| Packaged `resources/app.asar` | `FA4A7ACC06F6E3C2145C360BC8B9298C79280545743135D7BCCB950BC5920188` | 329,170 bytes |

The installed plugin was byte-identical to `src/MiniChat.js` after deployment. Final helper launch: normal mode, version 2.5.1, PID 4480, `windows=[]`, `preferences.json` zoom index 2 (100%). The debug endpoint returned HTTP 404 without debug environment flags. Discord's main window was left in the user's regular channel.

Version 2.5.1 is a cleanup release. It changes author metadata, removes dead code/assets and compacts packaging. Chat behavior is unchanged from 2.5.0. The packaged 2.5.1 helper was started normally, opened one pop-out from the Discord header, rendered the state for the active channel, was sampled for resource usage, and closed cleanly back to zero windows. The full live emoji/reply walkthrough below belongs to 2.5.0; the code paths are unchanged and are covered by the automated suite in 2.5.1.

## Automated checks

- `npm test`: **54/54 passing**.
  - 34 plugin tests in `tests/minichat.test.cjs`.
  - 6 markdown and HTML sanitization tests in `tests/markdown.test.cjs`.
  - 14 helper contract tests in `tests/helper-contract.test.cjs`, including author metadata and the packaging locale prune script.
- `npm run check`: clean syntax checks for the plugin, main process, preload, renderer, markdown renderer, bundled emoji catalog and prune script.
- Tests were re-run after deleting local `companion/dist` and `companion/node_modules`; root tests and checks need only Node.js and still passed **54/54**.
- GitHub Actions CI runs the checks and tests on Windows with Node.js 22 and 24. CI passed for the 2.5.0 commits and is expected to run again for 2.5.1; final status is visible on the repository Actions page.
- New emoji tests cover Phoenix `guild_emojis` cache lookup with a bound guild ID, static/animated CDN URLs, filtering unavailable emojis, empty server list for DMs, bridge/preload/plugin wiring, bundled catalog size/names and standard emoji button titles. English-copy checks protect translated static and dynamic strings. A test guards the title bug found during live testing where standard buttons briefly had `:undefined:` titles.

## Resource usage, final 2.5.1 build

Environment: Windows x64, Electron 45.8.2 packaged helper, Discord open in a regular text channel with the default 50-message window. Helper idle baseline sampled over 15 seconds after settling. One pop-out opened through the real Discord header button, settled, then sampled over 15 seconds. Values are approximate and vary with GPU driver, chat activity and system load.

| State | Processes | Working set (`Win32_Process.WorkingSetSize`) | Private commit (`PrivatePageCount`) | CPU |
| --- | ---: | ---: | ---: | ---: |
| Idle helper, no pop-outs | 3 | 133.0 MB | 64.3 MB | 0.10% of one core |
| One pop-out open | 4 | 339.1 MB | 210.0 MB | 1.14% of one core |
| Extra cost of one open pop-out versus idle | +1 renderer | +206.1 MB | +145.7 MB | +1.04 percentage points |

Windows performance counters in the one-window state reported a **Task Manager-style private working set of 117.7 MB** total: main 24.9 MB, GPU 48.0 MB, utility 7.7 MB, renderer 37.0 MB. This is the most useful figure to compare with Task Manager's Memory column. Total working set is larger because it includes shared pages and a single shared page can appear in multiple process rows.

| Process, one window open | PID | Working set | Private commit | CPU |
| --- | ---: | ---: | ---: | ---: |
| Main helper | 2580 | 95.8 MB | 33.1 MB | 0.52% |
| GPU process | 7680 | 97.4 MB | 114.9 MB | 0.31% |
| Renderer (the pop-out) | 10220 | 108.9 MB | 49.9 MB | 0.31% |
| Utility / network | 1880 | 37.0 MB | 12.1 MB | 0.00% |

Approximate memory per one open MiniChat: **about 118 MB Task Manager Memory**, **339 MB total working set**, **210 MB private committed memory**. Electron's runtime accounts for most of the footprint; MiniChat's plugin is about 54 KiB and its renderer code/style/data are small. Each additional pop-out would add another renderer process; a second window was not measured. CPU varies with live chat updates; the 15-second idle sample was about 1.1% of one logical core, with short spikes possible during startup or incoming traffic.

Disk results: installed helper **324,712,478 bytes (309.7 MiB)** in 19 files after pruning locales, versus 375,338,296 bytes before. Plugin 55,488 bytes. Helper runtime data was reduced from 58.2 MB before cleanup to about 1.40 MB after clearing Chromium caches and stale debug screenshots, then launching the final helper normally.

## Live verification carried from 2.5.0

Environment: Windows x64, Discord Phoenix through Sunbird, packaged helper in opt-in local debug mode for DOM observation. A dedicated test channel with one available custom server emoji was used.

1. Opened a pop-out from the channel header. Title bar tooltips were English: `Open in Discord and close pop-out`, `Reload messages`, `Zoom out (100%)`, `Zoom in (100%)`, `Minimize`, `Close pop-out`. Composer placeholder: `Message #k`. Reply cancel title: `Cancel reply`. Empty state title: `No messages yet`.
2. Sent a temporary own message. Hover action titles: `Reply`, `Add reaction 😹 :joy_cat:`, `Choose a Discord emoji`, `Edit message`, `Delete message`.
3. Clicked `Choose a Discord emoji`. Picker opened with title `Discord emojis`, search placeholder `Search Discord emojis`, footer `Standard Discord emojis and this server's custom emojis`.
4. Before search, `SERVER EMOJIS` showed one custom animated server emoji from the Discord CDN, followed by standard groups `SYMBOLS`, `ACTIVITIES`, `FLAGS`, `TRAVEL & PLACES`, `FOOD & DRINK`, `ANIMALS & NATURE`, `PEOPLE & BODY`, `OBJECTS`, `SMILEYS & EMOTION`. Total choices: 1,915 (1,914 standard plus one custom).
5. Search `fire` returned ten matches including `:fire:` 🔥; nonmatching server emojis were hidden. Clicking `:fire:` added a standard reaction; Discord state reported emoji `🔥`, count 2, `me=true`; chip title `Remove reaction :🔥:`.
6. Reopened picker: `RECENTLY USED` showed `:fire:` first, then `SERVER EMOJIS` and standard groups. Clicking animated custom `:1_:` added it; state showed animated true, `me=true`, CDN GIF URL; chip title `Remove reaction :1_:`.
7. Closed picker via close button. Clicked each reaction chip to remove both reactions; state had none left. Deleted the temporary message through `Delete this message from Discord?`; state no longer contained it and a read-only cache query returned zero rows.

## Live display zoom verification carried from 2.4

At 100%, pop-out bounds were 390 x 583, `devicePixelRatio=1`, CSS viewport 390 x 583. A real mouse click on title bar magnifier-plus changed `devicePixelRatio` to 1.1 and CSS viewport to 355 x 530 while `/debug/bounds` stayed 390 x 583 at the same position. Clicks reached 125% (DPR 1.25, CSS width 312) and 150% (DPR 1.5, CSS width 260, plus disabled). Stepping down reached 80% (DPR 0.8, CSS width 487, minus disabled). Restarting the helper at 110% reopened at DPR 1.1 and width 355. Preference was reset to 100%. 2.5.0 labels are English: `Zoom in (percent)`, `Zoom out (percent)`, status `Display size percent`.

## Cleanup record for 2.5.1

Code and package:

- Removed `.reaction-picker` CSS rules (11 lines, three dead selectors) left from the old emoji picker removed in 2.3.0.
- Removed `companion/app/icon.png` (9,459 bytes), which was never referenced; packaging uses `icon.ico` and the tray uses `tray.png`.
- Removed unused placeholder callback parameters in `markdown.js` channel and role mention replacement callbacks.
- Removed 1,856 empty `"a":[]` alias arrays from `discord-emojis.js`, saving 12,992 bytes without changing any emoji, name, group, descriptive name or non-empty alias.
- Added `scripts/prune-dist.cjs`; packaging now removes 54 unused non-English Electron `.pak` locale files, saving 48.3 MB while keeping `en-US.pak`.
- Set author to RawryJuuju in `LICENSE`, root `package.json`, `companion/package.json` and the plugin `@author` header. Version bumped to 2.5.1 in plugin, helper, packages, lockfile and tests.
- Removed local-only legacy prototypes (`src/legacy-v1.0.0`, `tests/legacy-v1.0.0`), old screenshots (16 files, 2.82 MB), raw old evidence logs (6 files, 0.14 MB), internal `PLAN.md`, and the temporary research folder (`%TEMP%\phoenix-mod-research`, 10.42 MB). These were never part of the public repository.
- Removed regenerable local `companion/dist` (19 files, 309.7 MiB) after installing the final build, and `companion/node_modules` (1,598 files, 386.2 MiB) after packaging. Recreate with `cd companion; npm ci` and build with `npm run package`.
- Cleared helper Chromium shader/GPU/network caches and old local debug screenshots from `%APPDATA%\MiniChatHelper`; kept `preferences.json`, `windows.json` and `helper.log`.

Retained on purpose: opt-in debug endpoints and smoke/contract tests (they protect behavior and are disabled in normal mode), local license notices, all working chat features, auto-update-free deterministic packaging, and the small readable source modules. No user-facing feature was removed.

## Known boundaries

- File upload, drag-and-drop, pasted images and voice notes are not implemented because the installed Sunbird JavaScript plugin API lacks raw binary request/response body support for multipart uploads; upstream reports are referenced in README.
- Live custom emoji verification used one available server emoji in the test guild. A guild with no cached emoji row shows standard emojis only.
- Reply live tests in earlier versions targeted the tester's own message. Replies to other accounts use the same `message_reference` payload covered by tests.
- Dark theme and some settings variants are covered by contract tests and earlier versions; latest full live picker pass used Light theme.
- Memory figures are single-machine Windows samples, not a guarantee across GPUs, themes, attachments, media-heavy chats or more windows.
