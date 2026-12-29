const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('piDesktop', {
  isDesktopApp: true,
  platform: process.platform,
  arch: process.arch,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  openDataFolder: () => ipcRenderer.invoke('pi-desktop:open-data-dir'),
  pickModelFolder: () => ipcRenderer.invoke('pi-desktop:pick-model-dir'),
  pickModelFile: () => ipcRenderer.invoke('pi-desktop:pick-model-file'),
  openExternalAuth: (url) => ipcRenderer.invoke('pi-desktop:open-external-auth', url),
  copyText: (text) => ipcRenderer.invoke('pi-desktop:copy-text', text),
  showNotification: (title, body) => ipcRenderer.invoke('pi-desktop:notify', { title, body }),
  updates: {
    getState: () => ipcRenderer.invoke('pi-updater:get-state'),
    setFeedUrl: (feedUrl) => ipcRenderer.invoke('pi-updater:set-feed', feedUrl),
    checkForUpdates: () => ipcRenderer.invoke('pi-updater:check'),
    downloadUpdate: () => ipcRenderer.invoke('pi-updater:download'),
    installAndRestart: () => ipcRenderer.invoke('pi-updater:install'),
    onStatusChange: (callback) => {
      if (typeof callback !== 'function') return () => {};
      const handler = (_event, state) => callback(state);
      ipcRenderer.on('pi-updater:status', handler);
      return () => {
        ipcRenderer.removeListener('pi-updater:status', handler);
      };
    },
  },
});
