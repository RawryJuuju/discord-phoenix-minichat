# Third-party notices

MiniChat's own source is licensed under the MIT License in [LICENSE](LICENSE). It uses the following third-party material.

## emoji-data

`helper/app/discord-emojis.js` is generated from the emoji-data dataset at https://github.com/iamcal/emoji-data . Only the character, short name, aliases, group and descriptive name are included. The generated catalog is used to display and search standard Unicode emojis in MiniChat's picker. Character artwork is rendered by the operating system's emoji font, not shipped in this repository.

```
The MIT License (MIT)

Copyright (c) 2013 Cal Henderson

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Rust helper, Tauri and WebView2

The native helper is built with Rust and Tauri 2. Direct dependencies declared in `helper/Cargo.toml` (resolved versions in `helper/Cargo.lock`):

| Crate | License |
| --- | --- |
| `tauri`, `tauri-build`, `tauri-plugin-single-instance` | MIT OR Apache-2.0 |
| `serde`, `serde_json` | MIT OR Apache-2.0 |
| `tiny_http` | MIT OR Apache-2.0 |
| `url` | MIT OR Apache-2.0 |
| `subtle` | BSD-3-Clause |

Tauri pulls in additional transitive crates such as `wry`, `tao`, `webview2-com`, `windows-sys`, `tokio`, `tracing` and others under their own permissive licenses. Their exact versions are pinned in `helper/Cargo.lock`; license texts are available from each crate's package metadata and source. Building with Cargo respects the license notices of every included dependency.

On Windows, Tauri renders through **Microsoft Edge WebView2**, an operating system component subject to Microsoft's terms. MiniChat does not redistribute the WebView2 runtime or Chromium. Microsoft Edge WebView2 Evergreen Runtime is already present on the verified machine. Tauri also uses standard Windows system libraries such as `shell32.dll`, `kernel32.dll` and `user32.dll`.

## Discord, Discord Phoenix and Sunbird

Discord, Discord Phoenix and Sunbird are not part of this repository and remain under their own terms. MiniChat is an independent community project and is not affiliated with or endorsed by Discord.
