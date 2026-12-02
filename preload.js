const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lumenNative', {
  isApp: true,
  platform: process.platform,
  send: (msg) => ipcRenderer.send('bus', msg),
  onMessage: (fn) => ipcRenderer.on('bus', (_e, msg) => fn(msg || {})),
  displays: () => ipcRenderer.invoke('displays'),
  openOutput: (id) => ipcRenderer.invoke('open-output', id),
  closeOutput: () => ipcRenderer.invoke('close-output'),
  saveFile: (name, buf) => ipcRenderer.invoke('save-file', name, buf),
  netJson: (url, headers) => ipcRenderer.invoke('net-json', url, headers),
  netBuf: (url) => ipcRenderer.invoke('net-buf', url),
  installUpdate: () => ipcRenderer.invoke('upd-install'),
  openRelease: (url) => ipcRenderer.invoke('open-release', url),
  version: () => ipcRenderer.invoke('app-version')
});
