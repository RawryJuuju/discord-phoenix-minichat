"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHost, makeRawMessage: raw, waitFor, flush, response } = require("./harness.cjs");

const SRC = fs.readFileSync(path.join(__dirname, "..", "src", "MiniChat.js"), "utf8");

function after(t, host) {
  t.after(async () => {
    try { await host.unload(); } catch (_) {}
  });
}

async function waitLoaded(host, channelId) {
  return await waitFor(() => {
    const state = host.helper.getState(channelId);
    return state && state.initialLoaded === true && state.loading === false ? state : null;
  });
}

async function openChannel(host, channelId) {
  host.pressHeader({ channelId });
  return await waitLoaded(host, channelId);
}

function iso(minute) {
  return new Date(2026, 11, 24, 7, minute, 0).toISOString();
}

test("manifest, header button, and settings are registered with pop-out defaults", async (t) => {
  assert.match(SRC, /@version 3\.3\.0/);
  assert.match(SRC, /@permissions gateway discord http/);
  assert.doesNotMatch(SRC, /console\.log/);
  const host = createHost();
  after(t, host);
  assert.equal(host.headerButtons.length, 1);
  const button = host.headerButtons[0];
  assert.equal(button.options.label, "MiniChat");
  assert.equal(button.options.priority, 100);
  assert.equal(typeof button.options.onPress, "function");
  assert.deepEqual(JSON.parse(JSON.stringify(host.values)), { maxMessages: 50, alwaysOnTop: true, windowTheme: "light" });
  assert.equal(host.settingSpecs.maxMessages.type, "slider");
  assert.equal(host.settingSpecs.maxMessages.min, 20);
  assert.equal(host.settingSpecs.maxMessages.max, 100);
  assert.equal(host.settingSpecs.alwaysOnTop.type, "switch");
  assert.equal(host.settingSpecs.windowTheme.type, "select");
  await flush();
  assert.equal(host.helper.windows.size, 0);
  assert.ok(host.logs.some(([level, message]) => level === "info" && message.includes("MiniChat is ready")));
});

test("pressing MiniChat in a channel opens a helper window and pushes its loaded state", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [
        raw({ id: "m1", channel_id: "111", content: "pertama", timestamp: iso(1) }),
        raw({ id: "m2", channel_id: "111", content: "kedua", timestamp: iso(2) }),
        raw({ id: "m3", channel_id: "111", content: "ketiga", timestamp: iso(3) })
      ]
    }
  });
  after(t, host);
  const result = await openChannel(host, "111");
  assert.ok(host.helper.windows.has("111"));
  assert.equal(result.channel.label, "umum");
  assert.equal(result.channel.glyph, "#");
  assert.equal(result.channel.placeholder, "Message #umum");
  assert.equal(result.theme, "light");
  assert.equal(result.alwaysOnTop, true);
  assert.equal(result.notice, null);
  assert.equal(result.loading, false);
  assert.equal(result.initialLoaded, true);
  assert.equal(result.maxChars, 2000);
  assert.ok(result.lastUpdated);
  assert.deepEqual(result.messages.map((m) => m.id), ["m1", "m2", "m3"]);
  assert.deepEqual(result.messages.map((m) => m.content), ["pertama", "kedua", "ketiga"]);
  assert.equal(result.messages[0].author.name, "Budi");
  assert.equal(result.messages[0].author.avatarUrl, "https://cdn.discordapp.com/embed/avatars/0.png");
  assert.ok(host.requests.some((r) => r.method === "GET" && r.route === "/channels/111"));
  assert.ok(host.requests.some((r) => r.method === "GET" && r.route === "/channels/111/messages?limit=50"));
  assert.ok(host.helperCalls.some((c) => c.method === "POST" && c.path === "/open" && c.body.channelId === "111"));
  assert.ok(host.helperCalls.every((c) => c.headers["X-MiniChat-Token"] === host.getToken()));
  assert.equal(host.toasts.length, 0);
});

test("normalization handles mentions, replies, attachments, embeds, stickers, polls, reactions, and system messages", async (t) => {
  const detailed = raw({
    id: "m4",
    channel_id: "111",
    timestamp: iso(8),
    edited_timestamp: iso(9),
    author: { id: "u2", username: "bima", global_name: "Bima", avatar: "a_abc" },
    content: "Check <@5003> and <@!999999>",
    mentions: [{ id: "5003", username: "dewi", global_name: "Dewi" }],
    attachments: [
      { id: "att1", filename: "foto.png", url: "https://cdn.discordapp.com/attachments/1/2/foto.png", content_type: "image/png", size: 12345 },
      { id: "att2", filename: "dokumen.pdf", url: "https://cdn.discordapp.com/attachments/1/2/dokumen.pdf", content_type: "application/pdf", size: 2048 },
      { id: "bad", filename: "jahat", url: "javascript:alert(1)" }
    ],
    embeds: [
      {
        title: "Judul", description: "**tebal**", url: "https://example.com/embed", color: 0x5865f2,
        provider: { name: "Contoh" }, author: { name: "Penulis" },
        fields: [{ name: "Field", value: "Isi" }, { name: "", value: "skip" }],
        thumbnail: { url: "https://cdn.discordapp.com/attachments/1/thumb.png" },
        image: { url: "https://cdn.discordapp.com/attachments/1/image.png" },
        footer: { text: "Footer" }, timestamp: iso(8)
      }
    ],
    sticker_items: [{ id: "123", name: "Kucing", format_type: 1 }],
    poll: { question: { text: "Choose?" }, answers: [{ poll_media: { text: "A" } }, { poll_media: { text: "B" } }] },
    reactions: [{ emoji: { name: "🔥" }, count: 2 }, { emoji: { id: "456", name: "pepe", animated: true }, count: 1 }]
  });
  const host = createHost({
    messagesByChannel: {
      "111": [
        raw({ id: "m1", channel_id: "111", timestamp: iso(5), author: { id: "r1", username: "rina", global_name: "Rina" }, content: "original message" }),
        raw({ id: "m2", channel_id: "111", timestamp: iso(6), author: { id: "r1", username: "rina", global_name: "Rina" }, content: "balasan <@5003>", message_reference: { message_id: "m1" }, mentions: [{ id: "5003", username: "dewi", global_name: "Dewi" }] }),
        raw({ id: "m3", channel_id: "111", timestamp: iso(7), type: 7, content: "" }),
        detailed
      ]
    }
  });
  after(t, host);
  const state = await openChannel(host, "111");
  assert.deepEqual(state.messages.map((m) => m.id), ["m1", "m2", "m4"]);

  const m2 = state.messages[1];
  assert.equal(m2.content, "balasan @Dewi");
  assert.deepEqual(m2.replyTo, { messageId: "m1", authorId: "r1", authorName: "Rina", avatarUrl: "https://cdn.discordapp.com/embed/avatars/0.png", snippet: "original message" });

  const m4 = state.messages[2];
  assert.equal(m4.author.avatarUrl, "https://cdn.discordapp.com/avatars/u2/a_abc.gif?size=64");
  assert.equal(m4.content, "Check @Dewi and @user");
  assert.equal(m4.editedTimestamp, iso(9));
  assert.equal(m4.attachments.length, 2);
  assert.equal(m4.attachments[0].filename, "foto.png");
  assert.equal(m4.attachments[0].contentType, "image/png");
  assert.equal(m4.attachments[1].size, 2048);
  assert.equal(m4.embeds.length, 1);
  assert.equal(m4.embeds[0].title, "Judul");
  assert.equal(m4.embeds[0].color, "#5865f2");
  assert.deepEqual(m4.embeds[0].fields, [{ name: "Field", value: "Isi" }]);
  assert.equal(m4.embeds[0].thumbnail.url, "https://cdn.discordapp.com/attachments/1/thumb.png");
  assert.equal(m4.embeds[0].footer.text, "Footer");
  assert.deepEqual(m4.stickers, [{ name: "Kucing", imageUrl: "https://media.discordapp.net/stickers/123.png?size=160" }]);
  assert.deepEqual(m4.poll, { question: "Choose?", answers: ["A", "B"] });
  assert.equal(m4.reactions.length, 2);
  assert.equal(m4.reactions[0].emoji, "🔥");
  assert.equal(m4.reactions[0].count, 2);
  assert.equal(m4.reactions[1].emojiUrl, "https://cdn.discordapp.com/emojis/456.gif?size=32");
  assert.equal(m4.replyTo, null);
});

