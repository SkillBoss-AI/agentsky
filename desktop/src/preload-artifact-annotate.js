"use strict";

const { ipcRenderer } = require("electron");

const CHANNEL = "agentsky-preview-annotation";
const FROM_PAGE = new Set(["ready", "select", "exit", "reopen", "add-modifier", "request-mode"]);
const TO_PAGE = new Set(["probe", "enable", "disable", "freeze", "remove", "clear", "number", "active-selections", "original-view", "adopt"]);

window.addEventListener("message", (event) => {
  const data = event.data;
  if (event.source !== window || !data || typeof data !== "object" || data.channel !== CHANNEL || !FROM_PAGE.has(data.type)) return;
  let message;
  try {
    message = JSON.parse(JSON.stringify(data));
  } catch {
    return;
  }
  ipcRenderer.send("artifacts:annotation-from-page", message);
});

ipcRenderer.on("artifacts:annotation-to-page", (_event, message) => {
  if (!message || typeof message !== "object" || !TO_PAGE.has(message.type)) return;
  window.postMessage({ ...message, channel: CHANNEL }, "*");
});
