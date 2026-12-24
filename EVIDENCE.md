# MiniChat 2.5.0 verification evidence

Last updated: 24 December 2026. This public record contains no Discord account tokens or private message content. Detailed screenshots and raw helper logs remain local and are excluded by `.gitignore`.

## Release identity

| Artifact | SHA-256 | Notes |
| --- | --- | --- |
| `src/MiniChat.js` and installed plugin | `ECC9EB3B35EBB785A4DBB6EC837B3CA3A5C4B4C61FB698AB9AFE71A86A65C3F3` | 55,487 bytes, version 2.5.0 |
| Packaged `MiniChatHelper.exe` | `8A791B008BE717AABAFAE4369CB10CCF751DB8D7B53BBC6D4091147175BAF1E8` | final rebuild with English package metadata |
| Packaged `resources/app.asar` | `4FBC2D33CB970BE2CF9AD4DFD159BD18938FBFC30196791593FFB223D28889B5` | 352,439 bytes |

The installed plugin was byte-identical to `src/MiniChat.js` after deployment. Final helper launch: normal mode, version 2.5.0, PID 15120, `windows=[]`, `preferences.json` zoom index 2 (100%). The debug endpoint returned HTTP 404 without debug environment flags.

## Automated checks

- `npm test`: **53/53 passing**.
  - 34 plugin tests in `tests/minichat.test.cjs`.
  - 6 markdown and HTML sanitization tests in `tests/markdown.test.cjs`.
  - 13 helper contract and English-copy tests in `tests/helper-contract.test.cjs`.
- `npm run check`: clean syntax checks for the plugin, main process, preload, renderer, markdown renderer and bundled emoji catalog.
- GitHub Actions CI: **success** on Node.js 22 and Node.js 24 for commit `f717fed` (Windows runner, syntax checks and full test suite). The first CI run exposed a CRLF-sensitive test regex; the test now accepts LF and CRLF, and `.gitattributes` normalizes text files to LF.
- New emoji tests:
  - Mock Phoenix store `guild_emojis` row is queried with a bound guild ID. Available static and animated emojis are returned with PNG or GIF CDN URLs; unavailable emojis are filtered out.
  - DM without a guild returns an empty server-emoji list without reading the store.
  - Picker markup, bridge API, queue command, helper endpoint and bundled catalog count are asserted by contract tests.
  - Standard emoji button titles use the emoji name, which guards the bug found during live testing where buttons briefly had `:undefined:` titles.
  - English UI copy checks protect translated static and dynamic strings.

## Live emoji picker and English UI verification

Environment: Windows x64, Discord Phoenix through Sunbird, packaged MiniChat Helper 2.5.0 in opt-in local debug mode for DOM observation. Testing used a dedicated test channel with one available custom server emoji.

1. Opened a pop-out from the channel header. The title bar tooltips were English: `Open in Discord and close pop-out`, `Reload messages`, `Zoom out (100%)`, `Zoom in (100%)`, `Minimize`, `Close pop-out`. Composer placeholder: `Message #k`. Reply cancel title: `Cancel reply`. Empty state title: `No messages yet`.
2. Sent a temporary own message. Hover action titles were `Reply`, `Add reaction 😹 :joy_cat:`, `Choose a Discord emoji`, `Edit message`, `Delete message`.
3. Clicked `Choose a Discord emoji`. The picker opened with title `Discord emojis`, search placeholder `Search Discord emojis`, and footer `Standard Discord emojis and this server's custom emojis`.
4. Before search, sections included `SERVER EMOJIS` first with one custom animated emoji rendered from the Discord CDN, followed by the standard groups: `SYMBOLS`, `ACTIVITIES`, `FLAGS`, `TRAVEL & PLACES`, `FOOD & DRINK`, `ANIMALS & NATURE`, `PEOPLE & BODY`, `OBJECTS`, `SMILEYS & EMOTION`. Total choices: 1,915 (1,914 standard plus one custom server emoji).
5. Search `fire` returned ten matches including `:fire:` with character 🔥; server emojis not matching were hidden. Clicking `:fire:` closed the picker and sent a standard reaction. Discord state reported emoji `🔥`, count 2, `me=true`, and the pop-out status read `Reaction sent` (verified in state); chip title became `Remove reaction :🔥:`.
6. Reopened the picker on the same message. It now showed `RECENTLY USED` with `:fire:` first, then `SERVER EMOJIS` and standard groups. Clicking the custom emoji `:1_:` closed the picker and added the animated custom server reaction. Discord state showed emoji name `1_`, animated true, `me=true`, with a CDN GIF URL; chip title `Remove reaction :1_:`.
7. Captured a local screenshot of the open English picker with Recent, Server Emojis and Symbols visible. Screenshot is kept local because chat windows may reveal member content.
8. Closed the picker with its close button and verified the hidden class. Clicked each reaction chip once to remove fire and custom reactions; state had no reactions left. Deleted the temporary message through the English confirmation `Delete this message from Discord?`; state no longer contained the message. A read-only cache query for that test message returned zero rows.

## Live display zoom verification (v2.4 regression, carried into 2.5)

Pop-out window at 100% had saved bounds 390 x 583, `devicePixelRatio=1`, CSS viewport 390 x 583. A real mouse click on the title bar magnifier-plus changed `devicePixelRatio` to 1.1, CSS viewport to 355 x 530, displayed a 110% zoom status in the then-current build, and persisted zoom index 3. At the same time `/debug/bounds` remained 390 x 583 at the same position, so only display content scaled.

Additional clicks reached 125% (DPR 1.25, CSS width 312) and 150% (DPR 1.5, CSS width 260, plus button disabled while minus stayed enabled). Stepping down reached 80% (DPR 0.8, CSS width 487, minus button disabled). Returning to 110% and restarting the helper reopened the pop-out already at DPR 1.1 and CSS width 355, with the zoom tooltip confirming 110%. Preference was then restored to 100%. The zoom labels are now English: `Zoom in (percent)`, `Zoom out (percent)`, status `Display size percent`.

## Known boundaries

- File upload, drag-and-drop, pasted images and voice notes are not implemented. The installed Sunbird JavaScript plugin API lacks raw binary request/response body support required for multipart uploads; upstream reports referenced in README.
- Live custom emoji verification used an available server emoji from the current guild. A guild with no cached emoji row naturally shows only standard emojis.
- Reply live testing in earlier versions used the tester's own message. Replies to other accounts use the same `message_reference` payload and validation covered by automated tests.
- Dark theme and a few settings variants are covered by contract tests and prior versions; the latest full live picker pass used Light theme.
