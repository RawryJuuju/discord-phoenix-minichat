// Small, dependency-free formatter for Discord-style message text.
// Everything is escaped first; only our own whitelisted tags are inserted.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MiniMarkdown = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function escapeHtml(input) {
    return String(input == null ? '' : input).replace(/[&<>"']/g, (ch) => {
      switch (ch) {
        case '&': return '&amp;';
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '"': return '&quot;';
        default: return '&#39;';
      }
    });
  }

  function renderMarkdown(raw) {
    if (raw === null || raw === undefined) return '';
    // NUL is our private placeholder marker. Never let message content smuggle one in.
    let text = String(raw).replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
    const stash = [];
    const put = (html) => {
      stash.push(html);
      return '\u0000' + (stash.length - 1) + '\u0000';
    };

    // Fenced code blocks first, so nothing inside them is formatted.
    text = text.replace(/```([^\n`]*)\n?([\s\S]*?)```/g, (_m, _lang, code) =>
      put('<pre class="code-block"><code>' + escapeHtml(code.replace(/\n$/, '')) + '</code></pre>')
    );

    text = escapeHtml(text);

    // Inline code.
    text = text.replace(/`([^`\n]+)`/g, (_m, code) =>
      put('<code class="inline-code">' + code + '</code>')
    );

    // Markdown links (the escaped URL is already attribute-safe).
    text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label, url) =>
      put('<a class="link" href="' + url + '" data-external="1" rel="noopener noreferrer">' + label + '</a>')
    );

    // Custom Discord emoji.
    text = text.replace(/&lt;(a?):([A-Za-z0-9_~]{1,32}):(\d{1,24})&gt;/g, (_m, animated, name, id) =>
      put('<img class="emoji" draggable="false" alt=":' + name + ':" src="https://cdn.discordapp.com/emojis/' + id + '.' + (animated ? 'gif' : 'png') + '?size=32&amp;quality=lossless">')
    );

    // Channel and role mentions left over after the plugin resolved user mentions.
    text = text.replace(/&lt;#(\d+)&gt;/g, () => put('<span class="mention">#channel</span>'));
    text = text.replace(/&lt;@&amp;(\d+)&gt;/g, () => put('<span class="mention">@role</span>'));

    // Bare URLs.
    text = text.replace(/https?:\/\/[^\s<]+/g, (url) => {
      let trailing = '';
      const m = url.match(/[),.;:!?]+$/);
      if (m) {
        trailing = m[0];
        url = url.slice(0, -trailing.length);
      }
      return put('<a class="link" href="' + url + '" data-external="1" rel="noopener noreferrer">' + url + '</a>') + trailing;
    });

    // Headings and blockquotes, line based.
    text = text.replace(/^#{1,3} (.+)$/gm, '<span class="md-h">$1</span>');
    text = text.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');

    // Inline styles.
    text = text.replace(/\*\*\*([^*\n]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/__([^_\n]+)__/g, '<u>$1</u>');
    text = text.replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
    text = text.replace(/\|\|([^|\n]+)\|\|/g, '<span class="spoiler" title="Spoiler">$1</span>');
    text = text.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    text = text.replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s.,!?;)])/g, '$1<em>$2</em>');

    text = text.replace(/\n/g, '<br>');

    // Restore placeholders (a few passes in case one wrapper contains another).
    for (let pass = 0; pass < 4 && text.indexOf('\u0000') !== -1; pass++) {
      text = text.replace(/\u0000(\d+)\u0000/g, (m, n) => (stash[Number(n)] !== undefined ? stash[Number(n)] : ''));
    }
    return text;
  }

  return { escapeHtml, renderMarkdown };
});