test("author and reply role colors are enriched while server tags are intentionally not sent", async (t) => {
  const greenAuthor = { id: "a-green", username: "ambig", global_name: "Ambigu22", primary_guild: { tag: "EJV4", badge: "hash", identity_enabled: true, identity_guild_id: "g1" } };
  const host = createHost({
    guildRoles: {
      g1: [
        { id: "r-zero", color: 0, position: 99 },
        { id: "r-red", color: 0xff3344, position: 2 },
        { id: "r-green", color: 0x1db954, position: 7 },
      ],
    },
    membersByGuild: {
      g1: [
        { user: greenAuthor, roles: ["r-red", "r-green", "r-zero"] },
        { user: { id: "a-plain", username: "plain", global_name: "Plain" }, roles: [] },
      ],
    },
    messagesByChannel: {
      "111": [
        raw({ id: "c1", channel_id: "111", timestamp: iso(1), content: "colored name", author: greenAuthor }),
        raw({ id: "c2", channel_id: "111", timestamp: iso(2), content: "plain name", author: { id: "a-plain", username: "plain", global_name: "Plain", primary_guild: { tag: "HID", identity_enabled: false } } }),
        raw({ id: "c3", channel_id: "111", timestamp: iso(3), content: "replying to a decorated author", author: { id: "a2", username: "budi", global_name: "Budi" }, message_reference: { message_id: "c1" } }),
        raw({ id: "c4", channel_id: "111", timestamp: iso(4), content: "explicit member roles win", author: { id: "a3", username: "dewi", global_name: "Dewi" }, member: { roles: ["r-red"] } }),
      ],
    },
  });
  after(t, host);
  const state = await openChannel(host, "111");
  const [colored, plain, reply, explicitMember] = state.messages;
  assert.equal(colored.author.color, "#1db954");
  assert.equal(Object.prototype.hasOwnProperty.call(colored.author, "guildTag"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(plain.author, "color"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(plain.author, "guildTag"), false);
  assert.deepEqual(reply.replyTo, {
    messageId: "c1",
    authorId: "a-green",
    authorName: "Ambigu22",
    avatarUrl: "https://cdn.discordapp.com/embed/avatars/0.png",
    snippet: "colored name",
    authorColor: "#1db954",
  });
  assert.equal(Object.prototype.hasOwnProperty.call(reply.replyTo, "guildTag"), false);
  assert.equal(explicitMember.author.color, "#ff3344");
  const roleQuery = host.storeCalls.find((call) => /FROM guilds WHERE/i.test(call.query));
  assert.ok(roleQuery, "guild role query was not made");
  assert.deepEqual(JSON.parse(JSON.stringify(roleQuery.args)), ["g1"]);
  assert.match(roleQuery.query, /k = '0' \|\| \? LIMIT 1/);
  const memberQuery = host.storeCalls.find((call) => /FROM members WHERE k LIKE '0'/i.test(call.query));
  assert.ok(memberQuery, "cached member role lookup was not made when REST messages lacked member.roles");
  assert.match(memberQuery.query, /json_extract\(v,'\$\.user_id'\) IN \(\?,\?,\?\) LIMIT 3/);
  assert.deepEqual(JSON.parse(JSON.stringify(memberQuery.args)), ["g1", "a-green", "a-plain", "a2"]);
});

test("direct mentions of the current user are marked and reply snippets keep custom emoji tokens intact for the renderer", async (t) => {
  const token = "<a:kekejang:850254267188379658>";
  const host = createHost({
    here: { userId: "5003" },
    messagesByChannel: {
      "111": [
        raw({ id: "mention1", channel_id: "111", timestamp: iso(1), content: "hello <@5003>, check this", mentions: [{ id: "5003", username: "juuju", global_name: "Juuju" }] }),
        raw({ id: "mention2", channel_id: "111", timestamp: iso(2), content: "ping <@!5003>", mentions: [] }),
        raw({ id: "otherMention", channel_id: "111", timestamp: iso(3), content: "hello <@5004>", mentions: [{ id: "5004", username: "other", global_name: "Other" }] }),
        raw({ id: "customEmoji", channel_id: "111", timestamp: iso(4), content: token }),
        raw({ id: "replyEmoji", channel_id: "111", timestamp: iso(5), content: "see this", message_reference: { message_id: "customEmoji" } }),
        raw({ id: "emojiAtLimit", channel_id: "111", timestamp: iso(6), content: "a".repeat(98) + token }),
        raw({ id: "replyAtLimit", channel_id: "111", timestamp: iso(7), content: "keep the token", message_reference: { message_id: "emojiAtLimit" } }),
        raw({ id: "emojiPastLimit", channel_id: "111", timestamp: iso(8), content: "b".repeat(101) + token }),
        raw({ id: "replyPastLimit", channel_id: "111", timestamp: iso(9), content: "do not cut the tag", message_reference: { message_id: "emojiPastLimit" } }),
      ],
    },
  });
  after(t, host);
  const state = await openChannel(host, "111");
  const byId = Object.fromEntries(state.messages.map((m) => [m.id, m]));
  assert.equal(byId.mention1.mentionsMe, true);
  assert.equal(byId.mention1.content, "hello @Juuju, check this");
  assert.equal(byId.mention2.mentionsMe, true);
  assert.equal(Object.prototype.hasOwnProperty.call(byId.otherMention, "mentionsMe"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(byId.replyEmoji, "mentionsMe"), false);
  assert.equal(byId.replyEmoji.replyTo.messageId, "customEmoji");
  assert.equal(byId.replyEmoji.replyTo.snippet, token);
  assert.equal(byId.replyAtLimit.replyTo.snippet, "a".repeat(98) + token);
  assert.equal(byId.replyPastLimit.replyTo.snippet, "b".repeat(100) + "...");
  assert.equal(byId.replyPastLimit.replyTo.snippet.includes("<a:"), false);
});

test("multiple channels open at once, stay independent, and gateway updates only touch their channel", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [raw({ id: "a1", channel_id: "111", content: "from general", timestamp: iso(1) })],
      "222": [raw({ id: "b1", channel_id: "222", content: "from random", timestamp: iso(2) })]
    }
  });
  after(t, host);
  const stateA = await openChannel(host, "111");
  const stateB = await openChannel(host, "222");
  assert.equal(stateA.channel.label, "umum");
  assert.equal(stateB.channel.label, "acak");
  assert.equal(stateA.messages[0].content, "from general");
  assert.equal(stateB.messages[0].content, "from random");
  assert.deepEqual(Array.from(host.helper.windows).sort(), ["111", "222"]);

  host.emit("messageCreate", raw({ id: "a2", channel_id: "111", content: "new in general", timestamp: iso(3) }));
  await waitFor(() => host.helper.getState("111").messages.some((m) => m.id === "a2"));
  assert.equal(host.helper.getState("222").messages.some((m) => m.id === "a2"), false);

  host.emit("messageCreate", raw({ id: "b2", channel_id: "222", content: "new in random", timestamp: iso(4) }));
  await waitFor(() => host.helper.getState("222").messages.some((m) => m.id === "b2"));
  assert.deepEqual(host.helper.getState("111").messages.map((m) => m.id), ["a1", "a2"]);
  assert.deepEqual(host.helper.getState("222").messages.map((m) => m.id), ["b1", "b2"]);
});

