const { contextBridge, ipcRenderer } = require('electron');
// Local Tools menu only. It can list the menu entries, pick one, or close itself.
contextBridge.exposeInMainWorld('nucleasToolsMenu', Object.freeze({
  items: () => ipcRenderer.invoke('tools-menu:items'),
  choose: index => ipcRenderer.invoke('tools-menu:choose', index),
  close: () => ipcRenderer.invoke('tools-menu:close'),
}));
