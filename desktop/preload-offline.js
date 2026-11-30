// Exposed only to the app's local "not connected" page (file://). The remote console never gets it.
const { contextBridge, ipcRenderer } = require('electron')

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('app', {
    retry: () => ipcRenderer.invoke('offline:retry'),
    forgetCert: () => ipcRenderer.invoke('offline:forget-cert'),
    settings: () => ipcRenderer.invoke('offline:settings'),
    quit: () => ipcRenderer.invoke('offline:quit')
  })
}