test("DM and group DM labels, glyphs, and placeholders are derived correctly", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "333": [raw({ id: "d1", channel_id: "333", content: "hello from DM", timestamp: iso(1) })],
      "444": [raw({ id: "g1", channel_id: "444", content: "hello group", timestamp: iso(2) })]
    }
  });
  after(t, host);
  const dm = await openChannel(host, "333");
  assert.deepEqual(dm.channel, { label: "Rina", glyph: "@", placeholder: "Message @Rina", type: "dm" });
  const group = await openChannel(host, "444");
  assert.deepEqual(group.channel, { label: "Trio Seru", glyph: "@", placeholder: "Message Trio Seru", type: "group" });
  assert.ok(host.helper.windows.size === 2);
});

test("clicking MiniChat again in the same channel closes that pop-out without touching others", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [raw({ id: "a1", channel_id: "111", content: "umum", timestamp: iso(1) })],
      "222": [raw({ id: "b1", channel_id: "222", content: "acak", timestamp: iso(2) })]
    }
  });
  after(t, host);
  await openChannel(host, "111");
  await openChannel(host, "222");
  const closeCallsBefore = host.helperCalls.filter((c) => c.method === "POST" && c.path === "/close").length;
  host.pressHeader({ channelId: "111" });
  await waitFor(() => !host.helper.windows.has("111") && host.helper.windows.has("222"));
  const closeCalls = host.helperCalls.filter((c) => c.method === "POST" && c.path === "/close");
  assert.equal(closeCalls.length, closeCallsBefore + 1);
  assert.equal(closeCalls[closeCalls.length - 1].body.channelId, "111");
  // Give the poll loop a few turns: 111 must not be auto-reopened after a toggle close.
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(host.helper.windows.has("111"), false);
  assert.equal(host.helper.windows.has("222"), true);
  host.pressHeader({ channelId: "111" });
  const reopened = await waitLoaded(host, "111");
  assert.equal(reopened.messages[0].id, "a1");
});

test("closing the window from the native X removes the session and does not reopen until MiniChat is pressed", async (t) => {
  const host = createHost({
    messagesByChannel: { "111": [raw({ id: "a1", channel_id: "111", content: "umum", timestamp: iso(1) })] }
  });
  after(t, host);
  await openChannel(host, "111");
  const opensBefore = host.helperCalls.filter((c) => c.method === "POST" && c.path === "/open").length;
  assert.equal(host.helper.userClose("111"), true);
  await waitFor(() => !host.helper.windows.has("111"));
  await new Promise((r) => setTimeout(r, 90));
  const opensAfterClose = host.helperCalls.filter((c) => c.method === "POST" && c.path === "/open").length;
  assert.equal(opensAfterClose, opensBefore);
  const statesBefore = host.helper.getStateHistory("111").length;
  host.emit("messageCreate", raw({ id: "a2", channel_id: "111", content: "must not appear", timestamp: iso(2) }));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(host.helper.getStateHistory("111").length, statesBefore);
  host.pressHeader({ channelId: "111" });
  const state = await waitLoaded(host, "111");
  assert.ok(state.messages.some((m) => m.id === "a1"));
  assert.ok(host.helper.windows.has("111"));
});

test("a stale close notice from a window the user closed does not kill a session reopened before the next poll", async (t) => {
  const host = createHost({
    messagesByChannel: { "111": [raw({ id: "a1", channel_id: "111", content: "umum", timestamp: iso(1) })] }
  });
  after(t, host);
  await openChannel(host, "111");
  host.helper.userClose("111");
  // First press sees the still-lingering session and removes it (its /close is a no-op).
  // Second press reopens immediately, while the queued "closed" command is still waiting for the next /commands poll.
  host.pressHeader({ channelId: "111" });
  host.pressHeader({ channelId: "111" });
  await waitFor(() => host.helper.windows.has("111"));
  const state = await waitFor(() => {
    const s = host.helper.getState("111");
    return s && s.initialLoaded === true && s.loading === false ? s : null;
  });
  await new Promise((r) => setTimeout(r, 70));
  assert.ok(host.helper.windows.has("111"));
  assert.equal(host.helper.getState("111").messages[0].id, "a1");
  host.emit("messageCreate", raw({ id: "a2", channel_id: "111", content: "masih hidup", timestamp: iso(2) }));
  await waitFor(() => host.helper.getState("111").messages.some((m) => m.id === "a2"));
});

