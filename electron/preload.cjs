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
