const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("fractal", {
  onStateChanged(callback) {
    const handler = () => callback();
    ipcRenderer.on("fractal:state-changed", handler);
    return () => ipcRenderer.removeListener("fractal:state-changed", handler);
  },
  onNavigate(callback) {
    const handler = (_event, route) => callback(route);
    ipcRenderer.on("fractal:navigate", handler);
    return () => ipcRenderer.removeListener("fractal:navigate", handler);
  },
  onUpdateStatus(callback) {
    const handler = (_event, status) => callback(status);
    ipcRenderer.on("fractal:update-status", handler);
    return () => ipcRenderer.removeListener("fractal:update-status", handler);
  },
  updateStatus() {
    return ipcRenderer.invoke("fractal:update-status");
  },
  checkUpdates() {
    return ipcRenderer.invoke("fractal:update-check");
  },
  installUpdate() {
    return ipcRenderer.invoke("fractal:update-install");
  },
  info() {
    return ipcRenderer.invoke("fractal:info");
  },
  hide() {
    return ipcRenderer.invoke("fractal:hide");
  },
  quit() {
    return ipcRenderer.invoke("fractal:quit");
  },
  openExternal(url) {
    return ipcRenderer.invoke("fractal:open-external", url);
  },
});