test("a send command from the pop-out posts to Discord, reports success, and updates state without duplicating the gateway echo", async (t) => {
  const host = createHost({
    messagesByChannel: { "111": [raw({ id: "a1", channel_id: "111", content: "umum", timestamp: iso(1) })] }
  });
  after(t, host);
  await openChannel(host, "111");
  const postsBefore = host.requests.filter((r) => r.method === "POST").length;
  host.helper.pushCommand({ type: "send", channelId: "111", text: "Hello from popout", requestId: "r1" });
  const result = await waitFor(() => host.commandResults.find((r) => r.requestId === "r1"));
  assert.deepEqual(result, { channelId: "111", requestId: "r1", ok: true, error: null });
  const posts = host.requests.filter((r) => r.method === "POST");
  assert.equal(posts.length, postsBefore + 1);
  assert.equal(posts[0].route, "/channels/111/messages");
  assert.deepEqual(posts[0].body, { content: "Hello from popout" });
  const state = await waitFor(() => {
    const s = host.helper.getState("111");
    return s && s.messages.some((m) => m.content === "Hello from popout") ? s : null;
  });
  assert.equal(state.messages.filter((m) => m.content === "Hello from popout").length, 1);
  const sent = state.messages.find((m) => m.content === "Hello from popout");
  assert.equal(sent.author.name, "Me");
  assert.deepEqual(sent.reactions, []);
  // Gateway echo for the same message id must not add a duplicate.
  host.emit("messageCreate", raw({ id: sent.id, channel_id: "111", content: "Hello from popout", timestamp: sent.timestamp, author: { id: "me", username: "me", global_name: "Me" } }));
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(host.helper.getState("111").messages.filter((m) => m.id === sent.id).length, 1);
});

test("invalid sends and Discord errors report failure, keep messages intact, and allow a later retry", async (t) => {
  const host = createHost({
    messagesByChannel: { "111": [raw({ id: "a1", channel_id: "111", content: "umum", timestamp: iso(1) })] }
  });
  after(t, host);
  await openChannel(host, "111");
  const postsBefore = host.requests.filter((r) => r.method === "POST").length;

  host.helper.pushCommand({ type: "send", channelId: "111", text: "   \n  ", requestId: "r-empty" });
  const emptyResult = await waitFor(() => host.commandResults.find((r) => r.requestId === "r-empty"));
  assert.equal(emptyResult.ok, false);
  assert.match(emptyResult.error, /Type a message before sending/);

  const tooLong = "x".repeat(2001);
  host.helper.pushCommand({ type: "send", channelId: "111", text: tooLong, requestId: "r-long" });
  const longResult = await waitFor(() => host.commandResults.find((r) => r.requestId === "r-long"));
  assert.equal(longResult.ok, false);
  assert.match(longResult.error, /2000 characters/);
  assert.equal(host.requests.filter((r) => r.method === "POST").length, postsBefore);

  host.setPostHandler(async () => response({ message: "server error" }, 500));
  host.helper.pushCommand({ type: "send", channelId: "111", text: "Important message", requestId: "r-fail" });
  const failResult = await waitFor(() => host.commandResults.find((r) => r.requestId === "r-fail"));
  assert.equal(failResult.ok, false);
  assert.match(failResult.error, /Send failed: .*HTTP 500/);
  assert.deepEqual(host.helper.getState("111").messages.map((m) => m.id), ["a1"]);

  host.setPostHandler(null);
  host.helper.pushCommand({ type: "send", channelId: "111", text: "Important message", requestId: "r-retry" });
  const retryResult = await waitFor(() => host.commandResults.find((r) => r.requestId === "r-retry"));
  assert.equal(retryResult.ok, true);
  await waitFor(() => host.helper.getState("111").messages.some((m) => m.content === "Important message"));
});

test("gateway edits, deletes, bulk deletes, and new messages update all open pop-outs", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [
        raw({ id: "a1", channel_id: "111", content: "satu", timestamp: iso(1) }),
        raw({ id: "a2", channel_id: "111", content: "dua", timestamp: iso(2) })
      ],
      "222": [raw({ id: "b1", channel_id: "222", content: "lain", timestamp: iso(1) })]
    }
  });
  after(t, host);
  await openChannel(host, "111");
  await openChannel(host, "222");

  host.emit("messageCreate", raw({ id: "a3", channel_id: "111", content: "tiga", timestamp: iso(3) }));
  await waitFor(() => host.helper.getState("111").messages.some((m) => m.id === "a3"));
  assert.deepEqual(host.helper.getState("222").messages.map((m) => m.id), ["b1"]);

  host.emit("messageUpdate", raw({ id: "a3", channel_id: "111", content: "tiga diedit", timestamp: iso(3), edited_timestamp: iso(4) }));
  await waitFor(() => host.helper.getState("111").messages.find((m) => m.id === "a3").content === "tiga diedit");
  assert.ok(host.helper.getState("111").messages.find((m) => m.id === "a3").editedTimestamp);

  host.emit("messageDelete", { channel_id: "111", id: "a3" });
  await waitFor(() => !host.helper.getState("111").messages.some((m) => m.id === "a3"));
  assert.ok(host.helper.getState("111").messages.some((m) => m.id === "a1"));

  host.emit("messageCreate", raw({ id: "a4", channel_id: "111", content: "empat", timestamp: iso(4) }));
  host.emit("messageCreate", raw({ id: "a5", channel_id: "111", content: "lima", timestamp: iso(5) }));
  await waitFor(() => host.helper.getState("111").messages.some((m) => m.id === "a5"));
  host.emit("messageDeleteBulk", { channel_id: "111", ids: ["a4", "a5"] });
  await waitFor(() => !host.helper.getState("111").messages.some((m) => m.id === "a4" || m.id === "a5"));
  assert.deepEqual(host.helper.getState("111").messages.map((m) => m.id), ["a1", "a2"]);

  // Events for an open channel update only that channel; a channel with no pop-out is ignored.
  host.emit("messageCreate", raw({ id: "b2", channel_id: "222", content: "new in 222", timestamp: iso(6) }));
  await waitFor(() => host.helper.getState("222").messages.some((m) => m.id === "b2"));
  assert.equal(host.helper.getState("111").messages.some((m) => m.id === "b2"), false);
  const historyBefore = host.helper.stateHistory.length;
  host.emit("messageCreate", raw({ id: "x1", channel_id: "999", content: "without popout", timestamp: iso(7) }));
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(host.helper.stateHistory.length, historyBefore);
});

test("settings push theme and always-on-top live, and changing message count refetches with the new limit", async (t) => {
  const list = [];
  for (let i = 1; i <= 25; i++) list.push(raw({ id: "m" + i, channel_id: "111", content: "message " + i, timestamp: iso(i) }));
  const host = createHost({ messagesByChannel: { "111": list } });
  after(t, host);
  const first = await openChannel(host, "111");
  assert.equal(first.messages.length, 25);

  host.setSetting("windowTheme", "dark");
  const dark = await waitFor(() => {
    const s = host.helper.getState("111");
    return s && s.theme === "dark" ? s : null;
  });
  assert.equal(dark.alwaysOnTop, true);
  assert.equal(dark.messages.length, 25);

  host.setSetting("alwaysOnTop", false);
  const notTop = await waitFor(() => {
    const s = host.helper.getState("111");
    return s && s.alwaysOnTop === false ? s : null;
  });
  assert.equal(notTop.theme, "dark");

  host.setSetting("maxMessages", 20);
  const refetched = await waitFor(() => {
    const s = host.helper.getState("111");
    return s && s.initialLoaded && !s.loading && s.messages.length === 20 ? s : null;
  });
  assert.deepEqual(refetched.messages.map((m) => m.id), list.slice(5).map((m) => m.id));
  assert.ok(host.requests.some((r) => r.method === "GET" && r.route === "/channels/111/messages?limit=20"));
});

