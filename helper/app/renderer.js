'use strict';

(function () {
  const api = window.minichat;
  const { renderMarkdown } = window.MiniMarkdown;
  const byId = (id) => document.getElementById(id);

  const els = {
    scroller: byId('scroller'),
    messages: byId('messages'),
    loading: byId('loading-state'),
    empty: byId('empty-state'),
    banner: byId('banner'),
    title: byId('chan-title'),
    glyph: byId('chan-glyph'),
    refresh: byId('refresh-btn'),
    close: byId('close-btn'),
    minimize: byId('min-btn'),
    jumpChat: byId('jump-chat-btn'),
    input: byId('input'),
    send: byId('send-btn'),
    status: byId('status'),
    charCount: byId('char-count'),
    jump: byId('jump-btn'),
    typing: byId('typing'),
    typingText: byId('typing-text'),
    mentionPopup: byId('mention-popup'),
    replyBanner: byId('reply-banner'),
    replyBannerText: byId('reply-banner-text'),
    replyCancel: byId('reply-cancel-btn'),
    zoomOut: byId('zoom-out-btn'),
    zoomIn: byId('zoom-in-btn'),
    emojiPicker: byId('emoji-picker'),
    emojiSearch: byId('emoji-search'),
    emojiPickerList: byId('emoji-picker-list'),
    emojiPickerClose: byId('emoji-picker-close'),
  };

  const ui = {
    data: null,
    initialLoaded: false,
    pending: null,
    seq: 0,
    statusTimer: null,
    gotState: false,
    focusedOnce: false,
    wasLoading: false,
    editing: null,
    confirmDelete: null,
    pendingDelete: null,
    pendingReactions: new Map(),
    mentions: [],
    autocomplete: { open: false, items: [], index: 0, query: '', start: 0, requestId: null, timer: null, loading: false },
    lastTypingSent: 0,
    jumpPending: null,
    replyTo: null,
    zoom: null,
    emojiPickerFor: null,
    emojiQuery: '',
    emojiCustom: [],
    emojiLoading: false,
    emojiError: null,
    emojiRequestId: null,
    recentEmojis: [],
    replyJumpTimer: null,
  };

  const MAX_CHARS = 2000;
  const GROUP_WINDOW_MS = 5 * 60 * 1000;

  // ---------- tiny DOM helper ----------
  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const key of Object.keys(props)) {
        const value = props[key];
        if (value === null || value === undefined || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'html') node.innerHTML = value;
        else if (key === 'dataset') {
          for (const d of Object.keys(value)) {
            if (value[d] !== null && value[d] !== undefined) node.dataset[d] = String(value[d]);
          }
        } else if (key === 'style') {
          for (const s of Object.keys(value)) node.style.setProperty(s, value[s]);
        } else if (key.startsWith('on') && typeof value === 'function') {
          node.addEventListener(key.slice(2).toLowerCase(), value);
        } else if (value === true) node.setAttribute(key, '');
        else node.setAttribute(key, String(value));
      }
    }
    for (const child of children.flat(4)) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function isHttpUrl(value) {
    return typeof value === 'string' && /^https?:\/\//i.test(value);
  }

  function isHexColor(value) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  }

  function svgIcon(kind) {
    const icons = {
      file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm0 2.5L16.5 8H14V4.5ZM7 13h10v1.5H7V13Zm0 3.5h7V18H7v-1.5Z" fill="currentColor"/>',
      image: '<path d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm1 2v8.6l4.1-4.1 3.2 3.2 2.2-2.2L18.6 16V7H5Zm3.2 2.2a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8Z" fill="currentColor"/>',
      reply: '<path d="M9.5 7.5 4.3 12l5.2 4.5v-2.8h4.1c3.1 0 5.4 1.3 6.4 4.2.2-5.6-2.3-8.3-6.4-8.3H9.5V7.5Z" fill="currentColor"/>',
      sticker: '<path d="M5 3h14a2 2 0 0 1 2 2v8l-6 8H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm9 17.5L18.5 14H14v6.5ZM7.5 8.5a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Zm9 0a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Zm-8.4 5.2c.8 1.3 2 2 3.9 2s3.1-.7 3.9-2H8.1Z" fill="currentColor"/>',
      poll: '<path d="M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 4v2h6V8H7Zm0 4v2h10v-2H7Zm0 4v2h4v-2H7Z" fill="currentColor"/>',
      edit: '<path d="M4 17.2V20h2.8l8.5-8.5-2.8-2.8L4 17.2Zm14.7-9.3a1 1 0 0 0 0-1.4l-1.2-1.2a1 1 0 0 0-1.4 0l-1.3 1.3 2.8 2.8 1.1-1.5Z" fill="currentColor"/>',
      trash: '<path d="M7 7h10l-.8 12.1A2 2 0 0 1 14.2 21H9.8a2 2 0 0 1-2-1.9L7 7Zm2-3h6l1 2h3v2H5V6h3l1-2Z" fill="currentColor"/>',
      smile: '<path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 2a7 7 0 1 1 0 14 7 7 0 0 1 0-14ZM8.6 10a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2Zm6.8 0a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2ZM8 13.5c.8 1.8 2.2 2.7 4 2.7s3.2-.9 4-2.7H8Z" fill="currentColor"/>',
    };
    const span = document.createElement('span');
    span.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + (icons[kind] || icons.file) + '</svg>';
    return span.firstChild;
  }

  // ---------- formatting ----------
  function formatClock(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function dayKey(d) {
    if (Number.isNaN(d.getTime())) return 'unknown';
    return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
  }

  function formatDateDivider(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const that = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diffDays = Math.round((today.getTime() - that.getTime()) / 86400000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    const sameYear = d.getFullYear() === now.getFullYear();
    try {
      return new Intl.DateTimeFormat('en-US', sameYear ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
    } catch (_) {
      return d.toDateString();
    }
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    if (bytes < 1024) return bytes + ' B';
    const units = ['KB', 'MB', 'GB'];
    let value = bytes / 1024;
    let i = 0;
    while (value >= 1024 && i < units.length - 1) {
      value /= 1024;
      i++;
    }
    return (value >= 10 ? Math.round(value) : Math.round(value * 10) / 10) + ' ' + units[i];
  }

  function safeColor(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return '#' + (value & 0xffffff).toString(16).padStart(6, '0');
    if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) return value;
    return null;
  }

  function avatarColor(name) {
    const colors = ['#5865f2', '#3ba55c', '#eb459e', '#faa61a', '#ed4245', '#00a8fc', '#9b59b6', '#1abc9c', '#e67e22', '#7289da'];
    let hash = 0;
    for (const ch of String(name || '?')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
    return colors[hash % colors.length];
  }

  function makeAvatar(author) {
    const wrap = h('div', { class: 'avatar-wrap' });
    const name = (author && author.name) || 'User';
    const fallback = () => h('span', { class: 'avatar-fallback', style: { '--avatar-color': avatarColor(name) }, text: Array.from(name.trim())[0] ? Array.from(name.trim())[0].toUpperCase() : '?' });
    const url = author && isHttpUrl(author.avatarUrl) ? author.avatarUrl : null;
    if (!url) {
      wrap.append(fallback());
      return wrap;
    }
    const img = h('img', { class: 'avatar', src: url, alt: '', draggable: 'false', loading: 'lazy' });
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => wrap.replaceChildren(fallback()), { once: true });
    wrap.append(img);
    return wrap;
  }

  function makeAttachmentImage(url, className, alt) {
    if (!isHttpUrl(url)) return null;
    const img = h('img', { class: className, src: url, alt: alt || '', loading: 'lazy', draggable: 'false' });
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => {
      img.style.display = 'none';
      if (img.parentElement && img.parentElement.classList.contains('attachment-image-link')) {
        img.parentElement.style.display = 'none';
      }
    }, { once: true });
    return img;
  }

  // ---------- message parts ----------
  function renderAttachments(attachments) {
    if (!Array.isArray(attachments) || attachments.length === 0) return null;
    const box = h('div', { class: 'attachments' });
    for (const att of attachments) {
      if (!att || !isHttpUrl(att.url)) continue;
      const type = String(att.contentType || '').toLowerCase();
      const name = att.filename || 'file';
      if (type.startsWith('image/')) {
        const img = makeAttachmentImage(att.url, 'attachment-image', name);
        if (!img) continue;
        const link = h('a', { class: 'attachment-image-link', href: att.url, title: name, draggable: 'false' }, img);
        box.append(link);
      } else if (type.startsWith('video/')) {
        const video = h('video', { class: 'attachment-native', src: att.url, controls: true, preload: 'metadata', 'aria-label': name });
        box.append(video);
      } else if (type.startsWith('audio/')) {
        const audio = h('audio', { src: att.url, controls: true, preload: 'metadata', 'aria-label': name });
        box.append(h('div', { class: 'tag' }, svgIcon('file'), audio));
      } else {
        const size = formatBytes(Number(att.size));
        const card = h(
          'a',
          { class: 'file-card', href: att.url, title: 'Open attachment', draggable: 'false' },
          h('span', { class: 'file-icon' }, type.startsWith('image/') ? svgIcon('image') : svgIcon('file')),
          h('span', { class: 'file-meta' }, h('span', { class: 'file-name', text: name }), size ? h('span', { class: 'file-size', text: size + ' · ' + (type || 'file') }) : null)
        );
        box.append(card);
      }
    }
    return box.childNodes.length ? box : null;
  }

  function renderEmbeds(embeds) {
    const nodes = [];
    if (!Array.isArray(embeds)) return nodes;
    for (const embed of embeds) {
      if (!embed || typeof embed !== 'object') continue;
      const card = h('div', { class: 'embed' });
      const color = safeColor(embed.color);
      if (color) card.style.setProperty('--embed-color', color);
      if (embed.provider && embed.provider.name) {
        card.append(h('div', { class: 'embed-provider', text: embed.provider.name }));
      }
      const main = h('div', { class: 'embed-main' });
      const text = h('div', { class: 'embed-text' });
      if (embed.author && embed.author.name) {
        const author = h('div', { class: 'embed-author' });
        if (isHttpUrl(embed.author.iconUrl)) {
          const icon = h('img', { src: embed.author.iconUrl, alt: '', loading: 'lazy' });
          icon.referrerPolicy = 'no-referrer';
          icon.addEventListener('error', () => icon.remove(), { once: true });
          author.append(icon);
        }
        author.append(h('span', { text: embed.author.name }));
        text.append(author);
      }
      if (embed.title) {
        if (isHttpUrl(embed.url)) {
          text.append(h('a', { class: 'embed-title link', href: embed.url, draggable: 'false', text: embed.title }));
        } else {
          text.append(h('div', { class: 'embed-title', text: embed.title }));
        }
      }
      if (embed.description) {
        text.append(h('div', { class: 'embed-desc', html: renderMarkdown(embed.description) }));
      }
      if (Array.isArray(embed.fields) && embed.fields.length) {
        const fields = h('div', { class: 'embed-fields' });
        for (const field of embed.fields.slice(0, 25)) {
          if (!field || !field.name) continue;
          fields.append(h('div', { class: 'embed-field' }, h('span', { class: 'embed-field-name', text: field.name }), h('span', { class: 'embed-field-value', text: field.value || '' })));
        }
        if (fields.childNodes.length) text.append(fields);
      }
      main.append(text);
      if (embed.thumbnail && isHttpUrl(embed.thumbnail.url)) {
        const thumb = makeAttachmentImage(embed.thumbnail.url, 'embed-thumb', '');
        if (thumb) main.append(thumb);
      }
      card.append(main);
      if (embed.image && isHttpUrl(embed.image.url)) {
        const image = makeAttachmentImage(embed.image.url, 'embed-image', '');
        if (image) {
          image.dataset.external = embed.image.url;
          image.style.cursor = 'pointer';
          card.append(image);
        }
      }
      if (embed.footer && (embed.footer.text || embed.footer.iconUrl || embed.timestamp)) {
        const footer = h('div', { class: 'embed-footer' });
        if (isHttpUrl(embed.footer.iconUrl)) {
          const icon = h('img', { src: embed.footer.iconUrl, alt: '', loading: 'lazy' });
          icon.referrerPolicy = 'no-referrer';
          icon.addEventListener('error', () => icon.remove(), { once: true });
          footer.append(icon);
        }
        if (embed.footer.text) footer.append(h('span', { text: embed.footer.text }));
        if (embed.timestamp) footer.append(h('span', { class: 'embed-footer-time', text: formatClock(embed.timestamp) }));
        card.append(footer);
      }
      nodes.push(card);
    }
    return nodes;
  }

  function makeReplyAvatar(replyTo) {
    const name = (replyTo && replyTo.authorName) || 'User';
    const first = Array.from(name.trim())[0] || '?';
    const fallback = () => h('span', { class: 'reply-avatar reply-avatar-fallback', style: { '--avatar-color': avatarColor(name) }, text: first.toUpperCase() });
    if (!replyTo || !isHttpUrl(replyTo.avatarUrl)) return fallback();
    const img = h('img', { class: 'reply-avatar', src: replyTo.avatarUrl, alt: '', loading: 'lazy', draggable: 'false' });
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.replaceWith(fallback()), { once: true });
    return img;
  }

  function jumpToRepliedMessage(messageId) {
    if (!messageId) return;
    const target = Array.from(els.messages.querySelectorAll('.message')).find((node) => node.dataset.id === messageId);
    if (!target) {
      showStatus('Replied message is outside the loaded history.', 'error', 2800);
      return;
    }
    if (ui.replyJumpTimer) {
      clearTimeout(ui.replyJumpTimer);
      ui.replyJumpTimer = null;
    }
    els.messages.querySelectorAll('.reply-jump-target').forEach((node) => node.classList.remove('reply-jump-target'));
    const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    target.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
    void target.offsetWidth;
    target.classList.add('reply-jump-target');
    ui.replyJumpTimer = setTimeout(() => {
      target.classList.remove('reply-jump-target');
      ui.replyJumpTimer = null;
    }, 1700);
  }

  function renderReply(replyTo) {
    if (!replyTo) return null;
    const name = replyTo.authorName || 'User';
    const snippet = replyTo.snippet || '';
    const authorStyle = isHexColor(replyTo.authorColor) ? { '--author-color': replyTo.authorColor } : null;
    const targetId = typeof replyTo.messageId === 'string' ? replyTo.messageId : '';
    const line = h('button', {
      type: 'button',
      class: 'reply',
      title: targetId ? 'Jump to replied message' : 'Reply preview',
      dataset: { replyToId: targetId },
      onClick: () => jumpToRepliedMessage(targetId),
    },
      h('span', { class: 'reply-hook', 'aria-hidden': 'true' }),
      makeReplyAvatar(replyTo),
      h('span', { class: 'reply-author', text: '@' + name, style: authorStyle }));
    if (snippet) line.append(h('span', { class: 'reply-snippet', html: renderMarkdown(snippet) }));
    return line;
  }

  function replyPreviewSnippet(message) {
    let text = String((message && message.content) || '').replace(/\s+/g, ' ').trim();
    if (text) return text.length > 90 ? text.slice(0, 89) + '...' : text;
    const file = Array.isArray(message && message.attachments) && message.attachments[0];
    if (file && file.filename) return '[file] ' + file.filename;
    const embed = Array.isArray(message && message.embeds) && message.embeds[0];
    if (embed && (embed.title || embed.description)) return '[embed] ' + String(embed.title || embed.description).slice(0, 70);
    if (Array.isArray(message && message.stickers) && message.stickers.length) return '[stiker]';
    return '';
  }

  function updateReplyBanner() {
    if (!ui.replyTo) {
      els.replyBanner.classList.add('hidden');
      els.replyBannerText.textContent = '';
      return;
    }
    const target = ui.replyTo;
    els.replyBannerText.textContent = 'Replying to @' + (target.authorName || 'User') + (target.snippet ? ' · ' + target.snippet : '');
    els.replyBanner.classList.remove('hidden');
  }

  function startReply(message) {
    if (!message || !message.id || message.system || ui.editing || ui.pendingDelete) return;
    closeEmojiPicker();
    ui.replyTo = {
      messageId: message.id,
      authorName: (message.author && message.author.name) || 'User',
      snippet: replyPreviewSnippet(message),
    };
    ui.confirmDelete = null;
    updateReplyBanner();
    if (ui.data) renderMessages(ui.data);
    if (document.hasFocus()) {
      try { els.input.focus({ preventScroll: true }); } catch (_) {}
    }
  }

  function clearReply() {
    if (!ui.replyTo) return;
    ui.replyTo = null;
    updateReplyBanner();
  }

  function renderReactions(reactions) {
    if (!Array.isArray(reactions) || reactions.length === 0) return null;
    const box = h('div', { class: 'reactions' });
    for (const reaction of reactions.slice(0, 20)) {
      if (!reaction || !reaction.emoji) continue;
      const key = reaction.emojiId ? ((reaction.emojiName || reaction.emoji) + ':' + reaction.emojiId) : (reaction.emojiName || reaction.emoji);
      const chip = h('button', {
        class: 'reaction' + (reaction.me ? ' active' : ''),
        type: 'button',
        title: (reaction.me ? 'Remove reaction ' : 'Add reaction ') + (reaction.emojiName ? ':' + reaction.emojiName + ':' : ''),
        dataset: { emojiKey: key },
        'aria-pressed': reaction.me ? 'true' : 'false',
      });
      if (isHttpUrl(reaction.emojiUrl)) {
        const img = h('img', { src: reaction.emojiUrl, alt: reaction.emojiName || 'emoji', loading: 'lazy' });
        img.addEventListener('error', () => img.replaceWith(document.createTextNode(reaction.emojiName || '?')));
        chip.append(img);
      } else {
        chip.append(h('span', { class: 'reaction-emoji', text: reaction.emoji }));
      }
      chip.append(h('span', { text: String(Number(reaction.count) || 0) }));
      box.append(chip);
    }
    return box.childNodes.length ? box : null;
  }

  const QUICK_REACTION = '😹';

  function isOwnMessage(message) {
    return !!(ui.data && ui.data.selfId && message && message.author && message.author.id === ui.data.selfId);
  }

  function isReplyToMe(message) {
    return !!(ui.data && ui.data.selfId && message && message.replyTo && message.replyTo.authorId && message.replyTo.authorId === ui.data.selfId);
  }

  function isMentioningMe(message) {
    return !!(message && message.mentionsMe === true);
  }

  function hasMyReaction(message, emojiName) {
    if (!message || !Array.isArray(message.reactions)) return false;
    return message.reactions.some((reaction) => reaction && reaction.me && !reaction.emojiId && (reaction.emojiName === emojiName || reaction.emoji === emojiName));
  }

  function renderMessage(message, grouped) {
    const cls = ['message'];
    if (grouped) cls.push('grouped');
    if (message.system) cls.push('system');
    if (message.replyTo) cls.push('has-reply');
    if (isMentioningMe(message)) cls.push('mentions-me');
    else if (isReplyToMe(message)) cls.push('reply-to-me');
    const own = isOwnMessage(message);
    const editing = !!(ui.editing && ui.editing.messageId === message.id);
    const confirming = !!(ui.confirmDelete && ui.confirmDelete === message.id) || !!(ui.pendingDelete && ui.pendingDelete.messageId === message.id);
    const row = h('div', { class: cls.join(' '), dataset: { id: message.id || '' } });
    const reply = renderReply(message.replyTo);
    if (reply) row.append(reply);
    if (grouped) {
      row.title = formatClock(message.timestamp);
      row.append(h('div', { class: 'avatar-spacer' }));
    } else {
      row.append(makeAvatar(message.author || {}));
    }
    const body = h('div', { class: 'message-body' });
    const authorName = (message.author && message.author.name) || 'User';
    if (!grouped) {
      const head = h('div', { class: 'message-head' });
      const authorColor = message.author && isHexColor(message.author.color) ? message.author.color : null;
      head.append(h('span', { class: 'author', text: authorName, style: authorColor ? { '--author-color': authorColor } : null }));
      if (!message.system) {
        const time = h('time', { class: 'timestamp', datetime: message.timestamp || '', text: formatClock(message.timestamp) });
        head.append(time);
        if (message.editedTimestamp) head.append(h('span', { class: 'edited', text: '(edited)' }));
      }
      body.append(head);
    }

    if (editing) {
      const edit = ui.editing;
      const textarea = h('textarea', {
        class: 'edit-input',
        rows: '2',
        maxlength: '4000',
        'aria-label': 'Edit message',
        disabled: !!edit.saving,
      });
      textarea.value = edit.text;
      textarea.addEventListener('input', () => {
        if (!ui.editing || ui.editing.messageId !== message.id) return;
        ui.editing.text = textarea.value;
        autoGrowEdit(textarea);
        updateComposer();
      });
      textarea.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          saveEdit();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          cancelEdit();
        }
      });
      const actions = h('div', { class: 'edit-actions' },
        h('button', { class: 'small-btn primary', type: 'button', text: edit.saving ? 'Saving...' : 'Save', disabled: !!edit.saving, onClick: saveEdit }),
        h('button', { class: 'small-btn', type: 'button', text: 'Cancel', disabled: !!edit.saving, onClick: cancelEdit })
      );
      body.append(h('div', { class: 'edit-box' }, textarea, actions));
      setTimeout(() => {
        if (!ui.editing || ui.editing.messageId !== message.id || !textarea.isConnected) return;
        autoGrowEdit(textarea);
        if (!edit.saving) {
          textarea.focus({ preventScroll: true });
          try { textarea.setSelectionRange(textarea.value.length, textarea.value.length); } catch (_) {}
        }
      }, 0);
    } else {
      if (message.content) {
        body.append(h('div', { class: 'msg-content', html: renderMarkdown(message.content) }));
      }
      const attachments = renderAttachments(message.attachments);
      if (attachments) body.append(attachments);
      for (const embed of renderEmbeds(message.embeds)) body.append(embed);

      const stickers = Array.isArray(message.stickers) ? message.stickers : [];
      const tags = [];
      for (const sticker of stickers) {
        if (!sticker) continue;
        if (isHttpUrl(sticker.imageUrl) && /\.(png|gif|webp|apng)(\?|$)/i.test(sticker.imageUrl)) {
          const img = makeAttachmentImage(sticker.imageUrl, 'sticker-img', sticker.name || 'sticker');
          if (img) body.append(img);
        } else {
          tags.push(h('span', { class: 'tag' }, svgIcon('sticker'), h('span', { class: 'tag-text', text: 'Sticker: ' + (sticker.name || 'unnamed') })));
        }
      }
      if (message.poll && (message.poll.question || message.poll.answers)) {
        const answers = Array.isArray(message.poll.answers) && message.poll.answers.length ? ' · ' + message.poll.answers.join(' / ') : '';
        tags.push(h('span', { class: 'tag' }, svgIcon('poll'), h('span', { class: 'tag-text', text: (message.poll.question || 'Poll') + answers })));
      }
      if (tags.length) body.append(h('div', { class: 'tags' }, tags));
      if (confirming) {
        const isPending = !!(ui.pendingDelete && ui.pendingDelete.messageId === message.id);
        body.append(h('div', { class: 'delete-confirm', role: 'alert' },
          h('span', { class: 'confirm-text', text: isPending ? 'Deleting message...' : 'Delete this message from Discord?' }),
          h('button', { class: 'small-btn danger', type: 'button', text: 'Delete', disabled: isPending, onClick: confirmDelete }),
          h('button', { class: 'small-btn', type: 'button', text: 'Cancel', disabled: isPending, onClick: cancelDelete })
        ));
      }
      const reactions = renderReactions(message.reactions);
      if (reactions) body.append(reactions);
      if (message.system && !message.content && !attachments && !message.embeds) {
        body.append(h('div', { class: 'msg-content', text: 'System message.' }));
      }
    }

    const actions = h('div', { class: 'message-actions' });
    if (!message.system) {
      actions.append(h('button', {
        type: 'button', title: 'Reply', 'aria-label': 'Reply',
        disabled: !!ui.editing || !!ui.pendingDelete,
        onClick: (event) => { event.stopPropagation(); startReply(message); },
      }, svgIcon('reply')));
    }
    const mineQuick = hasMyReaction(message, QUICK_REACTION);
    actions.append(h('button', {
      class: 'quick-react' + (mineQuick ? ' active' : ''),
      type: 'button',
      title: (mineQuick ? 'Remove reaction ' : 'Add reaction ') + QUICK_REACTION + ' :joy_cat:',
      'aria-label': 'Reaction ' + QUICK_REACTION + ' :joy_cat:',
      'aria-pressed': mineQuick ? 'true' : 'false',
      text: QUICK_REACTION,
      disabled: !!ui.editing || !!ui.pendingDelete,
      onClick: (event) => { event.stopPropagation(); quickReact(message.id); },
    }));
    actions.append(h('button', {
      type: 'button', title: 'Choose a Discord emoji', 'aria-label': 'Choose a Discord emoji',
      class: 'emoji-picker-btn',
      disabled: !!ui.editing || !!ui.pendingDelete,
      onClick: (event) => { event.stopPropagation(); openEmojiPicker(message.id); },
    }, svgIcon('smile')));
    if (own && !message.system) {
      actions.append(h('button', {
        type: 'button', title: 'Edit message', 'aria-label': 'Edit message',
        disabled: !!ui.editing && ui.editing.messageId !== message.id,
        onClick: (event) => { event.stopPropagation(); startEdit(message); },
      }, svgIcon('edit')));
      actions.append(h('button', {
        type: 'button', title: 'Delete message', 'aria-label': 'Delete message', class: 'danger',
        disabled: !!ui.editing || (!!ui.pendingDelete && ui.pendingDelete.messageId !== message.id),
        onClick: (event) => { event.stopPropagation(); startDeleteConfirm(message.id); },
      }, svgIcon('trash')));
    }
    row.append(actions);
    row.append(body);
    return row;
  }

  function autoGrowEdit(textarea) {
    if (!textarea) return;
    textarea.style.height = 'auto';
    const needed = Math.max(58, Math.min(textarea.scrollHeight + 2, 180));
    textarea.style.height = needed + 'px';
    textarea.style.overflowY = textarea.scrollHeight > 180 ? 'auto' : 'hidden';
  }

  function startEdit(message) {
    if (ui.pendingDelete || !message) return;
    closeEmojiPicker();
    ui.editing = {
      messageId: message.id,
      text: message.rawContent !== undefined ? message.rawContent : (message.content || ''),
      saving: false,
      requestId: null,
    };
    ui.confirmDelete = null;
    if (ui.data) renderMessages(ui.data);
  }

  function cancelEdit() {
    if (!ui.editing || ui.editing.saving) return;
    ui.editing = null;
    if (ui.data) renderMessages(ui.data);
    updateComposer();
  }

  function saveEdit() {
    if (!ui.editing || ui.editing.saving) return;
    const edit = ui.editing;
    const text = edit.text;
    if (text.length > MAX_CHARS) {
      showStatus("Message is too long. Discord's limit is 2000 characters.", 'error');
      return;
    }
    const msg = ui.data && ui.data.messages.find((m) => m.id === edit.messageId);
    const hasExtras = !!(msg && ((msg.attachments && msg.attachments.length) || (msg.embeds && msg.embeds.length) || (msg.stickers && msg.stickers.length) || msg.poll));
    if (!text.trim() && !hasExtras) {
      showStatus('Message cannot be empty.', 'error');
      return;
    }
    const requestId = 'e' + (++ui.seq);
    edit.saving = true;
    edit.requestId = requestId;
    showStatus('Saving...', '');
    renderMessages(ui.data);
    try {
      api.edit(edit.messageId, text, requestId);
    } catch (err) {
      edit.saving = false;
      showStatus('Edit failed: helper is not responding.', 'error');
      renderMessages(ui.data);
    }
  }

  function startDeleteConfirm(messageId) {
    if (ui.editing || ui.pendingDelete) return;
    closeEmojiPicker();
    ui.confirmDelete = messageId;
    if (ui.data) renderMessages(ui.data);
  }

  function cancelDelete() {
    if (ui.pendingDelete) return;
    ui.confirmDelete = null;
    if (ui.data) renderMessages(ui.data);
  }

  function confirmDelete() {
    if (!ui.confirmDelete || ui.pendingDelete) return;
    const messageId = ui.confirmDelete;
    ui.confirmDelete = null;
    const requestId = 'd' + (++ui.seq);
    ui.pendingDelete = { messageId, requestId };
    showStatus('Deleting...', '');
    renderMessages(ui.data);
    try {
      api.remove(messageId, requestId);
    } catch (err) {
      ui.pendingDelete = null;
      showStatus('Delete failed: helper is not responding.', 'error');
      renderMessages(ui.data);
    }
  }

  function quickReact(messageId) {
    if (ui.editing || ui.pendingDelete) return;
    sendReaction(messageId, QUICK_REACTION);
  }

  function emojiEntryKey(entry) {
    if (!entry) return '';
    return entry.kind === 'custom' ? entry.name + ':' + entry.id : entry.char;
  }

  function emojiCatalog() {
    return Array.isArray(window.MiniEmojiData) ? window.MiniEmojiData.filter((e) => e && e.c && e.n) : [];
  }

  function emojiCatalogMatches(entry, lowerQuery) {
    if (!lowerQuery) return true;
    const haystack = [entry.n, entry.k, entry.g].concat(Array.isArray(entry.a) ? entry.a : []).join(' ').toLowerCase();
    return haystack.includes(lowerQuery);
  }

  function rememberRecentEmoji(entry) {
    const key = emojiEntryKey(entry);
    ui.recentEmojis = [entry].concat(ui.recentEmojis.filter((item) => emojiEntryKey(item) !== key)).slice(0, 18);
  }

  function closeEmojiPicker() {
    if (!ui.emojiPickerFor) return;
    ui.emojiPickerFor = null;
    ui.emojiRequestId = null;
    ui.emojiLoading = false;
    ui.emojiQuery = '';
    els.emojiPicker.classList.add('hidden');
    els.emojiPickerList.replaceChildren();
  }

  function openEmojiPicker(messageId) {
    if (!messageId || ui.editing || ui.pendingDelete) return;
    if (ui.emojiPickerFor === messageId) {
      closeEmojiPicker();
      return;
    }
    ui.emojiPickerFor = messageId;
    ui.emojiQuery = '';
    ui.emojiCustom = [];
    ui.emojiLoading = true;
    ui.emojiError = null;
    els.emojiSearch.value = '';
    const requestId = 'em' + (++ui.seq);
    ui.emojiRequestId = requestId;
    renderEmojiPicker();
    setTimeout(() => {
      if (ui.emojiPickerFor === messageId) {
        try { els.emojiSearch.focus({ preventScroll: true }); } catch (_) {}
      }
    }, 0);
    try {
      api.listEmojis(requestId);
    } catch (err) {
      ui.emojiLoading = false;
      ui.emojiError = 'Could not reach MiniChat Helper.';
      renderEmojiPicker();
    }
  }

  function chooseEmojiReaction(entry) {
    if (!entry || !ui.emojiPickerFor) return;
    const messageId = ui.emojiPickerFor;
    const key = emojiEntryKey(entry);
    rememberRecentEmoji(entry);
    closeEmojiPicker();
    sendReaction(messageId, key);
    if (ui.data) renderMessages(ui.data);
  }

  function onEmojiResult(result) {
    if (!result || !ui.emojiPickerFor || result.requestId !== ui.emojiRequestId) return;
    ui.emojiLoading = false;
    if (result.ok === true) {
      ui.emojiCustom = Array.isArray(result.items) ? result.items.filter((e) => e && typeof e.name === 'string' && typeof e.id === 'string').slice(0, 200) : [];
      ui.emojiError = null;
    } else {
      ui.emojiCustom = [];
      ui.emojiError = result.error || 'Could not load server emojis.';
    }
    renderEmojiPicker();
  }

  function renderEmojiPicker() {
    const list = els.emojiPickerList;
    if (!ui.emojiPickerFor) {
      els.emojiPicker.classList.add('hidden');
      list.replaceChildren();
      return;
    }
    els.emojiPicker.classList.remove('hidden');
    list.replaceChildren();
    const query = String(ui.emojiQuery || '').trim();
    const lower = query.toLowerCase();
    let shown = 0;

    const addSection = (title, entries, kind) => {
      if (!entries.length) return;
      list.append(h('div', { class: 'emoji-section-title', text: title }));
      const grid = h('div', { class: 'emoji-grid' });
      for (const entry of entries) {
        let button;
        if (kind === 'custom') {
          button = h('button', {
            class: 'emoji-choice', type: 'button', role: 'option', title: ':' + entry.name + ':', 'aria-label': ':' + entry.name + ':',
          });
          const img = h('img', { src: entry.url, alt: ':' + entry.name + ':', loading: 'lazy', draggable: 'false' });
          img.addEventListener('error', () => img.replaceWith(document.createTextNode(':' + entry.name + ':')), { once: true });
          button.append(img);
        } else {
          button = h('button', {
            class: 'emoji-choice', type: 'button', role: 'option', title: ':' + entry.name + ':', 'aria-label': ':' + entry.name + ':',
            text: entry.char,
          });
        }
        button.addEventListener('click', () => chooseEmojiReaction(entry));
        grid.append(button);
      }
      list.append(grid);
      shown += entries.length;
    };

    if (!lower && ui.recentEmojis.length) addSection('Recently used', ui.recentEmojis, 'recent');

    const custom = ui.emojiCustom.filter((e) => !lower || (e.name + ' ' + (e.id || '')).toLowerCase().includes(lower)).map((e) => ({
      kind: 'custom',
      id: e.id,
      name: e.name,
      animated: !!e.animated,
      url: e.url,
    }));
    if (custom.length) addSection('Server emojis', custom, 'custom');
    else if (ui.emojiLoading) list.append(h('div', { class: 'emoji-picker-note', text: 'Loading server emojis...' }));
    else if (ui.emojiError && !lower) list.append(h('div', { class: 'emoji-picker-note', text: 'Server emojis unavailable: ' + ui.emojiError }));
    else if (!lower && ui.emojiCustom.length === 0) list.append(h('div', { class: 'emoji-picker-note', text: 'No custom server emojis here. Standard Discord emojis are below.' }));

    const catalog = emojiCatalog();
    const groups = new Map();
    for (const raw of catalog) {
      if (!emojiCatalogMatches(raw, lower)) continue;
      const entry = { kind: 'unicode', char: raw.c, name: raw.n, category: raw.g };
      if (!groups.has(raw.g)) groups.set(raw.g, []);
      groups.get(raw.g).push(entry);
    }
    for (const [category, entries] of groups) addSection(category, entries, 'unicode');

    if (lower && shown === 0) list.append(h('div', { class: 'emoji-picker-note', text: 'No emojis match "' + query + '".' }));
    if (!catalog.length) list.append(h('div', { class: 'emoji-picker-note', text: 'Standard Discord emoji data could not be loaded.' }));
  }

  function sendReaction(messageId, emojiKey) {
    if (!messageId || !emojiKey) return;
    const token = messageId + '\u0000' + emojiKey;
    for (const pending of ui.pendingReactions.values()) {
      if (pending.token === token) return;
    }
    const requestId = 'r' + (++ui.seq);
    ui.pendingReactions.set(requestId, { messageId, emojiKey, token });
    showStatus('Sending reaction...', '');
    try {
      api.react(messageId, emojiKey, requestId);
    } catch (err) {
      ui.pendingReactions.delete(requestId);
      showStatus('Failed to send reaction.', 'error');
    }
  }

  function expandMentions(text) {
    let out = String(text == null ? '' : text);
    if (!ui.mentions.length) return out;
    const seen = new Set();
    const sorted = ui.mentions.slice().sort((a, b) => b.display.length - a.display.length);
    for (const mention of sorted) {
      if (!mention || !mention.display || seen.has(mention.display)) continue;
      seen.add(mention.display);
      out = out.split(mention.display).join('<@' + mention.id + '>');
    }
    return out;
  }

  function closeAutocomplete() {
    const ac = ui.autocomplete;
    if (ac.timer) {
      clearTimeout(ac.timer);
      ac.timer = null;
    }
    ac.open = false;
    ac.loading = false;
    ac.items = [];
    ac.index = 0;
    ac.requestId = null;
    ac.query = '';
    ac.start = 0;
    ac.error = null;
    els.mentionPopup.classList.add('hidden');
    els.mentionPopup.replaceChildren();
  }

  function requestAutocomplete(query) {
    const ac = ui.autocomplete;
    if (ac.timer) {
      clearTimeout(ac.timer);
      ac.timer = null;
    }
    ac.open = true;
    ac.loading = true;
    ac.items = [];
    ac.index = 0;
    ac.error = null;
    ac.query = query;
    ac.requestId = null;
    renderAutocomplete();
    ac.timer = setTimeout(() => {
      ac.timer = null;
      if (!ac.open || ac.query !== query) return;
      const requestId = 'a' + (++ui.seq);
      ac.requestId = requestId;
      try {
        api.autocomplete(query, requestId);
      } catch (err) {
        ac.loading = false;
        ac.error = 'Failed to load mention suggestions.';
        renderAutocomplete();
      }
    }, 130);
  }

  function updateAutocompleteFromInput() {
    const input = els.input;
    if (!input || input.disabled || !ui.initialLoaded) {
      if (ui.autocomplete.open) closeAutocomplete();
      return;
    }
    const caret = typeof input.selectionStart === 'number' ? input.selectionStart : input.value.length;
    const before = input.value.slice(0, caret);
    const match = before.match(/(?:^|\s)@([\p{L}\p{N}_\-.]{0,32})$/u);
    if (!match) {
      if (ui.autocomplete.open) closeAutocomplete();
      return;
    }
    const query = match[1];
    const start = caret - query.length - 1;
    const ac = ui.autocomplete;
    if (ac.open && ac.start === start && ac.query === query) return;
    ac.start = start;
    requestAutocomplete(query);
  }

  function makeMentionAvatar(item) {
    const name = item && item.name ? String(item.name) : '?';
    const first = Array.from(name.trim())[0] || '?';
    const fallback = () => h('span', { class: 'mention-fallback', style: { '--avatar-color': avatarColor(name) }, text: first.toUpperCase() });
    if (!item || !isHttpUrl(item.avatarUrl)) return fallback();
    const img = h('img', { class: 'mention-avatar', src: item.avatarUrl, alt: '', loading: 'lazy', draggable: 'false' });
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => img.replaceWith(fallback()), { once: true });
    return img;
  }

  function renderAutocomplete() {
    const ac = ui.autocomplete;
    const popup = els.mentionPopup;
    if (!ac.open) {
      popup.classList.add('hidden');
      popup.replaceChildren();
      return;
    }
    popup.replaceChildren();
    if (ac.loading) {
      popup.append(h('div', { class: 'mention-empty', text: 'Searching members...' }));
    } else if (ac.error) {
      popup.append(h('div', { class: 'mention-empty', text: ac.error }));
    } else if (!ac.items.length) {
      popup.append(h('div', { class: 'mention-empty', text: 'No matching members.' }));
    } else {
      ac.items.forEach((item, index) => {
        const row = h('button', {
          class: 'mention-item' + (index === ac.index ? ' active' : ''),
          type: 'button',
          role: 'option',
          'aria-selected': index === ac.index ? 'true' : 'false',
          dataset: { index: String(index) },
        }, makeMentionAvatar(item), h('span', { class: 'mention-name', text: item.name || item.username || 'User' }), item.username ? h('span', { class: 'mention-username', text: '@' + item.username }) : null);
        row.addEventListener('mousedown', (event) => event.preventDefault());
        row.addEventListener('click', () => chooseMention(index));
        popup.append(row);
      });
    }
    popup.classList.remove('hidden');
    const active = popup.querySelector('.mention-item.active');
    if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' });
  }

  function onAutocompleteResult(result) {
    const ac = ui.autocomplete;
    if (!result || !ac.open || result.requestId !== ac.requestId) return;
    ac.loading = false;
    if (result.ok === true) {
      ac.items = Array.isArray(result.items) ? result.items.slice(0, 8) : [];
      ac.error = null;
      ac.index = Math.min(ac.index, Math.max(0, ac.items.length - 1));
    } else {
      ac.items = [];
      ac.error = result.error || 'Failed to load mention suggestions.';
    }
    renderAutocomplete();
  }

  function moveAutocomplete(delta) {
    const ac = ui.autocomplete;
    if (!ac.open || !ac.items.length) return;
    ac.index = (ac.index + delta + ac.items.length) % ac.items.length;
    renderAutocomplete();
  }

  function chooseMention(index) {
    const ac = ui.autocomplete;
    const item = ac.items[index];
    if (!item) return;
    const input = els.input;
    const caret = typeof input.selectionStart === 'number' ? input.selectionStart : input.value.length;
    const before = input.value.slice(0, ac.start);
    const after = input.value.slice(Math.max(ac.start, caret));
    const name = item.name || item.username || 'user';
    const inserted = '@' + name + ' ';
    input.value = before + inserted + after;
    const position = before.length + inserted.length;
    try { input.setSelectionRange(position, position); } catch (_) {}
    ui.mentions.push({ display: '@' + name, id: item.id });
    closeAutocomplete();
    autoGrow();
    updateComposer();
    if (document.hasFocus()) input.focus({ preventScroll: true });
  }

  function updateTyping(typing) {
    const names = Array.isArray(typing)
      ? typing.map((entry) => (entry && typeof entry.name === 'string' ? entry.name.trim() : '')).filter(Boolean)
      : [];
    if (!names.length) {
      els.typing.classList.add('hidden');
      els.typingText.textContent = '';
      return;
    }
    let text;
    if (names.length === 1) text = names[0] + ' is typing...';
    else if (names.length === 2) text = names[0] + ' and ' + names[1] + ' is typing...';
    else text = names[0] + ', ' + names[1] + ', and ' + (names.length - 2) + ' others are typing...';
    els.typingText.textContent = text;
    els.typing.classList.remove('hidden');
  }

  function sendTypingIfNeeded() {
    const now = Date.now();
    if (!els.input.value.trim()) {
      ui.lastTypingSent = 0;
      return;
    }
    if (!ui.initialLoaded || ui.pending) return;
    if (now - ui.lastTypingSent < 7000) return;
    ui.lastTypingSent = now;
    try { api.typing(); } catch (_) {}
  }

  function isNearBottom() {
    const el = els.scroller;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 72;
  }

  function scrollToBottom(smooth) {
    const el = els.scroller;
    if (smooth && typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    else el.scrollTop = el.scrollHeight;
    updateJumpButton();
  }

  function updateJumpButton() {
    const show = !!ui.data && ui.initialLoaded && !isNearBottom() && els.messages.childNodes.length > 0;
    els.jump.classList.toggle('hidden', !show);
  }

  function renderMessages(data) {
    const messages = Array.isArray(data.messages) ? data.messages : [];
    const firstPaint = ui.initialLoaded !== true && data.initialLoaded === true;
    const nearBottom = isNearBottom();

    if (messages.length === 0) {
      els.messages.replaceChildren();
      if (data.initialLoaded) {
        els.loading.classList.add('hidden');
        els.empty.classList.remove('hidden');
        const title = els.empty.querySelector('.empty-title');
        const sub = els.empty.querySelector('.empty-sub');
        if (title) title.textContent = data.notice ? 'Messages could not be loaded' : 'No messages yet';
        if (sub) sub.textContent = data.notice ? 'Try pressing Reload above.' : 'Start the conversation from the box below.';
      } else {
        els.empty.classList.add('hidden');
        els.loading.classList.remove('hidden');
      }
      updateJumpButton();
      return;
    }

    els.loading.classList.add('hidden');
    els.empty.classList.add('hidden');
    const frag = document.createDocumentFragment();
    let prev = null;
    let prevDate = null;
    let prevDay = null;
    for (const message of messages) {
      if (!message || typeof message !== 'object') continue;
      const d = new Date(message.timestamp);
      const dk = dayKey(d);
      if (dk !== prevDay) {
        const label = formatDateDivider(message.timestamp);
        if (label) frag.append(h('div', { class: 'divider', role: 'separator' }, h('span', { text: label })));
        prev = null;
        prevDay = dk;
      }
      const authorId = (message.author && message.author.id) || '';
      const sameAuthor = prev && authorId && authorId === ((prev.author && prev.author.id) || '');
      const delta = d.getTime() - prevDate;
      const grouped = !!(sameAuthor && !message.replyTo && !prev.replyTo && !message.system && !prev.system && Number.isFinite(delta) && delta >= 0 && delta < GROUP_WINDOW_MS);
      frag.append(renderMessage(message, grouped));
      prev = message;
      prevDate = d.getTime();
    }
    els.messages.replaceChildren(frag);
    if (firstPaint || nearBottom) {
      els.scroller.scrollTop = els.scroller.scrollHeight;
    }
    updateJumpButton();
  }

  // ---------- composer ----------
  function autoGrow() {
    const input = els.input;
    input.style.height = 'auto';
    const needed = Math.max(24, Math.min(input.scrollHeight, 120));
    input.style.height = needed + 'px';
    input.style.overflowY = input.scrollHeight > 120 ? 'auto' : 'hidden';
  }

  function updateComposer() {
    const value = els.input.value;
    const len = value.length;
    const over = len > MAX_CHARS;
    const ready = !!ui.data && ui.initialLoaded;
    els.input.disabled = !ready;
    const canSend = ready && !ui.pending && value.trim().length > 0 && !over;
    els.send.disabled = !canSend;
    els.send.classList.toggle('sending', !!ui.pending);
    els.send.title = ui.pending ? 'Sending...' : 'Send message (Enter)';
    if (len > 1600) {
      els.charCount.textContent = len + '/' + MAX_CHARS;
      els.charCount.classList.remove('hidden');
      els.charCount.classList.toggle('warn', over);
    } else {
      els.charCount.classList.add('hidden');
      els.charCount.classList.remove('warn');
    }
  }

  function applyZoomInfo(info, announce) {
    if (!info || typeof info !== 'object') return;
    ui.zoom = info;
    const atMin = info.index <= info.min;
    const atMax = info.index >= info.max;
    els.zoomOut.disabled = atMin;
    els.zoomIn.disabled = atMax;
    els.zoomOut.title = 'Zoom out (' + info.percent + '%)';
    els.zoomOut.setAttribute('aria-label', els.zoomOut.title);
    els.zoomIn.title = 'Zoom in (' + info.percent + '%)';
    els.zoomIn.setAttribute('aria-label', els.zoomIn.title);
    if (announce) {
      showStatus('Display size ' + info.percent + '%', '', 2200);
      autoGrow();
      updateJumpButton();
    }
  }

  function showStatus(text, kind, autoClearMs) {
    if (ui.statusTimer) {
      clearTimeout(ui.statusTimer);
      ui.statusTimer = null;
    }
    els.status.textContent = text || '';
    els.status.className = 'status' + (kind ? ' ' + kind : '');
    if (autoClearMs) {
      ui.statusTimer = setTimeout(() => {
        ui.statusTimer = null;
        if (els.status.textContent === text) {
          els.status.textContent = '';
          els.status.className = 'status';
        }
      }, autoClearMs);
    }
  }

  function submitMessage() {
    if (!ui.data || !ui.initialLoaded || ui.pending) return;
    const rawText = els.input.value;
    if (!rawText.trim()) {
      updateComposer();
      return;
    }
    const text = expandMentions(rawText);
    if (text.length > MAX_CHARS) {
      showStatus("Message is too long. Discord's limit is 2000 characters.", 'error');
      updateComposer();
      return;
    }
    const requestId = 'w' + Date.now().toString(36) + '_' + (++ui.seq).toString(36);
    const replyToMessageId = ui.replyTo ? ui.replyTo.messageId : null;
    ui.pending = { requestId, text: rawText, sentText: text, replyToMessageId };
    closeAutocomplete();
    showStatus('Sending...', '');
    updateComposer();
    try {
      api.send(text, requestId, replyToMessageId);
    } catch (err) {
      ui.pending = null;
      showStatus('Failed to send: helper is not responding.', 'error');
      updateComposer();
    }
  }

  function onSendResult(result) {
    if (!result || typeof result !== 'object') return;
    const requestId = result.requestId;

    if (ui.pending && requestId === ui.pending.requestId) {
      const was = ui.pending;
      ui.pending = null;
      if (result.ok === true) {
        if (els.input.value === was.text) {
          els.input.value = '';
          ui.mentions = [];
          ui.lastTypingSent = 0;
          autoGrow();
        }
        if (was.replyToMessageId && ui.replyTo && ui.replyTo.messageId === was.replyToMessageId) {
          ui.replyTo = null;
          updateReplyBanner();
        }
        showStatus(was.replyToMessageId ? 'Reply sent' : 'Sent', 'ok', 3500);
      } else {
        showStatus(result.error || 'Failed to send message.', 'error');
        if (document.hasFocus()) els.input.focus();
      }
      updateComposer();
      return;
    }

    if (ui.editing && ui.editing.requestId === requestId) {
      if (result.ok === true) {
        ui.editing = null;
        showStatus('Message edited', 'ok', 2500);
      } else {
        ui.editing.saving = false;
        ui.editing.requestId = null;
        showStatus(result.error || 'Edit failed.', 'error');
      }
      if (ui.data) renderMessages(ui.data);
      updateComposer();
      return;
    }

    if (ui.pendingDelete && ui.pendingDelete.requestId === requestId) {
      ui.pendingDelete = null;
      if (result.ok === true) showStatus('Message deleted', 'ok', 2500);
      else showStatus(result.error || 'Delete failed.', 'error');
      if (ui.data) renderMessages(ui.data);
      updateComposer();
      return;
    }

    if (ui.pendingReactions.has(requestId)) {
      ui.pendingReactions.delete(requestId);
      if (result.ok === true) showStatus('Reaction sent', 'ok', 2000);
      else showStatus(result.error || 'Reaction failed.', 'error');
      return;
    }

    if (ui.jumpPending && requestId === ui.jumpPending) {
      ui.jumpPending = null;
      els.jumpChat.disabled = false;
      if (result.ok !== true) showStatus(result.error || 'Failed to open chat.', 'error');
    }
  }

  // ---------- state from plugin ----------
  function applyState(data) {
    if (!data || typeof data !== 'object') return;
    const wasLoading = ui.wasLoading;
    ui.data = data;
    ui.gotState = true;
    ui.initialLoaded = data.initialLoaded === true;
    ui.wasLoading = data.loading === true;

    document.documentElement.className = data.theme === 'light' ? 'theme-light' : 'theme-dark';
    const channel = data.channel && typeof data.channel === 'object' ? data.channel : {};
    const label = channel.label || 'Chat';
    els.title.textContent = label;
    els.title.title = label;
    els.glyph.textContent = channel.glyph || '#';
    document.title = 'MiniChat · ' + label;
    if (channel.placeholder) els.input.placeholder = channel.placeholder;
    els.refresh.classList.toggle('spinning', data.loading === true);

    if (data.notice) {
      els.banner.textContent = data.notice;
      els.banner.classList.remove('hidden');
    } else {
      els.banner.textContent = '';
      els.banner.classList.add('hidden');
    }

    const currentIds = new Set(Array.isArray(data.messages) ? data.messages.map((m) => m.id) : []);
    if (ui.editing && !currentIds.has(ui.editing.messageId)) ui.editing = null;
    if (ui.confirmDelete && !currentIds.has(ui.confirmDelete)) ui.confirmDelete = null;
    if (ui.pendingDelete && !currentIds.has(ui.pendingDelete.messageId)) ui.pendingDelete = null;
    if (ui.replyTo && !currentIds.has(ui.replyTo.messageId)) ui.replyTo = null;
    if (ui.emojiPickerFor && !currentIds.has(ui.emojiPickerFor)) closeEmojiPicker();
    updateReplyBanner();
    updateTyping(data.typing);
    renderMessages(data);

    if (ui.pending) {
      showStatus('Sending...', '');
    } else if (data.loading === true) {
      showStatus('Reloading...', '');
    } else if (wasLoading && !data.loading) {
      if (data.notice) showStatus('', '');
      else showStatus('Updated ' + formatClock(data.lastUpdated || new Date().toISOString()), '', 2500);
    }

    updateComposer();
    if (!ui.focusedOnce && ui.initialLoaded) {
      ui.focusedOnce = true;
      if (document.hasFocus()) {
        try {
          els.input.focus({ preventScroll: true });
        } catch (_) {}
      }
    }
  }

  // ---------- events ----------
  els.input.addEventListener('input', () => {
    autoGrow();
    updateComposer();
    if (els.status.classList.contains('error') && !ui.pending) showStatus('', '');
    updateAutocompleteFromInput();
    sendTypingIfNeeded();
  });

  els.input.addEventListener('click', updateAutocompleteFromInput);

  els.input.addEventListener('keyup', (event) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) updateAutocompleteFromInput();
  });

  els.input.addEventListener('keydown', (event) => {
    const ac = ui.autocomplete;
    if (ac.open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        moveAutocomplete(event.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && ac.items.length > 0) {
        event.preventDefault();
        chooseMention(ac.index);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAutocomplete();
        return;
      }
    }
    if (event.key === 'Escape' && ui.replyTo) {
      event.preventDefault();
      clearReply();
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submitMessage();
    }
  });

  els.input.addEventListener('blur', () => {
    setTimeout(() => {
      if (ui.autocomplete.open) closeAutocomplete();
    }, 140);
  });

  els.send.addEventListener('click', submitMessage);
  els.replyCancel.addEventListener('click', () => {
    clearReply();
    if (document.hasFocus()) {
      try { els.input.focus({ preventScroll: true }); } catch (_) {}
    }
  });

  els.refresh.addEventListener('click', () => {
    if (!ui.data) return;
    showStatus('Reloading...', '');
    api.refresh();
  });
  els.close.addEventListener('click', () => api.close());
  els.minimize.addEventListener('click', () => api.minimize());
  els.zoomOut.addEventListener('click', () => {
    if (ui.zoom && ui.zoom.index > ui.zoom.min) api.zoomOut();
  });
  els.zoomIn.addEventListener('click', () => {
    if (ui.zoom && ui.zoom.index < ui.zoom.max) api.zoomIn();
  });
  els.emojiPickerClose.addEventListener('click', closeEmojiPicker);
  els.emojiSearch.addEventListener('input', () => {
    ui.emojiQuery = els.emojiSearch.value || '';
    renderEmojiPicker();
  });
  els.emojiSearch.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeEmojiPicker();
    }
  });

  els.jumpChat.addEventListener('click', () => {
    if (ui.jumpPending) return;
    const requestId = 'j' + (++ui.seq);
    ui.jumpPending = requestId;
    els.jumpChat.disabled = true;
    closeAutocomplete();
    showStatus('Opening chat...', '');
    try {
      api.jump(requestId);
    } catch (err) {
      ui.jumpPending = null;
      els.jumpChat.disabled = false;
      showStatus('Failed to open chat: helper is not responding.', 'error');
    }
  });

  els.scroller.addEventListener('scroll', updateJumpButton, { passive: true });
  els.jump.addEventListener('click', () => {
    scrollToBottom(true);
    try {
      els.input.focus({ preventScroll: true });
    } catch (_) {}
  });

  els.messages.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const reactionBtn = target.closest('button.reaction');
    if (reactionBtn) {
      const row = reactionBtn.closest('.message');
      if (row) sendReaction(row.dataset.id, reactionBtn.dataset.emojiKey || '');
      return;
    }
    const spoiler = target.closest('.spoiler');
    if (spoiler) {
      spoiler.classList.remove('spoiler');
      return;
    }
    const anchor = target.closest('a[href]');
    const external = target.closest('[data-external]');
    if (!anchor && !external) return;
    event.preventDefault();
    let url = anchor ? anchor.getAttribute('href') : null;
    if (!isHttpUrl(url) && external) url = external.getAttribute('data-external');
    if (isHttpUrl(url)) api.openExternal(url);
  });

  document.addEventListener('click', (event) => {
    if (!ui.emojiPickerFor) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target && target.closest('#emoji-picker')) return;
    closeEmojiPicker();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (ui.emojiPickerFor) {
      closeEmojiPicker();
      return;
    }
    if (ui.confirmDelete && !ui.pendingDelete) {
      ui.confirmDelete = null;
      if (ui.data) renderMessages(ui.data);
    } else if (ui.replyTo) {
      clearReply();
    }
  });

  window.addEventListener('resize', () => {
    autoGrow();
    updateJumpButton();
  });

  // ---------- boot ----------
  api.onState(applyState);
  api.onSendResult(onSendResult);
  api.onAutocompleteResult(onAutocompleteResult);
  api.onEmojiResult(onEmojiResult);
  api.onZoomChanged((info) => applyZoomInfo(info, true));
  autoGrow();
  updateComposer();

  Promise.resolve()
    .then(() => api.getZoom())
    .then((info) => applyZoomInfo(info, false))
    .catch(() => {});

  Promise.resolve()
    .then(() => api.getState())
    .then((boot) => {
      if (boot && boot.state) applyState(boot.state);
    })
    .catch(() => {
      els.banner.textContent = 'Could not connect to MiniChat Helper. Close and reopen the pop-out from Discord.';
      els.banner.classList.remove('hidden');
    });
})();
