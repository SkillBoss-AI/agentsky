// Opens the built Mac interface in a browser with a stand-in for the Electron preload, so a change can be looked
// at, in light and dark, before it ships. The stand-in answers every bridge call from a scenario's fixtures
// (`preview-scenarios.mjs`, the same ones the render tests use); the renderer is the real `dist` bundle.
//
//   npm run preview --workspace ui                 build dist in dev mode, serve on 127.0.0.1:27614, open the scenarios
//   npm run preview --workspace ui -- --no-build   serve the dist already built
//   npm run preview --workspace ui -- --no-open    do not open the browser
//
// http://127.0.0.1:27614/scenarios lists every scenario; http://127.0.0.1:27614/?scenario=<name> shows one. Light
// and dark follow the browser's own scheme (the renderer reads prefers-color-scheme), so switch the browser or the
// system appearance for the other one. Bridge calls are recorded on `window.__calls`. `&latency=<ms>` makes every
// bridge call take that long, as a platform round trip does, to see what a page shows while it waits; `&fast=a.b,c.d`
// leaves those calls instant, as the shell answers its kept GETs and its own state.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { ANSWERS, SCENARIOS, SENDS, scenarioAnswers, scenarioOverride, scenarioStorage } from "./preview-scenarios.mjs";

const ui = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const desktop = resolve(ui, "..");
const dist = join(ui, "dist");
const port = Number(process.env.MAC_UI_PORT || 27614);
const origin = `http://127.0.0.1:${port}`;
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };

if (!process.argv.includes("--no-build")) {
  const built = spawnSync(process.execPath, [join(ui, "scripts", "build.js"), "--dev"], { stdio: "inherit" });
  if (built.status !== 0) process.exit(built.status ?? 1);
}

/** The groups and methods the real preload exposes, read from its source so the stand-in cannot drift from it. */
function preloadShape() {
  const source = readFileSync(join(desktop, "src", "preload.js"), "utf8");
  let api = {};
  const electron = { contextBridge: { exposeInMainWorld: (_name, exposed) => (api = exposed) }, ipcRenderer: {}, webUtils: {} };
  runInNewContext(source, { require: () => electron, process: { argv: [], platform: "darwin", env: {} }, console });
  const shape = {};
  for (const [name, value] of Object.entries(api)) if (value && typeof value === "object") shape[name] = Object.keys(value);
  return shape;
}

