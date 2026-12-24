# Security

## Reporting a vulnerability

Please do not publish exploit details in a public issue. Use GitHub's private vulnerability reporting form on the repository's Security tab, or open a minimal issue asking for a private contact channel. Include the MiniChat version, Windows version, WebView2 version and steps to reproduce.

## Security model for the Rust helper 3.x

- **No Discord credentials in this repository.** MiniChat runs inside Sunbird and uses Sunbird's existing Discord session. The Rust helper never logs in to Discord, never reads Discord tokens and stores no Discord account data.
- **No Node.js or Electron runtime.** The helper is a native Rust executable using Tauri 2 and the system Microsoft Edge WebView2. The embedded browser is not bundled Chromium, and the renderer has no Node.js, filesystem, shell or process APIs.
- **Loopback bridge only.** The Rust HTTP bridge binds only `127.0.0.1` on the configured port (default 37821). Requests require the `X-MiniChat-Token` header; comparison uses constant-time `subtle::ConstantTimeEq`. The Host header must be `127.0.0.1:<port>` or `localhost:<port>`, which blocks DNS rebinding. No CORS headers are sent. The token is a fixed local handshake value visible in open source, not a Discord credential or a boundary against a process that can already read the user's files.
- **Small bridge surface.** Allowed routes are `/health`, `/windows`, `/open`, `/state`, `/send-result`, `/autocomplete-result`, `/emoji-result`, `/close`, `/close-all` and `/commands`. There are no eval, screenshot, mouse injection, arbitrary filesystem or debug introspection endpoints. The previous Electron debug endpoints were removed. Request bodies are limited to 4 MiB and must be JSON objects. Channel IDs must be 5 to 25 digits. The outgoing renderer command queue is capped at 512 entries.
- **Channel-scoped renderer commands.** Every Tauri command reads the window label injected by Tauri and derives its channel from `minichat-<digits>`. The renderer never supplies a channel ID. All 16 commands validate ownership before doing work, so one pop-out cannot read or act on another channel even if the renderer is compromised.
- **Input validation in Rust.** Renderer inputs are bounded before queueing: request IDs are 1 to 128 ASCII alphanumeric, dot, dash or underscore characters; message IDs are 5 to 25 digits; message text is at most 32 KiB; emoji payloads at most 512 bytes and control-character free; autocomplete queries are stripped of control characters and capped at 40 characters. External links must be valid HTTP or HTTPS URLs up to 4096 bytes and open through `ShellExecuteW`; no shell command is built from renderer input.
- **Least-privilege WebView capability.** `helper/capabilities/default.json` matches only `minichat-*` windows and grants only `core:event:allow-listen`, `core:event:allow-unlisten` and `core:window:allow-start-dragging`. There are no shell, filesystem, HTTP, dialog, process or `core:default` capabilities. Tauri's devtools, browser extensions and built-in zoom hotkeys are disabled in the Rust window builder.
- **Strict content security policy.** Both Tauri configuration and the bundled HTML set `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src https: http: data:; media-src https: http:; connect-src ipc: http://ipc.localhost; font-src 'self'`. There is no `unsafe-eval`, wildcard script source or remote script. Only bundled local scripts load. The bridge freezes its API object and defines a non-writable, non-configurable `window.minichat`.
- **Message rendering.** Markdown rendering escapes HTML first and builds only sanitized link, code, emoji and mention markup. Message and embed HTML sinks receive only `renderMarkdown` output. External anchors carry `rel="noopener noreferrer"`; clicks are intercepted and opened by the Rust command instead of navigating the WebView. Images use `referrerPolicy = no-referrer`.
- **Local data.** Runtime files live in `%APPDATA%\MiniChatHelper`: window bounds per channel, display zoom preference and logs. Logs contain channel IDs and lifecycle/state counts, not message text or tokens. Delete that folder to remove local helper state.
- **Outbound network.** Standard emoji data is bundled. Custom emoji images and message attachments come from Discord CDN/URLs already present in Discord messages. The helper has no telemetry or analytics server. Its bridge makes no outbound HTTP calls.

## Supply chain and verification

- Rust dependencies are pinned by `helper/Cargo.lock` (Tauri 2.13.1 and its transitive set). The renderer uses no npm dependencies; tests use Node built-ins only.
- The repository is checked by automated tests plus Rust formatting, linting, unit tests and `cargo audit` against the RustSec advisory database. The exact latest results and any accepted residual risk are recorded in [EVIDENCE.md](EVIDENCE.md).
- WebView2 Evergreen Runtime is maintained and updated by Microsoft through Windows/Edge updates. Keep Windows and Edge WebView2 updated.

## Supported versions

Only the latest release receives security fixes. Plugin and helper versions must match because their bridge contract is versioned together.

## Scope

Vulnerabilities in Discord, Discord Phoenix, Sunbird, WebView2, Tauri upstream or the emoji-data dataset should be reported to their projects. MiniChat-specific issues include channel isolation, bridge exposure, WebView capability/CSP mistakes, injection through rendering, external URL opening and unsafe packaging defaults.
