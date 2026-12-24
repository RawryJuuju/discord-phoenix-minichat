"use strict";

// Node-only test harness. Runs the real MiniChat.js source against:
//  - a mocked phoenix.* host (settings, gateway, discord, toast, icons)
//  - a mocked in-memory MiniChat Helper HTTP bridge (same endpoints/shapes as helper/src/main.rs)
// No WebView window or real network is involved here.

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PLUGIN_PATH = path.join(__dirname, "..", "src", "MiniChat.js");
const SOURCE = fs.readFileSync(PLUGIN_PATH, "utf8");
const HELPER_BASE = "http://127.0.0.1:37821";
const HELPER_TOKEN = "mc2_local_7f3a9d5e4b1c8a62";

const DEFAULT_SETTINGS = {
  maxMessages: 50,
  alwaysOnTop: true,
  windowTheme: "light"
};

function response(body, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json() { return body; },
    text() { return typeof body === "string" ? body : JSON.stringify(body); }
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function flush(rounds = 10) {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setImmediate(resolve));
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

async function waitFor(check, options = {}) {
  const timeout = options.timeout || 1500;
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeout) {
    try {
      const result = check();
      if (result) return result;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 8));
  }
  throw new Error("waitFor timed out" + (lastError ? ": " + lastError.message : ""));
}

function defaultChannels() {
  return {
    "111": { id: "111", type: 0, name: "umum", guild_id: "g1" },
    "222": { id: "222", type: 0, name: "acak", guild_id: "g1" },
    "333": { id: "333", type: 1, recipients: [{ id: "rina", username: "rina", global_name: "Rina" }] },
    "444": { id: "444", type: 3, name: "Trio Seru", recipients: [{ id: "rina", username: "rina" }, { id: "bima", username: "bima" }] }
  };
}

function makeRawMessage(overrides = {}) {
  const id = overrides.id || String(1000 + Math.floor(Math.random() * 90000));
  return Object.assign({
    id,
    channel_id: "111",
    content: "message",
    timestamp: new Date(2026, 11, 24, 4, 5, 0).toISOString(),
    author: { id: "a1", username: "budi", global_name: "Budi" },
    attachments: [],
    embeds: [],
    mentions: [],
    sticker_items: [],
    reactions: [],
    type: 0,
    edited_timestamp: null
  }, overrides);
}

