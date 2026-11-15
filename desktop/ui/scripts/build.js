"use strict";

// Builds dist/ from src/: for each page the app's windows load (src/*.html),
// one script bundle and one stylesheet, plus the page rewritten to load them;
// the pictures under assets/, the prebuilt artifact editors (editors/, from
// editors/build.js), the diagram library as a plain script (vendor/), and the
// Chinese dictionary (messages/zh.json), which the shell's own notifications
// read so they speak the interface's language.
// The app's shell serves dist/ to its windows under app://agentsky/ and
// nothing else, so everything a page references at run time must be in here.
//
//   node scripts/build.js            minified, no source maps (what ships)
//   node scripts/build.js --dev      readable, with inline source maps
//   node scripts/build.js --watch    rebuild on every change (with --dev or not)

const fs = require("node:fs");
const path = require("node:path");

const ui = path.join(__dirname, "..");
const SRC = path.join(ui, "src");
const DIST = path.join(ui, "dist");

/** The pages the shell loads (src/main/index.js, quick-ask.js). */
const PAGES = ["index.html", "quick-ask.html"];
/** Directories copied as they are: the pages name their files by path. */
const COPIED = ["assets", "editors"];
/** Libraries a page loads as a plain script rather than importing. */
const VENDOR = {
  "vendor/pdfjs.LICENSE.txt": require.resolve("pdfjs-dist/LICENSE"),
  "vendor/pdf.worker.min.mjs": require.resolve("pdfjs-dist/build/pdf.worker.min.mjs"),
  "vendor/mermaid.js": require.resolve("mermaid/dist/mermaid.min.js"),
};
const PDF_ASSETS = Object.fromEntries(["cmaps", "standard_fonts", "wasm"].map((name) => [
  `vendor/pdfjs/${name}`, path.join(path.dirname(require.resolve("pdfjs-dist/package.json")), name),
]));
const MESSAGES = { "messages/zh.json": path.join(SRC, "web-messages-zh.json") };
const TARGET = "chrome140";

const STYLESHEET = /^(\s*)<link rel="stylesheet" href="\/([^"]+\.css)" \/>\n/gm;
const SCRIPT = /<script type="module" src="\/([^"]+)\.mjs"><\/script>/;

/** A page's stylesheets in order and its one module script, read from its markup. */
function readPage(name) {
  const html = fs.readFileSync(path.join(SRC, name), "utf8");
  const styles = [...html.matchAll(STYLESHEET)].map((match) => match[2]);
  const scripts = [...html.matchAll(new RegExp(SCRIPT.source, "g"))];
  if (scripts.length !== 1) throw new Error(`${name} must load exactly one module script, found ${scripts.length}`);
  return { name, html, styles, script: scripts[0][1] };
}

/** Rewrites a page to load its bundle and its one stylesheet instead of the source files. */
function rewritePage({ html, styles, script }) {
  let first = true;
  const withStyles = html.replace(STYLESHEET, (_match, indent) => {
    if (!first) return "";
    first = false;
    return styles.length ? `${indent}<link rel="stylesheet" href="/${script}.css" />\n` : "";
  });
  return withStyles.replace(SCRIPT, `<script type="module" src="/${script}.js"></script>`);
}

/** Resolves the pages' absolute `/…` paths against src/, except the editors bundle, which is loaded at run time as its own file. */
const absolutePaths = {
  name: "absolute-paths",
  setup(build) {
    build.onResolve({ filter: /^\// }, (args) => {
      if (args.kind === "entry-point") return undefined;
      if (args.path.startsWith("/editors/")) return { path: args.path, external: true };
      return { path: path.join(SRC, args.path) };
    });
  },
};

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(source, target);
    else fs.copyFileSync(source, target);
  }
}

function copyStatic() {
  for (const dir of COPIED) copyDir(path.join(SRC, dir), path.join(DIST, dir));
  for (const [target, source] of Object.entries(PDF_ASSETS)) copyDir(source, path.join(DIST, target));
  for (const [target, source] of Object.entries({ ...VENDOR, ...MESSAGES })) {
    fs.mkdirSync(path.dirname(path.join(DIST, target)), { recursive: true });
    fs.copyFileSync(source, path.join(DIST, target));
  }
}

function writePages(pages) {
  for (const page of pages) fs.writeFileSync(path.join(DIST, page.name), rewritePage(page));
}

async function main() {
  const dev = process.argv.includes("--dev");
  const watch = process.argv.includes("--watch");
  const esbuild = require("esbuild");
  const pages = PAGES.map(readPage);
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });

  const common = { bundle: true, platform: "browser", target: TARGET, minify: !dev, sourcemap: dev ? "inline" : false, legalComments: "linked", outdir: DIST, plugins: [absolutePaths], logLevel: "info" };
  const entry = (page) => ({ in: path.join(SRC, `${page.script}.mjs`), out: page.script });
  // The main window's bundle leaves what it imports on demand (the PDF reader's pdf.js) in chunks/, so a launch
  // parses only what the first screen runs; the small windows stay one file each.
  const main = pages.filter((page) => page.name === "index.html");
  const scripts = [
    { ...common, format: "esm", splitting: true, chunkNames: "chunks/[name]-[hash]", entryPoints: main.map(entry) },
    { ...common, format: "esm", entryPoints: pages.filter((page) => !main.includes(page)).map(entry) },
  ];
  // Each page's stylesheets, in the page's order, as one file named after its script.
  const styles = pages.filter((page) => page.styles.length).map((page) => ({
    ...common,
    stdin: { contents: page.styles.map((file) => `@import "./${file}";`).join("\n"), resolveDir: SRC, loader: "css", sourcefile: `${page.script}.css` },
    outfile: path.join(DIST, `${page.script}.css`),
    outdir: undefined,
  }));

  if (watch) {
    const contexts = await Promise.all([...scripts, ...styles].map((options) => esbuild.context(options)));
    await Promise.all(contexts.map((context) => context.watch()));
    copyStatic();
    writePages(pages);
    fs.watch(SRC, { recursive: true }, (_event, file) => {
      if (!file) return;
      if (file.endsWith(".html")) writePages(PAGES.map(readPage));
      else if (COPIED.some((dir) => file.startsWith(`${dir}${path.sep}`))) copyStatic();
    });
    console.log("watching src/ …");
    return;
  }
  await Promise.all([...scripts, ...styles].map((options) => esbuild.build(options)));
  copyStatic();
  writePages(pages);
  const size = (file) => `${(fs.statSync(path.join(DIST, file)).size / 1024).toFixed(0)} KB`;
  for (const page of pages) console.log(`${page.name} → ${page.script}.js (${size(`${page.script}.js`)})${page.styles.length ? `, ${page.script}.css (${size(`${page.script}.css`)})` : ""}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message ?? error);
    process.exit(1);
  });
}

module.exports = { PAGES, COPIED, VENDOR, PDF_ASSETS, readPage, rewritePage, DIST, SRC };
