import { installTooltips } from "./tooltips.mjs";
import { applyAccent } from "./look.mjs";
import { LANGUAGE, translator, t } from "./i18n.mjs";

const bridge = window.agentskyQuickAsk;
const form = document.getElementById("form");
const task = document.getElementById("task");
const send = document.getElementById("send");
const hint = document.getElementById("hint");
const HINT = hint.textContent;
let translate = translator(LANGUAGE);
let failure = null;

function language(value) {
  if (value !== "en" && value !== "zh") return;
  translate = translator(value);
  document.documentElement.lang = value === "zh" ? "zh-CN" : "en";
  document.title = translate("Quick Ask");
  task.placeholder = translate("Start a chat");
  task.setAttribute("aria-label", translate("Start a chat"));
  send.setAttribute("aria-label", translate("Open as a new chat"));
  document.querySelector("nav").setAttribute("aria-label", translate("Open in AgentSky"));
  for (const button of document.querySelectorAll("[data-view]")) button.textContent = translate("Settings");
  hint.textContent = translate(failure ?? HINT);
}

function fail(message) {
  failure = message;
  hint.textContent = translate(message);
  hint.setAttribute("role", "alert");
  hint.classList.add("is-alert");
}

function clearFailure() {
  failure = null;
  hint.textContent = translate(HINT);
  hint.removeAttribute("role");
  hint.classList.remove("is-alert");
}

async function submit() {
  const text = task.value.trim();
  if (!text) return;
  try {
    await bridge.submit(text);
    task.value = "";
    send.disabled = true;
    clearFailure();
  } catch {
    fail(t("Could not open AgentSky. Try again."));
  }
}

task.addEventListener("input", () => {
  send.disabled = task.value.trim().length === 0;
});
task.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  void submit();
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void submit();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") void bridge.dismiss();
});
window.addEventListener("focus", () => task.focus());
installTooltips();
for (const button of document.querySelectorAll("[data-view]")) {
  button.addEventListener("click", () => {
    bridge.open(button.dataset.view).then(clearFailure, () => fail(t("Could not open this page. Try again.")));
  });
}
bridge.onAccent(applyAccent);

if (LANGUAGE !== "en") language(LANGUAGE);
bridge.onLanguage?.(language);
