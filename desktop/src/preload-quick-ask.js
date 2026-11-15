"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("agentskyQuickAsk", {
  submit: (text) => ipcRenderer.invoke("quick-ask:submit", { text }),
  open: (view) => ipcRenderer.invoke("quick-ask:open", { view }),
  dismiss: () => ipcRenderer.invoke("quick-ask:dismiss"),
  onLanguage: (listener) => {
    const update = (_event, patch) => {
      if (patch && !Array.isArray(patch) && (patch.language === "en" || patch.language === "zh")) listener(patch.language);
    };
    ipcRenderer.on("settings:changed", update);
    return () => ipcRenderer.removeListener("settings:changed", update);
  },
  onAccent: (listener) => ipcRenderer.on("quick-ask:accent", (_event, accent) => listener(accent)),
});
