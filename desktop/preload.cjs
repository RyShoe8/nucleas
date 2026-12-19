const { contextBridge, ipcRenderer } = require('electron');
// No generic IPC, filesystem, shell, credential, or process access is exposed to pages.
const local = location.protocol === 'file:';
if (local || location.origin === 'https://nucleas.app') {
  contextBridge.exposeInMainWorld('nucleasDesktop', Object.freeze({
    attentionChanged: change => ipcRenderer.invoke('attention:changed', change),
    localSpeech: pcm => ipcRenderer.invoke('speech:local',pcm),
    speechActivity: active => ipcRenderer.invoke('voice:speech', Boolean(active)),
    voiceActivity: (active, phase) => ipcRenderer.invoke('voice:activity', Boolean(active), typeof phase === 'string' ? phase.slice(0, 20) : undefined),
    // A hidden voice page reports its spoken-command result so the desktop bar can show it.
    voiceMessage: text => ipcRenderer.invoke('voice:message', String(text).slice(0, 500)),
    pendingVoice: () => ipcRenderer.invoke('voice:pending'),
    captureState: active => ipcRenderer.invoke('capture:state', Boolean(active)),
    openDirectory: url => ipcRenderer.invoke('directory:open', url),
    showLauncher: () => ipcRenderer.invoke('launcher:show'),
    listWindows: () => ipcRenderer.invoke('windows:list'),
    ...(!local&&process.platform==='win32'?{gam:request=>ipcRenderer.invoke('gam:request',request),operator:request=>ipcRenderer.invoke('operator:request',request)}:{}),
    controlWindow: (id, action) => ipcRenderer.invoke('windows:control', id, action),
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
