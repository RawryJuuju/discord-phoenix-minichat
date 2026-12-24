# MiniChat 3.2.0 verification evidence

Last updated: 25 December 2026. Public record without Discord tokens, raw private message content or private screenshots. Local screenshots, logs and test profiles were removed after verification.

## Release identity

| Artifact | SHA-256 | Size / notes |
| --- | --- | --- |
| `src/MiniChat.js` (source and installed plugin) | `F106A2FE94BD91D8887083C59492D1B9EEC7CE435F6B13D1AA66380DBC49504A` | 62,034 bytes, version 3.2.0, author RawryJuuju |
| Rust `MiniChatHelper.exe` final | `82A635A0A1B89A0B28B2487A431489571FA49473476B2302577201B34F647239` | 3,663,360 bytes, version 3.2.0, optimized Rust 1.100.1 build |
| `WebView2Loader.dll` x64 | `86545B66CDB0603BC26B626FB9AD610CB6E71F28D468F5EA66DF23B03DDA96D5` | 160,880 bytes, from pinned `webview2-com-sys 0.39.1` crate |
| Installed app folder | n/a | 4 files including LICENSE and notices, **3,828,386 bytes (3.65 MiB)** |
| Cargo lockfile | n/a | 417 packages; root package version bumped to 3.2.0 |

Final normal helper: version 3.2.0, runtime `rust-tauri-webview2`, hidden attach supervisor PID 16020, server child PID 3668, `windows=[]`, preferences zoom index 2 (100%). The temporary remote-debugging environment variable was cleared; debug port 9333 is not listening; normal helper was restarted from `--attach`. Discord was left at the channel the user navigated to. Final runtime data under `%APPDATA%\MiniChatHelper` was 13,245 bytes after clearing a 55.3 MB WebView2 profile cache.

## What changed in the UI

The user supplied a native Discord chat screenshot as the reference. The new renderer targets that layout rather than the earlier generic popup styling:

- Light palette from the reference: normal chat background `#dcdffb`, reply-to-you/mentioned row `#dedaec`, primary text `#19191d`, muted timestamp `#8b8895`, header `#cbd0f3`. Dark keeps Discord `#313338` / `#2b2d31` surfaces with a quiet amber mentioned tint.
- Full-bleed compact Discord message rows: 16 px left gutter, 40 px avatars, 16 px gap, 52 px right action room, 17 px spacing between author blocks, 15 px/1.375 content, 15 px semibold author names, 11.5 px timestamps.
- No rail, outline, rounded amber box or highlighted author chip on reply-to-you rows. Only the full-row background changes to the native `mentioned` tint. Replies to other people stay on the normal background.
- Native reply preview: curved connector made from border-top + border-right with a 10 px top-right radius, 20 px author avatar, role-colored `@name`, primary guild tag pill, one-line dark snippet. Earlier amber rail and chip styles were removed completely.
- Username color from the author's highest colored role. Role colors come from Phoenix's cached guild roles (`guilds` table, key `'0' || guildId`) and cached member role IDs (`members` table, key prefix `'0' || guildId || ':%'`, user ID JSON extraction). REST message objects often lack the partial `member` object, so missing role IDs are filled from the local member cache by author ID. Gateway messages that already include `member.roles` use them directly. A REST roles fallback exists if cached guild roles are unavailable.
- Primary guild tag from `author.primary_guild.tag` only when `identity_enabled === true`; compact dark rounded pill with a stylized green leaf emblem. Displayed beside the author name and in reply previews.
- Cohesive header, hover toolbar, composer, reply banner, emoji picker, mentions, attachments, embeds, poll/sticker tags and reactions using the same lavender Light / Discord Dark tokens. Hover actions stay a compact floating toolbar; composer uses a rounded Discord-style input surface and circular send accent.

These are native-Discord-inspired visuals implemented with local CSS and DOM, not a screenshot or a clone of Discord's proprietary stylesheet. Custom guild badge artwork and profile decorations are not reproduced; see residual notes.

## Automated verification

- JavaScript/Node: **55/55 passing** (`npm test`, Node 24): 35 plugin, 6 markdown, 14 helper contract tests. `npm run check`: clean for plugin, renderer, markdown, emoji catalog and Tauri bridge.
- Rust: **7/7 unit tests** on the lifecycle and bridge implementation. Total automated checks: **62**.
- `cargo fmt --manifest-path helper/Cargo.toml -- --check`: clean.
- `cargo clippy --manifest-path helper/Cargo.toml --all-targets --locked -- -D warnings`: clean on the Rust source (Rust logic unchanged from 3.1.0 apart from version bump; embedded frontend and plugin changed).
- RustSec: previous `cargo audit --file helper/Cargo.lock` result remains **0 vulnerabilities**, 3 allowed `unmaintained` warnings for `zbus_names`, `zvariant`, `zvariant_derive` (RUSTSEC-2026-0370/0371/0372), which are Unix/Linux-only Tauri transitive crates not present in the Windows dependency graph. Lockfile has 417 packages; only the root version changed for 3.2.0.
- New plugin test: raw messages deliberately omit `member`; cached guild roles include zero-color, low-position colored and high-position green roles; cached members supply role IDs. Result: highest colored role wins (`#1db954`) over red low-position and zero-color high-position roles; plain member gets no color/guild tag; primary guild tag `EJV4` appears on author and reply preview; disabled identity tag `HID` is omitted; explicit `member.roles` still works; SQL args are guild ID plus unique author IDs. Contract tests cover lavender/dark tokens, role color/guild tag DOM and CSS, reply connector geometry, native mentioned tint and absence of the old amber rail/chip classes.
- GitHub Actions CI on the final 3.2.0 commit is recorded on the repository Actions tab and in the final delivery message.

