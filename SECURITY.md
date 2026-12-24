# Security

## Reporting a vulnerability

Please do not publish exploit details in a public issue. Use GitHub's private vulnerability reporting form on the repository's Security tab, or open a minimal issue asking for a private contact channel. Include the MiniChat version, Windows version, Sunbird version and steps to reproduce.

## Security model

- **No Discord credentials in this repository.** MiniChat runs inside Sunbird and uses Sunbird's existing Discord session. The helper never logs in to Discord and does not store Discord tokens.
- **Loopback bridge only.** The Electron helper HTTP server listens on `127.0.0.1:37821`. Requests must include the local `X-MiniChat-Token` header. That fixed token is a loopback handshake value present in the open-source code; it is not an account credential or an authentication boundary against a local process that can already read the user's files.
- **Channel-scoped renderer IPC.** Every helper IPC call maps `event.sender.id` to the channel that owns that window. A renderer cannot ask the plugin to read or act on another channel. IPC payloads are type checked and bounded before reaching Discord.
- **Context isolation.** The renderer is loaded from a local file with a restrictive Content Security Policy, no Node integration and a preload context bridge. User messages are inserted with DOM text nodes, not raw HTML. Custom emoji images come from the Discord CDN and are restricted to HTTPS URLs.
- **Debug endpoints are off by default.** Setting `MINICHAT_HELPER_DEBUG=1` before launch enables extra localhost debugging routes that can evaluate JavaScript and capture screenshots in helper windows. Do not run with this flag on an untrusted or shared desktop. Normally packaged helpers started without the flag return HTTP 404 for debug paths.
- **Local data.** Runtime files live in `%APPDATA%\MiniChatHelper`: window bounds per channel, display zoom preference and logs. Logs contain channel IDs, counts and lifecycle events, not message text. Delete this folder to remove local helper state.
- **Outbound network.** Standard emoji data is bundled. Custom emoji images are fetched from `cdn.discordapp.com`. General message attachments and embeds point to links provided by Discord. The project has no telemetry or third-party analytics server.

## Supported versions

Only the latest tagged MiniChat version receives security fixes. The plugin and helper version must match because their local IPC and bridge contract is versioned together.

## Scope

Vulnerabilities in Discord, Discord Phoenix, Sunbird, Electron upstream or the emoji-data dataset should be reported to their respective projects. MiniChat-specific issues include channel isolation, helper bridge exposure, injection through message rendering and unsafe packaging defaults.
