# MiniChat 3.3.0 verification evidence

Last updated: 25 December 2026. Public record without Discord tokens, raw private message dumps or private screenshots. Local screenshots, logs, preview files and test profiles were removed after verification.

## Release identity

| Artifact | SHA-256 | Size / notes |
| --- | --- | --- |
| `src/MiniChat.js` (source and installed plugin) | `7D2FC71154BD0C0223BF2F2B63180EC18D41357F1BB6384B3651DF3201386520` | 63,120 bytes, version 3.3.0, author RawryJuuju |
| Rust `MiniChatHelper.exe` final | `44D6FA1685098A3EE7AF5BBA362462B886E7BA1ADBA95E917DFE3EDF69522C30` | 3,663,360 bytes, version 3.3.0, optimized Rust 1.100.1 build |
| `WebView2Loader.dll` x64 | `86545B66CDB0603BC26B626FB9AD610CB6E71F28D468F5EA66DF23B03DDA96D5` | 160,880 bytes, from pinned `webview2-com-sys 0.39.1` crate |
| Installed app folder | n/a | 4 files including LICENSE and notices, **3,828,386 bytes (3.65 MiB)** |
| Cargo lockfile | n/a | 417 packages; root package version bumped to 3.3.0 |

Final normal helper: version 3.3.0, runtime `rust-tauri-webview2`, hidden attach supervisor PID 7676, server child PID 16332, `windows=[]`. The temporary WebView2 remote-debugging environment was cleared; port 9333 is not listening. Runtime data after clearing the 51.5 MB test WebView2 profile was 19,971 bytes. Discord was left at the regular `inner-chat` channel in the user's session.

## What changed in 3.3.0

The user supplied a screenshot of the 3.2.0 pop-out and asked for four changes:

1. **Direct mentions of the current user were not highlighted.** The plugin now marks a normalized message `mentionsMe: true` when raw `message.mentions` contains the signed-in user's ID or raw content contains the literal `<@selfId>` or `<@!selfId>` token. Display-name matching is never used, so saying the user's name is not a mention and a nickname cannot spoof one. Mention metadata is not persisted or logged.
2. **Yellow mention highlight with a bold left bar.** A direct mention row gets `.message.mentions-me`: Light background `#f5e7b0` (hover `#f0dc93`), Dark `rgba(240,178,50,0.16)` (hover `0.23`), plus `box-shadow: inset 4px 0 0 #f0b232`. Reply-only rows keep the previous lavender `#dedaec` tint and no rail. If a message both replies to the user and directly mentions them, the yellow mention state wins. Other replies and normal rows are unchanged.
3. **Server tag pills removed.** `primaryGuildTag`, `guildTagNode`, the `guild` SVG emblem, renderer tag insertion, all `guild-tag` CSS and theme variables were deleted. The plugin no longer sends `guildTag` on authors or reply previews and does not read `author.primary_guild` at all. Role colors, the highest colored role from cached guild roles plus cached member role IDs or explicit `member.roles`, are unchanged. Contract tests assert no tag markup, CSS or enrichment remains.
4. **Reply preview shows emoji, and clicking it jumps to the replied message.** The plugin's `replySnippet` resolves user mentions, collapses whitespace, and truncates to 100 visible characters with `truncateReplySnippet`, which counts a custom emoji token as one character and never cuts the token. The renderer inserts the snippet through the same escaping `renderMarkdown(snippet)` pipeline as normal content into `.reply-snippet`, so `<:name:id>` and animated `<a:name:id>` become `<img class="emoji">` CDN images; Unicode emoji render normally. Reply emoji are 18 px inline. The reply preview is now a `<button type="button" class="reply">` with `data-reply-to-id` from `replyTo.messageId` (`ref.id` or `message_reference.message_id`), `title="Jump to replied message"`, a hover underline cue on the author name and keyboard focus styling. `jumpToRepliedMessage` searches existing `.message` nodes by `data-id`, calls `scrollIntoView({ block: 'center', behavior: 'smooth' | 'auto' })`, then adds `.reply-jump-target` for a 1.7 second border/background flash. Missing targets show `Replied message is outside the loaded history.`

These are native-Discord-inspired local HTML/CSS/JS. No Discord proprietary CSS or remote script is loaded. No Rust logic changed for 3.3.0; only the embedded renderer/CSS and version metadata changed in the helper.

## Automated verification

