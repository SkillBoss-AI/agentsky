"use strict";

// Generates src/styles/web-tokens.css from the web design system, so
// the Mac app and the web share one palette, one type scale, one geometry and
// one motion vocabulary instead of two hand-kept copies.
//
// Sources, in order (a later value wins):
//   ts/packages/uikit-components/src/font-tokens.css and tokens.css — the
//     palette, the comfortable density's geometry and type ladder, radii,
//     shadows, motion and layering of their top-level :root, @theme and .dark
//     blocks, and the default accent's ramp (:root[data-accent=X] /
//     .dark[data-accent=X], X = DEFAULT_ACCENT in accent.ts) on :root, and every
//     other accent's ramp on :root[data-accent=X] for Settings › General's
//     Accent color, whose list it also writes to src/web-accents.mjs;
//   ts/apps/agent-use/src/app/globals.css — the consumer app's own tokens
//     (reading measure, bubbles, composer card, panel tints) and its semantic
//     type classes (.type-*, .app-section-label), copied as rules.
// The app is packaged from desktop/ alone, so the output is a committed file;
// `--check` fails when it is stale.
//
//   node scripts/sync-web-tokens.js          write the file
//   node scripts/sync-web-tokens.js --check  exit 1 if it is out of date

const fs = require("node:fs");
const path = require("node:path");

const ui = path.join(__dirname, "..");
const uikit = path.join(ui, "..", "..", "ts", "packages", "uikit-components", "src");
const SOURCE = path.join(uikit, "tokens.css");
const FONTS = path.join(uikit, "font-tokens.css");
const ACCENTS = path.join(uikit, "accent.ts");
const CONSUMER = path.join(ui, "..", "..", "ts", "apps", "agent-use", "src", "app", "globals.css");
const OUTPUT = path.join(ui, "src", "styles", "web-tokens.css");
const ACCENT_OUTPUT = path.join(ui, "src", "web-accents.mjs");

// The web tokens the app reads. Anything else in the web files is web-only:
// Tailwind's --color-* utility names (but the few the syntax colours read) and its text-xs.. aliases, marketing
// steps, charts, the sidebar aliases.
const KEPT = new RegExp(
  "^--(" +
    [
      "ast-", "app-", "font-ui$", "font-code$", "font-weight-",
      "pad-", "gap-", "h-control", "icon", "corner-", "fs-", "lh-", "space-", "row-",
      "text-(caption|meta|ui|cta|reading|trace|prose|subhead|title|display|metric|code)(--line-height|--letter-spacing)?$",
      "radius-(tiny|control|card|bubble|composer|menu|context|pill)$",
      "container-(reading|bubble)$",
      "shadow-", "glass-", "dur-", "ease-", "z-",
      "(primary|secondary|muted|accent|card|popover)(-foreground)?$",
      "(background|foreground|destructive|border|input|ring)$",
      "color-(border-subtle|surface-subtle|accent-muted|destructive-muted|diff-add|diff-del)$",
      "color-(foreground|chart-claude|chart-codex|chart-hermes)$",
      "bubble-", "composer-",
    ].join("|") +
    ")",
);

// The consumer app's type roles, copied as rules so a Mac label and a web
// label are one class.
const KEPT_RULES = /^\.(type-[\w-]+|app-section-label)$/;

/** Top-level rule blocks as [selector, body], comments removed. */
function blocks(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const found = [];
  let depth = 0;
  let start = 0;
  let selector = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "{") {
      if (depth === 0) {
        selector = text.slice(start, index).trim();
        start = index + 1;
      }
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        found.push([selector, text.slice(start, index)]);
        start = index + 1;
      }
    } else if (depth === 0 && char === ";") {
      start = index + 1;
    }
  }
  return found;
}

function declarations(body) {
  const out = new Map();
  for (const part of body.split(";")) {
    const match = part.match(/^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/);
    if (match) out.set(match[1], match[2].replace(/\s+/g, " "));
  }
  return out;
}

function collect(all, selectors) {
  const out = new Map();
  for (const [selector, body] of all) {
    if (!selector.split(",").some((part) => selectors.includes(part.trim()))) continue;
    for (const [name, value] of declarations(body)) if (KEPT.test(name)) out.set(name, value);
  }
  return out;
}

