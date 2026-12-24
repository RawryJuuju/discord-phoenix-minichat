'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const arg = process.argv.find((item) => item.startsWith('--minichat-channel='));
const channelId = arg ? arg.slice('--minichat-channel='.length) : '';

contextBridge.exposeInMainWorld('minichat', {
  channelId,
  getState: () => ipcRenderer.invoke('mini:get-state', channelId),
  send: (text, requestId, replyToMessageId) => ipcRenderer.send('mini:send', { text, requestId, replyToMessageId: replyToMessageId || '' }),
  refresh: () => ipcRenderer.send('mini:refresh'),
  close: () => ipcRenderer.send('mini:close'),
  minimize: () => ipcRenderer.send('mini:minimize'),
  zoomIn: () => ipcRenderer.send('mini:zoom-in'),
  zoomOut: () => ipcRenderer.send('mini:zoom-out'),
  getZoom: () => ipcRenderer.invoke('mini:get-zoom'),
  jump: (requestId) => ipcRenderer.send('mini:jump', { requestId }),
  react: (messageId, emoji, requestId) => ipcRenderer.send('mini:react', { messageId, emoji, requestId }),
  edit: (messageId, text, requestId) => ipcRenderer.send('mini:edit', { messageId, text, requestId }),
  remove: (messageId, requestId) => ipcRenderer.send('mini:delete', { messageId, requestId }),
  typing: () => ipcRenderer.send('mini:typing'),
  autocomplete: (query, requestId) => ipcRenderer.send('mini:autocomplete', { query, requestId }),
  listEmojis: (requestId) => ipcRenderer.send('mini:list-emojis', { requestId }),
  openExternal: (url) => ipcRenderer.send('mini:open-external', url),
  onState: (callback) => {
    ipcRenderer.on('state', (_event, state) => {
      if (state && state.channelId === channelId) callback(state);
    });
  },
  onSendResult: (callback) => {
    ipcRenderer.on('send-result', (_event, result) => callback(result));
  },
  onAutocompleteResult: (callback) => {
    ipcRenderer.on('autocomplete-result', (_event, result) => callback(result));
  },
  onEmojiResult: (callback) => {
    ipcRenderer.on('emoji-result', (_event, result) => callback(result));
  },
  onZoomChanged: (callback) => {
    ipcRenderer.on('zoom-changed', (_event, info) => callback(info));
  },
});
