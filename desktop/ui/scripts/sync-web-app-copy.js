"use strict";

// Writes src/web-app-copy.mjs from the web's own copy, so the Mac app's Settings,
// sidebar, composer menu, account menu, Connectors and plan meters say exactly
// what agentsky.dev says, and a change on the web reaches the Mac by itself.
//
// Sources:
//   ts/apps/agent-use/src/lib/app-copy.ts                    shared words and the two
//                                                            plan-meter helpers, evaluated
//                                                            with Node's own type stripping
//   ts/packages/uikit-components/src/workspace-navigation.ts the rail's places, the workspace
//                                                            Settings sections with their glyphs,
//                                                            the Library's sections and the Files Types
//   ts/apps/agent-use/src/lib/plugins/mac-plugins.json       each plugin connector's name
//
//   node scripts/sync-web-app-copy.js          write the file
//   node scripts/sync-web-app-copy.js --check  exit 1 if it is out of date

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ui = path.join(__dirname, "..");
const ts = path.join(ui, "..", "..", "ts");
const SOURCE = path.join(ts, "apps", "agent-use", "src", "lib", "app-copy.ts");
const NAVIGATION = path.join(ts, "packages", "uikit-components", "src", "workspace-navigation.ts");
const PLUGINS = path.join(ts, "apps", "agent-use", "src", "lib", "plugins", "mac-plugins.json");
const OUTPUT = path.join(ui, "src", "web-app-copy.mjs");

/** A TypeScript module with no imports, types stripped and imported from a scratch file. */
async function evaluate(file) {
  const { stripTypeScriptTypes } = require("node:module");
  if (typeof stripTypeScriptTypes !== "function") throw new Error("this Node cannot strip TypeScript types; use Node 22.13 or later");
  const source = fs.readFileSync(file, "utf8");
  if (/^import /m.test(source)) throw new Error(`${path.basename(file)} gained an import; the Mac copy evaluates it on its own`);
  const warn = process.emitWarning;
  process.emitWarning = (warning, ...rest) => (String(warning).includes("stripTypeScriptTypes") ? undefined : warn.call(process, warning, ...rest));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "web-app-copy-"));
  try {
    const out = path.join(dir, "module.mjs");
    fs.writeFileSync(out, stripTypeScriptTypes(source));
    return await import(pathToFileURL(out).href);
  } finally {
    process.emitWarning = warn;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Data as a module literal; an `icon` names the Mac's own "lucide-<name>" glyph, which sync-web-icons picks up. */
function literal(value) {
  return JSON.stringify(value, (key, entry) => (key === "icon" && typeof entry === "string" ? `lucide-${entry}` : entry), 2);
}

/** A function's source with the blanks type stripping leaves where its annotations were. */
function tidy(source) {
  return source.replace(/[ \t]+(?=[,)])/g, "").replace(/\)[ \t]+\{/g, ") {").replace(/[ \t]{2,}=/g, " =");
}

/** The workspace Settings groups as the web lists them: key, label, description, and the row a child opens under. */
async function settingsSections() {
  const { settingsNavigation } = await evaluate(NAVIGATION);
  const resolver = { consumer: (route) => route, console: (route) => route, docs: (route) => route };
  return settingsNavigation(resolver).map((group) => ({
    label: group.label,
    items: group.items.map(({ key, label, description, parent, tabLabel, icon }) => ({ key, label, description, ...(parent ? { parent } : {}), ...(tabLabel ? { tabLabel } : {}), ...(icon ? { icon } : {}) })),
  }));
}

/** The rail's places as the web's rail lists them, in order: key, label and glyph. Role-gated rows stay on the web. */
async function railPlaces() {
  const { primaryNavigation } = await evaluate(NAVIGATION);
  const resolver = { consumer: (route) => route, console: (route) => route, docs: (route) => route };
  return primaryNavigation(resolver).filter((item) => !item.developerOnly).map(({ key, label, icon }) => ({ key, label, icon }));
}

/** Each connector a plugin needs, by app slug, under the name the plugin's manifest gives it. */
function pluginConnectorNames() {
  const names = {};
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== "object") return;
    if (node.kind === "connector" && typeof node.app === "string" && typeof node.note === "string") names[node.app] = node.note;
    Object.values(node).forEach(visit);
  };
  visit(JSON.parse(fs.readFileSync(PLUGINS, "utf8")));
  return Object.fromEntries(Object.entries(names).sort(([a], [b]) => a.localeCompare(b)));
}

async function render() {
  const copy = await evaluate(SOURCE);
  const blocks = Object.entries(copy).map(([name, value]) => (typeof value === "function"
    ? `export ${tidy(value.toString())}`
    : `export const ${name} = ${literal(value)};`));
  return `// Generated by scripts/sync-web-app-copy.js from ts/apps/agent-use/src/lib/app-copy.ts,
// ts/packages/uikit-components/src/workspace-navigation.ts and the plugin manifests.
// Do not edit; change the web's copy and run \`npm run sync:web\`.

${blocks.join("\n\n")}

/** The rail's places, in the web's order, with the glyph each draws. */
export const RAIL_PLACES = ${literal(await railPlaces())};

/** The workspace Settings sections, grouped as the web's Settings lists them. */
export const SETTINGS_SECTIONS = ${literal(await settingsSections())};

/** The Library's stable keys, labels and routes, in the web's navigation order. */
export const LIBRARY_SECTIONS = ${literal((await evaluate(NAVIGATION)).librarySections(true))};

/** Display labels indexed by the existing section key. */
export const LIBRARY_LABELS = Object.fromEntries(LIBRARY_SECTIONS.map(({ key, label }) => [key, label]));

/** The Files list's Type values, in column order. \`all\` is the whole list. */
export const FILE_TYPE_KEYS = ${literal((await evaluate(NAVIGATION)).FILE_TYPE_KEYS)};

/** Each plugin connector option's note, by app slug, from the plugin manifests: for a calendar, its name. */
export const PLUGIN_CONNECTOR_NOTES = ${literal(pluginConnectorNames())};
`;
}

async function main() {
  if (!fs.existsSync(SOURCE)) {
    console.log("sync-web-app-copy: no web app beside this checkout; keeping the committed copy.");
    return;
  }
  const next = await render();
  const current = fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, "utf8") : "";
  if (process.argv.includes("--check")) {
    if (next !== current) {
      console.error("web-app-copy.mjs is out of date with the web's copy. Run: npm run sync:web");
      process.exit(1);
    }
    return;
  }
  if (next !== current) fs.writeFileSync(OUTPUT, next);
  console.log(`sync-web-app-copy: ${next === current ? "up to date" : "wrote"} ${path.relative(ui, OUTPUT)}`);
}

if (require.main === module) main().catch((cause) => { console.error(cause.message); process.exit(1); });

module.exports = { render, SOURCE, OUTPUT };
