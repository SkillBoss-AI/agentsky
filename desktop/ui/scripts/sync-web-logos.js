"use strict";

// Copies the web's logos into the app and writes src/web-logos.mjs,
// so every mark the Mac app draws (AgentSky's, each agent's, the connector
// cluster) is the file the web serves today rather than a copy kept by hand.
//
// Sources, all in ts/apps/agent-use:
//   public/agentsky-mark.png                 the canonical AgentSky mark (brand-logos.tsx)
//   public/plugin-icons/wechat.svg           WeChat's mark, as the web's plugin shelf draws it
//   public/plugin-icons/<id>.svg             each Mac plugin's own mark (pluginIcon)
//   src/lib/provider-icons.ts                each agent type's mark and whether it inverts on dark
//   src/components/connectors/app-logo.tsx   the connector marks the composer's cluster shows
//   src/lib/chat-apps.ts                     every chat app in the web's order, with its blurb, how it
//                                            connects, what adding another says, and the display name
//                                            of every chat platform
//   src/lib/chat-app-connect-copy.json       what a chat app's connect button says (connectLabel)
//
//   node scripts/sync-web-logos.js          copy and write
//   node scripts/sync-web-logos.js --check  exit 1 if anything is out of date

const fs = require("node:fs");
const path = require("node:path");

const ui = path.join(__dirname, "..");
const web = path.join(ui, "..", "..", "ts", "apps", "agent-use");
const PUBLIC = path.join(web, "public");
const ICONS = path.join(web, "src", "lib", "provider-icons.ts");
const CONNECTORS = path.join(web, "src", "components", "connectors", "app-logo.tsx");
const CHAT_APPS = path.join(web, "src", "lib", "chat-apps.ts");
const CONNECT_COPY = path.join(web, "src", "lib", "chat-app-connect-copy.json");
const ASSETS = path.join(ui, "src", "assets", "web");
const MODULE = path.join(ui, "src", "web-logos.mjs");
const MARK = "/agentsky-mark.png";
const WECHAT = "/plugin-icons/wechat.svg";