test("without the helper binary, pressing MiniChat shows one clear toast and opens nothing; it works once the helper is back", async (t) => {
  const host = createHost({
    messagesByChannel: { "111": [raw({ id: "a1", channel_id: "111", content: "umum", timestamp: iso(1) })] }
  });
  after(t, host);
  host.setHelperDown(true);
  host.pressHeader({ channelId: "111" });
  await waitFor(() => host.toasts.length === 1);
  assert.match(host.toasts[0], /MiniChat Helper is not running/);
  assert.match(host.toasts[0], /Start Menu/);
  assert.equal(host.helper.windows.size, 0);
  host.setHelperDown(false);
  host.pressHeader({ channelId: "111" });
  const state = await waitLoaded(host, "111");
  assert.equal(state.messages[0].id, "a1");
  assert.equal(host.toasts.length, 1);
});

test("a quick helper restart is detected by polling and all open pop-outs are reopened with fresh state", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [raw({ id: "a1", channel_id: "111", content: "umum", timestamp: iso(1) })],
      "222": [raw({ id: "b1", channel_id: "222", content: "acak", timestamp: iso(2) })]
    }
  });
  after(t, host);
  await openChannel(host, "111");
  await openChannel(host, "222");
  const opensBefore = host.helperCalls.filter((c) => c.method === "POST" && c.path === "/open").length;
  host.helper.restartKeepingSessions();
  assert.equal(host.helper.windows.size, 0);
  await waitFor(() => host.helper.windows.has("111") && host.helper.windows.has("222"));
  await waitFor(() => {
    const a = host.helper.getState("111");
    const b = host.helper.getState("222");
    return a && b && a.initialLoaded && b.initialLoaded && !a.loading && !b.loading;
  });
  assert.equal(host.helper.calls.filter((c) => c.method === "POST" && c.path === "/open").length, opensBefore + 2);
  assert.equal(host.helper.getState("111").messages[0].id, "a1");
  assert.equal(host.helper.getState("222").messages[0].id, "b1");

  // Helper completely unreachable then comes back: no crash, pop-outs recover.
  host.setHelperDown(true);
  await new Promise((r) => setTimeout(r, 60));
  host.setHelperDown(false);
  await waitFor(() => host.helper.windows.size === 2 && host.helper.getState("111").initialLoaded === true);
});

test("reloading the plugin with existing helper windows adopts them and rehydrates their state", async (t) => {
  const host = createHost({
    helperWindows: ["111"],
    messagesByChannel: { "111": [raw({ id: "a1", channel_id: "111", content: "umum", timestamp: iso(1) })] }
  });
  after(t, host);
  await waitFor(() => {
    const s = host.helper.getState("111");
    return s && s.initialLoaded && !s.loading && s.messages.length === 1;
  });
  assert.ok(host.requests.some((r) => r.route.includes("/channels/111/messages")));
  assert.ok(host.helperCalls.some((c) => c.method === "GET" && c.path === "/windows"));
  // And the adopted window still accepts pop-out commands.
  host.helper.pushCommand({ type: "refresh", channelId: "111" });
  await waitFor(() => host.requests.filter((r) => r.route.includes("/channels/111/messages")).length >= 2);
});

test("unload closes all helper windows and removes the header button", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [raw({ id: "a1", channel_id: "111", content: "umum", timestamp: iso(1) })],
      "222": [raw({ id: "b1", channel_id: "222", content: "acak", timestamp: iso(2) })]
    }
  });
  await openChannel(host, "111");
  await openChannel(host, "222");
  assert.equal(host.helper.windows.size, 2);
  await host.unload();
  await waitFor(() => host.helper.windows.size === 0);
  assert.equal(host.headerButtons[0].removed, true);
  assert.ok(host.helperCalls.some((c) => c.method === "POST" && c.path === "/close-all"));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(host.helper.windows.size, 0);
});

test("account switch invalidates cached channel info and refreshes each open pop-out", async (t) => {
  const host = createHost({
    messagesByChannel: { "111": [raw({ id: "a1", channel_id: "111", content: "awal", timestamp: iso(1) })] }
  });
  after(t, host);
  await openChannel(host, "111");
  host.messagesByChannel["111"].push(raw({ id: "a2", channel_id: "111", content: "new after account switch", timestamp: iso(2) }));
  await host.switchAccount("new-account");
  const state = await waitFor(() => {
    const s = host.helper.getState("111");
    return s && s.messages.some((m) => m.id === "a2") ? s : null;
  });
  assert.equal(state.messages.length, 2);
  assert.ok(host.requests.filter((r) => r.route === "/channels/111").length >= 2);
});

test("header press without a channel shows a toast and does nothing", async (t) => {
  const host = createHost();
  after(t, host);
  host.here.channelId = null;
  host.pressHeader({});
  await waitFor(() => host.toasts.length === 1);
  assert.match(host.toasts[0], /Open a channel before opening MiniChat/);
  assert.equal(host.helper.windows.size, 0);
});

test("errors loading channel messages are pushed to the renderer state without crashing", async (t) => {
  const host = createHost({ messagesByChannel: {} });
  after(t, host);
  host.setGetHandler(async (route) => {
    if (/\/messages\?/.test(route)) return response({ message: "Missing Access" }, 403);
    if (/^\/channels\/\d+$/.test(route)) return response({ id: "111", type: 0, name: "umum" });
    return response({}, 404);
  });
  host.pressHeader({ channelId: "111" });
  const state = await waitFor(() => {
    const s = host.helper.getState("111");
    return s && s.initialLoaded === true ? s : null;
  });
  assert.equal(state.messages.length, 0);
  assert.match(state.notice, /Failed to load: HTTP 403/);
  assert.equal(state.channel.label, "umum");
  // Pop-out stays open so the user can press Muat ulang later.
  assert.ok(host.helper.windows.has("111"));
});

