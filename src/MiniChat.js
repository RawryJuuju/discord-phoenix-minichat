// @description Pop out any channel or DM into separate always-on-top MiniChat windows. Multiple pop-outs can stay open at once.
// @version 3.3.0
// @author RawryJuuju
// @platform desktop
// @permissions gateway discord http
// @min-sunbird 2026.12.21.2130-8e0c24c29

(function () {
  "use strict";

  var HELPER_BASE = "http://127.0.0.1:37821";
  var HELPER_TOKEN = "mc2_local_7f3a9d5e4b1c8a62";
  var MAX_CONTENT_LENGTH = 2000;
  var MAX_CACHED_MESSAGES = 200;
  var POLL_INTERVAL_MS = 220;
  var HELPER_RETRY_MS = 1200;
  var TYPING_TTL_MS = 9000;
  var TYPING_SEND_INTERVAL_MS = 7000;

  var ui = phoenix.ui;

  var onSettingChanged = function () {};
  var config = phoenix.settings.define({
    maxMessages: {
      type: "slider",
      title: "Message count",
      description: "How many recent messages each MiniChat window loads.",
      min: 20,
      max: 100,
      step: 10,
      default: 50,
      onChange: function () { onSettingChanged(); }
    },
    alwaysOnTop: {
      type: "switch",
      title: "Always on top",
      description: "Keep MiniChat windows above other applications. On by default, matching the original MiniChat repository.",
      default: true,
      onChange: function () { onSettingChanged(); }
    },
    windowTheme: {
      type: "select",
      title: "MiniChat window theme",
      description: "Light follows Discord's light appearance; Dark is for dark themes.",
      options: [
        { label: "Light", value: "light" },
        { label: "Dark", value: "dark" }
      ],
      default: "light",
      onChange: function () { onSettingChanged(); }
    }
  });

  var sessions = new Map();
  var dirty = new Set();
  var pushRunning = false;
  var pollRunning = false;
  var helperReachable = true;
  var shuttingDown = false;
  var headerButton = null;

  function clampNumber(value, fallback, min, max) {
    var n = typeof value === "number" ? value : Number(value);
    if (!isFinite(n)) return fallback;
    n = Math.round(n);
    if (n < min) return min;
    if (n > max) return max;
    return n;
  }

  function readConfig() {
    return {
      maxMessages: clampNumber(config.maxMessages, 50, 20, 100),
      alwaysOnTop: config.alwaysOnTop !== false,
      theme: config.windowTheme === "dark" ? "dark" : "light"
    };
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function isHttpUrl(value) {
    return typeof value === "string" && /^https?:\/\//i.test(value);
  }

  function truncateText(text, max) {
    var chars = Array.from(text);
    if (chars.length <= max) return text;
    var keep = max - 3;
    if (keep < 1) keep = 1;
    var cut = chars.slice(0, keep).join("").replace(/\s+$/, "");
    return cut + "...";
  }

  function cleanInline(value, max) {
    var text = typeof value === "string" ? value : "";
    text = text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
    if (max && text.length > max) text = truncateText(text, max);
    return text;
  }

  function displayName(user) {
    if (!user) return "Unnamed";
    var global = cleanInline(user.global_name, 32);
    if (global) return global;
    var username = cleanInline(user.username, 32);
    if (username) return username;
    return "Unnamed";
  }

  function selfUserId() {
    try {
      if (typeof phoenix.here === "function") {
        var here = phoenix.here();
        if (here && typeof here.userId === "string") return here.userId;
      }
    } catch (err) {}
    return null;
  }

  function currentChannelIdFromHost() {
    try {
      if (typeof phoenix.here === "function") {
        var here = phoenix.here();
        if (here && typeof here.channelId === "string") return here.channelId;
      }
    } catch (err) {}
    return null;
  }

  function errorReason(err) {
    var text = "";
    if (err && typeof err.message === "string") text = err.message;
    else if (typeof err === "string") text = err;
    else {
      try { text = String(err); } catch (e) { text = "unknown error"; }
    }
    text = cleanInline(text, 160);
    return text || "unknown error";
  }

  function friendlyError(err) {
    var text = errorReason(err);
    if (text.indexOf("HTTP 403") !== -1) return "HTTP 403 (permission denied)";
    if (text.indexOf("HTTP 401") !== -1) return "HTTP 401 (not signed in)";
    if (text.indexOf("HTTP 404") !== -1) return "HTTP 404 (channel not found)";
    if (text.indexOf("HTTP 429") !== -1) return "HTTP 429 (rate limited, try again later)";
    if (text.indexOf("HTTP 5") !== -1) return "Discord is having a problem (" + text + ")";
    return text;
  }

  function toast(text) {
    try {
      if (ui && typeof ui.toast === "function") ui.toast(text);
    } catch (err) {}
  }

  // ---------------------------------------------------------------------------
  // Helper bridge (localhost only)
  // ---------------------------------------------------------------------------

  async function helper(method, path, body) {
    var init = {
      method: method,
      headers: { "X-MiniChat-Token": HELPER_TOKEN }
    };
    if (body !== undefined) init.body = body;
    var res = await phoenix.fetch(HELPER_BASE + path, init);
    var data = null;
    try { data = res.json(); } catch (e) {
      try { data = JSON.parse(res.text()); } catch (e2) {}
    }
    if (!res.ok) {
      var err = new Error((data && data.error) || ("HTTP " + res.status));
      err.status = res.status;
      throw err;
    }
    return data || {};
  }

  async function sendResult(channelId, requestId, ok, error) {
    for (var attempt = 0; attempt < 3; attempt++) {
      try {
        await helper("POST", "/send-result", {
          channelId: channelId,
          requestId: requestId,
          ok: ok === true,
          error: error || null
        });
        return;
      } catch (err) {
        if (attempt < 2) await phoenix.sleep(250);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Message normalization for the pop-out renderer
  // ---------------------------------------------------------------------------

  function avatarUrlFor(author) {
    if (!author || typeof author.id !== "string") return null;
    if (author.avatar) {
      var ext = String(author.avatar).indexOf("a_") === 0 ? ".gif" : ".png";
      return "https://cdn.discordapp.com/avatars/" + author.id + "/" + author.avatar + ext + "?size=64";
    }
    var index = 0;
    try {
      if (typeof BigInt === "function") index = Number(BigInt(author.id) >> BigInt(22)) % 6;
    } catch (err) { index = 0; }
    return "https://cdn.discordapp.com/embed/avatars/" + index + ".png";
  }

  function resolveMentions(message) {
    var content = typeof message.content === "string" ? message.content : "";
    content = content.replace(/\r\n?/g, "\n");
    if (content.indexOf("<@") === -1) return content;
    var names = {};
    if (Array.isArray(message.mentions)) {
      for (var i = 0; i < message.mentions.length; i++) {
        var user = message.mentions[i];
        if (user && typeof user.id === "string") names[user.id] = displayName(user);
      }
    }
    return content.replace(/<@!?(\d+)>/g, function (match, id) {
      return hasOwn(names, id) ? "@" + names[id] : "@user";
    });
  }

  function normalizeAttachments(list) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (!a || typeof a !== "object") continue;
      var url = isHttpUrl(a.url) ? a.url : (isHttpUrl(a.proxy_url) ? a.proxy_url : null);
      if (!url) continue;
      out.push({
        id: typeof a.id === "string" ? a.id : "",
        filename: cleanInline(a.filename, 140) || "file",
        url: url,
        contentType: typeof a.content_type === "string" ? a.content_type : "",
        size: typeof a.size === "number" ? a.size : null,
        width: typeof a.width === "number" ? a.width : null,
        height: typeof a.height === "number" ? a.height : null
      });
    }
    return out;
  }

  function hexColor(value) {
    if (typeof value !== "number" || !isFinite(value)) return null;
    var hex = (value >>> 0 & 0xffffff).toString(16);
    while (hex.length < 6) hex = "0" + hex;
    return "#" + hex;
  }

  function normalizeEmbeds(list) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length && i < 10; i++) {
      var e = list[i];
      if (!e || typeof e !== "object") continue;
      var item = {};
      if (e.provider && typeof e.provider.name === "string") item.provider = { name: cleanInline(e.provider.name, 60) };
      if (e.author && typeof e.author.name === "string") {
        item.author = {
          name: cleanInline(e.author.name, 80),
          iconUrl: isHttpUrl(e.author.icon_url) ? e.author.icon_url : null
        };
      }
      if (typeof e.title === "string" && e.title) item.title = cleanInline(e.title, 200);
      if (typeof e.description === "string" && e.description) item.description = e.description.slice(0, 2000);
      if (isHttpUrl(e.url)) item.url = e.url;
      var color = hexColor(e.color);
      if (color) item.color = color;
      if (e.thumbnail && isHttpUrl(e.thumbnail.url)) item.thumbnail = { url: e.thumbnail.url };
      if (e.image && isHttpUrl(e.image.url)) item.image = { url: e.image.url };
      if (Array.isArray(e.fields)) {
        var fields = [];
        for (var f = 0; f < e.fields.length && f < 25; f++) {
          var field = e.fields[f];
          if (!field || typeof field.name !== "string" || field.name.trim() === "") continue;
          fields.push({ name: cleanInline(field.name, 100), value: typeof field.value === "string" ? field.value.slice(0, 1024) : "" });
        }
        if (fields.length) item.fields = fields;
      }
      if (e.footer && (typeof e.footer.text === "string" || isHttpUrl(e.footer.icon_url))) {
        item.footer = {
          text: cleanInline(e.footer.text, 140),
          iconUrl: isHttpUrl(e.footer.icon_url) ? e.footer.icon_url : null
        };
      }
      if (typeof e.timestamp === "string") item.timestamp = e.timestamp;
      if (Object.keys(item).length > 0) out.push(item);
    }
    return out;
  }

  function normalizeStickers(message) {
    var out = [];
    var list = Array.isArray(message.sticker_items) ? message.sticker_items : (Array.isArray(message.stickers) ? message.stickers : []);
    for (var i = 0; i < list.length && i < 5; i++) {
      var s = list[i];
      if (!s || typeof s !== "object") continue;
      var imageUrl = null;
      if (typeof s.id === "string") {
        var format = typeof s.format_type === "number" ? s.format_type : 1;
        if (format === 1 || format === 2) imageUrl = "https://media.discordapp.net/stickers/" + s.id + ".png?size=160";
        else if (format === 4) imageUrl = "https://media.discordapp.net/stickers/" + s.id + ".gif?size=160";
      }
      out.push({ name: cleanInline(s.name, 60) || "Stiker", imageUrl: imageUrl });
    }
    return out;
  }

  function normalizePoll(poll) {
    if (!poll || typeof poll !== "object") return null;
    var question = poll.question && typeof poll.question.text === "string" ? cleanInline(poll.question.text, 180) : "";
    var answers = [];
    if (Array.isArray(poll.answers)) {
      for (var i = 0; i < poll.answers.length && i < 10; i++) {
        var a = poll.answers[i];
        var text = a && a.poll_media && typeof a.poll_media.text === "string" ? cleanInline(a.poll_media.text, 80) : "";
        if (text) answers.push(text);
      }
    }
    if (!question && answers.length === 0) return null;
    return { question: question || "Poll", answers: answers };
  }

  function normalizeReactions(list) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length && i < 20; i++) {
      var r = list[i];
      if (!r || !r.emoji) continue;
      var emoji = r.emoji;
      var emojiUrl = null;
      if (emoji.id) {
        emojiUrl = "https://cdn.discordapp.com/emojis/" + emoji.id + (emoji.animated ? ".gif" : ".png") + "?size=32";
      }
      out.push({
        emoji: emoji.id ? (emoji.name || "emoji") : (emoji.name || "?"),
        emojiName: emoji.name || "",
        emojiId: emoji.id || null,
        animated: !!emoji.animated,
        emojiUrl: emojiUrl,
        count: typeof r.count === "number" ? r.count : 0,
        me: !!r.me
      });
    }
    return out;
  }

  // Reply snippets keep Discord emoji tokens intact for the markdown renderer.
  // Counts a custom emoji token as one visible character and never cuts a tag.
  function truncateReplySnippet(content, max) {
    var out = "";
    var count = 0;
    var i = 0;
    var token = /^<a?:[A-Za-z0-9_~]{1,32}:\d{1,24}>/;
    while (i < content.length) {
      var rest = content.slice(i);
      var match = rest.match(token);
      if (match) {
        if (count + 1 > max) return out.replace(/\s+$/, "") + "...";
        out += match[0];
        count += 1;
        i += match[0].length;
        continue;
      }
      var cp = rest.codePointAt(0);
      var ch = String.fromCodePoint(cp);
      if (count + 1 > max) return out.replace(/\s+$/, "") + "...";
      out += ch;
      count += 1;
      i += ch.length;
    }
    return out;
  }

  function replySnippet(message) {
    if (!message) return "";
    var content = resolveMentions(message);
    content = content.replace(/\s*\n+\s*/g, " ").replace(/\s{2,}/g, " ").trim();
    if (content) return truncateReplySnippet(content, 100);
    var files = Array.isArray(message.attachments) ? message.attachments : [];
    if (files.length && files[0] && files[0].filename) return "[file] " + cleanInline(files[0].filename, 60);
    var embeds = Array.isArray(message.embeds) ? message.embeds : [];
    if (embeds.length && embeds[0] && embeds[0].title) return "[embed] " + cleanInline(embeds[0].title, 60);
    if (Array.isArray(message.sticker_items) && message.sticker_items.length) return "[stiker]";
    return "";
  }

  function roleColorMap(roles) {
    var map = {};
    if (!Array.isArray(roles)) return map;
    for (var i = 0; i < roles.length; i++) {
      var role = roles[i];
      if (!role || typeof role.id !== "string" || typeof role.color !== "number" || !isFinite(role.color)) continue;
      map[role.id] = {
        color: role.color >>> 0 & 0xffffff,
        position: typeof role.position === "number" && isFinite(role.position) ? role.position : 0
      };
    }
    return map;
  }

  function memberRoleColor(message, session) {
    var member = message && message.member;
    var memberRoles = member && Array.isArray(member.roles) ? member.roles : [];
    if (!memberRoles.length && message && message.author && session && session.memberRoles) {
      memberRoles = session.memberRoles[message.author.id] || [];
    }
    var map = session && session.guildRoles;
    if (!map || !memberRoles.length) return null;
    var best = null;
    var bestPosition = -1;
    for (var i = 0; i < memberRoles.length; i++) {
      var role = map[memberRoles[i]];
      if (role && role.color > 0 && role.position >= bestPosition) {
        best = role;
        bestPosition = role.position;
      }
    }
    return best ? hexColor(best.color) : null;
  }

  function messageMentionsSelf(message) {
    var self = selfUserId();
    if (!self || !message) return false;
    var mentions = Array.isArray(message.mentions) ? message.mentions : [];
    for (var i = 0; i < mentions.length; i++) {
      if (mentions[i] && mentions[i].id === self) return true;
    }
    var content = typeof message.content === "string" ? message.content : "";
    return content.indexOf("<@" + self + ">") !== -1 || content.indexOf("<@!" + self + ">") !== -1;
  }

  // Discord renders role names in the highest colored role. Phoenix caches the
  // guild object (including role colors) locally, so this is fast and offline.
  async function ensureGuildRoles(session) {
    if (!session || session.guildRoles) return;
    session.guildRoles = {};
    var info = session.channelInfo || {};
    var guildId = typeof info.guild_id === "string" && info.guild_id ? info.guild_id : "";
    if (!guildId) return;
    var map = null;
    try {
      if (phoenix.stores && typeof phoenix.stores.sql === "function") {
        var rows = await phoenix.stores.sql(
          "SELECT CAST(v AS TEXT) AS guild_json FROM guilds WHERE k = '0' || ? LIMIT 1",
          guildId
        );
        if (Array.isArray(rows) && rows[0] && typeof rows[0].guild_json === "string") {
          var guild = null;
          try { guild = JSON.parse(rows[0].guild_json); } catch (parseErr) {}
          var guildRoles = guild && Array.isArray(guild.roles) ? guild.roles : (guild && guild.properties && Array.isArray(guild.properties.roles) ? guild.properties.roles : null);
          if (guildRoles) map = roleColorMap(guildRoles);
        }
      }
    } catch (cacheErr) {}
    if (!map) {
      try {
        var res = await phoenix.discord.get("/guilds/" + guildId + "/roles");
        if (res && res.ok && Array.isArray(res.json())) map = roleColorMap(res.json());
      } catch (roleErr) {}
    }
    if (!session.closed && sessions.get(session.channelId) === session) {
      session.guildRoles = map || {};
      markDirty(session);
    }
  }

  // REST channel messages often omit the partial `member` object. Phoenix's
  // member cache still has each user's role IDs, so fill them in by author.
  async function ensureMemberRoles(session, messages) {
    if (!session || !phoenix.stores || typeof phoenix.stores.sql !== "function") return;
    var info = session.channelInfo || {};
    var guildId = typeof info.guild_id === "string" && info.guild_id ? info.guild_id : "";
    if (!guildId) return;
    if (!session.memberRoles) session.memberRoles = {};
    var known = session.memberRoles;
    var need = [];
    var seen = {};
    function consider(author, member) {
      if (!author || typeof author.id !== "string" || !author.id) return;
      if (member && Array.isArray(member.roles) && member.roles.length) return;
      if (Object.prototype.hasOwnProperty.call(known, author.id) || seen[author.id]) return;
      seen[author.id] = true;
      need.push(author.id);
    }
    for (var i = 0; i < messages.length; i++) {
      var m = messages[i];
      if (!m || typeof m !== "object") continue;
      consider(m.author, m.member);
      if (m.referenced_message && typeof m.referenced_message === "object") consider(m.referenced_message.author, m.referenced_message.member);
    }
    if (!need.length) return;
    var placeholders = need.map(function () { return "?"; }).join(",");
    try {
      var sql = "SELECT CAST(v AS TEXT) AS member_json FROM members WHERE k LIKE '0' || ? || ':%' AND json_extract(v,'$.user_id') IN (" + placeholders + ") LIMIT " + need.length;
      var rows = await phoenix.stores.sql.apply(phoenix.stores, [sql, guildId].concat(need));
      if (Array.isArray(rows)) {
        for (var r = 0; r < rows.length; r++) {
          var row = rows[r];
          if (!row || typeof row.member_json !== "string") continue;
          var member = null;
          try { member = JSON.parse(row.member_json); } catch (parseErr) {}
          if (member && typeof member.user_id === "string" && Array.isArray(member.roles)) {
            session.memberRoles[member.user_id] = member.roles.slice(0, 64).filter(function (id) { return typeof id === "string"; });
          }
        }
      }
    } catch (cacheErr) {}
  }

  function buildReplyTo(message, session) {
    var ref = message.referenced_message;
    if (!ref && message.message_reference && typeof message.message_reference.message_id === "string" && session) {
      var at = indexOfMessage(session, message.message_reference.message_id);
      if (at !== -1) ref = session.messages[at];
    }
    if (!ref || typeof ref !== "object") return null;
    var reply = {
      messageId: typeof ref.id === "string" ? ref.id : (message.message_reference && typeof message.message_reference.message_id === "string" ? message.message_reference.message_id : ""),
      authorId: ref.author && typeof ref.author.id === "string" ? ref.author.id : "",
      authorName: displayName(ref.author),
      avatarUrl: avatarUrlFor(ref.author),
      snippet: replySnippet(ref)
    };
    var colorSource = ref;
    if (session && message.message_reference && typeof message.message_reference.message_id === "string") {
      var colorAt = indexOfMessage(session, message.message_reference.message_id);
      var cachedRef = colorAt === -1 ? null : session.messages[colorAt];
      if (cachedRef && cachedRef.member && Array.isArray(cachedRef.member.roles)) colorSource = cachedRef;
    }
    var color = memberRoleColor(colorSource, session);
    if (color) reply.authorColor = color;
    return reply;
  }

  function normalizeMessage(message, session) {
    if (!message || typeof message.id !== "string") return null;
    var author = message.author && typeof message.author === "object" ? message.author : {};
    var content = resolveMentions(message);
    var attachments = normalizeAttachments(message.attachments);
    var embeds = normalizeEmbeds(message.embeds);
    var stickers = normalizeStickers(message);
    var poll = normalizePoll(message.poll);
    var reactions = normalizeReactions(message.reactions);
    var type = typeof message.type === "number" ? message.type : 0;
    var system = type !== 0 && type !== 19 && type !== 20 && type !== 21;
    if (!content.trim() && attachments.length === 0 && embeds.length === 0 && stickers.length === 0 && !poll && reactions.length === 0) {
      return null;
    }
    var normalizedAuthor = {
      id: typeof author.id === "string" ? author.id : "",
      name: displayName(author),
      avatarUrl: avatarUrlFor(author)
    };
    var authorColor = memberRoleColor(message, session);
    if (authorColor) normalizedAuthor.color = authorColor;
    var out = {
      id: message.id,
      author: normalizedAuthor,
      timestamp: typeof message.timestamp === "string" ? message.timestamp : new Date().toISOString(),
      editedTimestamp: typeof message.edited_timestamp === "string" ? message.edited_timestamp : null,
      content: content,
      rawContent: typeof message.content === "string" ? message.content : "",
      attachments: attachments,
      embeds: embeds,
      stickers: stickers,
      poll: poll,
      reactions: reactions,
      replyTo: buildReplyTo(message, session),
      system: system
    };
    if (messageMentionsSelf(message)) out.mentionsMe = true;
    return out;
  }

  function channelDisplay(channel) {
    if (!channel || typeof channel !== "object") {
      return { label: "Chat", glyph: "#", placeholder: "Message channel", type: "text" };
    }
    var type = channel.type;
    if (type === 1) {
      var recipients = Array.isArray(channel.recipients) ? channel.recipients : [];
      var self = selfUserId();
      var name = "";
      for (var i = 0; i < recipients.length; i++) {
        var user = recipients[i];
        if (user && user.id !== self) { name = displayName(user); break; }
      }
      if (!name && typeof channel.name === "string" && channel.name) name = channel.name;
      if (!name) name = "DM";
      return { label: name, glyph: "@", placeholder: "Message @" + name, type: "dm" };
    }
    if (type === 3) {
      var groupName = typeof channel.name === "string" && channel.name ? channel.name : "";
      if (!groupName && Array.isArray(channel.recipients)) {
        var names = [];
        for (var j = 0; j < channel.recipients.length && j < 3; j++) {
          if (channel.recipients[j]) names.push(displayName(channel.recipients[j]));
        }
        groupName = names.join(", ");
      }
      if (!groupName) groupName = "Grup DM";
      return { label: groupName, glyph: "@", placeholder: "Message " + groupName, type: "group" };
    }
    var channelName = typeof channel.name === "string" && channel.name ? channel.name : "Chat";
    return { label: channelName, glyph: "#", placeholder: "Message #" + channelName, type: "text" };
  }

  function indexOfMessage(session, id) {
    for (var i = session.messages.length - 1; i >= 0; i--) {
      if (session.messages[i] && session.messages[i].id === id) return i;
    }
    return -1;
  }

  function upsertMessage(session, message) {
    var at = indexOfMessage(session, message.id);
    if (at === -1) {
      session.messages.push(message);
      if (session.messages.length > MAX_CACHED_MESSAGES) session.messages.splice(0, session.messages.length - MAX_CACHED_MESSAGES);
      return true;
    }
    session.messages[at] = message;
    return false;
  }

  // ---------------------------------------------------------------------------
  // State push to helper
  // ---------------------------------------------------------------------------

  function buildState(session, cfg) {
    var start = Math.max(0, session.messages.length - cfg.maxMessages);
    var visible = session.messages.slice(start);
    var messages = [];
    for (var i = 0; i < visible.length; i++) {
      var normalized = normalizeMessage(visible[i], session);
      if (normalized) messages.push(normalized);
    }
    return {
      channelId: session.channelId,
      channel: channelDisplay(session.channelInfo),
      messages: messages,
      loading: session.loading === true,
      initialLoaded: session.initialLoaded === true,
      lastUpdated: session.lastUpdated || null,
      notice: session.notice || null,
      theme: cfg.theme,
      alwaysOnTop: cfg.alwaysOnTop,
      maxChars: MAX_CONTENT_LENGTH,
      selfId: selfUserId(),
      typing: typingList(session)
    };
  }

  async function pushState(session) {
    if (!session || session.closed || sessions.get(session.channelId) !== session) return;
    if (!helperReachable) return;
    var cfg = readConfig();
    try {
      await helper("POST", "/state", { channelId: session.channelId, state: buildState(session, cfg) });
    } catch (err) {
      if (err && err.status === 404) return;
      helperReachable = false;
      phoenix.log.warn("MiniChat: failed to push state to helper: " + errorReason(err));
    }
  }

  function markDirty(session) {
    if (!session || session.closed || sessions.get(session.channelId) !== session) return;
    dirty.add(session);
    if (!pushRunning) runPushLoop();
  }

  function typingList(session) {
    var now = Date.now();
    var out = [];
    if (!session || !session.typing) return out;
    session.typing.forEach(function (entry, id) {
      if (entry && entry.expiresAt > now) out.push({ id: id, name: entry.name });
    });
    return out;
  }

  function scheduleTypingExpiry(session) {
    if (!session || session.typingTimer || session.closed) return;
    session.typingTimer = true;
    (async function () {
      try {
        while (!session.closed && sessions.get(session.channelId) === session && session.typing.size > 0) {
          await phoenix.sleep(1000);
          var now = Date.now();
          var changed = false;
          session.typing.forEach(function (entry, id) {
            if (!entry || entry.expiresAt <= now) {
              session.typing.delete(id);
              changed = true;
            }
          });
          if (changed) markDirty(session);
        }
      } catch (err) {
        phoenix.log.warn("MiniChat: typing timer error: " + errorReason(err));
      } finally {
        session.typingTimer = false;
      }
    })();
  }

  async function runPushLoop() {
    if (pushRunning) return;
    pushRunning = true;
    try {
      while (dirty.size > 0) {
        var session = dirty.values().next().value;
        dirty.delete(session);
        if (!session || session.closed || sessions.get(session.channelId) !== session) continue;
        await phoenix.sleep(45);
        if (session.closed || sessions.get(session.channelId) !== session) continue;
        await pushState(session);
      }
    } catch (err) {
      phoenix.log.warn("MiniChat: push loop error: " + errorReason(err));
    } finally {
      pushRunning = false;
      if (dirty.size > 0) runPushLoop();
    }
  }

  // ---------------------------------------------------------------------------
  // Sessions and Discord API
  // ---------------------------------------------------------------------------

  function makeSession(channelId) {
    return {
      channelId: channelId,
      channelInfo: null,
      guildRoles: null,
      memberRoles: {},
      messages: [],
      loading: true,
      initialLoaded: false,
      lastUpdated: null,
      notice: null,
      refreshing: false,
      refreshAgain: false,
      closed: false,
      lastMaxMessages: readConfig().maxMessages,
      typing: new Map(),
      typingTimer: false,
      lastTypingSentAt: 0
    };
  }

  function scheduleSessionRetry(session) {
    if (!session || session.closed || session.retryPending) return;
    session.retryPending = true;
    (async function () {
      try {
        await phoenix.sleep(700);
        session.retryPending = false;
        if (!session.closed && sessions.get(session.channelId) === session && !session.initialLoaded) {
          refreshSession(session);
        }
      } catch (err) {
        session.retryPending = false;
      }
    })();
  }

  async function refreshSession(session) {
    if (!session || session.closed || sessions.get(session.channelId) !== session) return;
    if (session.refreshing) {
      session.refreshAgain = true;
      return;
    }
    session.refreshing = true;
    session.loading = true;
    session.notice = null;
    markDirty(session);
    try {
      var cfg = readConfig();
      if (!session.channelInfo) {
        try {
          var chRes = await phoenix.discord.get("/channels/" + session.channelId);
          if (chRes && chRes.ok) {
            var ch = chRes.json();
            if (ch && typeof ch === "object") session.channelInfo = ch;
          }
        } catch (chErr) {
          // Channel info is optional; messages can still load without it.
        }
      }
      if (session.closed || sessions.get(session.channelId) !== session) return;
      await ensureGuildRoles(session);
      if (session.closed || sessions.get(session.channelId) !== session) return;
      var res = await phoenix.discord.get("/channels/" + session.channelId + "/messages?limit=" + cfg.maxMessages);
      if (!res || !res.ok) {
        var status = res && typeof res.status === "number" ? res.status : "?";
        throw new Error("HTTP " + status);
      }
      var list = res.json();
      if (!Array.isArray(list)) throw new Error("Invalid message response");
      if (session.closed || sessions.get(session.channelId) !== session) return;
      list.reverse();
      session.messages = list.filter(function (m) { return m && typeof m.id === "string"; }).slice(-MAX_CACHED_MESSAGES);
      await ensureMemberRoles(session, session.messages);
      if (session.closed || sessions.get(session.channelId) !== session) return;
      session.initialLoaded = true;
      session.retryCount = 0;
      session.lastUpdated = new Date().toISOString();
      session.notice = null;
    } catch (err) {
      if (session.closed || sessions.get(session.channelId) !== session) return;
      var reason = errorReason(err);
      // During a Discord restart the helper can still have pop-outs open while
      // the new gateway session is not ready yet. Keep the pop-out alive and
      // retry briefly instead of latching onto an empty "no session" state.
      if (/no session|has not made an API request/i.test(reason) && !session.initialLoaded) {
        session.retryCount = (session.retryCount || 0) + 1;
        if (session.retryCount <= 40) {
          session.notice = "Connecting to Discord...";
          scheduleSessionRetry(session);
        } else {
          session.initialLoaded = true;
          session.notice = "Failed to load: " + friendlyError(err);
          phoenix.log.warn("MiniChat: failed to load channel " + session.channelId + ": " + reason);
        }
      } else {
        session.initialLoaded = true;
        session.notice = "Failed to load: " + friendlyError(err);
        phoenix.log.warn("MiniChat: failed to load channel " + session.channelId + ": " + reason);
      }
    } finally {
      if (sessions.get(session.channelId) === session) {
        session.refreshing = false;
        session.loading = false;
        markDirty(session);
        if (session.refreshAgain) {
          session.refreshAgain = false;
          refreshSession(session);
        }
      }
    }
  }

  async function openMiniChat(channelId) {
    if (sessions.has(channelId)) return;
    try {
      var health = await helper("GET", "/health");
      if (!health || health.app !== "minichat-helper") throw new Error("Unrecognized helper");
    } catch (err) {
      toast("MiniChat Helper is not running. Open MiniChat Helper from the Start Menu first.");
      return;
    }
    if (sessions.has(channelId)) return;
    var session = makeSession(channelId);
    sessions.set(channelId, session);
    try {
      await helper("POST", "/open", { channelId: channelId });
    } catch (err) {
      sessions.delete(channelId);
      session.closed = true;
      toast("Failed to open MiniChat window: " + errorReason(err));
      return;
    }
    helperReachable = true;
    startPolling();
    refreshSession(session);
  }

  function closeSession(channelId, tellHelper) {
    var session = sessions.get(channelId);
    if (!session) return;
    sessions.delete(channelId);
    session.closed = true;
    dirty.delete(session);
    if (tellHelper) {
      helper("POST", "/close", { channelId: channelId }).catch(function () {});
    }
  }

  function toggleForChannel(channelId) {
    if (!channelId) {
      toast("Open a channel before opening MiniChat.");
      return;
    }
    if (sessions.has(channelId)) {
      closeSession(channelId, true);
      return;
    }
    openMiniChat(channelId);
  }

  async function handleSendCommand(cmd) {
    var session = sessions.get(cmd.channelId);
    if (!session || session.closed) {
      await sendResult(cmd.channelId, cmd.requestId, false, "The MiniChat window is closed.");
      return;
    }
    var text = typeof cmd.text === "string" ? cmd.text : "";
    if (text.trim() === "") {
      await sendResult(cmd.channelId, cmd.requestId, false, "Type a message before sending.");
      return;
    }
    if (text.length > MAX_CONTENT_LENGTH) {
      await sendResult(cmd.channelId, cmd.requestId, false, "Message is too long. Discord's limit is 2000 characters; this message has " + text.length + ".");
      return;
    }
    var replyToMessageId = typeof cmd.replyToMessageId === "string" ? cmd.replyToMessageId : "";
    if (replyToMessageId && !/^\d{5,25}$/.test(replyToMessageId)) {
      await sendResult(cmd.channelId, cmd.requestId, false, "The reply target is invalid.");
      return;
    }
    try {
      var payload = { content: text };
      if (replyToMessageId) {
        payload.message_reference = { message_id: replyToMessageId, fail_if_not_exists: false };
      }
      var response = await phoenix.discord.post("/channels/" + session.channelId + "/messages", payload);
      if (!response || !response.ok) {
        var status = response && typeof response.status === "number" ? response.status : "?";
        throw new Error("HTTP " + status);
      }
      var sent = null;
      try { sent = response.json(); } catch (jsonErr) {}
      if (sent && typeof sent.id === "string") {
        if (indexOfMessage(session, sent.id) === -1) {
          session.messages.push(sent);
          if (session.messages.length > MAX_CACHED_MESSAGES) session.messages.splice(0, session.messages.length - MAX_CACHED_MESSAGES);
        }
        session.lastUpdated = new Date().toISOString();
        markDirty(session);
      }
      await sendResult(session.channelId, cmd.requestId, true, null);
    } catch (err) {
      phoenix.log.warn("MiniChat: send failed: " + errorReason(err));
      await sendResult(session.channelId, cmd.requestId, false, "Send failed: " + friendlyError(err));
    }
  }

  async function autocompleteResult(channelId, requestId, ok, items, error) {
    for (var attempt = 0; attempt < 3; attempt++) {
      try {
        await helper("POST", "/autocomplete-result", {
          channelId: channelId,
          requestId: requestId,
          ok: ok === true,
          items: items || [],
          error: error || null
        });
        return;
      } catch (err) {
        if (attempt < 2) await phoenix.sleep(200);
      }
    }
  }

  async function handleAutocomplete(cmd) {
    var session = sessions.get(cmd.channelId);
    if (!session || session.closed) {
      await autocompleteResult(cmd.channelId, cmd.requestId, false, [], "The MiniChat window is closed.");
      return;
    }
    var query = typeof cmd.query === "string" ? cmd.query.trim().slice(0, 40) : "";
    var lower = query.toLowerCase();
    try {
      var items = [];
      var info = session.channelInfo || {};
      if (info.type === 1 || info.type === 3) {
        var recipients = Array.isArray(info.recipients) ? info.recipients : [];
        for (var i = 0; i < recipients.length && items.length < 8; i++) {
          var u = recipients[i];
          if (!u || typeof u.id !== "string" || u.id === selfUserId()) continue;
          var dmName = displayName(u);
          var dmUsername = cleanInline(u.username, 32);
          if (lower && dmName.toLowerCase().indexOf(lower) === -1 && dmUsername.toLowerCase().indexOf(lower) === -1) continue;
          items.push({ id: u.id, name: dmName, username: dmUsername, avatarUrl: avatarUrlFor(u) });
        }
      } else {
        var guildId = info.guild_id;
        if (!guildId) throw new Error("Guild could not be determined");
        var list = null;
        // Phoenix's own member cache is local, fast, and works as the signed-in
        // user. The REST member-search route often answers 403 for user tokens.
        if (phoenix.stores && typeof phoenix.stores.sql === "function") {
          var pat = "%" + lower + "%";
          var rows = await phoenix.stores.sql(
            "SELECT CAST(m.v AS TEXT) AS member_json, CAST(u.v AS TEXT) AS user_json " +
            "FROM members m LEFT JOIN users u ON u.k = '00' || json_extract(m.v, '$.user_id') " +
            "WHERE m.k LIKE '00' || ? || ':%' " +
            "AND (lower(coalesce(json_extract(m.v,'$.nick'),'')) LIKE ? " +
            "OR lower(coalesce(json_extract(u.v,'$.global_name'),'')) LIKE ? " +
            "OR lower(coalesce(json_extract(u.v,'$.username'),'')) LIKE ?) " +
            "ORDER BY coalesce(json_extract(m.v,'$.nick'), json_extract(u.v,'$.global_name'), json_extract(u.v,'$.username'), '') " +
            "LIMIT 8",
            guildId, pat, pat, pat
          );
          if (Array.isArray(rows)) {
            list = [];
            for (var r = 0; r < rows.length && list.length < 8; r++) {
              var row = rows[r] || {};
              var mj = null;
              var uj = null;
              try { mj = typeof row.member_json === "string" ? JSON.parse(row.member_json) : row.member_json; } catch (e1) {}
              try { uj = typeof row.user_json === "string" ? JSON.parse(row.user_json) : row.user_json; } catch (e2) {}
              if (!mj || typeof mj.user_id !== "string") continue;
              var u = uj && typeof uj === "object" ? uj : {};
              var userName = cleanInline(u.username, 32) || ("user" + mj.user_id.slice(-4));
              var display = cleanInline(mj.nick || u.global_name || u.username, 32) || "Unnamed";
              list.push({
                user_id: mj.user_id,
                nick: display,
                user: { id: mj.user_id, username: userName, global_name: u.global_name || null, avatar: u.avatar || null }
              });
            }
          }
        }
        if (!Array.isArray(list)) {
          // Older Sunbird builds without stores.sql: try the REST route. If it
          // is refused, surface the error so the UI can say autocomplete failed.
          var res = await phoenix.discord.get("/guilds/" + guildId + "/members/search?query=" + encodeURIComponent(query) + "&limit=8");
          if (!res || !res.ok) {
            var status = res && typeof res.status === "number" ? res.status : "?";
            throw new Error("HTTP " + status);
          }
          var parsed = null;
          try { parsed = res.json(); } catch (parseErr) {}
          list = Array.isArray(parsed) ? parsed : [];
        }
        for (var j = 0; j < list.length && items.length < 8; j++) {
          var member = list[j];
          var user = member && member.user;
          if (!user || typeof user.id !== "string") continue;
          var name = cleanInline(member.nick || user.global_name || user.username, 32) || "Unnamed";
          var username = cleanInline(user.username, 32);
          items.push({ id: user.id, name: name, username: username, avatarUrl: avatarUrlFor(user) });
        }
      }
      await autocompleteResult(cmd.channelId, cmd.requestId, true, items, null);
    } catch (err) {
      await autocompleteResult(cmd.channelId, cmd.requestId, false, [], friendlyError(err));
    }
  }

  async function emojiResult(channelId, requestId, ok, items, error) {
    for (var attempt = 0; attempt < 3; attempt++) {
      try {
        await helper("POST", "/emoji-result", {
          channelId: channelId,
          requestId: requestId,
          ok: ok === true,
          items: items || [],
          error: error || null
        });
        return;
      } catch (err) {
        if (attempt < 2) await phoenix.sleep(200);
      }
    }
  }

  async function handleEmojiList(cmd) {
    var session = sessions.get(cmd.channelId);
    if (!session || session.closed) {
      await emojiResult(cmd.channelId, cmd.requestId, false, [], "The MiniChat window is closed.");
      return;
    }
    try {
      var info = session.channelInfo || {};
      var guildId = typeof info.guild_id === "string" && info.guild_id ? info.guild_id : "";
      var items = [];
      if (guildId && phoenix.stores && typeof phoenix.stores.sql === "function") {
        var rows = await phoenix.stores.sql(
          "SELECT CAST(v AS TEXT) AS emojis_json FROM guild_emojis WHERE k = '00' || ? LIMIT 1",
          guildId
        );
        if (Array.isArray(rows) && rows[0] && typeof rows[0].emojis_json === "string") {
          var list = null;
          try { list = JSON.parse(rows[0].emojis_json); } catch (parseErr) {}
          if (Array.isArray(list)) {
            for (var i = 0; i < list.length && items.length < 200; i++) {
              var emoji = list[i];
              if (!emoji || typeof emoji.id !== "string" || typeof emoji.name !== "string" || emoji.available === false) continue;
              var animated = !!emoji.animated;
              items.push({
                id: emoji.id,
                name: emoji.name,
                animated: animated,
                url: "https://cdn.discordapp.com/emojis/" + emoji.id + (animated ? ".gif" : ".png") + "?size=48"
              });
            }
          }
        }
      }
      await emojiResult(cmd.channelId, cmd.requestId, true, items, null);
    } catch (err) {
      await emojiResult(cmd.channelId, cmd.requestId, false, [], friendlyError(err));
    }
  }

  async function handleTypingCommand(cmd) {
    var session = sessions.get(cmd.channelId);
    if (!session || session.closed) return;
    var now = Date.now();
    if (now - session.lastTypingSentAt < TYPING_SEND_INTERVAL_MS) return;
    session.lastTypingSentAt = now;
    try {
      await phoenix.discord.post("/channels/" + session.channelId + "/typing", {});
    } catch (err) {
      phoenix.log.warn("MiniChat: failed to send typing: " + errorReason(err));
    }
  }

  async function refreshMessage(session, messageId) {
    try {
      var res = await phoenix.discord.get("/channels/" + session.channelId + "/messages/" + messageId);
      if (res && res.ok) {
        var message = res.json();
        if (message && typeof message.id === "string") {
          upsertMessage(session, message);
          session.lastUpdated = new Date().toISOString();
          markDirty(session);
        }
      }
    } catch (err) {}
  }

  function reactionKey(emoji) {
    if (!emoji || typeof emoji !== "object") return "";
    return emoji.id ? ((emoji.name || "") + ":" + emoji.id) : (emoji.name || "");
  }

  async function handleReactCommand(cmd) {
    var session = sessions.get(cmd.channelId);
    if (!session || session.closed) {
      await sendResult(cmd.channelId, cmd.requestId, false, "The MiniChat window is closed.");
      return;
    }
    var messageId = typeof cmd.messageId === "string" ? cmd.messageId : "";
    var emoji = typeof cmd.emoji === "string" ? cmd.emoji : "";
    if (!messageId || !emoji) {
      await sendResult(cmd.channelId, cmd.requestId, false, "Invalid reaction.");
      return;
    }
    var at = indexOfMessage(session, messageId);
    var message = at !== -1 ? session.messages[at] : null;
    var mine = false;
    if (message && Array.isArray(message.reactions)) {
      for (var i = 0; i < message.reactions.length; i++) {
        var r = message.reactions[i];
        if (r && reactionKey(r.emoji) === emoji) {
          mine = !!r.me;
          break;
        }
      }
    }
    var path = "/channels/" + session.channelId + "/messages/" + messageId + "/reactions/" + encodeURIComponent(emoji) + "/@me";
    try {
      var res = mine ? await phoenix.discord.delete(path) : await phoenix.discord.put(path);
      if (!res || !res.ok) {
        var status = res && typeof res.status === "number" ? res.status : "?";
        throw new Error("HTTP " + status);
      }
      await refreshMessage(session, messageId);
      await sendResult(cmd.channelId, cmd.requestId, true, null);
    } catch (err) {
      phoenix.log.warn("MiniChat: reaction failed: " + errorReason(err));
      await sendResult(cmd.channelId, cmd.requestId, false, "Reaction failed: " + friendlyError(err));
    }
  }

  async function handleEditCommand(cmd) {
    var session = sessions.get(cmd.channelId);
    if (!session || session.closed) {
      await sendResult(cmd.channelId, cmd.requestId, false, "The MiniChat window is closed.");
      return;
    }
    var messageId = typeof cmd.messageId === "string" ? cmd.messageId : "";
    var text = typeof cmd.text === "string" ? cmd.text : "";
    if (!messageId) {
      await sendResult(cmd.channelId, cmd.requestId, false, "Message not found.");
      return;
    }
    if (text.length > MAX_CONTENT_LENGTH) {
      await sendResult(cmd.channelId, cmd.requestId, false, "Message is too long. Discord's limit is 2000 characters; this message has " + text.length + ".");
      return;
    }
    var at = indexOfMessage(session, messageId);
    var existing = at !== -1 ? session.messages[at] : null;
    var hasExtras = !!(existing && ((Array.isArray(existing.attachments) && existing.attachments.length > 0) || (Array.isArray(existing.embeds) && existing.embeds.length > 0) || (Array.isArray(existing.sticker_items) && existing.sticker_items.length > 0) || existing.poll));
    if (text.trim() === "" && !hasExtras) {
      await sendResult(cmd.channelId, cmd.requestId, false, "Message cannot be empty.");
      return;
    }
    try {
      var res = await phoenix.discord.patch("/channels/" + session.channelId + "/messages/" + messageId, { content: text });
      if (!res || !res.ok) {
        var status = res && typeof res.status === "number" ? res.status : "?";
        throw new Error("HTTP " + status);
      }
      var updated = null;
      try { updated = res.json(); } catch (jsonErr) {}
      if (updated && typeof updated.id === "string") {
        upsertMessage(session, updated);
        session.lastUpdated = new Date().toISOString();
        markDirty(session);
      }
      await sendResult(cmd.channelId, cmd.requestId, true, null);
    } catch (err) {
      phoenix.log.warn("MiniChat: edit failed: " + errorReason(err));
      await sendResult(cmd.channelId, cmd.requestId, false, "Edit failed: " + friendlyError(err));
    }
  }

  async function handleDeleteCommand(cmd) {
    var session = sessions.get(cmd.channelId);
    if (!session || session.closed) {
      await sendResult(cmd.channelId, cmd.requestId, false, "The MiniChat window is closed.");
      return;
    }
    var messageId = typeof cmd.messageId === "string" ? cmd.messageId : "";
    if (!messageId) {
      await sendResult(cmd.channelId, cmd.requestId, false, "Message not found.");
      return;
    }
    try {
      var res = await phoenix.discord.delete("/channels/" + session.channelId + "/messages/" + messageId);
      if (!res || !res.ok) {
        if (!res || res.status !== 404) {
          var status = res && typeof res.status === "number" ? res.status : "?";
          throw new Error("HTTP " + status);
        }
      }
      var at = indexOfMessage(session, messageId);
      if (at !== -1) session.messages.splice(at, 1);
      session.lastUpdated = new Date().toISOString();
      markDirty(session);
      await sendResult(cmd.channelId, cmd.requestId, true, null);
    } catch (err) {
      phoenix.log.warn("MiniChat: delete failed: " + errorReason(err));
      await sendResult(cmd.channelId, cmd.requestId, false, "Delete failed: " + friendlyError(err));
    }
  }

  async function handleJumpCommand(cmd) {
    var session = sessions.get(cmd.channelId);
    if (!session || session.closed) {
      await sendResult(cmd.channelId, cmd.requestId, false, "The MiniChat window is closed.");
      return;
    }
    var info = session.channelInfo || {};
    var guildId = typeof info.guild_id === "string" && info.guild_id ? info.guild_id : null;
    var url = guildId
      ? "discord://-/channels/" + guildId + "/" + session.channelId
      : "discord://-/channels/@me/" + session.channelId;
    try {
      if (!ui || typeof ui.openUrl !== "function") throw new Error("openUrl is not available in this Sunbird build");
      ui.openUrl(url);
    } catch (err) {
      await sendResult(cmd.channelId, cmd.requestId, false, "Failed to open chat: " + errorReason(err));
      return;
    }
    closeSession(cmd.channelId, true);
  }

  async function handleCommand(cmd, liveWindows) {
    if (!cmd || typeof cmd !== "object") return;
    if (cmd.type === "closed") {
      // A stale close notice may race with a quick reopen of the same channel.
      // If the helper snapshot still lists its window, keep the session.
      if (Array.isArray(liveWindows) && liveWindows.indexOf(cmd.channelId) !== -1) return;
      var closedSession = sessions.get(cmd.channelId);
      if (closedSession) {
        sessions.delete(cmd.channelId);
        closedSession.closed = true;
        dirty.delete(closedSession);
      }
      return;
    }
    if (cmd.type === "refresh") {
      var refreshTarget = sessions.get(cmd.channelId);
      if (refreshTarget) refreshSession(refreshTarget);
      return;
    }
    if (cmd.type === "send") {
      await handleSendCommand(cmd);
      return;
    }
    if (cmd.type === "react") {
      await handleReactCommand(cmd);
      return;
    }
    if (cmd.type === "edit") {
      await handleEditCommand(cmd);
      return;
    }
    if (cmd.type === "delete") {
      await handleDeleteCommand(cmd);
      return;
    }
    if (cmd.type === "typing") {
      await handleTypingCommand(cmd);
      return;
    }
    if (cmd.type === "autocomplete") {
      await handleAutocomplete(cmd);
      return;
    }
    if (cmd.type === "emojis") {
      await handleEmojiList(cmd);
      return;
    }
    if (cmd.type === "jump") {
      await handleJumpCommand(cmd);
    }
  }

  function startPolling() {
    if (pollRunning || shuttingDown) return;
    pollRunning = true;
    (async function pollLoop() {
      try {
        while (!shuttingDown && sessions.size > 0) {
          var res;
          try {
            res = await helper("GET", "/commands");
            if (!helperReachable) {
              helperReachable = true;
              sessions.forEach(function (s) { markDirty(s); });
            }
          } catch (err) {
            if (helperReachable) phoenix.log.warn("MiniChat: helper is unreachable: " + errorReason(err));
            helperReachable = false;
            await phoenix.sleep(HELPER_RETRY_MS);
            continue;
          }
          var cmds = Array.isArray(res.commands) ? res.commands : [];
          for (var i = 0; i < cmds.length; i++) {
            await handleCommand(cmds[i], res.windows);
          }
          if (Array.isArray(res.windows)) {
            var openIds = res.windows;
            var missing = [];
            sessions.forEach(function (s, cid) {
              if (!s.closed && openIds.indexOf(cid) === -1) missing.push(s);
            });
            for (var j = 0; j < missing.length; j++) {
              var s = missing[j];
              try {
                await helper("POST", "/open", { channelId: s.channelId });
                await pushState(s);
              } catch (openErr) {
                helperReachable = false;
                break;
              }
            }
          }
          await phoenix.sleep(POLL_INTERVAL_MS);
        }
      } catch (err) {
        phoenix.log.warn("MiniChat: poll loop error: " + errorReason(err));
      } finally {
        pollRunning = false;
        if (!shuttingDown && sessions.size > 0) startPolling();
      }
    })();
  }

  // ---------------------------------------------------------------------------
  // Gateway events
  // ---------------------------------------------------------------------------

  function onMessageCreate(message) {
    if (!message || typeof message.channel_id !== "string" || typeof message.id !== "string") return;
    var session = sessions.get(message.channel_id);
    if (!session || session.closed) return;
    var isNew = upsertMessage(session, message);
    if (!isNew) return;
    session.lastUpdated = new Date().toISOString();
    markDirty(session);
  }

  function onMessageUpdate(message) {
    if (!message || typeof message.channel_id !== "string" || typeof message.id !== "string") return;
    var session = sessions.get(message.channel_id);
    if (!session || session.closed) return;
    var at = indexOfMessage(session, message.id);
    if (at === -1) return;
    var existing = session.messages[at] || {};
    session.messages[at] = Object.assign({}, existing, message, { id: existing.id || message.id });
    session.lastUpdated = new Date().toISOString();
    markDirty(session);
  }

  function onMessageDelete(payload) {
    if (!payload || typeof payload.channel_id !== "string" || typeof payload.id !== "string") return;
    var session = sessions.get(payload.channel_id);
    if (!session || session.closed) return;
    var at = indexOfMessage(session, payload.id);
    if (at === -1) return;
    session.messages.splice(at, 1);
    session.lastUpdated = new Date().toISOString();
    markDirty(session);
  }

  function onMessageDeleteBulk(payload) {
    if (!payload || typeof payload.channel_id !== "string" || !Array.isArray(payload.ids)) return;
    var session = sessions.get(payload.channel_id);
    if (!session || session.closed) return;
    var removed = false;
    for (var i = session.messages.length - 1; i >= 0; i--) {
      if (payload.ids.indexOf(session.messages[i].id) !== -1) {
        session.messages.splice(i, 1);
        removed = true;
      }
    }
    if (removed) {
      session.lastUpdated = new Date().toISOString();
      markDirty(session);
    }
  }

  function onTypingStart(payload) {
    if (!payload || typeof payload.channel_id !== "string" || typeof payload.user_id !== "string") return;
    var session = sessions.get(payload.channel_id);
    if (!session || session.closed) return;
    if (payload.user_id === selfUserId()) return;
    var user = payload.member && payload.member.user ? payload.member.user : (payload.user || null);
    var name = payload.member && typeof payload.member.nick === "string" && payload.member.nick
      ? cleanInline(payload.member.nick, 32)
      : displayName(user);
    if (!name || name === "Unnamed") name = "Someone";
    session.typing.set(payload.user_id, { name: name, expiresAt: Date.now() + TYPING_TTL_MS });
    scheduleTypingExpiry(session);
    markDirty(session);
  }

  function onReactionAdd(payload) {
    if (!payload || typeof payload.channel_id !== "string" || typeof payload.message_id !== "string" || !payload.emoji) return;
    var session = sessions.get(payload.channel_id);
    if (!session || session.closed) return;
    var at = indexOfMessage(session, payload.message_id);
    if (at === -1) return;
    var message = session.messages[at];
    var key = reactionKey(payload.emoji);
    if (!key) return;
    var list = Array.isArray(message.reactions) ? message.reactions : [];
    var found = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && reactionKey(list[i].emoji) === key) { found = list[i]; break; }
    }
    if (found) {
      found.count = (typeof found.count === "number" ? found.count : 0) + 1;
      if (payload.user_id === selfUserId()) found.me = true;
    } else {
      list.push({ emoji: payload.emoji, count: 1, me: payload.user_id === selfUserId() });
      message.reactions = list;
    }
    session.lastUpdated = new Date().toISOString();
    markDirty(session);
  }

  function onReactionRemove(payload) {
    if (!payload || typeof payload.channel_id !== "string" || typeof payload.message_id !== "string" || !payload.emoji) return;
    var session = sessions.get(payload.channel_id);
    if (!session || session.closed) return;
    var at = indexOfMessage(session, payload.message_id);
    if (at === -1) return;
    var message = session.messages[at];
    var key = reactionKey(payload.emoji);
    if (!key || !Array.isArray(message.reactions)) return;
    for (var i = 0; i < message.reactions.length; i++) {
      var r = message.reactions[i];
      if (r && reactionKey(r.emoji) === key) {
        r.count = Math.max(0, (typeof r.count === "number" ? r.count : 1) - 1);
        if (payload.user_id === selfUserId()) r.me = false;
        if (r.count <= 0) message.reactions.splice(i, 1);
        break;
      }
    }
    session.lastUpdated = new Date().toISOString();
    markDirty(session);
  }

  function onReactionRemoveEmoji(payload) {
    if (!payload || typeof payload.channel_id !== "string" || typeof payload.message_id !== "string" || !payload.emoji) return;
    var session = sessions.get(payload.channel_id);
    if (!session || session.closed) return;
    var at = indexOfMessage(session, payload.message_id);
    if (at === -1) return;
    var message = session.messages[at];
    if (!Array.isArray(message.reactions)) return;
    var key = reactionKey(payload.emoji);
    message.reactions = message.reactions.filter(function (r) { return r && reactionKey(r.emoji) !== key; });
    session.lastUpdated = new Date().toISOString();
    markDirty(session);
  }

  function onReactionRemoveAll(payload) {
    if (!payload || typeof payload.channel_id !== "string" || typeof payload.message_id !== "string") return;
    var session = sessions.get(payload.channel_id);
    if (!session || session.closed) return;
    var at = indexOfMessage(session, payload.message_id);
    if (at === -1) return;
    session.messages[at].reactions = [];
    session.lastUpdated = new Date().toISOString();
    markDirty(session);
  }

  // ---------------------------------------------------------------------------
  // Startup and settings
  // ---------------------------------------------------------------------------

  async function rehydrateExistingWindows() {
    try {
      var res = await helper("GET", "/windows");
      if (!res || !Array.isArray(res.channels)) return;
      for (var i = 0; i < res.channels.length; i++) {
        var cid = res.channels[i];
        if (typeof cid !== "string" || sessions.has(cid)) continue;
        var session = makeSession(cid);
        sessions.set(cid, session);
        refreshSession(session);
      }
      if (sessions.size > 0) startPolling();
    } catch (err) {
      // Helper may not be running yet. Opening from the header button checks again.
    }
  }

  if (ui && typeof ui.addHeaderButton === "function") {
    try {
      headerButton = ui.addHeaderButton({
        icon: "res://ic_mana_panel_open",
        label: "MiniChat",
        priority: 100,
        onPress: function (ctx) {
          var channelId = ctx && typeof ctx.channelId === "string" ? ctx.channelId : null;
          if (!channelId) channelId = currentChannelIdFromHost();
          toggleForChannel(channelId);
        }
      });
    } catch (err) {
      phoenix.log.error("MiniChat: addHeaderButton failed: " + errorReason(err));
    }
  }

  if (phoenix.gateway) {
    if (phoenix.gateway.messageCreate) phoenix.on(phoenix.gateway.messageCreate, onMessageCreate);
    if (phoenix.gateway.messageUpdate) phoenix.on(phoenix.gateway.messageUpdate, onMessageUpdate);
    if (phoenix.gateway.messageDelete) phoenix.on(phoenix.gateway.messageDelete, onMessageDelete);
    if (phoenix.gateway.messageDeleteBulk) phoenix.on(phoenix.gateway.messageDeleteBulk, onMessageDeleteBulk);
    if (phoenix.gateway.typingStart) phoenix.on(phoenix.gateway.typingStart, onTypingStart);
    if (phoenix.gateway.messageReactionAdd) phoenix.on(phoenix.gateway.messageReactionAdd, onReactionAdd);
    if (phoenix.gateway.messageReactionRemove) phoenix.on(phoenix.gateway.messageReactionRemove, onReactionRemove);
    if (phoenix.gateway.messageReactionRemoveEmoji) phoenix.on(phoenix.gateway.messageReactionRemoveEmoji, onReactionRemoveEmoji);
    if (phoenix.gateway.messageReactionRemoveAll) phoenix.on(phoenix.gateway.messageReactionRemoveAll, onReactionRemoveAll);
  }

  if (typeof phoenix.onAccountSwitch === "function") {
    phoenix.onAccountSwitch(function () {
      sessions.forEach(function (session) {
        session.channelInfo = null;
        refreshSession(session);
      });
    });
  }

  onSettingChanged = function () {
    var cfg = readConfig();
    sessions.forEach(function (session) {
      if (session.closed) return;
      if (cfg.maxMessages !== session.lastMaxMessages) {
        session.lastMaxMessages = cfg.maxMessages;
        refreshSession(session);
      } else {
        markDirty(session);
      }
    });
  };

  phoenix.onUnload(function () {
    shuttingDown = true;
    sessions.forEach(function (session) { session.closed = true; });
    sessions.clear();
    dirty.clear();
    try {
      helper("POST", "/close-all", {}).catch(function () {});
    } catch (err) {}
    if (headerButton) {
      try { headerButton(); } catch (err) {}
      headerButton = null;
    }
  });

  rehydrateExistingWindows();
  phoenix.log.info("MiniChat is ready. Press the MiniChat button in a channel header to pop it out.");
})();
