const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('api', {
  synthesize: (text, options) => ipcRenderer.invoke('synthesize-tts', text, options),
  getVoices: () => ipcRenderer.invoke('get-voices'),
  refreshVoices: () => ipcRenderer.invoke('refresh-voices'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  getEngineStatus: () => ipcRenderer.invoke('get-engine-status'),
  cancelSpeak: () => ipcRenderer.invoke('cancel-speak'),
  clearCache: () => ipcRenderer.invoke('clear-cache'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (settings) => ipcRenderer.invoke('save-settings', settings),
  setZoom: (factor) => webFrame.setZoomFactor(Math.min(1.6, Math.max(0.7, Number(factor) || 1))),
  exportSoundboard: () => ipcRenderer.invoke('export-soundboard'),
  importSoundboard: () => ipcRenderer.invoke('import-soundboard'),
  onEngineStatus: (callback) => ipcRenderer.on('engine-status', (_event, status) => callback(status)),
  onWindowFocused: (callback) => ipcRenderer.on('window-focused', () => callback()),
  onTriggerSpeakHotkey: (callback) => ipcRenderer.on('trigger-speak-hotkey', () => callback()),
  onTriggerSoundboardIndex: (callback) => ipcRenderer.on('trigger-soundboard-index', (_event, index) => callback(index)),
  onTriggerStop: (callback) => ipcRenderer.on('trigger-stop', () => callback()),
  onTriggerSkip: (callback) => ipcRenderer.on('trigger-skip', () => callback())
});