- JavaScript/Node: **57/57 passing** (`npm test`, Node 24): 36 plugin, 6 markdown, 15 helper contract tests. Total with the unchanged 7 Rust unit tests: **64 checks**.
- New plugin test covers two direct-mention forms (`mentions` array and raw `<@!id>` token), an unrelated mention that must not highlight, the current user's reply without direct mention that must not set `mentionsMe`, and reply author colors. It also covers a custom animated emoji as the whole reply snippet, a token at the 98-character limit kept intact, and a token past the 100-character limit dropped without leaving a partial raw tag (`100 characters + "..."`).
- Updated contract tests cover `messageMentionsSelf`, `.mentions-me` precedence over `.reply-to-me`, Light/Dark mention tokens, the 4 px inset rail, reply-only lavender without a rail, absence of `guildTag`, `guild-tag`, `primary_guild` and `guild:` icon code, `replyTo.messageId`, safe `html: renderMarkdown(snippet)`, clickable button wiring, focus/underline styling, scroll and flash logic, and the outside-history message.
- HTML sink test now lists exactly three sinks: `renderMarkdown(embed.description)`, `renderMarkdown(snippet)`, `renderMarkdown(message.content)`. `renderMarkdown` escapes HTML first and only emits whitelisted markup; raw reply HTML cannot execute.
- `npm run check`: clean for plugin, renderer, markdown, emoji catalog and Tauri bridge.
- `cargo fmt --manifest-path helper/Cargo.toml -- --check`: clean. Rust source is unchanged from 3.2.0 except `Cargo.toml`/lock version; local 3.2.0 `cargo clippy --all-targets --locked -- -D warnings` was clean. CI runs the Rust fmt, clippy, unit-test and release build gates on the final 3.3.0 commit.
- `cargo audit --file helper/Cargo.lock`: **0 vulnerabilities**, 3 allowed `unmaintained` warnings for `zbus_names`, `zvariant`, `zvariant_derive` (RUSTSEC-2026-0370/0371/0372), Unix/Linux-only Tauri transitive crates not present in the Windows dependency graph. Lockfile 417 packages, only the root version changed.
- GitHub Actions CI result for the final 3.3.0 commit is recorded on the repository Actions tab and in the final delivery message.

## Visual and behavioral verification

### Standalone escaping-Renderer preview

Used the real bundled CSS, renderer, markdown and emoji catalog with a local stub state only for fast iteration in headless Edge. The stub is not shipped and was deleted. The synthetic chat had 12 older messages, a normal row, a direct mention row, a reply-only row and a reply whose snippet began with the user's animated custom emoji token.

- Light preview at 500x520 inspected: the direct mention row is visibly yellow with a bold amber bar at the far left; the reply-only row is lavender without a bar; no tag pills appear; the custom emoji in the reply preview loaded from Discord CDN as an image and rendered inline before the snippet text.
- Computed values: `.mentions-me` background `rgb(245, 231, 176)`, box-shadow `rgb(240, 178, 50) 4px 0px 0px 0px inset`; `.reply-to-me` background `rgb(222, 218, 236)`; `.guild-tag` count 0. The reply emoji was an `IMG` with `src=https://cdn.discordapp.com/emojis/850254267188379658.gif?size=32&quality=lossless`, natural width 32, rendered width 18 px.
- Click test on a reply preview targeting the first loaded message: before click scrollTop 1114, target viewport top -1010; after 110 ms smooth scroll had begun (scrollTop 1089) and the target had `.reply-jump-target` with transition accent flash; after 1900 ms scrollTop 0, target viewport top 104, flash class removed. This confirms both scrolling to an off-screen original and the timed flash cleanup. Temporary screenshot was inspected and removed.

### Installed release and real Discord data

Final release was copied over the installed 3.2.0 executable after stopping the old helper. The first copy attempt hit Windows file locking; all helper processes were stopped, the copy retried and the installed SHA-256 verified as the final hash above. Plugin 3.3.0 was copied into Sunbird's plugin directory. Discord was restarted through the retargeted pinned shortcut; a temporary helper launched with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333`, and the real MiniChat header button was invoked via Windows UIAutomation. Only local DOM/computed-style/scroll facts were inspected; private screenshots were not published.

Live Light-theme pop-out on `#⭐┃inner-chat`, **50 messages**:

