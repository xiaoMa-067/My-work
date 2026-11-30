'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// 只暴露必要能力，渲染进程不接触 Node
contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  openSoundSettings: () => ipcRenderer.invoke('app:sound-settings'),
  setAlwaysOnTop: (value) => ipcRenderer.invoke('win:set-always-on-top', value),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  getInfo: () => ipcRenderer.invoke('app:info')
});
