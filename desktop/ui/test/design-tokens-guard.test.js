"use strict";
// Feature stylesheets draw with the design tokens only (docs/prds/design-system.md, "Shape and depth").
// A corner radius, a font size, a stacking layer or a colour written as a literal is how a screen
// drifts into its own look; the token files are the one place those values live. This scans every
// hand-written stylesheet except the token files and fails on a new literal. A justified exception
// goes in ALLOWED with its reason, never as a silent literal.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const styles = path.join(__dirname, "..", "src", "styles");
// The token files: generated from the web (web-tokens.css) and the app's own aliases (tokens.css).
const TOKEN_FILES = new Set(["web-tokens.css", "tokens.css"]);

// file -> literal -> reason. Keep this short; prefer a token.
const ALLOWED = {
  "artifact-editor.css": {
    "border-radius: var(--radius-editor-tool)": "the document toolbar restored at the user's request (#4211)",
  },
  "shell.css": {
    "font-size: 0": "collapses a heading's text while its icon stays (narrow Files pane)",
  },
};

// The three corners (control, card, pill), tiny as the control corner at mark size, and the
// concentric composer. Every other radius name resolves onto these in the token files.
const RADII = new Set(["tiny", "control", "card", "pill", "composer"]);

// A shadow layer is a hairline or focus ring (no offset, no blur), the overlay lift, or the glass edge on chrome.
function topLevelParts(value) {
  let depth = 0;
  let layer = "";
  const layers = [];
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      layers.push(layer.trim());
      layer = "";
    } else layer += char;
  }
  layers.push(layer.trim());
  return layers;
}

function badShadow(value) {
  return topLevelParts(value).some((layer) => {
    if (layer === "none" || /^var\(--shadow-(overlay|focus|glass)\)$/.test(layer)) return false;
    return !/^(inset\s+)?0\s+0\s+0\s+[\d.]+px\s+\S/.test(layer);
  });
}