test("clicking a reaction toggles it through the Discord API and refreshes the message state", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [
        raw({
          id: "m1", channel_id: "111", timestamp: iso(1), content: "give reaction",
          author: { id: "me", username: "me", global_name: "Me" },
          reactions: [{ emoji: { name: "🔥" }, count: 1, me: false }]
        })
      ]
    }
  });
  after(t, host);
  const initial = await openChannel(host, "111");
  assert.equal(initial.selfId, "me");
  assert.equal(initial.messages[0].reactions[0].me, false);

  host.helper.pushCommand({ type: "react", channelId: "111", messageId: "m1", emoji: "🔥", requestId: "react-add" });
  const added = await waitFor(() => host.commandResults.find((r) => r.requestId === "react-add"));
  assert.equal(added.ok, true);
  const put = host.requests.find((r) => r.method === "PUT");
  assert.equal(put.route, "/channels/111/messages/m1/reactions/" + encodeURIComponent("🔥") + "/@me");
  const afterAdd = await waitFor(() => {
    const s = host.helper.getState("111");
    const r = s.messages[0].reactions.find((x) => x.emojiName === "🔥");
    return r && r.me === true && r.count === 2 ? s : null;
  });
  assert.ok(host.requests.some((r) => r.method === "GET" && r.route === "/channels/111/messages/m1"));

  host.helper.pushCommand({ type: "react", channelId: "111", messageId: "m1", emoji: "🔥", requestId: "react-remove" });
  const removed = await waitFor(() => host.commandResults.find((r) => r.requestId === "react-remove"));
  assert.equal(removed.ok, true);
  const del = host.requests.find((r) => r.method === "DELETE");
  assert.equal(del.route, "/channels/111/messages/m1/reactions/" + encodeURIComponent("🔥") + "/@me");
  const afterRemove = await waitFor(() => {
    const s = host.helper.getState("111");
    const r = s.messages[0].reactions.find((x) => x.emojiName === "🔥");
    return r && r.me === false && r.count === 1 ? s : null;
  });
  assert.equal(afterRemove.messages[0].reactions[0].emoji, "🔥");
});

test("custom emoji reactions are normalized and toggled with their name:id key", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [raw({ id: "m1", channel_id: "111", timestamp: iso(1), author: { id: "me", username: "me" } })]
    }
  });
  after(t, host);
  await openChannel(host, "111");
  host.helper.pushCommand({ type: "react", channelId: "111", messageId: "m1", emoji: "pepe:456", requestId: "custom-1" });
  const result = await waitFor(() => host.commandResults.find((r) => r.requestId === "custom-1"));
  assert.equal(result.ok, true);
  const put = host.requests.find((r) => r.method === "PUT");
  assert.equal(put.route, "/channels/111/messages/m1/reactions/pepe%3A456/@me");
  const state = await waitFor(() => {
    const s = host.helper.getState("111");
    const r = s.messages[0].reactions.find((x) => x.emojiId === "456");
    return r && r.me === true ? s : null;
  });
  assert.equal(state.messages[0].reactions[0].emojiUrl, "https://cdn.discordapp.com/emojis/456.png?size=32");
});

test("reaction add, remove, remove-emoji, and remove-all gateway events update state live", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [
        raw({
          id: "m1", channel_id: "111", timestamp: iso(1), content: "reactions",
          author: { id: "u-rina", username: "rina" },
          reactions: [{ emoji: { name: "🔥" }, count: 1, me: false }]
        })
      ]
    }
  });
  after(t, host);
  await openChannel(host, "111");
  host.emit("messageReactionAdd", { channel_id: "111", message_id: "m1", user_id: "u-bima", emoji: { name: "🔥" } });
  let state = await waitFor(() => {
    const s = host.helper.getState("111");
    const r = s.messages[0].reactions.find((x) => x.emojiName === "🔥");
    return r && r.count === 2 ? s : null;
  });
  host.emit("messageReactionAdd", { channel_id: "111", message_id: "m1", user_id: "u-bima", emoji: { id: "456", name: "pepe", animated: true } });
  state = await waitFor(() => {
    const s = host.helper.getState("111");
    return s.messages[0].reactions.some((r) => r.emojiId === "456" && r.count === 1) ? s : null;
  });
  assert.equal(state.messages[0].reactions.find((r) => r.emojiId === "456").emojiUrl, "https://cdn.discordapp.com/emojis/456.gif?size=32");
  host.emit("messageReactionRemove", { channel_id: "111", message_id: "m1", user_id: "u-bima", emoji: { name: "🔥" } });
  await waitFor(() => {
    const s = host.helper.getState("111");
    const r = s.messages[0].reactions.find((x) => x.emojiName === "🔥");
    return r && r.count === 1;
  });
  host.emit("messageReactionRemoveEmoji", { channel_id: "111", message_id: "m1", emoji: { id: "456", name: "pepe" } });
  await waitFor(() => !host.helper.getState("111").messages[0].reactions.some((r) => r.emojiId === "456"));
  host.emit("messageReactionRemoveAll", { channel_id: "111", message_id: "m1" });
  await waitFor(() => host.helper.getState("111").messages[0].reactions.length === 0);
});

test("edit command PATCHes Discord, updates the state and edited marker, and validates input locally", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [
        raw({ id: "m1", channel_id: "111", timestamp: iso(1), content: "old text", author: { id: "me", username: "me", global_name: "Me" } }),
        raw({ id: "m2", channel_id: "111", timestamp: iso(2), content: "someone else's message", author: { id: "other", username: "other", global_name: "Other" } })
      ]
    }
  });
  after(t, host);
  const initial = await openChannel(host, "111");
  assert.equal(initial.messages[0].rawContent, "old text");
  host.helper.pushCommand({ type: "edit", channelId: "111", messageId: "m1", text: "**new** text", requestId: "edit-1" });
  const result = await waitFor(() => host.commandResults.find((r) => r.requestId === "edit-1"));
  assert.equal(result.ok, true);
  const patch = host.requests.find((r) => r.method === "PATCH");
  assert.equal(patch.route, "/channels/111/messages/m1");
  assert.deepEqual(patch.body, { content: "**new** text" });
  const state = await waitFor(() => {
    const s = host.helper.getState("111");
    const m = s.messages.find((x) => x.id === "m1");
    return m && m.content === "**new** text" && m.editedTimestamp ? s : null;
  });
  assert.equal(state.messages.find((m) => m.id === "m1").rawContent, "**new** text");

  const patchesBefore = host.requests.filter((r) => r.method === "PATCH").length;
  host.helper.pushCommand({ type: "edit", channelId: "111", messageId: "m1", text: "x".repeat(2001), requestId: "edit-too-long" });
  const tooLong = await waitFor(() => host.commandResults.find((r) => r.requestId === "edit-too-long"));
  assert.equal(tooLong.ok, false);
  assert.match(tooLong.error, /2000 characters/);
  host.helper.pushCommand({ type: "edit", channelId: "111", messageId: "m1", text: "   ", requestId: "edit-empty" });
  const empty = await waitFor(() => host.commandResults.find((r) => r.requestId === "edit-empty"));
  assert.equal(empty.ok, false);
  assert.match(empty.error, /cannot be empty/);
  assert.equal(host.requests.filter((r) => r.method === "PATCH").length, patchesBefore);
});