const inject = (scenario, latency = 0, fast = []) => `<script>(() => {
  const latency = ${Number.isFinite(latency) && latency > 0 ? Math.min(latency, 10000) : 0};
  const fast = new Set(${JSON.stringify(fast)});
  const answers = ${JSON.stringify(scenarioAnswers(scenario))};
  const overrides = ${JSON.stringify(Object.fromEntries([...Object.keys(ANSWERS), ...SENDS, ...Object.keys(scenario.errors ?? {})].map((method) => [method, scenarioOverride(scenario, method)]).filter(([, override]) => override)))};
  const shape = ${JSON.stringify(preloadShape())};
  const scenario = ${JSON.stringify(scenario)};
  const storage = ${JSON.stringify(scenarioStorage(scenario))};
  const listeners = new Map();
  const calls = []; window.__calls = calls;
  const api = { bootstrap: () => null, on: (channel, listener) => { const set = listeners.get(channel) ?? new Set(); set.add(listener); listeners.set(channel, set); return () => set.delete(listener); } };
  for (const [name, methods] of Object.entries(shape)) {
    api[name] = Object.fromEntries(methods.map((method) => [method, async (payload) => {
      const key = name + "." + method; calls.push({ method: key, payload, at: performance.now() });
      if (latency && !fast.has(key)) await new Promise((resolve) => setTimeout(resolve, latency));
      const override = overrides[key];
      if (override && override.hang) await new Promise(() => {});
      if (override && override.error) return { ok: false, error: override.error };
      if (override && override.failOnce && !override.failed) { override.failed = true; return { ok: false, error: override.failOnce }; }
      return { ok: true, value: answers[key + ":" + (payload && payload.view) + ":" + (payload && payload.source)] ?? answers[key + ":" + (payload && payload.view)] ?? answers[key + ":" + (payload && payload.agent)] ?? answers[key] ?? null };
    }]));
  }
  // The shell draws a page, video or sound in a native view over the panel's stage; here an iframe at the same bounds
  // stands in for it, so the preview finishes as it does in the app instead of resting on the stage's spinner.
  if (api.artifacts?.place) {
    const answer = api.artifacts.place;
    const frames = new Map();
    api.artifacts.place = async (payload) => {
      const result = await answer(payload);
      const { url = null, bounds = null } = payload ?? {};
      for (const [key, frame] of frames) if (key !== url || !bounds) frame.style.display = "none";
      if (url && bounds && url.startsWith("agentsky-artifact://")) {
        let frame = frames.get(url);
        if (!frame) {
          frame = Object.assign(document.createElement("iframe"), { src: "/__native-view?url=" + encodeURIComponent(url), title: url });
          // Above the page, as a native view is; the stage hands its bounds back (null) whenever something covers it.
          frame.style.cssText = "position:fixed;border:0;z-index:2147483000;background:#000";
          document.body.append(frame);
          frames.set(url, frame);
        }
        Object.assign(frame.style, { display: "block", left: bounds.x + "px", top: bounds.y + "px", width: bounds.width + "px", height: bounds.height + "px" });
      }
      return result;
    };
  }
  window.__bridgeEmit = (channel, payload) => listeners.get(channel)?.forEach((listener) => listener(payload));
  window.agentsky = api;
  // The Quick Ask window's own preload (preload-quick-ask.js), recorded the same way.
  window.agentskyQuickAsk = {
    submit: async (text) => { calls.push({ method: "quickAsk.submit", payload: text }); },
    open: async (view) => { calls.push({ method: "quickAsk.open", payload: view }); },
    dismiss: async () => { calls.push({ method: "quickAsk.dismiss" }); },
    onLanguage: () => () => {}, onAccent: () => {},
  };
  localStorage.clear();
  sessionStorage.clear();
  if (scenario.selected) sessionStorage.setItem("agentsky:selected-chat", scenario.selected);
  for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
  for (const [key, value] of Object.entries(scenario.session ?? {})) sessionStorage.setItem(key, value);
  if (scenario.notice) window.addEventListener("load", () => setTimeout(() => window.__bridgeEmit("notice:pop", scenario.notice), 1500));
  // emit: bridge events the shell would send once the window has loaded, each \`after\` ms after load.
  for (const { channel, payload, after = 1200 } of scenario.emit ?? []) window.addEventListener("load", () => setTimeout(() => window.__bridgeEmit(channel, payload), after));
  // attach: files a person picks with Add, as the composer's own file input receives them, \`attachAfter\` ms after load.
  if (scenario.attach) window.addEventListener("load", () => setTimeout(() => {
    const input = document.querySelector(".composer input[type=file]");
    if (!input) return;
    const transfer = new DataTransfer();
    for (const { name, type, text } of scenario.attach) transfer.items.add(new File([text ?? ""], name, { type }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, scenario.attachAfter ?? 2200));
  // click: the controls a person presses once the page has drawn, in order: "css:<selector>", "type:<words>" to type
  // into the composer, or a pattern a visible button's label (its text or aria-label) matches.
  if (scenario.click) window.addEventListener("load", () => {
    const steps = [...scenario.click];
    const typeInto = (words) => {
      const box = document.querySelector(".composer textarea");
      if (!box) return null;
      box.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(box, words);
      box.dispatchEvent(new Event("input", { bubbles: true }));
      return { click() {} };
    };
    const until = Date.now() + 10000;
    const find = (step) => step.startsWith("type:") ? typeInto(step.slice(5)) : step.startsWith("css:") ? document.querySelector(step.slice(4))
      : [...document.querySelectorAll("button, [role=button], [role=menuitem], [role=tab], a")].find((node) => node.getClientRects().length > 0 && new RegExp(step).test((node.getAttribute("aria-label") ?? "") + " " + node.innerText));
    const tick = () => {
      if (!steps.length) return;
      const node = find(steps[0]);
      // A <select> opens the app's own menu on a press, as the pointer gives it, not on a click.
      if (node) { if (node.tagName === "SELECT") node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })); else node.click(); steps.shift(); setTimeout(tick, 500); }
      else if (Date.now() < until) setTimeout(tick, 150);
    };
    setTimeout(tick, scenario.clickAfter ?? 900);
  });
  if (scenario.open) window.addEventListener("load", () => {
    const until = Date.now() + 8000;
    const tick = () => {
      const row = [...document.querySelectorAll("button")].find((button) => scenario.open === "local" ? /Local preview chat/.test(button.innerText) : /Summarise every customer call/.test(button.innerText));
      if (row) row.click();
      else if (Date.now() < until) setTimeout(tick, 150);
    };
    setTimeout(tick, 300);
  });
})();</script>`;

