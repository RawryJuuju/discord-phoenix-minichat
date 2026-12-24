'use strict';

// MiniChat's interface is English only. Electron ships roughly 50 locale packs
// for its native Chromium resources; keep just en-US.pak in packaged builds.
const fs = require('node:fs');
const path = require('node:path');

const target = path.resolve(process.argv[2] || path.join(__dirname, '..', 'companion', 'dist', 'MiniChatHelper-win32-x64'));
const localesDir = path.join(target, 'locales');
const keep = new Set(['en-US.pak']);

if (!fs.existsSync(localesDir)) {
  console.error('prune-dist: locales directory not found at ' + localesDir);
  process.exit(1);
}

let removed = 0;
let bytes = 0;
for (const entry of fs.readdirSync(localesDir, { withFileTypes: true })) {
  if (!entry.isFile() || keep.has(entry.name) || !entry.name.endsWith('.pak')) continue;
  const fullPath = path.join(localesDir, entry.name);
  bytes += fs.statSync(fullPath).size;
  fs.unlinkSync(fullPath);
  removed += 1;
}

console.log('prune-dist: removed ' + removed + ' unused locale packs (' + (bytes / 1048576).toFixed(1) + ' MB), kept ' + Array.from(keep).join(', '));