/** Drops values that lean on a variable the output does not define. */
function closed(set) {
  let changed = true;
  while (changed) {
    changed = false;
    for (const [name, value] of set) {
      const used = [...value.matchAll(/var\((--[\w-]+)/g)].map((match) => match[1]);
      if (used.some((ref) => !set.has(ref))) {
        set.delete(name);
        changed = true;
      }
    }
  }
  return set;
}

function rules(all) {
  return all
    .filter(([selector]) => KEPT_RULES.test(selector))
    .map(([selector, body]) => {
      const lines = body.split(";").map((part) => part.trim().replace(/\s+/g, " ")).filter(Boolean);
      return `${selector} {\n${lines.map((line) => `  ${line};`).join("\n")}\n}`;
    });
}

function accentList() {
  const body = fs.readFileSync(ACCENTS, "utf8").match(/export const ACCENTS = \[([\s\S]*?)\] as const;/)?.[1];
  if (!body) throw new Error("ACCENTS not found in accent.ts");
  return [...body.matchAll(/value: "([\w-]+)", label: "([^"]+)", pantoneName: "([^"]+)", year: (\d+), pantone: "(#[0-9a-fA-F]+)"/g)]
    .map(([, value, label, pantoneName, year, pantone]) => ({ value, label, pantoneName, year: Number(year), pantone }));
}

function renderAccents(accent) {
  return `// Generated by scripts/sync-web-tokens.js from ts/packages/uikit-components/src/accent.ts. Do not edit; run \`npm run sync:tokens\`.

/** The web's accent colors in its order, each with its Pantone swatch and year. */
export const ACCENTS = ${JSON.stringify(accentList(), null, 2)};

/** The accent for anyone who has not chosen one. */
export const DEFAULT_ACCENT = ${JSON.stringify(accent)};
`;
}

function render() {
  const consumer = fs.existsSync(CONSUMER) ? fs.readFileSync(CONSUMER, "utf8") : "";
  const css = fs.readFileSync(FONTS, "utf8") + fs.readFileSync(SOURCE, "utf8") + consumer;
  const accent = fs.readFileSync(ACCENTS, "utf8").match(/DEFAULT_ACCENT\b[^=]*=\s*"([\w-]+)"/)?.[1];
  if (!accent) throw new Error("DEFAULT_ACCENT not found in accent.ts");
  const all = blocks(css);
  const light = collect(all, ["@theme inline", ":root", `:root[data-accent="${accent}"]`]);
  const dark = new Map([...light, ...collect(all, [".dark", `.dark[data-accent="${accent}"]`])]);
  closed(light);
  closed(dark);
  const changedInDark = [...dark].filter(([name, value]) => light.get(name) !== value);
  const lines = (entries, indent) => entries.map(([name, value]) => `${indent}${name}: ${value};`).join("\n");
  const others = accentList().map((entry) => entry.value).filter((value) => value !== accent);
  const ramp = (selector) => [...collect(all, [selector])].filter(([name]) => light.has(name));
  const accentRules = others.map((value) => `:root[data-accent="${value}"] {\n${lines(ramp(`:root[data-accent="${value}"]`), "  ")}\n}`).join("\n\n");
  const darkAccentRules = others.map((value) => `  :root[data-accent="${value}"] {\n${lines(ramp(`.dark[data-accent="${value}"]`), "    ")}\n  }`).join("\n\n");
  return `/* Generated by scripts/sync-web-tokens.js from ts/packages/uikit-components/src/tokens.css,
   font-tokens.css and ts/apps/agent-use/src/app/globals.css, with the web's
   default accent (${accent}). Do not edit; run \`npm run sync:tokens\`. */
:root {
${lines([...light], "  ")}
}

@media (prefers-color-scheme: dark) {
  :root {
${lines(changedInDark, "    ")}
  }
}

${accentRules}

@media (prefers-color-scheme: dark) {
${darkAccentRules}
}

${rules(all).join("\n\n")}
`;
}

function main() {
  if (!fs.existsSync(SOURCE)) {
    console.log("sync-web-tokens: no web tokens beside this checkout; keeping the committed file.");
    return;
  }
  const next = render();
  const current = fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, "utf8") : "";
  const accent = fs.readFileSync(ACCENTS, "utf8").match(/DEFAULT_ACCENT\b[^=]*=\s*"([\w-]+)"/)[1];
  const nextAccents = renderAccents(accent);
  const currentAccents = fs.existsSync(ACCENT_OUTPUT) ? fs.readFileSync(ACCENT_OUTPUT, "utf8") : "";
  if (process.argv.includes("--check")) {
    if (next !== current || nextAccents !== currentAccents) {
      console.error("web-tokens.css is out of date with the web design system. Run: npm run sync:web");
      process.exit(1);
    }
    return;
  }
  if (next !== current) fs.writeFileSync(OUTPUT, next);
  if (nextAccents !== currentAccents) fs.writeFileSync(ACCENT_OUTPUT, nextAccents);
  console.log(`sync-web-tokens: ${next === current ? "up to date" : "wrote"} ${path.relative(ui, OUTPUT)}`);
}

if (require.main === module) main();

module.exports = { render, SOURCE, CONSUMER, OUTPUT };