test("delete command DELETEs the message from Discord and removes it from state; failures keep it", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [
        raw({ id: "m1", channel_id: "111", timestamp: iso(1), content: "delete me", author: { id: "me", username: "me", global_name: "Me" } }),
        raw({ id: "m2", channel_id: "111", timestamp: iso(2), content: "tetap", author: { id: "other", username: "other", global_name: "Other" } })
      ]
    }
  });
  after(t, host);
  await openChannel(host, "111");
  host.helper.pushCommand({ type: "delete", channelId: "111", messageId: "m1", requestId: "del-1" });
  const result = await waitFor(() => host.commandResults.find((r) => r.requestId === "del-1"));
  assert.equal(result.ok, true);
  assert.ok(host.requests.some((r) => r.method === "DELETE" && r.route === "/channels/111/messages/m1"));
  await waitFor(() => !host.helper.getState("111").messages.some((m) => m.id === "m1"));
  assert.deepEqual(host.helper.getState("111").messages.map((m) => m.id), ["m2"]);

  host.setDeleteHandler(async () => response({ message: "Missing Access" }, 403));
  host.helper.pushCommand({ type: "delete", channelId: "111", messageId: "m2", requestId: "del-fail" });
  const failed = await waitFor(() => host.commandResults.find((r) => r.requestId === "del-fail"));
  assert.equal(failed.ok, false);
  assert.match(failed.error, /Delete failed: .*HTTP 403/);
  assert.ok(host.helper.getState("111").messages.some((m) => m.id === "m2"));
});

test("typing indicator: gateway typingStart shows names, ignores self, and typing command posts once per interval", async (t) => {
  const host = createHost({
    messagesByChannel: { "111": [raw({ id: "m1", channel_id: "111", timestamp: iso(1), content: "hello" })] }
  });
  after(t, host);
  await openChannel(host, "111");
  host.emit("typingStart", { channel_id: "111", user_id: "u-rina", member: { nick: "Rina", user: { id: "u-rina", username: "rina", global_name: "Rina" } } });
  let state = await waitFor(() => {
    const s = host.helper.getState("111");
    return s && Array.isArray(s.typing) && s.typing.length === 1 ? s : null;
  });
  assert.deepEqual(state.typing, [{ id: "u-rina", name: "Rina" }]);
  host.emit("typingStart", { channel_id: "111", user_id: "me", member: { nick: "Me", user: { id: "me", username: "me" } } });
  await new Promise((r) => setTimeout(r, 35));
  assert.equal(host.helper.getState("111").typing.length, 1);
  // A typing event for a channel without a pop-out is ignored.
  host.emit("typingStart", { channel_id: "222", user_id: "u-rina", member: { nick: "Rina" } });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(host.helper.getState("222"), null);

  host.helper.pushCommand({ type: "typing", channelId: "111" });
  await waitFor(() => host.requests.some((r) => r.method === "POST" && r.route === "/channels/111/typing"));
  host.helper.pushCommand({ type: "typing", channelId: "111" });
  host.helper.pushCommand({ type: "typing", channelId: "111" });
  await new Promise((r) => setTimeout(r, 70));
  const typingPosts = host.requests.filter((r) => r.method === "POST" && r.route === "/channels/111/typing");
  assert.equal(typingPosts.length, 1);
  assert.deepEqual(typingPosts[0].body, {});
});

test("autocomplete returns guild members from Phoenix's local member cache and sends them to the helper callback", async (t) => {
  const host = createHost({
    messagesByChannel: { "111": [raw({ id: "m1", channel_id: "111", timestamp: iso(1), content: "hello" })] }
  });
  after(t, host);
  await openChannel(host, "111");
  host.helper.pushCommand({ type: "autocomplete", channelId: "111", query: "ri", requestId: "ac-1" });
  const result1 = await waitFor(() => host.helper.autocompleteResults.find((r) => r.requestId === "ac-1"));
  assert.equal(result1.ok, true);
  assert.equal(result1.channelId, "111");
  const rina = result1.items.find((x) => x.id === "u-rina");
  assert.deepEqual(rina, { id: "u-rina", name: "Rina", username: "rina", avatarUrl: "https://cdn.discordapp.com/embed/avatars/0.png" });
  assert.ok(host.storeCalls.some((c) => /FROM members/.test(c.query) && c.args[0] === "g1" && c.args[1] === "%ri%" && c.args[2] === "%ri%" && c.args[3] === "%ri%"));
  assert.equal(host.requests.some((r) => r.method === "GET" && r.route.includes("/members/search")), false);
  assert.ok(host.helperCalls.some((c) => c.method === "POST" && c.path === "/autocomplete-result" && c.body.requestId === "ac-1"));

  host.helper.pushCommand({ type: "autocomplete", channelId: "111", query: "bim", requestId: "ac-2" });
  const result2 = await waitFor(() => host.helper.autocompleteResults.find((r) => r.requestId === "ac-2"));
  assert.equal(result2.ok, true);
  assert.equal(result2.items[0].name, "Bim");
  assert.equal(result2.items[0].id, "u-bima");
  assert.equal(result2.items[0].avatarUrl, "https://cdn.discordapp.com/avatars/u-bima/a_xyz.gif?size=64");
});

test("autocomplete uses DM recipients without hitting guild search, and empty queries fall back to first guild members", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "333": [raw({ id: "d1", channel_id: "333", timestamp: iso(1), content: "dm" })],
      "111": [raw({ id: "m1", channel_id: "111", timestamp: iso(1), content: "umum" })]
    }
  });
  after(t, host);
  await openChannel(host, "333");
  host.helper.pushCommand({ type: "autocomplete", channelId: "333", query: "ri", requestId: "dm-1" });
  const dmResult = await waitFor(() => host.helper.autocompleteResults.find((r) => r.requestId === "dm-1"));
  assert.equal(dmResult.ok, true);
  assert.deepEqual(dmResult.items.map((x) => x.id), ["rina"]);
  assert.equal(host.requests.some((r) => r.route.includes("/members/search")), false);

  await openChannel(host, "111");
  host.helper.pushCommand({ type: "autocomplete", channelId: "111", query: "", requestId: "empty-1" });
  const empty = await waitFor(() => host.helper.autocompleteResults.find((r) => r.requestId === "empty-1"));
  assert.equal(empty.ok, true);
  assert.ok(empty.items.length > 0);
});

test("jump command closes the pop-out and opens Discord at that channel; works for guild channels and DMs", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [raw({ id: "m1", channel_id: "111", timestamp: iso(1), content: "umum" })],
      "333": [raw({ id: "d1", channel_id: "333", timestamp: iso(1), content: "dm" })]
    }
  });
  after(t, host);
  await openChannel(host, "111");
  await openChannel(host, "333");
  host.helper.pushCommand({ type: "jump", channelId: "111", requestId: "jump-1" });
  await waitFor(() => !host.helper.windows.has("111"));
  assert.equal(host.helper.openedUrls[0], "discord://-/channels/g1/111");
  assert.ok(host.helper.windows.has("333"));
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(host.helper.windows.has("111"), false);
  host.helper.pushCommand({ type: "jump", channelId: "333", requestId: "jump-2" });
  await waitFor(() => !host.helper.windows.has("333"));
  assert.equal(host.helper.openedUrls[1], "discord://-/channels/@me/333");
});

