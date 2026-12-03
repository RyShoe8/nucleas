const { contextBridge, ipcRenderer } = require('electron');
// No generic IPC, filesystem, shell, credential, or process access is exposed to pages.
const local = location.protocol === 'file:';
if (local || location.origin === 'https://nucleas.app') {
  contextBridge.exposeInMainWorld('nucleasDesktop', Object.freeze({
    attentionChanged: change => ipcRenderer.invoke('attention:changed', change),
    speechActivity: active => ipcRenderer.invoke('voice:speech', Boolean(active)),
    voiceActivity: active => ipcRenderer.invoke('voice:activity', Boolean(active)),
    pendingVoice: () => ipcRenderer.invoke('voice:pending'),
    captureState: active => ipcRenderer.invoke('capture:state', Boolean(active)),
    showLauncher: () => ipcRenderer.invoke('launcher:show'),
    openModule: (moduleId, payload) => ipcRenderer.invoke('module:open', { moduleId, payload }),
    // An app window can be told to start listening; it cannot start voice in another window itself.
    onVoiceStart: callback => { const listener = () => callback(); ipcRenderer.on('voice:start', listener); return () => ipcRenderer.removeListener('voice:start', listener); },
    // The Office (the main window) reads the app's update state and starts voice; the main process refuses these for other windows.
    ...(!local ? {
      pendingTaskbarAsk: () => ipcRenderer.invoke('ask:pending'),
      acceptTaskbarAsk: id => ipcRenderer.invoke('ask:accept', id),
      onTaskbarAsk: callback => { const listener = () => callback(); ipcRenderer.on('ask:available', listener); return () => ipcRenderer.removeListener('ask:available', listener); },
      startVoice: () => ipcRenderer.invoke('voice:start'),
      desktopState: () => ipcRenderer.invoke('launcher:state'),
      enableTaskbar: () => ipcRenderer.invoke('taskbar:enable'),
      onDesktopState: callback => { const listener = (_event, state) => callback(state); ipcRenderer.on('launcher:state', listener); return () => ipcRenderer.removeListener('launcher:state', listener); },
      checkUpdate: () => ipcRenderer.invoke('update:check'),
      installUpdate: () => ipcRenderer.invoke('update:install'),
    } : {}),
    ...(local ? {
      signIn: method => ipcRenderer.invoke('auth:signin', method),
      cancelSignIn: () => ipcRenderer.invoke('auth:cancel'),
      startVoice: () => ipcRenderer.invoke('voice:start'),
      onAuthStatus: callback => { const listener = (_event, message) => callback(message); ipcRenderer.on('auth:status', listener); return () => ipcRenderer.removeListener('auth:status', listener); },
      state: () => ipcRenderer.invoke('launcher:state'),
      hide: () => ipcRenderer.invoke('launcher:hide'),
      compact: value => ipcRenderer.invoke('launcher:compact', Boolean(value)),
      update: () => ipcRenderer.invoke('update:check'),
      installUpdate: () => ipcRenderer.invoke('update:install'),
      onState: callback => { const listener = (_event, state) => callback(state); ipcRenderer.on('launcher:state', listener); return () => ipcRenderer.removeListener('launcher:state', listener); },
    } : {}),
  }));
}
