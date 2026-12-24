"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const plugin = fs.readFileSync(path.join(root, "src", "MiniChat.js"), "utf8");
const main = fs.readFileSync(path.join(root, "companion", "main.js"), "utf8");
const preload = fs.readFileSync(path.join(root, "companion", "preload.js"), "utf8");
const renderer = fs.readFileSync(path.join(root, "companion", "app", "renderer.js"), "utf8");
const html = fs.readFileSync(path.join(root, "companion", "app", "index.html"), "utf8");
const style = fs.readFileSync(path.join(root, "companion", "app", "style.css"), "utf8");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const companionPkg = JSON.parse(fs.readFileSync(path.join(root, "companion", "package.json"), "utf8"));

test("plugin and helper share the same version, port, and loopback bridge token", () => {
  assert.equal(pkg.version, "2.5.1");
  assert.equal(companionPkg.version, "2.5.1");
  assert.equal(pkg.author, "RawryJuuju");
  assert.equal(companionPkg.author, "RawryJuuju");
  assert.match(plugin, /@author RawryJuuju/);
  assert.match(plugin, /@version 2\.5\.1/);
  assert.match(plugin, /HELPER_BASE = "http:\/\/127\.0\.0\.1:37821"/);
  assert.match(main, /PORT = Number\(process\.env\.MINICHAT_HELPER_PORT \|\| 37821\)/);
  const pluginToken = plugin.match(/HELPER_TOKEN = "([^"]+)"/)[1];
  const mainToken = main.match(/TOKEN = process\.env\.MINICHAT_HELPER_TOKEN \|\| '([^']+)'/)[1];
  assert.equal(pluginToken, mainToken);
  assert.ok(pluginToken.length >= 16);
  assert.match(plugin, /@permissions gateway discord http/);
  assert.match(main, /server\.listen\(PORT, HOST/);
  assert.match(main, /const HOST = '127\.0\.0\.1'/);
});

