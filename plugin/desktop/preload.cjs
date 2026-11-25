const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  initial: () => ipcRenderer.invoke('pet:initial'),
  onRole: (listener) => { ipcRenderer.on('pet:role', (_event, role) => listener(role)); },
  onPlay: (listener) => { ipcRenderer.on('pet:play', (_event, action) => listener(action)); },
  onBubble: (listener) => { ipcRenderer.on('pet:bubble', (_event, bubble) => listener(bubble)); },
  wake: () => ipcRenderer.send('pet:wake'),
  playback: (status) => ipcRenderer.send('pet:playback', status),
  drag: (phase) => ipcRenderer.send('pet:drag', phase),
  menu: () => ipcRenderer.send('pet:menu'),
});