/** `const NAME ... = { key: "value", ... };` as a Map. */
function objectLiteral(source, name) {
  const body = source.match(new RegExp(`const ${name}\\b[^=]*=\\s*\\{([\\s\\S]*?)\\n\\};`))?.[1];
  if (!body) throw new Error(`${name} not found in provider-icons.ts`);
  const out = new Map();
  for (const match of body.replace(/\/\/.*$/gm, "").matchAll(/(?:"([^"]+)"|([\w-]+))\s*:\s*"([^"]+)"/g)) out.set(match[1] ?? match[2], match[3]);
  return out;
}

function stringSet(source, name) {
  const body = source.match(new RegExp(`const ${name}\\b[^=]*=\\s*new Set\\(\\[([\\s\\S]*?)\\]\\)`))?.[1];
  if (!body) throw new Error(`${name} not found in provider-icons.ts`);
  return new Set([...body.matchAll(/"([^"]+)"/g)].map((match) => match[1]));
}

/** `{ key: "value", ... }` as an object. */
function stringFields(body) {
  return Object.fromEntries([...body.matchAll(/([\w]+):\s*"([^"]*)"/g)].map((match) => [match[1], match[2]]));
}

/**
 * MESSAGING_APPS from chat-apps.ts, expanded from the constants it spreads, so
 * the Mac lists the same apps in the same order; and every name chatAppName answers.
 */
function readChatApps(source) {
  const apps = new Map();
  for (const match of source.matchAll(/export const (\w+)\s*:\s*(?:readonly )?ChatApp(\[\])?\s*=\s*([\s\S]*?);\n/g)) {
    const objects = [...match[3].matchAll(/\{([^{}]*)\}/g)].map((object) => stringFields(object[1]));
    apps.set(match[1], match[2] ? objects : objects[0]);
  }
  const list = source.match(/export const MESSAGING_APPS\b[^=]*=\s*\[([^\]]*)\]/)?.[1];
  if (!list) throw new Error("MESSAGING_APPS not found in chat-apps.ts");
  const chatApps = list.split(",").map((part) => part.trim()).filter(Boolean).flatMap((part) => {
    const name = part.replace(/^\.\.\./, "");
    if (!apps.has(name)) throw new Error(`MESSAGING_APPS names ${name}, which chat-apps.ts does not define`);
    return part.startsWith("...") ? apps.get(name) : [apps.get(name)];
  }).map(({ id, name, logo, blurb, connect, another }) => {
    if (!id || !name || !logo || !blurb || !connect) throw new Error(`chat app ${id ?? "?"} lacks id, name, logo, blurb or connect`);
    return { id, name, src: logo, blurb, connect, ...(another ? { another } : {}) };
  });
  if (chatApps.length === 0) throw new Error("no chat apps found in chat-apps.ts");
  const others = source.match(/const OTHER_NAMES\b[^=]*=\s*\{([^}]*)\}/)?.[1];
  if (!others) throw new Error("OTHER_NAMES not found in chat-apps.ts");
  const chatAppNames = { ...stringFields(others), ...Object.fromEntries(chatApps.map((app) => [app.id, app.name])) };
  return { chatApps, chatAppNames };
}

/** The web's answer for every agent type it has a mark for, plus the connectors and AgentSky's mark. */
function read() {
  const icons = fs.readFileSync(ICONS, "utf8");
  const logos = objectLiteral(icons, "LOGOS");
  const harnesses = objectLiteral(icons, "ACP_HARNESS_LOGOS");
  const selfColored = stringSet(icons, "ACP_SELF_COLORED_LOGO_KEYS");
  const darkInvert = stringSet(icons, "DARK_INVERT_LOGO_KEYS");
  const aliases = new Map([...icons.matchAll(/normalized === "([\w-]+)"\) return "([\w-]+)"/g)].map((match) => [match[1], match[2]]));

  const agents = {};
  for (const [agentType, key] of aliases) {
    if (logos.has(key)) agents[agentType] = { src: logos.get(key), invert: darkInvert.has(key) };
  }
  for (const [agentType, src] of harnesses) agents[agentType] = { src, invert: !selfColored.has(agentType) };

  const connectorSource = fs.readFileSync(CONNECTORS, "utf8");
  const connectors = [...connectorSource.matchAll(/^\s*([\w-]+):\s*\{\s*name:\s*"([^"]+)",\s*src:\s*"([^"]+)"(,\s*invertInDark:\s*true)?/gm)]
    .slice(0, 3)
    .map((match) => ({ name: match[2], src: match[3], invert: Boolean(match[4]) }));
  if (connectors.length !== 3) throw new Error("BUNDLED_CONNECTOR_MARKS not found in app-logo.tsx");

  const { chatApps, chatAppNames } = readChatApps(fs.readFileSync(CHAT_APPS, "utf8"));
  const connectCopy = JSON.parse(fs.readFileSync(CONNECT_COPY, "utf8"));
  return { agents, connectors, chatApps, chatAppNames, connectCopy };
}

const local = (src) => `/assets/web/${path.basename(src)}`;

function render({ agents, connectors, chatApps, chatAppNames, connectCopy }) {
  const sorted = Object.fromEntries(Object.entries(agents).sort(([a], [b]) => a.localeCompare(b)).map(([type, logo]) => [type, { src: local(logo.src), invert: logo.invert }]));
  return `// Generated by scripts/sync-web-logos.js from ts/apps/agent-use (provider-icons.ts,
// connectors/app-logo.tsx, chat-apps.ts, chat-app-connect-copy.json, public/agentsky-mark.png,
// public/plugin-icons/wechat.svg). Do not edit; run \`npm run sync:web\`.

/** AgentSky's own mark, the one the web's header draws. */
export const AGENTSKY_MARK = ${JSON.stringify(local(MARK))};

/** WeChat's mark, the one the web's plugin shelf draws for the WeChat plugin. */
export const WECHAT_LOGO = ${JSON.stringify(local(WECHAT))};

/** Each agent type's mark; \`invert\` marks a dark glyph the web inverts on a dark surface. */
export const AGENT_LOGOS = ${JSON.stringify(sorted, null, 2)};

/** The three connector marks the composer's Connectors button clusters. */
export const CONNECTOR_MARKS = ${JSON.stringify(connectors.map((app) => ({ ...app, src: local(app.src) })), null, 2)};

/**
 * Every chat app a person can talk to their agents from, in the web's order
 * (MESSAGING_APPS): its one-line blurb, how it connects (\`in_place\` shows a
 * code and QR here; \`slack\`, \`pairing\` and \`agent_page\` open its own setup),
 * and \`another\`, what the button that adds one more says (none: it holds one).
 */
export const CHAT_APPS = ${JSON.stringify(chatApps.map((app) => ({ ...app, src: local(app.src) })), null, 2)};

/** The display name of each chat platform the web names (chatAppName). */
export const CHAT_APP_NAMES = ${JSON.stringify(Object.fromEntries(Object.entries(chatAppNames).sort(([a], [b]) => a.localeCompare(b))), null, 2)};

/** What a chat app's connect button says, the web's connectLabel words. */
export const CONNECT_COPY = ${JSON.stringify(connectCopy, null, 2)};
`;
}

/** Every web file the app needs, as [web path, app path]. */
function files({ agents, connectors, chatApps }) {
  const sources = new Set([MARK, WECHAT, ...["browser", "meetings", "computer-use", "computer-history", "apps", "crm", "email"].map((id) => `/plugin-icons/${id}.svg`), ...Object.values(agents).map((logo) => logo.src), ...connectors.map((app) => app.src), ...chatApps.map((app) => app.src)]);
  return [...sources].map((src) => [path.join(PUBLIC, src), path.join(ASSETS, path.basename(src))]);
}

function stale() {
  const found = read();
  const problems = [];
  const wanted = files(found);
  for (const [from, to] of wanted) {
    if (!fs.existsSync(from)) throw new Error(`the web names ${path.relative(PUBLIC, from)} but public/ has no such file`);
    if (!fs.existsSync(to) || !fs.readFileSync(from).equals(fs.readFileSync(to))) problems.push(path.relative(ui, to));
  }
  const kept = new Set(wanted.map(([, to]) => path.basename(to)));
  const extra = fs.existsSync(ASSETS) ? fs.readdirSync(ASSETS).filter((name) => !kept.has(name)) : [];
  const module = render(found);
  if (!fs.existsSync(MODULE) || fs.readFileSync(MODULE, "utf8") !== module) problems.push(path.relative(ui, MODULE));
  return { found, wanted, extra, module, problems: [...problems, ...extra.map((name) => `assets/web/${name} (no longer on the web)`)] };
}

function main() {
  if (!fs.existsSync(ICONS)) {
    console.log("sync-web-logos: no web app beside this checkout; keeping the committed logos.");
    return;
  }
  const { wanted, extra, module, problems } = stale();
  if (process.argv.includes("--check")) {
    if (problems.length) {
      console.error(`Logos are out of date with the web (${problems.join(", ")}). Run: npm run sync:web`);
      process.exit(1);
    }
    return;
  }
  fs.mkdirSync(ASSETS, { recursive: true });
  for (const [from, to] of wanted) fs.copyFileSync(from, to);
  for (const name of extra) fs.rmSync(path.join(ASSETS, name));
  fs.writeFileSync(MODULE, module);
  console.log(`sync-web-logos: ${problems.length ? `updated ${problems.length}` : "up to date"} (${wanted.length} files)`);
}

if (require.main === module) main();

module.exports = { stale, ICONS };