test("a pop-out opened before Discord's API session is ready waits and retries instead of latching an empty chat", async (t) => {
  const host = createHost({
    messagesByChannel: { "111": [raw({ id: "m1", channel_id: "111", timestamp: iso(1), content: "datang setelah retry" })] }
  });
  after(t, host);
  let messageGets = 0;
  host.setGetHandler(async (route) => {
    if (/^\/channels\/111\/messages\?/.test(route)) {
      messageGets += 1;
      if (messageGets === 1) throw new Error("Phoenix has not made an API request as this account yet, so there is no session");
      return response(host.messagesByChannel["111"].slice().reverse(), 200);
    }
    if (/^\/channels\/111$/.test(route)) return response({ id: "111", type: 0, name: "umum", guild_id: "g1" });
    return response({}, 404);
  });
  host.pressHeader({ channelId: "111" });
  const loaded = await waitFor(() => {
    const s = host.helper.getState("111");
    return s && s.initialLoaded === true && s.messages.length === 1 ? s : null;
  });
  assert.equal(loaded.notice, null);
  assert.equal(loaded.messages[0].content, "datang setelah retry");
  assert.ok(messageGets >= 2);
  assert.ok(host.helper.stateHistory.some((entry) => entry.channelId === "111" && entry.state.initialLoaded === false && /Connecting to Discord/.test(entry.state.notice || "")));
  assert.ok(host.helper.windows.has("111"));
});

test("jump command reports an error and keeps the window if openUrl fails", async (t) => {
  const host = createHost({
    messagesByChannel: { "111": [raw({ id: "m1", channel_id: "111", timestamp: iso(1), content: "umum" })] }
  });
  after(t, host);
  await openChannel(host, "111");
  host.ui.openUrl = () => { throw new Error("Cannot open link"); };
  host.helper.pushCommand({ type: "jump", channelId: "111", requestId: "jump-fail" });
  const result = await waitFor(() => host.commandResults.find((r) => r.requestId === "jump-fail"));
  assert.equal(result.ok, false);
  assert.match(result.error, /Failed to open chat: Cannot open link/);
  assert.ok(host.helper.windows.has("111"));
});

test("reply sends message_reference to Discord and pushes a reply preview in state", async (t) => {
  const host = createHost({
    messagesByChannel: {
      "111": [
        raw({ id: "10001", channel_id: "111", timestamp: iso(1), content: "original message to reply to", author: { id: "u-budi", username: "budi", global_name: "Budi" } })
      ]
    }
  });
  after(t, host);
  await openChannel(host, "111");
  host.helper.pushCommand({ type: "send", channelId: "111", text: "this is the reply", requestId: "reply-1", replyToMessageId: "10001" });
  const result = await waitFor(() => host.commandResults.find((r) => r.requestId === "reply-1"));
  assert.equal(result.ok, true);
  const post = host.requests.filter((r) => r.method === "POST" && r.route === "/channels/111/messages").pop();
  assert.deepEqual(post.body, {
    content: "this is the reply",
    message_reference: { message_id: "10001", fail_if_not_exists: false }
  });
  const state = await waitFor(() => {
    const s = host.helper.getState("111");
    const sent = s.messages.find((m) => m.author.id === "me" && m.content === "this is the reply");
    return sent && sent.replyTo ? s : null;
  });
  const sent = state.messages.find((m) => m.author.id === "me" && m.content === "this is the reply");
  assert.deepEqual(sent.replyTo, { messageId: "10001", authorId: "u-budi", authorName: "Budi", avatarUrl: "https://cdn.discordapp.com/embed/avatars/0.png", snippet: "original message to reply to" });
  assert.equal(sent.rawContent, "this is the reply");
});

test("reply command rejects malformed target IDs before calling Discord", async (t) => {
  const host = createHost({
    messagesByChannel: { "111": [raw({ id: "m1", channel_id: "111", timestamp: iso(1), content: "hello" })] }
  });
  after(t, host);
  await openChannel(host, "111");
  host.helper.pushCommand({ type: "send", channelId: "111", text: "balasan", requestId: "reply-bad", replyToMessageId: "../../bukan-id" });
  const result = await waitFor(() => host.commandResults.find((r) => r.requestId === "reply-bad"));
  assert.equal(result.ok, false);
  assert.match(result.error, /The reply target is invalid/);
  assert.equal(host.requests.filter((r) => r.method === "POST" && r.route === "/channels/111/messages").length, 0);
});

test("Discord emoji picker lists available custom server emojis from Phoenix's cache", async (t) => {
  const host = createHost({
    messagesByChannel: { "111": [raw({ id: "m1", channel_id: "111", timestamp: iso(1), content: "hello" })] }
  });
  after(t, host);
  await openChannel(host, "111");
  host.helper.pushCommand({ type: "emojis", channelId: "111", requestId: "em-1" });
  const result = await waitFor(() => host.helper.emojiResults.find((r) => r.requestId === "em-1"));
  assert.equal(result.ok, true);
  assert.equal(result.channelId, "111");
  assert.deepEqual(result.items.map((e) => ({ id: e.id, name: e.name, animated: e.animated, url: e.url })), [
    { id: "7001", name: "pepe", animated: false, url: "https://cdn.discordapp.com/emojis/7001.png?size=48" },
    { id: "7002", name: "partyparrot", animated: true, url: "https://cdn.discordapp.com/emojis/7002.gif?size=48" }
  ]);
  assert.ok(host.storeCalls.some((c) => /FROM guild_emojis/.test(c.query) && /'00' \|\| \?/.test(c.query) && c.args[0] === "g1"));
  assert.ok(host.helperCalls.some((c) => c.method === "POST" && c.path === "/emoji-result" && c.body.requestId === "em-1" && c.body.items.length === 2));
});

test("Discord emoji list for a DM without a guild returns an empty server-emoji list", async (t) => {
  const host = createHost({
    messagesByChannel: { "333": [raw({ id: "d1", channel_id: "333", timestamp: iso(1), content: "dm" })] }
  });
  after(t, host);
  await openChannel(host, "333");
  host.helper.pushCommand({ type: "emojis", channelId: "333", requestId: "em-dm" });
  const result = await waitFor(() => host.helper.emojiResults.find((r) => r.requestId === "em-dm"));
  assert.equal(result.ok, true);
  assert.deepEqual(result.items, []);
  assert.equal(host.storeCalls.length, 0);
});

