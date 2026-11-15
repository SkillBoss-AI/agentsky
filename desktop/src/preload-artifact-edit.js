"use strict";

const { ipcRenderer } = require("electron");

const RELAYED = new Set(["artifact-editor-ready", "artifact-select", "artifact-text-input", "artifact-rich-input", "artifact-todo-toggle", "artifact-format-state", "artifact-insert-request", "artifact-slash", "artifact-history", "artifact-move", "artifact-split", "artifact-merge", "artifact-scrolled"]);
const PICKER_CHANNEL = "agentsky-preview-annotation";
const PICKER_FROM_PAGE = new Set(["ready", "select", "exit", "rects", "reopen"]);

window.addEventListener("message", (event) => {
  if (event.source !== window || !event.data || typeof event.data !== "object") return;
  if (!RELAYED.has(event.data.type) && !(event.data.channel === PICKER_CHANNEL && PICKER_FROM_PAGE.has(event.data.type))) return;
  let message;
  try {
    message = JSON.parse(JSON.stringify(event.data));
  } catch {
    return;
  }
  ipcRenderer.send("artifacts:edit-message", message);
});

ipcRenderer.on("artifacts:editability", (_event, { token, enabled }) => {
  window.postMessage({ type: "artifact-editability", token, enabled: enabled === true }, "*");
});

ipcRenderer.on("artifacts:edit-post", (_event, message) => {
  window.postMessage(message, "*");
});