- **47/47** `.author` elements carried a valid role color; **28/28** `.reply-author` elements carried a valid role color.
- `.guild-tag` count **0**. No server tag pills remain.
- `.message.mentions-me` count **1**; computed background `rgb(245, 231, 176)`, box-shadow `rgb(240, 178, 50) 4px 0px 0px 0px inset`. The real message directly mentioned the signed-in user. Local screenshot inspected: yellow row with bold amber left bar, colored author names, no tags.
- `.message.reply-to-me` count in this live scroll window **0** (no reply-only-to-self message was present in the latest 50 at that moment); the reply-only Lavender state is covered by computed-style preview verification and contract tests.
- **28** clickable `BUTTON.reply` previews, all 28 had a non-empty `data-reply-to-id` and title `Jump to replied message`; 25 targets were inside the loaded 50-message DOM and 3 were older than that window.
- **4** custom emoji `<img>` elements rendered inside `.reply-snippet` previews; **0** reply snippets still contained raw `<a:name:id>` or `<:name:id>` text. Sample live snippet HTML included `<img class="emoji" draggable="false" alt=":587472patrick:" src="https://cdn.discordapp.com/emojis/...">` followed by normal text.
- Real click test on a reply whose target was loaded: before click scrollTop 4800, target viewport top -4696; after 1000 ms scrollTop 19, target viewport top 85, target had `.reply-jump-target` and an accent inset box-shadow. The original older target was off-screen and was brought into view.
- Earlier 3.2.0 live verification found the role-color cache key and missing `member.roles` in real REST messages. Those fixes remain in 3.3.0: guild key `'0' || guildId`, cached member lookup by user ID, optional explicit `member.roles`.

Cleanup: verification pop-up closed with `WM_CLOSE`; manual debug server stopped; 51.5 MB WebView2 profile cache removed; remote-debugging env cleared; normal `MiniChatHelper.exe --attach` started hidden. Final health: version 3.3.0, runtime `rust-tauri-webview2`, windows `[]`; debug port 9333 closed; helper processes only hidden watcher 7676 and server 16332. Both local screenshots and preview files were removed.

## Resource measurements

Final 3.3.0 idle sample over 12 seconds after verification: supervisor PID 7676 7.3 MB WS / 1.4 MB private / 0.52% of one core; server PID 16332 10.2 MB WS / 2.3 MB private / 0.78% of one core. Total **17.5 MB WS, 3.7 MB private commit, 1.4 MB Task Manager private WS, 1.3% of one core** (CPU varies with sampling and background work; earlier samples 0.83% to 1.3%). The two-process lifecycle and WebView2 engine are unchanged; no one-pop-out quiet memory sample was collected for 3.3.0 because the live channel was under active load. Executable size is unchanged at 3,663,360 bytes; installed footprint 3.65 MiB. Runtime data after cache clear 19,971 bytes; 51.5 MB test cache removed.

## Earlier lifecycle and security evidence

The 3.1.0 lifecycle implementation remains unchanged in Rust for 3.3.0: hidden `--attach` supervisor, named mutex, own-executable `--serve` child with null stdio, Discord process watch at ~1.5 second cadence, 2 second exit grace, 12 second child force-stop, no tray feature/icon/menu in MiniChat. Sunbird `launcher.conf` has `tray_icon=false`; Discord shortcuts target `sunbird.exe`; both MiniChat Helper shortcuts use `--attach`. These were verified live on 3.1.0 and normal `--attach` start was rechecked for 3.3.0. Backups of original shortcuts and notification-icon registry values remain only in `%TEMP%`.

## Residual risk and notes

- Reply click works only for messages inside the loaded history window (the latest 50). Older targets show a local status and are not fetched or opened in Discord. In the live sample 3 of 28 reply previews targeted older history. A link inside a reply snippet may both open externally and bubble to the row jump button.
- Direct mention highlighting handles personal user mentions only. `@everyone`, `@here` and role mentions are not treated as direct personal mentions.
- Server tag pills and `primary_guild` enrichment were removed on request. Only role-colored names remain; profile effect badges, custom guild badge artwork, avatar decorations, boost badges and display-name gradients are not replicated.
- Role color resolution depends on Phoenix's internal cache shape; if it changes, the REST roles fallback may still provide guild roles but member role IDs may be unavailable and names fall back to default text. This never blocks messaging.
- The Light palette is built into the custom lavender theme from the user's reference; Dark is the Discord default dark palette with a subtle reply-only tint and stronger amber direct-mention tint. No dynamic theme sampling exists.
- GNU ld on the local Rust GNU + WinLibs release emitted `.rsrc merge failure: multiple non-default manifests`; installed binary showed correct icon, window, WebView2 and all features above. CI uses MSVC as the reference toolchain.
- These checks reduce risk but do not prove software vulnerability-free. WebView2, Discord Phoenix, Sunbird and the Cargo dependency tree remain third-party components. RustSec results are point-in-time.
