"use strict";
// C04 of the release test set: a plugin view on the Mac is drawn in the host's font and tokens. The view frame's font
// regressed once with no test (the Mac's root element computes to Times; the font is set on body) and views fell back
// to a serif.
//
// This draws the real PluginViewFrame in the Mac's own engine (Electron, as the app ships it) on a page that loads the
// stylesheets index.html loads, then reads the computed style of the view's body inside its sandboxed frame through
// the DevTools protocol (the frame runs no script, so nothing can be evaluated in it) and compares it with the host's
// body font and its ink, canvas and line tokens, in light and in dark.
//
//   node --test desktop/ui/test/plugin-view-font.electron.js
//
// Not in the default `npm test` glob: it starts Electron, which needs a display (on Linux, run it under xvfb-run).
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const UI = path.join(__dirname, "..");
const SRC = path.join(UI, "src");
const DESKTOP = path.join(UI, "..");

const VIEW = {
  kind: "view", id: "summary", title: "Summary", plugin_id: "bundle:review", revision_id: "one", origin: "third_party", read_only: true,
  resources: ["session.name"], values: { "session.name": "Release" },
  content: [{ tag: "h2", resource: "session.name" }, { tag: "table", children: [{ tag: "tr", children: [{ tag: "td", text: "Owner" }] }] }],
};

const ENTRY = `import { html, render } from "htm/preact/standalone";
import { PluginViewFrame } from "./plugin-view-frame.mjs";
render(html\`<\${PluginViewFrame} view=\${${JSON.stringify(VIEW)}} />\`, document.getElementById("root"));`;

// The Electron main process. It loads the host page from the test's directory, next to the bundle and a copy of the
// Mac's stylesheets (Electron itself may not read a checkout under ~/Documents), opens one hidden window per appearance
// and reads the view frame's body through CDP. Its profile lives in the same directory.
const MAIN = String.raw`const { app, BrowserWindow, nativeTheme } = require("electron");
const path = require("node:path");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const HOST = "(() => { const body = getComputedStyle(document.body); const probe = getComputedStyle(document.getElementById('probe'));"
  + " return { font: body.fontFamily, rootFont: getComputedStyle(document.documentElement).fontFamily, ink: probe.color, canvas: probe.backgroundColor, line: probe.borderTopColor, srcdoc: document.querySelector('iframe')?.getAttribute('srcdoc') ?? null }; })()";
function find(node, test) {
  if (test(node)) return node;
  for (const child of [...(node.children ?? []), ...(node.contentDocument ? [node.contentDocument] : [])]) { const hit = find(child, test); if (hit) return hit; }
  return null;
}
app.setPath("userData", path.join(__dirname, "profile"));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const out = {};
  try {
    // One window, loaded once per appearance (a second window right after the first is destroyed fails to load). The
    // view's sandboxed frame is its own DevTools target: auto-attach hands over its session.
    const win = new BrowserWindow({ show: false, width: 900, height: 700 });
    const cdp = win.webContents.debugger;
    cdp.attach("1.3");
    let frameSession = null;
    cdp.on("message", (_event, method, params) => { if (method === "Target.attachedToTarget" && params.targetInfo.type === "iframe") frameSession = params.sessionId; });
    await cdp.sendCommand("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    for (const scheme of ["light", "dark"]) {
      nativeTheme.themeSource = scheme;
      frameSession = null;
      await win.loadFile(path.join(__dirname, "host.html"));
      let view = null;
      for (let tries = 0; tries < 100 && !view; tries++) {
        if (!frameSession) { await sleep(50); continue; }
        try {
          await cdp.sendCommand("DOM.enable", {}, frameSession);
          await cdp.sendCommand("CSS.enable", {}, frameSession);
          const { root } = await cdp.sendCommand("DOM.getDocument", { depth: -1 }, frameSession);
          const body = find(root, (node) => node.nodeName === "BODY");
          const cell = find(root, (node) => node.nodeName === "TD");
          if (body && cell) {
            const style = async (nodeId) => Object.fromEntries((await cdp.sendCommand("CSS.getComputedStyleForNode", { nodeId }, frameSession)).computedStyle.map((entry) => [entry.name, entry.value]));
            const b = await style(body.nodeId), c = await style(cell.nodeId);
            view = { font: b["font-family"], ink: b.color, canvas: b["background-color"], line: c["border-bottom-color"] };
          } else await sleep(50);
        } catch { await sleep(50); }
      }
      out[scheme] = { host: await win.webContents.executeJavaScript(HOST), view };
    }
    cdp.detach();
    win.destroy();
    process.stdout.write("RESULT " + JSON.stringify(out) + "\n");
  } catch (error) {
    process.stdout.write("ERROR " + String(error && error.stack || error).replace(/\n/g, " | ") + "\n");
  }
  app.exit(0);
});`;

