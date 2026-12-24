'use strict';

// Narrow renderer API for the Rust helper. Channel ownership is derived from
// the window label in Rust, never from an argument supplied by this script.
(function () {
  const tauri = window.__TAURI__;
  if (!tauri || !tauri.core || typeof tauri.core.invoke !== 'function' || !tauri.event || typeof tauri.event.listen !== 'function') {
    throw new Error('MiniChat Tauri bridge unavailable');
  }
  const invoke = tauri.core.invoke;
  const listen = tauri.event.listen;
  const ignore = () => {};

  function on(name, callback) {
    if (typeof callback !== 'function') return;
    Promise.resolve(listen(name, (event) => callback(event.payload))).catch(ignore);
  }

  const api = Object.freeze({
    getState: () => invoke('mini_get_state'),
    send: (text, requestId, replyToMessageId) => invoke('mini_send', {
      text,
      requestId,
      replyToMessageId: replyToMessageId || '',
    }).catch(ignore),
    refresh: () => invoke('mini_refresh').catch(ignore),
    close: () => invoke('mini_close').catch(ignore),
    minimize: () => invoke('mini_minimize').catch(ignore),
    zoomIn: () => invoke('mini_zoom_in').catch(ignore),
    zoomOut: () => invoke('mini_zoom_out').catch(ignore),
    getZoom: () => invoke('mini_get_zoom'),
    jump: (requestId) => invoke('mini_jump', { requestId }).catch(ignore),
    react: (messageId, emoji, requestId) => invoke('mini_react', { messageId, emoji, requestId }).catch(ignore),
    edit: (messageId, text, requestId) => invoke('mini_edit', { messageId, text, requestId }).catch(ignore),
    remove: (messageId, requestId) => invoke('mini_delete', { messageId, requestId }).catch(ignore),
    typing: () => invoke('mini_typing').catch(ignore),
    autocomplete: (query, requestId) => invoke('mini_autocomplete', { query, requestId }).catch(ignore),
    listEmojis: (requestId) => invoke('mini_list_emojis', { requestId }).catch(ignore),
    openExternal: (url) => invoke('mini_open_external', { url }).catch(ignore),
    onState: (callback) => on('state', callback),
    onSendResult: (callback) => on('send-result', callback),
    onAutocompleteResult: (callback) => on('autocomplete-result', callback),
    onEmojiResult: (callback) => on('emoji-result', callback),
    onZoomChanged: (callback) => on('zoom-changed', callback),
  });

  Object.freeze(api);
  Object.defineProperty(window, 'minichat', { value: api, writable: false, configurable: false, enumerable: true });
})();
