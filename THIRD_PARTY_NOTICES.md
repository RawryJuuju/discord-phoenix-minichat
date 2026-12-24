# Third-party notices

MiniChat's own source is licensed under the MIT License in [LICENSE](LICENSE). It depends on or bundles the following third-party material.

## emoji-data

`companion/app/discord-emojis.js` is generated from the emoji-data dataset at https://github.com/iamcal/emoji-data . Only the character, short name, aliases, group and descriptive name are included. The generated catalog is used to display and search standard Unicode emojis in MiniChat's picker. Character artwork is rendered by the operating system's emoji font, not shipped in this repository.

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

## Electron, Electron Packager and packaged dependencies

The helper is built with Electron (MIT) and Electron Packager (BSD-2-Clause). Running `npm ci` in `companion/` installs those development tools and their transitive dependencies under their own licenses. Packaged builds include Electron's license files and dependencies as produced by Electron Packager. See `companion/package-lock.json` for exact development dependency versions.

## Discord, Discord Phoenix and Sunbird

Discord, Discord Phoenix and Sunbird are not part of this repository and remain under their own terms. MiniChat is an independent community project and is not affiliated with or endorsed by Discord.