const CHECKS = [
  { name: "radius", re: /(?<![\w-])border(?:-[a-z]+)*-radius\s*:\s*([^;{}]+)/g, bad: (value) => /\d(?:px|rem|em|%)/.test(value.replace(/var\([^)]*\)/g, "")) },
  { name: "font size", re: /(?<![\w-])font-size\s*:\s*([^;{}]+)/g, bad: (value) => /^\d+(\.\d+)?(px|rem)?$/.test(value.trim()) },
  { name: "font size", re: /(?:^|[;{\s])font\s*:\s*([^;{}]+)/g, bad: (value) => /\b\d+(\.\d+)?(px|rem)\b/.test(value.replace(/var\([^)]*\)/g, "")) },
  { name: "z-index", re: /(?<![\w-])z-index\s*:\s*([^;{}]+)/g, bad: (value) => /^-?\d+$/.test(value.trim()) },
  { name: "hex colour", re: /(#[0-9a-fA-F]{3,8})\b/g, bad: () => true },
  { name: "radius token", re: /(?<![\w-])border(?:-[a-z]+)*-radius\s*:\s*([^;{}]+)/g, bad: (value) => [...value.matchAll(/var\(--radius-([\w-]+)/g)].some((m) => !RADII.has(m[1])) },
  { name: "shadow", re: /(?<![\w-])box-shadow\s*:\s*([^;{}]+)/g, bad: badShadow },
];

// Literal pixel spacing is how a screen leaves the 4px grid. The counts may only go down: replace
// a literal with a spacing token (--space-*, --pad-*) and lower the number here in the same change.
// Off the grid means not a multiple of 4; a 1px hairline offset and the 2px in-control step are on it.
const SPACING_LITERALS = 76;
const SPACING_OFF_GRID = 4;
const SPACING_PROPS = /(?<![\w-])(?:margin|padding|gap|row-gap|column-gap|inset|top|right|bottom|left)(?:-[a-z]+)*\s*:\s*([^;{}]+)/g;

function spacingLiterals(css) {
  const values = [];
  for (const match of css.matchAll(SPACING_PROPS)) {
    for (const px of match[1].replace(/var\([^)]*\)/g, "").matchAll(/(-?\d+(?:\.\d+)?)px/g)) values.push(Math.abs(parseFloat(px[1])));
  }
  return values;
}

function literals(name, css) {
  const found = [];
  const lines = css.split("\n");
  const lineOf = (index) => css.slice(0, index).split("\n").length;
  for (const check of CHECKS) {
    for (const match of css.matchAll(check.re)) {
      const value = match[1].trim();
      if (!check.bad(value)) continue;
      const line = lineOf(match.index);
      const text = lines[line - 1].trim().replace(/;$/, "");
      if (ALLOWED[name]?.[text]) continue;
      found.push(`${name}:${line} ${check.name}: ${text}`);
    }
  }
  return found;
}

test("feature stylesheets use tokens for radius, font size, z-index and colour", () => {
  const found = [];
  for (const name of fs.readdirSync(styles).filter((file) => file.endsWith(".css") && !TOKEN_FILES.has(file))) {
    // Comments may quote a value; data: URIs (an inline SVG chevron) are not colours of the app.
    const css = fs.readFileSync(path.join(styles, name), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
      .replace(/url\("data:[^"]*"\)/g, (uri) => uri.replace(/[^\n]/g, " "));
    found.push(...literals(name, css));
  }
  assert.deepEqual(found, [], `Use a design token (--radius-*, --text-*, --z-*, a colour token) instead of:\n${found.join("\n")}`);
});

test("literal pixel spacing does not grow, and nothing new leaves the 4px grid", () => {
  const values = [];
  for (const name of fs.readdirSync(styles).filter((file) => file.endsWith(".css") && !TOKEN_FILES.has(file))) {
    values.push(...spacingLiterals(fs.readFileSync(path.join(styles, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")));
  }
  assert.ok(values.length <= SPACING_LITERALS, `${values.length} literal px spacings (limit ${SPACING_LITERALS}); use --space-* or --pad-*`);
  const offGrid = values.filter((value) => value % 4 !== 0 && value !== 1 && value !== 2).length;
  assert.ok(offGrid <= SPACING_OFF_GRID, `${offGrid} px spacings off the 4px grid (limit ${SPACING_OFF_GRID}); spacing is on the 4px grid`);
});

test("the restored document toolbar corner stays fixed and scoped to its real callers", () => {
  const tokens = fs.readFileSync(path.join(styles, "tokens.css"), "utf8");
  assert.deepEqual([...tokens.matchAll(/--radius-editor-tool\s*:\s*([^;]+);/g)].map((match) => match[1]), ["6px"]);
  const owners = [];
  for (const name of fs.readdirSync(styles).filter((file) => file.endsWith(".css") && !TOKEN_FILES.has(file))) {
    const css = fs.readFileSync(path.join(styles, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (rule[2].includes("var(--radius-editor-tool)")) owners.push([name, rule[1].trim()]);
    }
  }
  assert.deepEqual(owners, [["artifact-editor.css", ".doc-tools .tool-button"]]);
  for (const name of ["markdown.jsx", "docx.jsx"]) {
    const source = fs.readFileSync(path.join(__dirname, "..", "editors", "src", name), "utf8");
    assert.match(source, /className="doc-tools"/);
    assert.match(source, /className=(?:"tool-button"|\{`tool-button)/);
  }
  assert.deepEqual(literals("artifact-editor.css", ".doc-tools .tool-button {\n  border-radius: var(--radius-editor-tool);\n}"), []);
  assert.equal(literals("other.css", ".other { border-radius: var(--radius-editor-tool); }").length, 1);
  assert.equal(RADII.has("editor-tool"), false);
});

test("the guard catches each kind of literal it promises to", () => {
  const css = ".a { border-radius: 6px; font-size: 13px; font: 600 12px / 1.5 var(--font-ui); z-index: 3; color: #ff3b30; }";
  assert.equal(literals("probe.css", css).length, 5);
  const drift = ".b { border-radius: var(--radius-menu); box-shadow: 0 6px 18px rgb(0 0 0 / 10%); }";
  assert.equal(literals("probe.css", drift).length, 2);
  const depth = ".c { box-shadow: var(--shadow-overlay); box-shadow: 0 0 0 1px var(--line), inset 0 0 0 0.5px color-mix(in srgb, var(--ink) 8%, transparent); box-shadow: var(--shadow-focus), var(--shadow-overlay); box-shadow: none; }";
  assert.deepEqual(literals("probe.css", depth), []);
  const clean = ".a { border-radius: var(--radius-control); font-size: var(--text-meta); font: 600 var(--text-meta) / 1.5 var(--font-ui); z-index: var(--z-raised); color: var(--ink); font-size: 0.9em; }";
  assert.deepEqual(literals("probe.css", clean), []);
});

// A bare class written in two stylesheets of one window applies everywhere both load: a setup step's
// ringed mark once drew a ring on every tool row in the chat. Style a feature's own class under its
// own name. These are the exceptions: another window's sheet (.row) or a narrow-width override.
const SHARED_CLASSES = new Set([".row", ".library-main", ".page-editor-stage"]);

const featureSheets = () => fs.readdirSync(styles).filter((name) => name.endsWith(".css") && !TOKEN_FILES.has(name));
const rulesOf = (name) => fs.readFileSync(path.join(styles, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}@]+)\{([^{}]*)\}/g);

test("a bare class is styled in one stylesheet", () => {
  const owners = new Map();
  for (const name of featureSheets()) {
    for (const [, selectors] of rulesOf(name)) {
      for (const selector of topLevelParts(selectors)) {
        if (!/^\.[\w-]+$/.test(selector)) continue;
        owners.set(selector, (owners.get(selector) ?? new Set()).add(name));
      }
    }
  }
  const shared = [...owners].filter(([selector, names]) => names.size > 1 && !SHARED_CLASSES.has(selector)).map(([selector, names]) => `${selector}: ${[...names].join(", ")}`);
  assert.deepEqual(shared, []);
});

test("type uses the five roles: no legacy caption size, and 600 only on the display role", () => {
  const found = [];
  for (const name of featureSheets()) {
    for (const [, selectors, body] of rulesOf(name)) {
      if (/var\(--text-(caption|small|reading|trace)\b/.test(body)) found.push(`${name} ${selectors.trim()}: legacy size`);
      const weight = body.match(/font-weight\s*:\s*(\d+)/)?.[1];
      if (weight && !["400", "500"].includes(weight) && !(weight === "600" && body.includes("--text-display"))) found.push(`${name} ${selectors.trim()}: weight ${weight}`);
    }
  }
  assert.deepEqual(found, []);
});

// The code face is for code, commands and keys. Names, addresses and numbers use UI type; compared numbers add tabular figures.
const CODE_FACE = new Set([".editor-text.is-code", ".markdown code", ".developer-snippet", ".library-file-line code", ".channel-connect-code", ".code", ".stat", ".command code", ".api-snippet-head", ".api-snippet pre", ".story-command", ".settings-code", ".plan-code", ".history-json", ".diff-lines", ".diff-comment-box code", ".typing-star", ".payload pre", ".preview-plain", ".confirm-result", ".ask-summary-code"]);

test("only code uses the code face", () => {
  const found = [];
  for (const name of featureSheets()) {
    for (const [, selectors, body] of rulesOf(name)) {
      if (body.includes("--font-code") && !CODE_FACE.has(selectors.trim())) found.push(`${name} ${selectors.trim()}`);
    }
  }
  assert.deepEqual(found, []);
});


test("primitive disabled states keep full opacity, except a switch, which keeps its on or off look at half", () => {
  const faded = [...rulesOf("ui.css"), ...rulesOf("menu.css")].filter(([, selectors, body]) => /disabled/.test(selectors) && !/^[\s,]*(\.ui-switch|\.switch):disabled[\s,]*(\.ui-switch|\.switch):disabled[\s,]*$/.test(selectors) && /opacity\s*:\s*0(?:\.\d+)?\s*[;!]/.test(body));
  assert.deepEqual(faded, []);
  const shared = rulesOf("ui.css").find(([, selectors]) => /\.ui-button, \.ui-input/.test(selectors) && /disabled/.test(selectors));
  assert.ok(shared && !/switch/.test(shared[1]), "a disabled switch takes no other fill or knob than its own");
});