/** What the shell's native view shows for an artifact URL: a still video player for a video, else the page's name. */
const nativeView = (address) => {
  const video = /video|\.(mp4|mov|webm)\b/i.test(address);
  const name = decodeURIComponent(address.replace(/^agentsky-artifact:\/\//, "").split("/")[0] ?? "");
  return `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;font:13px -apple-system,system-ui,sans-serif}
body{display:grid;place-items:center;background:${video ? "#000" : "#fff"};color:${video ? "#fff" : "#1d1d1f"}}
.frame{width:100%;aspect-ratio:16/9;max-height:100%;background:linear-gradient(135deg,#1c2a44,#3a1c44);display:grid;place-items:center;position:relative}
.play{width:56px;height:56px;border-radius:50%;background:rgba(255,255,255,.9)}.play:after{content:"";display:block;margin:17px 0 0 22px;border:11px solid transparent;border-left:17px solid #000}
.bar{position:absolute;left:12px;right:12px;bottom:10px;display:flex;gap:10px;align-items:center}.track{flex:1;height:3px;background:rgba(255,255,255,.35)}</style>
${video ? `<div class="frame"><div class="play"></div><div class="bar"><span>0:00</span><span class="track"></span><span>0:52</span></div></div>` : `<p>${name}</p>`}`;
};

const index = () => `<!doctype html><meta charset="utf-8"><title>Mac interface scenarios</title>
<style>body{font:15px/1.5 -apple-system,system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1rem;color:#1d1d1f;background:#fff}@media(prefers-color-scheme:dark){body{color:#f5f5f7;background:#1d1d1f}a{color:#8ab4f8}}li{margin:.4rem 0}code{font-size:.9em}</style>
<h1>Mac interface, without the app</h1>
<p>The real renderer bundle with a preload stand-in. Light and dark follow this browser's scheme.</p>
<ul>${Object.entries(SCENARIOS).map(([name, scenario]) => `<li><a href="/?scenario=${name}">${scenario.title}</a> <code>?scenario=${name}</code></li>`).join("")}</ul>`;

createServer((req, res) => {
  const url = new URL(req.url, "http://ui");
  const path = normalize(url.pathname);
  if (path === "/scenarios") { res.writeHead(200, { "content-type": "text/html" }); res.end(index()); return; }
  if (path === "/__native-view") { res.writeHead(200, { "content-type": "text/html" }); res.end(nativeView(url.searchParams.get("url") ?? "")); return; }
  const file = join(dist, path === "/" ? "index.html" : path);
  if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  if (file.endsWith("index.html")) {
    const scenario = SCENARIOS[url.searchParams.get("scenario") ?? "fresh-local"] ?? SCENARIOS["fresh-local"];
    // `page` serves another window's page (quick-ask.html) with the same stand-in.
    const html = readFileSync(join(dist, scenario.page ?? "index.html"), "utf8").replace('<script type="module"', `${inject(scenario, Number(url.searchParams.get("latency")), (url.searchParams.get("fast") ?? "").split(",").filter((method) => /^\w+\.\w+$/.test(method)))}\n    <script type="module"`);
    res.writeHead(200, { "content-type": "text/html" });
    res.end(html);
    return;
  }
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => {
  console.log(`[preview] ${origin}/scenarios  (${Object.keys(SCENARIOS).join(", ")})`);
  if (!process.argv.includes("--no-open") && process.platform === "darwin") spawn("open", [`${origin}/scenarios`], { stdio: "ignore", detached: true }).unref();
});
