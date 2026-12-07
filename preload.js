const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSetting: (key, value) => ipcRenderer.send('settings:set', key, value),
  scanMaterials: () => ipcRenderer.invoke('materials:scan'),
  openMaterialsDir: () => ipcRenderer.invoke('materials:open-dir'),
  openFile: (kind) => ipcRenderer.invoke('dialog:open', kind),
  saveDialog: (kind, suggested) => ipcRenderer.invoke('dialog:save', kind, suggested),
  writeFile: (p, data, encoding) => ipcRenderer.invoke('file:write', p, data, encoding),
  confirm: (message, buttons) => ipcRenderer.invoke('confirm', message, buttons),
  setDirty: (d) => ipcRenderer.send('dirty', d),
  setTitle: (t) => ipcRenderer.send('set-title', t),
  closeNow: () => ipcRenderer.send('close-now'),
  onMenu: (fn) => ipcRenderer.on('menu', (_e, cmd) => fn(cmd)),
  onMaterialsChanged: (fn) => ipcRenderer.on('materials-changed', () => fn())
});
