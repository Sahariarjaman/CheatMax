const { clipboard, contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('copilotAPI', {
  copyText: (text) => clipboard.writeText(String(text || '')),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (nextSettings) => ipcRenderer.invoke('settings:save', nextSettings),
  getOpenRouterKeyInfo: () => ipcRenderer.invoke('openrouter:key-info'),
  hideWindow: () => ipcRenderer.send('window:hide'),
  toggleClickThrough: (enabled) => ipcRenderer.send('window:click-through', Boolean(enabled)),
  setHoverInteractive: (interactive) => ipcRenderer.send('window:hover-interactive', Boolean(interactive)),
  askAssistant: (payload) => ipcRenderer.invoke('assistant:ask', payload),
  askAssistantAudio: (payload) => ipcRenderer.invoke('assistant:ask-audio', payload),
  transcribeAudio: (payload) => ipcRenderer.invoke('assistant:transcribe', payload),
  cancelAssistant: () => ipcRenderer.send('assistant:cancel'),
  startChromeAudio: () => ipcRenderer.invoke('chrome-audio:start'),
  stopChromeAudio: () => ipcRenderer.invoke('chrome-audio:stop'),
  onChromeAudioSamples: (handler) => {
    const listener = (_event, samples) => handler(samples);
    ipcRenderer.on('chrome-audio:samples', listener);
    return () => ipcRenderer.removeListener('chrome-audio:samples', listener);
  },
  onChromeAudioError: (handler) => {
    const listener = (_event, message) => handler(message);
    ipcRenderer.on('chrome-audio:error', listener);
    return () => ipcRenderer.removeListener('chrome-audio:error', listener);
  },
  onAssistantChunk: (handler) => {
    const listener = (_event, data) => handler(data);
    ipcRenderer.on('assistant:chunk', listener);
    return () => ipcRenderer.removeListener('assistant:chunk', listener);
  },
  onAssistantDone: (handler) => {
    const listener = (_event, data) => handler(data);
    ipcRenderer.on('assistant:done', listener);
    return () => ipcRenderer.removeListener('assistant:done', listener);
  },
  onAssistantError: (handler) => {
    const listener = (_event, data) => handler(data);
    ipcRenderer.on('assistant:error', listener);
    return () => ipcRenderer.removeListener('assistant:error', listener);
  },
  onHudShown: (handler) => {
    const listener = () => handler();
    ipcRenderer.on('hud:shown', listener);
    return () => ipcRenderer.removeListener('hud:shown', listener);
  },
  onSettingsChanged: (handler) => {
    const listener = (_event, data) => handler(data);
    ipcRenderer.on('settings:updated', listener);
    return () => ipcRenderer.removeListener('settings:updated', listener);
  },
  onClickThroughChanged: (handler) => {
    const listener = (_event, enabled) => handler(Boolean(enabled));
    ipcRenderer.on('window:click-through-changed', listener);
    return () => ipcRenderer.removeListener('window:click-through-changed', listener);
  },
  onGlobalMicToggle: (handler) => {
    const listener = () => handler();
    ipcRenderer.on('mic:toggle-global', listener);
    return () => ipcRenderer.removeListener('mic:toggle-global', listener);
  },
});
