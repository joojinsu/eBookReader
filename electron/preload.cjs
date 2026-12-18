const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('seojaeDesktop', {
  isElectron: true,
  platform: process.platform,
});
