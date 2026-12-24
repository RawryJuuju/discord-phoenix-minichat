"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { renderMarkdown, escapeHtml } = require(path.join(__dirname, "..", "helper", "app", "markdown.js"));

test("raw HTML and scripts in message text are always escaped", () => {
  const out = renderMarkdown('<img src=x onerror="alert(1)"> <script>alert(1)</script> & "kutip"');
  assert.doesNotMatch(out, /<img src=x/i);
  assert.doesNotMatch(out, /<script/i);
  assert.match(out, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(out, /&amp; &quot;kutip&quot;/);
  assert.equal(escapeHtml('<b a="x">&\''), "&lt;b a=&quot;x&quot;&gt;&amp;&#39;");
});

test("standard Discord inline markdown is rendered", () => {
  assert.match(renderMarkdown("**tebal**"), /<strong>tebal<\/strong>/);
  assert.match(renderMarkdown("***tebal miring***"), /<strong><em>tebal miring<\/em><\/strong>/);
  assert.match(renderMarkdown("_miring_"), /<em>miring<\/em>/);
  assert.match(renderMarkdown("__garis__"), /<u>garis<\/u>/);
  assert.match(renderMarkdown("~~coret~~"), /<s>coret<\/s>/);
  assert.match(renderMarkdown("||rahasia||"), /class="spoiler"/);
  assert.match(renderMarkdown("`a < b && c`"), /<code class="inline-code">a &lt; b &amp;&amp; c<\/code>/);
  assert.match(renderMarkdown("baris satu\nbaris dua"), /baris satu<br>baris dua/);
  assert.match(renderMarkdown("> kutipan"), /<blockquote>kutipan<\/blockquote>/);
  assert.match(renderMarkdown("# Judul"), /class="md-h">Judul<\/span>/);
});

test("fenced code is escaped and not formatted as markdown", () => {
  const out = renderMarkdown("```js\nconst x = **1 < 2** && `y`;\n```");
  assert.match(out, /<pre class="code-block"><code>const x = \*\*1 &lt; 2\*\* &amp;&amp; `y`;/);
  assert.doesNotMatch(out, /<strong>/);
  assert.doesNotMatch(out, /<em>/);
});

test("links are turned into safe clickable anchors and bare URLs keep trailing punctuation out", () => {
  const out = renderMarkdown("[site](https://example.com/a?x=1&y=2) and https://example.org/b, ok.");
  assert.match(out, /<a class="link" href="https:\/\/example\.com\/a\?x=1&amp;y=2" data-external="1" rel="noopener noreferrer">site<\/a>/);
  assert.match(out, /<a class="link" href="https:\/\/example\.org\/b" data-external="1" rel="noopener noreferrer">https:\/\/example\.org\/b<\/a>, ok\./);
  const bad = renderMarkdown("[click](javascript:alert(1))");
  assert.doesNotMatch(bad, /href=/);
  assert.match(bad, /\[click\]\(javascript:alert\(1\)\)/);
});

test("custom emoji, channel mentions, and role mentions become safe elements", () => {
  const out = renderMarkdown("Hello <:pepe:123456789> <a:party:42> <#555> <@&777>");
  assert.match(out, /<img class="emoji"[^>]*alt=":pepe:"[^>]*https:\/\/cdn\.discordapp\.com\/emojis\/123456789\.png\?size=32&amp;quality=lossless/);
  assert.match(out, /<img class="emoji"[^>]*alt=":party:"[^>]*https:\/\/cdn\.discordapp\.com\/emojis\/42\.gif/);
  assert.match(out, /<span class="mention">#channel<\/span>/);
  assert.match(out, /<span class="mention">@role<\/span>/);
  const evil = renderMarkdown("<:evil\" onerror=\"x:1>");
  assert.equal(evil, "&lt;:evil&quot; onerror=&quot;x:1&gt;");
  assert.doesNotMatch(evil, /<img/);
  assert.doesNotMatch(evil, /onerror="/);
});

test("NUL placeholder smuggling does not survive", () => {
  const out = renderMarkdown("safe\u00000\u0000text");
  assert.doesNotMatch(out, /\u0000/);
  assert.match(out, /safe0text/);
});
