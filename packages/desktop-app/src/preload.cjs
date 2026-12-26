const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bridgeDesktop', {
  getBootstrap: () => ipcRenderer.invoke('bd:getBootstrap'),
  pickFolder: () => ipcRenderer.invoke('bd:pickFolder'),
  openExternal: (url) => ipcRenderer.invoke('bd:openExternal', url),
  focusSelf: () => ipcRenderer.invoke('bd:focusSelf'),
});