function stylesheets() {
  const page = fs.readFileSync(path.join(SRC, "index.html"), "utf8");
  return [...page.matchAll(/<link rel="stylesheet" href="([^"]+\.css)" \/>/g)].map((match) => match[1]);
}

test("a plugin view in the Mac frame is drawn in the app's body font and its ink, canvas and line tokens, light and dark", { timeout: 120_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-view-font-"));
  try {
    const esbuild = require(require.resolve("esbuild", { paths: [DESKTOP] }));
    await esbuild.build({
      stdin: { contents: ENTRY, resolveDir: SRC, loader: "js" }, bundle: true, format: "iife", target: "chrome140", outfile: path.join(dir, "entry.js"), logLevel: "silent",
      nodePaths: [path.join(DESKTOP, "node_modules")],
      plugins: [{ name: "renderer-paths", setup(build) {
        build.onResolve({ filter: /^\/editors\// }, () => ({ path: "editors", namespace: "stub" }));
        build.onResolve({ filter: /^\// }, (args) => ({ path: path.join(SRC, args.path) }));
        build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export {};", loader: "js" }));
      } }],
    });
    fs.writeFileSync(path.join(dir, "host.html"), `<!doctype html><html><head><meta charset="utf-8">${stylesheets().map((href) => `<link rel="stylesheet" href="${href.replace(/^\//, "")}">`).join("")}</head>
<body><div id="root" style="height:400px"></div><span id="probe" style="color:var(--ast-ink);background-color:var(--ast-canvas);border:1px solid var(--ast-line)">.</span>
<script src="entry.js"></script></body></html>`);
    // The app serves its pages from its own root; from a file the absolute /styles/ references become relative.
    fs.cpSync(path.join(SRC, "styles"), path.join(dir, "styles"), { recursive: true });
    for (const name of fs.readdirSync(path.join(dir, "styles"))) {
      const file = path.join(dir, "styles", name);
      fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll('url("/styles/', 'url("./'));
    }
    fs.writeFileSync(path.join(dir, "main.js"), MAIN);
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "plugin-view-font", main: "main.js" }));
    const electron = require(require.resolve("electron", { paths: [DESKTOP] }));
    const output = await new Promise((resolve, reject) => {
      // node --test passes its own variables to children (NODE_TEST_CONTEXT); Electron's main process must not see them.
      const child = spawn(electron, [dir], { env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("NODE_") && !name.startsWith("ELECTRON_"))) });
      let text = "";
      child.stdout.on("data", (chunk) => { text += chunk; });
      child.stderr.on("data", () => {});
      child.on("error", reject);
      child.on("close", () => resolve(text));
    });
    const line = output.split("\n").find((entry) => entry.startsWith("RESULT ") || entry.startsWith("ERROR "));
    assert.ok(line, `Electron printed no result:\n${output.slice(-2000)}`);
    assert.ok(line.startsWith("RESULT "), line);
    const result = JSON.parse(line.slice("RESULT ".length));
    for (const scheme of ["light", "dark"]) {
      const { host: page, view } = result[scheme];
      assert.ok(page.srcdoc, `${scheme}: the frame was not drawn`);
      assert.ok(view, `${scheme}: the view's document was never readable`);
      // The regression: the root element computes to the engine's default serif, which is not the app's font.
      assert.notEqual(page.font, page.rootFont, `${scheme}: the host's body font is the root's (${page.rootFont}); the stylesheets did not load`);
      assert.equal(view.font, page.font, `${scheme}: the view is drawn in ${view.font}, the app in ${page.font}`);
      assert.equal(view.ink, page.ink, `${scheme}: view ink`);
      assert.equal(view.canvas, page.canvas, `${scheme}: view canvas`);
      assert.equal(view.line, page.line, `${scheme}: view line`);
    }
    assert.notEqual(result.light.host.canvas, result.dark.host.canvas, "light and dark have different canvases, so both were really drawn");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