function createHost(options = {}) {
  const values = Object.assign({}, DEFAULT_SETTINGS, options.settings || {});
  const settingSpecs = {};
  const logs = [];
  const toasts = [];
  const listeners = new Map();
  const unloads = [];
  const accountSwitches = [];
  const headerButtons = [];
  const requests = [];
  const helperCalls = [];
  const commandResults = [];
  const autocompleteResults = [];
  const emojiResults = [];
  const openedUrls = [];
  const storeCalls = [];
  const stateHistory = [];

  const here = Object.assign({ channelId: "111", userId: "me" }, options.here || {});
  let channels = clone(options.channels || defaultChannels());
  let messagesByChannel = clone(options.messagesByChannel || {});
  let membersByGuild = clone(options.membersByGuild || {
    g1: [
      { user: { id: "u-rina", username: "rina", global_name: "Rina" }, nick: null },
      { user: { id: "u-bima", username: "bima", global_name: "Bima", avatar: "a_xyz" }, nick: "Bim" },
      { user: { id: "u-dewi", username: "dewi", global_name: "Dewi" }, nick: null }
    ]
  });
  let guildEmojis = clone(options.guildEmojis || {
    g1: [
      { id: "7001", name: "pepe", animated: false, available: true },
      { id: "7002", name: "partyparrot", animated: true, available: true },
      { id: "7003", name: "gone", animated: false, available: false }
    ]
  });
  let guildRoles = clone(options.guildRoles || {});
  let getHandler = options.get || null;
  let postHandler = options.post || null;
  let putHandler = options.put || null;
  let patchHandler = options.patch || null;
  let deleteHandler = options.remove || null;
  let helperDown = false;
  let helperDelay = options.helperDelay || 0;

  const helper = {
    windows: new Set(),
    states: new Map(),
    commands: [],
    down: false,
    restarts: 0,
    calls: helperCalls,
    getState(channelId) { return helper.states.get(channelId) || null; },
    getStateHistory(channelId) { return stateHistory.filter((item) => item.channelId === channelId); },
    stateHistory,
    commandResults,
    autocompleteResults,
    emojiResults,
    openedUrls,
    pushCommand(command) { helper.commands.push(clone(command)); },
    // Simulates the user clicking the native close button on a pop-out window.
    userClose(channelId) {
      if (!helper.windows.has(channelId)) return false;
      helper.windows.delete(channelId);
      helper.states.delete(channelId);
      helper.commands.push({ type: "closed", channelId, ts: Date.now() });
      return true;
    },
    // Helper lost its memory but stayed reachable, e.g. process restarted quickly.
    restartKeepingSessions() {
      helper.windows.clear();
      helper.states.clear();
      helper.commands.length = 0;
      helper.restarts += 1;
    }
  };

  if (Array.isArray(options.helperWindows)) {
    for (const channelId of options.helperWindows) helper.windows.add(channelId);
  }

  function makeSettingsHolder() {
    const holder = {};
    for (const key of Object.keys(settingSpecs)) {
      Object.defineProperty(holder, key, {
        enumerable: true,
        get() { return values[key]; },
        set(next) { values[key] = next; }
      });
    }
    return holder;
  }

  const settingsApi = {
    define(schema) {
      Object.assign(settingSpecs, schema);
      for (const key of Object.keys(schema)) {
        if (!(key in values) && "default" in schema[key]) values[key] = schema[key].default;
      }
      return makeSettingsHolder();
    },
    requestRestart() {},
    cancelRestart() {}
  };

  function findRawMessage(channelId, messageId) {
    const list = messagesByChannel[channelId];
    if (!Array.isArray(list)) return null;
    return list.find((m) => m && m.id === messageId) || null;
  }

  function rawReactionKey(emoji) {
    if (!emoji || typeof emoji !== "object") return "";
    return emoji.id ? ((emoji.name || "") + ":" + emoji.id) : (emoji.name || "");
  }

  function emojiFromKey(key) {
    const colon = key.indexOf(":");
    if (colon > 0) return { name: key.slice(0, colon), id: key.slice(colon + 1) };
    return { name: key };
  }

  function applyRawReaction(channelId, messageId, key, add) {
    const message = findRawMessage(channelId, messageId);
    if (!message) return false;
    if (!Array.isArray(message.reactions)) message.reactions = [];
    let found = message.reactions.find((r) => r && rawReactionKey(r.emoji) === key);
    if (add) {
      if (found) found.count = (found.count || 0) + 1;
      else {
        found = { emoji: emojiFromKey(key), count: 1 };
        message.reactions.push(found);
      }
      found.me = true;
    } else if (found) {
      found.count = Math.max(0, (found.count || 1) - 1);
      found.me = false;
      if (found.count <= 0) message.reactions = message.reactions.filter((r) => r !== found);
    }
    return true;
  }

  const discordApi = {
    async get(route) {
      requests.push({ method: "GET", route });
      if (getHandler) return await getHandler(route);
      const url = new URL(route, "https://discord.test");
      let m = url.pathname.match(/^\/channels\/(\d+)$/);
      if (m) {
        const channel = channels[m[1]];
        return channel ? response(clone(channel)) : response({ message: "Unknown Channel" }, 404);
      }
      m = url.pathname.match(/^\/channels\/(\d+)\/messages$/);
      if (m) {
        const channelId = m[1];
        if (!Array.isArray(messagesByChannel[channelId])) return response({ message: "Missing Access" }, 403);
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 50));
        // Discord returns newest first.
        const newestFirst = messagesByChannel[channelId].slice(-limit).reverse();
        return response(clone(newestFirst));
      }
      m = url.pathname.match(/^\/channels\/(\d+)\/messages\/([^/]+)$/);
      if (m) {
        const raw = findRawMessage(m[1], m[2]);
        return raw ? response(clone(raw)) : response({ message: "Unknown Message" }, 404);
      }
      m = url.pathname.match(/^\/guilds\/([^/]+)\/members\/search$/);
      if (m) {
        const query = (url.searchParams.get("query") || "").toLowerCase();
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 8));
        const list = (membersByGuild[m[1]] || []).filter((member) => {
          if (!query) return true;
          const user = member.user || {};
          const hay = [member.nick, user.global_name, user.username].filter(Boolean).join(" ").toLowerCase();
          return hay.includes(query);
        }).slice(0, limit);
        return response(clone(list));
      }
      m = url.pathname.match(/^\/guilds\/([^/]+)\/members$/);
      if (m) {
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 8));
        return response(clone((membersByGuild[m[1]] || []).slice(0, limit)));
      }
      return response({ message: "Not Found" }, 404);
    },
    async post(route, body) {
      const plain = clone(body);
      requests.push({ method: "POST", route, body: plain });
      if (postHandler) return await postHandler(route, plain);
      if (/^\/channels\/\d+\/typing$/.test(route)) return response({}, 204);
      const m = route.match(/^\/channels\/(\d+)\/messages$/);
      if (!m) return response({ message: "Not Found" }, 404);
      const sent = makeRawMessage({
        id: "s" + (requests.length + 1000),
        channel_id: m[1],
        content: plain.content,
        timestamp: new Date(2026, 11, 24, 5, 0, 0).toISOString(),
        author: { id: here.userId, username: "me", global_name: "Me" }
      });
      if (plain.message_reference) sent.message_reference = plain.message_reference;
      return response(clone(sent), 200);
    },
    async put(route, body) {
      const plain = clone(body);
      requests.push({ method: "PUT", route, body: plain });
      if (putHandler) return await putHandler(route, plain);
      const m = route.match(/^\/channels\/(\d+)\/messages\/([^/]+)\/reactions\/([^/]+)\/@me$/);
      if (m) {
        const key = decodeURIComponent(m[3]);
        const ok = applyRawReaction(m[1], m[2], key, true);
        return ok ? response({}, 204) : response({ message: "Unknown Message" }, 404);
      }
      return response({ message: "Not Found" }, 404);
    },
    async patch(route, body) {
      const plain = clone(body);
      requests.push({ method: "PATCH", route, body: plain });
      if (patchHandler) return await patchHandler(route, plain);
      const m = route.match(/^\/channels\/(\d+)\/messages\/([^/]+)$/);
      if (!m) return response({ message: "Not Found" }, 404);
      const raw = findRawMessage(m[1], m[2]);
      if (!raw) return response({ message: "Unknown Message" }, 404);
      raw.content = typeof plain.content === "string" ? plain.content : raw.content;
      raw.edited_timestamp = new Date(2026, 11, 24, 6, 0, 0).toISOString();
      return response(clone(raw));
    },
    async delete(route) {
      requests.push({ method: "DELETE", route });
      if (deleteHandler) return await deleteHandler(route);
      let m = route.match(/^\/channels\/(\d+)\/messages\/([^/]+)\/reactions\/([^/]+)\/@me$/);
      if (m) {
        const key = decodeURIComponent(m[3]);
        const ok = applyRawReaction(m[1], m[2], key, false);
        return ok ? response({}, 204) : response({ message: "Unknown Message" }, 404);
      }
      m = route.match(/^\/channels\/(\d+)\/messages\/([^/]+)$/);
      if (m) {
        const list = messagesByChannel[m[1]];
        if (!Array.isArray(list)) return response({ message: "Unknown Message" }, 404);
        const at = list.findIndex((item) => item && item.id === m[2]);
        if (at === -1) return response({ message: "Unknown Message" }, 404);
        list.splice(at, 1);
        return response({}, 204);
      }
      return response({ message: "Not Found" }, 404);
    },
    me() { return Promise.resolve({ id: here.userId }); }
  };

  const ui = {
    addHeaderButton(opts) {
      const record = { options: opts, removed: false, remove() { record.removed = true; } };
      headerButtons.push(record);
      return record.remove;
    },
    toast(text) { toasts.push(text); },
    openUrl(url) { openedUrls.push(url); }
  };

  const gateway = {
    messageCreate: Symbol("messageCreate"),
    messageUpdate: Symbol("messageUpdate"),
    messageDelete: Symbol("messageDelete"),
    messageDeleteBulk: Symbol("messageDeleteBulk"),
    typingStart: Symbol("typingStart"),
    messageReactionAdd: Symbol("messageReactionAdd"),
    messageReactionRemove: Symbol("messageReactionRemove"),
    messageReactionRemoveEmoji: Symbol("messageReactionRemoveEmoji"),
    messageReactionRemoveAll: Symbol("messageReactionRemoveAll")
  };

  const log = {
    debug(...args) { logs.push(["debug", args.join(" ")]); },
    info(...args) { logs.push(["info", args.join(" ")]); },
    warn(...args) { logs.push(["warn", args.join(" ")]); },
    error(...args) { logs.push(["error", args.join(" ")]); }
  };

  function helperReply(status, body) {
    return response(clone(body), status);
  }

  async function handleHelperFetch(url, init) {
    const requestUrl = new URL(url);
    const method = (init && init.method) || "GET";
    const headers = (init && init.headers) || {};
    const rawBody = init && init.body;
    const body = typeof rawBody === "string" ? JSON.parse(rawBody) : rawBody;
    helperCalls.push({ method, path: requestUrl.pathname, body: clone(body), headers: clone(headers) });
    if (helperDelay) await new Promise((resolve) => setTimeout(resolve, helperDelay));
    if (helperDown) throw new Error("connect ECONNREFUSED 127.0.0.1:37821");
    if (headers["X-MiniChat-Token"] !== HELPER_TOKEN) return helperReply(403, { ok: false, error: "forbidden" });
    const p = requestUrl.pathname;
    if (method === "GET" && p === "/health") {
      return helperReply(200, { ok: true, app: "minichat-helper", version: "3.2.0", pid: 1234, windows: Array.from(helper.windows) });
    }
    if (method === "GET" && p === "/windows") {
      return helperReply(200, { ok: true, channels: Array.from(helper.windows) });
    }
    if (method === "POST" && p === "/open") {
      const channelId = String(body && body.channelId || "");
      const existing = helper.windows.has(channelId);
      helper.windows.add(channelId);
      return helperReply(200, { ok: true, existing });
    }
    if (method === "POST" && p === "/state") {
      if (!helper.windows.has(body.channelId)) return helperReply(404, { ok: false, error: "window_not_open" });
      const state = clone(body.state);
      helper.states.set(body.channelId, state);
      stateHistory.push({ channelId: body.channelId, state: clone(state) });
      return helperReply(200, { ok: true });
    }
    if (method === "GET" && p === "/commands") {
      const picked = helper.commands.splice(0, helper.commands.length);
      return helperReply(200, { ok: true, commands: picked, windows: Array.from(helper.windows) });
    }
    if (method === "POST" && p === "/send-result") {
      commandResults.push(clone(body));
      return helperReply(200, { ok: true, delivered: helper.windows.has(body.channelId) });
    }
    if (method === "POST" && p === "/autocomplete-result") {
      autocompleteResults.push(clone(body));
      return helperReply(200, { ok: true, delivered: helper.windows.has(body.channelId) });
    }
    if (method === "POST" && p === "/emoji-result") {
      emojiResults.push(clone(body));
      return helperReply(200, { ok: true, delivered: helper.windows.has(body.channelId) });
    }
    if (method === "POST" && p === "/close") {
      // Closing on the plugin's request is intentional and must not queue a
      // user-close notice (which could race with an immediate reopen).
      const closed = helper.windows.delete(body.channelId);
      helper.states.delete(body.channelId);
      return helperReply(200, { ok: true, closed });
    }
    if (method === "POST" && p === "/close-all") {
      for (const channelId of helper.windows) helper.commands.push({ type: "closed", channelId, ts: Date.now() });
      helper.windows.clear();
      helper.states.clear();
      return helperReply(200, { ok: true });
    }
    return helperReply(404, { ok: false, error: "not_found" });
  }

  const phoenix = {
    ui,
    gateway,
    settings: settingsApi,
    discord: discordApi,
    log,
    here() { return { channelId: here.channelId, guildId: "g1", userId: here.userId }; },
    async fetch(url, init) {
      if (typeof url !== "string" || url.indexOf(HELPER_BASE + "/") !== 0) {
        throw new Error("phoenix.fetch unexpected URL: " + url);
      }
      return await handleHelperFetch(url, init);
    },
    sleep(ms) {
      // Keep tests fast but always asynchronous; cap polling delays.
      const delay = Math.max(1, Math.min(Number(ms) || 1, 12));
      return new Promise((resolve) => {
        const timer = setTimeout(resolve, delay);
        if (timer.unref) timer.unref();
      });
    },
    stores: {
      async sql(query, ...args) {
        storeCalls.push({ query, args: clone(args) });
        if (/FROM guild_emojis/i.test(query)) {
          const gid = args[0];
          return Object.prototype.hasOwnProperty.call(guildEmojis, gid)
            ? [{ emojis_json: JSON.stringify(guildEmojis[gid]) }]
            : [];
        }
        if (/FROM guilds/i.test(query)) {
          const gid = args[0];
          return Object.prototype.hasOwnProperty.call(guildRoles, gid)
            ? [{ guild_json: JSON.stringify({ roles: guildRoles[gid] }) }]
            : [];
        }
        if (/FROM members WHERE k LIKE '0'/i.test(query) && args.length > 1) {
          const gid = args[0];
          const ids = args.slice(1).map(String);
          return (membersByGuild[gid] || [])
            .filter((member) => ids.includes(String((member.user && member.user.id) || member.user_id)))
            .map((member) => ({
              member_json: JSON.stringify({
                user_id: String((member.user && member.user.id) || member.user_id),
                roles: Array.isArray(member.roles) ? member.roles : [],
              }),
            }));
        }
        if (!/FROM members/i.test(query)) return [];
        const guildId = args[0];
        const pat = String(args[1] || "%%").replace(/%/g, "").toLowerCase();
        const rows = (membersByGuild[guildId] || []).filter((member) => {
          const u = member.user || {};
          if (!pat) return true;
          return [member.nick, u.global_name, u.username].filter(Boolean).some((v) => String(v).toLowerCase().includes(pat));
        }).slice(0, 8);
        return rows.map((member) => ({
          member_json: JSON.stringify({ user_id: member.user.id, nick: member.nick || null }),
          user_json: JSON.stringify(member.user),
        }));
      },
    },
    on(sig, handler) {
      if (!listeners.has(sig)) listeners.set(sig, []);
      listeners.get(sig).push(handler);
    },
    onUnload(handler) { unloads.push(handler); },
    onAccountSwitch(handler) { accountSwitches.push(handler); }
  };

  const sandbox = { phoenix, console };
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "MiniChat.js" });

  const host = {
    phoenix,
    values,
    settingSpecs,
    logs,
    toasts,
    headerButtons,
    requests,
    helperCalls,
    commandResults,
    emojiResults,
    storeCalls,
    here,
    ui,
    gateway,
    helper,
    source: SOURCE,
    get channels() { return channels; },
    get messagesByChannel() { return messagesByChannel; },
    pressHeader(ctx) {
      const record = headerButtons[headerButtons.length - 1];
      if (!record || record.removed) throw new Error("header button is gone");
      const context = ctx || { channelId: here.channelId, currentUserId: here.userId, reply() { return ""; } };
      return record.options.onPress(context);
    },
    emit(name, payload) {
      const sig = gateway[name];
      for (const handler of listeners.get(sig) || []) handler(payload);
    },
    async unload() {
      for (const handler of unloads.splice(0)) handler();
      await flush(8);
    },
    async switchAccount(userId) {
      here.userId = userId;
      for (const handler of accountSwitches.slice()) handler(userId);
    },
    setSetting(key, value) {
      values[key] = value;
      const spec = settingSpecs[key];
      if (spec && typeof spec.onChange === "function") spec.onChange(value);
    },
    setGetHandler(handler) { getHandler = handler; },
    setPostHandler(handler) { postHandler = handler; },
    setPutHandler(handler) { putHandler = handler; },
    setPatchHandler(handler) { patchHandler = handler; },
    setDeleteHandler(handler) { deleteHandler = handler; },
    setMembersByGuild(map) { membersByGuild = clone(map); },
    setGuildEmojis(map) { guildEmojis = clone(map); },
    setGuildRoles(map) { guildRoles = clone(map); },
    setHelperDown(down) { helperDown = !!down; helper.down = !!down; },
    setHelperDelay(ms) { helperDelay = ms; },
    getToken() { return HELPER_TOKEN; }
  };
  return host;
}

module.exports = {
  createHost,
  makeRawMessage,
  message: makeRawMessage,
  response,
  deferred,
  flush,
  waitFor,
  clone,
  SOURCE,
  DEFAULT_SETTINGS,
  HELPER_BASE,
  HELPER_TOKEN
};