## Visual verification

1. Standalone Edge headless preview used the real bundled CSS/renderer/markdown/emoji catalog with a local stub state only for fast iteration (not a runtime dependency and not shipped). Synthetic state matched the reference layout: author rows, role-colored names, tags, reply previews, reply-to-me tint, grouped continuation. Light screenshot at 500x450 and 865x650, plus Dark at 865x650, were inspected locally. Light matched the reference's lavender surfaces; Dark retained readable role colors, tag pills, reply hooks and amber mentioned rows. Temporary preview files were removed.
2. Final installed release and updated plugin were loaded after restarting Discord through the retargeted pinned shortcut. A test-only WebView2 remote-debugging port was enabled on the helper for DOM inspection, and the real **MiniChat** header button was invoked through Windows UI Automation after CUA native tree capture became unstable. The temporary flag was cleared and normal helper restarted afterward.
3. First live DOM check revealed **0 colored authors** even though guild tags and the mentioned row worked. Root cause was twofold: Phoenix's guild cache key is `'0' || guildId` (not `'00' || guildId`), and real REST messages for the channel lacked `member`, so role IDs had to come from the cached `members` table. Both were fixed and covered by the new plugin test.
4. Retest on the live 390x583 pop-out, theme Light, 50 messages: **45/45 author name elements had role colors**, **27/27 reply author names had role colors**, guild tag pills rendered (sample `EJV4` alongside multiple role colors such as `#13bd0d`, `#b500e2`, `#ee9f9f`), **27 reply connectors** rendered, **1 reply-to-me row** existed and its computed background was **`rgb(222, 218, 236)` = `#dedaec`**. Ordinary rows computed transparent over `#dcdffb`. Native title `MiniChat · ⭐┃inner-chat`. Local screenshot inspected: real avatars, colored names, tag pills, curved reply headers, embeds/attachments and composer all fit the narrow popup without overlap. Private screenshot was not published and was removed with test cache.
5. POPUP closed via `WM_CLOSE`; server stayed alive until stopped for cleanup. Removed 55.3 MB test WebView2 profile, confirmed port 9333 closed, restarted `MiniChatHelper.exe --attach` normally. Final health: version 3.2.0, `windows=[]`, supervisor 16020/server 3668.

## Resource measurements

3.2.0 adds markup for guild tags and role-colored author spans, a few KB of CSS/JS, and local SQLite lookups while loading a channel. It adds no process or engine. Idle 3.2.0 sample over 12 seconds after all verification: supervisor PID 16020 8.1 MB WS / 1.5 MB private / 0.651% one core; server PID 3668 11.1 MB WS / 2.3 MB private / 0.651% one core. Total **19.2 MB WS, 3.8 MB private commit, 1.6 MB Task Manager private WS** in this sample (earlier 3.1 samples 1.6 to 2.7 MB), **1.3% of one core** idle (samples vary 0.83% to 1.3%). One-pop-out memory remains WebView2-dominated in the previous 371 to 381 MB working-set range; no separate quiet one-window sample was taken for 3.2.0 because the live channel was under active load. Installed size 3.65 MiB; executable 3,663,360 bytes (4,704 bytes larger than 3.1.0). Runtime cache after one real pop-up was cleared.

## Earlier 3.1.0 lifecycle evidence (Rust logic unchanged)

The 3.1.0 release removed Tauri's tray feature, tray asset and menu. Sunbird `launcher.conf` has `tray_icon=false` (public Sunbird source confirms `show_icon` from config; false calls `NIM_DELETE` and never `NIM_ADD`; its hidden message window remains by design). Discord Start Menu/pinned shortcuts target `sunbird.exe` with the Discord icon. Both MiniChat Helper shortcuts use `--attach`. Hidden supervisor watches for Discord every ~1.5 seconds and spawns only its own executable with fixed `--serve`, null stdio and a local mutex. Server checks Discord every sixth 250 ms tick and exits after about a 2 second grace period; supervisor force-stops a stuck child after 12 seconds. Live tests confirmed helper exits with Discord, supervisor remains invisible, reopening the pinned shortcut auto-restarts helper, and opening MiniChat from the header works. Final 3.2.0 binary uses the same Rust lifecycle logic; `--attach` was restarted normally and health verified. Backups of original shortcuts and notification-icon registry values remain only in `%TEMP%`.

## Residual risk and notes

- No software is proven vulnerability-free. RustSec results are point-in-time. WebView2 and Sunbird/Discord Phoenix remain third-party components.
- The guild tag emblem is a stylized leaf drawn by MiniChat, not Discord's actual authenticated badge artwork. Profile effect badges, avatar decorations, boost badges, display-name gradients and role badge icons are not replicated. The tag text and role colors are real data from Discord cache/API metadata.
- Role color resolution depends on Phoenix's internal cache schema; if a future Phoenix build changes keys or removes the cache, the REST roles fallback may work but member role IDs may be unavailable, and usernames fall back to default text rather than showing wrong colors. This does not break messaging.
- The Light palette is intentionally matched to the user's reference custom lavender theme, not dynamically sampled from Discord's active theme. Dark follows Discord default dark tokens.
- A local release was built with Rust GNU + WinLibs; GNU ld emitted `.rsrc merge failure: multiple non-default manifests`, while the installed binary showed correct icon, window, WebView2, reply UI and lifecycle behavior. CI uses MSVC and is the reference toolchain.
- The hidden attach supervisor remains alive after Discord closes (~8 MB WS), waiting for the next launch. Raw `Discord.exe` bypasses Sunbird/MiniChat; use the shortcut or pin.
- Reply highlight remains a visual hint based on IDs; it does not alter read state or Discord settings.
