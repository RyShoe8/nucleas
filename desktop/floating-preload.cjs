const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('nucleasBar', Object.freeze({
  state: () => ipcRenderer.invoke('bar:state'),
  action: (name, value) => ipcRenderer.invoke('bar:action', name, value),
  drag: phase => ipcRenderer.invoke('bar:drag', phase),
  hint: value => ipcRenderer.invoke('bar:hint', value),
  onState: callback => { const fn = (_event, value) => callback(value); ipcRenderer.on('bar:state', fn); return () => ipcRenderer.removeListener('bar:state', fn); },
}));