test("helper opts into pop-out window behavior: separate windows, always-on-top, free resize", () => {
  assert.match(main, /new BrowserWindow\(/);
  assert.match(main, /resizable: true/);
  assert.match(main, /frame: false/);
  assert.match(main, /minWidth: 320/);
  assert.match(main, /minHeight: 260/);
  assert.match(main, /alwaysOnTop/);
  assert.match(main, /if \(alwaysOnTop\) win\.setAlwaysOnTop\(true, 'screen-saver'\)/);
  assert.doesNotMatch(main, /win\.moveTop\(\)/);
  assert.match(main, /windows\.set\(channelId, win\)/);
  assert.match(main, /type: 'closed', channelId/);
  assert.match(main, /\/close-all/);
});

test("helper bridge exposes the endpoints the plugin calls and keeps auth on every route", () => {
  for (const endpoint of ["/health", "/windows", "/open", "/state", "/send-result", "/autocomplete-result", "/close", "/close-all", "/commands"]) {
    assert.ok(main.includes("'" + endpoint + "'"), "missing helper endpoint " + endpoint);
  }
  const tokenCheck = main.indexOf("req.headers['x-minichat-token'] !== TOKEN");
  assert.ok(tokenCheck > 0);
  assert.ok(tokenCheck < main.indexOf("url.pathname === '/health'"));
  assert.match(main, /commands: picked, windows: Array\.from\(windows\.keys\(\)\)/);
});

test("user close is queued as a user action, not as a plugin-requested close", () => {
  const closeBlock = main.slice(main.indexOf("ipcMain.on('mini:close'"), main.indexOf("ipcMain.on('mini:minimize'"));
  assert.match(closeBlock, /closeWindow\(channelId, false\)/);
  assert.match(main, /else closingByPlugin\.delete\(channelId\)/);
  assert.match(main, /ipcMain\.on\('mini:minimize'/);
  assert.match(main, /win\.minimize\(\)/);
});

test("new pop-out commands are wired end-to-end: minimize, jump, reaction, edit, delete, typing, autocomplete", () => {
  for (const ipc of ["mini:minimize", "mini:jump", "mini:react", "mini:edit", "mini:delete", "mini:typing", "mini:autocomplete"]) {
    assert.ok(main.includes("'" + ipc + "'"), "main missing IPC " + ipc);
  }
  for (const api of ["minimize", "jump", "react", "edit", "remove", "typing", "autocomplete", "onAutocompleteResult"]) {
    assert.ok(preload.includes(api + ":"), "preload missing " + api);
  }
  assert.match(plugin, /if \(cmd\.type === "react"\)/);
  assert.match(plugin, /if \(cmd\.type === "edit"\)/);
  assert.match(plugin, /if \(cmd\.type === "delete"\)/);
  assert.match(plugin, /if \(cmd\.type === "typing"\)/);
  assert.match(plugin, /if \(cmd\.type === "autocomplete"\)/);
  assert.match(plugin, /if \(cmd\.type === "jump"\)/);
  assert.match(plugin, /phoenix\.gateway\.typingStart/);
  assert.match(plugin, /phoenix\.gateway\.messageReactionAdd/);
  assert.match(renderer, /id="jump-chat-btn"|jumpChat: byId\('jump-chat-btn'\)/);
  assert.match(html, /id="min-btn"/);
  assert.match(html, /id="typing"/);
  assert.match(html, /id="mention-popup"/);
});

test("reply is wired from renderer through preload to Discord message_reference", () => {
  assert.match(html, /id="reply-banner"/);
  assert.match(html, /id="reply-cancel-btn"/);
  assert.match(renderer, /ui\.replyTo = \{/);
  assert.match(renderer, /title: 'Reply'/);
  assert.match(renderer, /api\.send\(text, requestId, replyToMessageId\)/);
  assert.match(renderer, /Reply sent/);
  assert.match(preload, /send: \(text, requestId, replyToMessageId\) => ipcRenderer\.send\('mini:send', \{ text, requestId, replyToMessageId: replyToMessageId \|\| '' \}\)/);
  const sendBlock = main.slice(main.indexOf("ipcMain.on('mini:send'"), main.indexOf("ipcMain.on('mini:refresh'"));
  assert.match(sendBlock, /const replyToMessageId = typeof payload\.replyToMessageId === 'string'/);
  assert.match(sendBlock, /queue\.push\(\{ type: 'send', channelId, text, replyToMessageId, requestId/);
  assert.match(plugin, /payload\.message_reference = \{ message_id: replyToMessageId, fail_if_not_exists: false \}/);
  assert.match(plugin, /if \(replyToMessageId && !\/\^\\d\{5,25\}\$\/\.test\(replyToMessageId\)\)/);
  assert.match(plugin, /avatarUrl: avatarUrlFor\(ref\.author\)/);
  assert.match(renderer, /if \(message\.replyTo\) cls\.push\('has-reply'\)/);
  assert.match(renderer, /if \(reply\) row\.append\(reply\)/);
  assert.match(renderer, /class: 'reply-hook'/);
  assert.match(renderer, /makeReplyAvatar\(replyTo\)/);
  assert.match(style, /\.message\.has-reply > \.reply \{ grid-column: 1 \/ -1; \}/);
});

test("message hover shows one quick reaction, joy_cat, instead of the old picker", () => {
  assert.match(renderer, /const QUICK_REACTION = '😹'/);
  assert.match(renderer, /class: 'quick-react' \+ \(mineQuick \? ' active' : ''\)/);
  assert.match(renderer, /function quickReact\(messageId\)/);
  assert.match(renderer, /sendReaction\(messageId, QUICK_REACTION\)/);
  assert.match(renderer, /reaction\.emojiName === emojiName/);
  assert.doesNotMatch(renderer, /REACTION_PRESETS|toggleReactionPicker|chooseReaction|reactionPickerFor/);
  assert.doesNotMatch(html, /reaction-picker/);
  assert.doesNotMatch(html, /smile/);
});

test("display zoom has two titlebar buttons, scales web contents only, and persists the level", () => {
  assert.match(html, /id="zoom-out-btn"/);
  assert.match(html, /id="zoom-in-btn"/);
  for (const api of ["zoomIn", "zoomOut", "getZoom", "onZoomChanged"]) {
    assert.ok(preload.includes(api + ":"), "preload missing " + api);
  }
  assert.match(main, /const ZOOM_STEPS = \[0\.8, 0\.9, 1\.0, 1\.1, 1\.25, 1\.5\]/);
  assert.match(main, /const prefsPath = path\.join\(dataDir, 'preferences\.json'\)/);
  assert.match(main, /win\.webContents\.setZoomFactor\(zoomFactor\(\)\)/);
  assert.match(main, /ipcMain\.on\('mini:zoom-in'/);
  assert.match(main, /ipcMain\.on\('mini:zoom-out'/);
  assert.match(main, /ipcMain\.handle\('mini:get-zoom'/);
  assert.match(main, /loadPreferences\(\);/);
  assert.match(main, /win\.webContents\.send\('zoom-changed', info\)/);
  assert.match(renderer, /function applyZoomInfo\(info, announce\)/);
  assert.match(renderer, /els\.zoomOut\.disabled = atMin/);
  assert.match(renderer, /api\.zoomOut\(\)/);
  assert.match(renderer, /api\.zoomIn\(\)/);
  assert.match(renderer, /api\.onZoomChanged\(\(info\) => applyZoomInfo\(info, true\)\)/);
  assert.match(renderer, /\.then\(\(\) => api\.getZoom\(\)\)/);
  assert.match(style, /\.icon-btn:disabled \{ opacity: 0\.32; cursor: default; \}/);
});

test("renderer is isolated from Node and only talks through the narrow preload bridge", () => {
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /preload: path\.join\(__dirname, 'preload\.js'\)/);
  assert.match(preload, /contextBridge\.exposeInMainWorld\('minichat'/);
  for (const api of ["getState", "send", "refresh", "close", "minimize", "jump", "react", "edit", "remove", "typing", "autocomplete", "openExternal", "onState", "onSendResult", "onAutocompleteResult"]) {
    assert.ok(preload.includes(api + ":"), "preload missing " + api);
  }
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /script-src 'self'/);
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(renderer, /\brequire\(/);
  assert.doesNotMatch(renderer, /\beval\(/);
});

test("renderer keeps the draft while pending, clears on success, and reports errors", () => {
  assert.match(renderer, /ui\.pending = \{ requestId, text: rawText, sentText: text, replyToMessageId \}/);
  assert.match(renderer, /api\.send\(text, requestId, replyToMessageId\)/);
  assert.match(renderer, /if \(result\.ok === true\) \{/);
  assert.match(renderer, /if \(els\.input\.value === was\.text\) \{/);
  assert.match(renderer, /showStatus\(result\.error \|\| 'Failed to send message\.', 'error'\)/);
  assert.match(renderer, /event\.key === 'Enter' && !event\.shiftKey/);
  assert.match(renderer, /MAX_CHARS = 2000/);
});

test("Discord emoji picker is searchable, has a bundled standard catalog, and loads server emojis through the bridge", () => {
  const emojiData = fs.readFileSync(path.join(root, "companion", "app", "discord-emojis.js"), "utf8");
  assert.match(html, /id="emoji-picker"/);
  assert.match(html, /id="emoji-search"/);
  assert.match(html, /id="emoji-picker-close"/);
  assert.match(html, /src="discord-emojis\.js"/);
  assert.match(emojiData, /iamcal\/emoji-data/);
  assert.match(emojiData, /"c":"😹","n":"joy_cat"/);
  assert.ok((emojiData.match(/"n":/g) || []).length > 1500, "standard emoji catalog should be substantial");
  assert.match(renderer, /title: 'Choose a Discord emoji'/);
  assert.match(renderer, /function openEmojiPicker\(messageId\)/);
  assert.match(renderer, /function renderEmojiPicker\(\)/);
  assert.match(renderer, /function chooseEmojiReaction\(entry\)/);
  assert.match(renderer, /api\.listEmojis\(requestId\)/);
  assert.match(renderer, /api\.onEmojiResult\(onEmojiResult\)/);
  assert.match(renderer, /window\.MiniEmojiData/);
  assert.match(renderer, /Server emojis/);
  assert.match(renderer, /No emojis match/);
  assert.match(renderer, /title: ':' \+ entry\.name \+ ':', 'aria-label': ':' \+ entry\.name \+ ':'.*\r?\n\s+text: entry\.char,/);
  assert.match(preload, /listEmojis: \(requestId\) => ipcRenderer\.send\('mini:list-emojis', \{ requestId \}\)/);
  assert.match(preload, /onEmojiResult: \(callback\)/);
  assert.match(main, /url\.pathname === '\/emoji-result'/);
  assert.match(main, /ipcMain\.on\('mini:list-emojis'/);
  const sendBlock = main.slice(main.indexOf("ipcMain.on('mini:list-emojis'"), main.indexOf("ipcMain.on('mini:open-external'"));
  assert.match(sendBlock, /queue\.push\(\{ type: 'emojis', channelId, requestId, ts: Date\.now\(\) \}\)/);
  assert.match(plugin, /if \(cmd\.type === "emojis"\)/);
  assert.match(plugin, /async function handleEmojiList\(cmd\)/);
  assert.match(plugin, /FROM guild_emojis WHERE k = '00' \|\| \? LIMIT 1/);
  assert.match(plugin, /async function emojiResult\(channelId, requestId, ok, items, error\)/);
});

test("packaging prunes unused Electron locale packs and keeps en-US", () => {
  assert.match(companionPkg.scripts.package, /node \.\.\/scripts\/prune-dist\.cjs/);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "minichat-prune-"));
  try {
    const locales = path.join(tmp, "locales");
    fs.mkdirSync(locales);
    for (const name of ["en-US.pak", "fr.pak", "de.pak"]) fs.writeFileSync(path.join(locales, name), name);
    fs.writeFileSync(path.join(locales, "notes.txt"), "keep non-locale files");
    const output = execFileSync(process.execPath, [path.join(root, "scripts", "prune-dist.cjs"), tmp], { encoding: "utf8" });
    assert.deepEqual(fs.readdirSync(locales).sort(), ["en-US.pak", "notes.txt"]);
    assert.match(output, /removed 2 unused locale packs/);
    assert.match(output, /kept en-US\.pak/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("active pop-out interface copy is English", () => {
  for (const text of [html, renderer, main, plugin]) {
    assert.doesNotMatch(text, /Memuat|Membalas|Menyimpan|Menghapus|Mengirim|Pesan terbaru|Tutup pop-out|Perkecil tampilan|Perbesar tampilan|Jumlah pesan|Selalu di atas|Gagal mengirim|Pesan terlalu panjang/);
  }
  for (const text of ["Loading channel...", "Open in Discord and close pop-out", "Reload messages", "Zoom out", "Zoom in", "Minimize window", "Close pop-out", "Cancel reply", "Write a message", "Send message (Enter)"]) {
    assert.ok(html.includes(text), "missing English HTML label: " + text);
  }
  for (const text of ["Today", "Yesterday", "Reply sent", "Message edited", "Message deleted", "Reaction sent", "Display size ", "Could not connect to MiniChat Helper."]) {
    assert.ok(renderer.includes(text), "missing English renderer label: " + text);
  }
  for (const text of ["Message count", "Always on top", "MiniChat window theme", "Failed to load:", "Message is too long."]) {
    assert.ok(plugin.includes(text), "missing English plugin copy: " + text);
  }
  assert.ok(main.includes("Open pop-outs from the MiniChat button in Discord"));
  assert.match(renderer, /DateTimeFormat\('en-US'/);
});

test("repo files contain no em dash and no debug-only logging in plugin source", () => {
  assert.doesNotMatch(plugin, /\u2014/);
  assert.doesNotMatch(renderer, /\u2014/);
  assert.doesNotMatch(plugin, /console\.(log|debug)\(/);
  assert.match(plugin, /phoenix\.log\.warn\(/);
});
