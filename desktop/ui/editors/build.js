"use strict";

// Writes src/editors/editors.mjs and editors.css: the web's artifact
// editors (its Tiptap Markdown extensions and round trip, its Word editor, its
// spreadsheet and presentation editor and its page-editing document) bundled
// for the Mac app, which has no build step. Beside them go the files the
// bundle fetches by address at run time: the spreadsheet and presentation
// engines (generated/*.wasm) and the faces presentations are laid out with
// (fonts/*.ttf).
//
//   npm run build   write the files
//   npm run check   exit 1 if they are out of date
//
// Both leave the committed files alone when desktop/ is checked out on its
// own, without the web app beside it.

const fs = require("node:fs");
const path = require("node:path");

const here = __dirname;
const web = path.join(here, "..", "..", "..", "ts", "apps", "agent-use", "src");
const OUTPUT_DIR = path.join(here, "..", "src", "editors");
const ENTRY = path.join(here, "src", "index.jsx");
const CATALOG_ENTRY = path.join(here, "src", "catalog.jsx");
const LIBRARY_ENTRY = path.join(here, "src", "library.jsx");
const SETTINGS_ENTRY = path.join(here, "src", "settings.jsx");
const OFFICE_CANVAS = path.join(web, "components", "artifacts", "editor", "office-canvas.tsx");
const FONTS = path.join(here, "node_modules", "@betteroffice", "fonts");
const ENGINES = ["xlsx", "pptx"].map((name) => path.join(here, "node_modules", "@betteroffice", name, "dist", "generated", `${name}_wasm_bg.wasm`));

const ALIASES = {
  "@agent/page-runtime": path.join(here, "..", "..", "..", "ts", "packages", "page-runtime", "src", "index.ts"),
  "@/lib/preview-annotation-protocol": path.join(web, "lib", "preview-annotation-protocol.ts"),
  "@uikit/components/doc-todo-text": path.join(here, "..", "..", "..", "ts", "packages", "uikit-components", "src", "doc-todo-text.ts"),
  "@uikit/components/table": path.join(here, "..", "..", "..", "ts", "packages", "uikit-components", "src", "table.tsx"),
  "@agent/workspace-ui/vendor-accounts": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "vendor-accounts.tsx"),
  "@agent/workspace-ui/memory-directory": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "memory-directory.tsx"),
  "@agent/workspace-ui/skills-directory": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "skills-directory.tsx"),
  "@agent/workspace-ui/rule-form": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "rule-form.tsx"),
  "@agent/workspace-ui/policy-rows": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "policy-rows.tsx"),
  "@agent/workspace-ui/member-directory": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "member-directory.tsx"),
  "@agent/workspace-ui/member-invite": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "member-invite.tsx"),
  "@agent/workspace-ui/workspace-billing": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "workspace-billing.tsx"),
  "@agent/workspace-ui/catalog-view": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "catalog-view.tsx"),
  "@agent/workspace-ui/arena-comment-field": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "arena-comment-field.tsx"),
  "@agent/workspace-ui/arena-standings": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "arena-standings.tsx"),
  "@agent/workspace-ui/catalog-about": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "catalog-about.tsx"),
  "@agent/workspace-ui/catalog-facts": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "catalog-facts.tsx"),
  "@agent/workspace-ui/catalog-identity": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "catalog-identity.tsx"),
  "@agent/workspace-ui/catalog-publication": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "catalog-publication.tsx"),
  "@agent/workspace-ui/catalog-notices": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "catalog-notices.tsx"),
  "@agent/workspace-ui/catalog-earnings": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "catalog-earnings.tsx"),
  "@agent/workspace-ui/catalog-hosting": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "catalog-hosting.tsx"),
  "@agent/workspace-ui/catalog-checks": path.join(here, "..", "..", "..", "ts", "packages", "workspace-ui", "src", "catalog-checks.tsx"),
  "@web/editor": path.join(web, "components", "artifacts", "editor"),
  "@web/lib": path.join(web, "lib"),
  "@/components/chat/chat-media": path.join(here, "src", "shims", "chat-media.jsx"),
  "@/components/chat/mermaid-diagram": path.join(here, "src", "shims", "mermaid-diagram.jsx"),
};

const packagesFromHere = {
  name: "packages-from-here",
  setup(build) {
    build.onResolve({ filter: /^(@web\/|@agent\/|@uikit\/|@\/)/ }, (args) => {
      const prefix = Object.keys(ALIASES).filter((key) => args.path === key || args.path.startsWith(`${key}/`)).sort((a, b) => b.length - a.length)[0];
      if (!prefix) return { errors: [{ text: `${args.path} has no Mac counterpart; add a shim in editors/src/shims` }] };
      const target = ALIASES[prefix] + args.path.slice(prefix.length);
      for (const candidate of [target, ...[".ts", ".tsx", ".js", ".jsx", ".css"].map((ending) => target + ending)]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return { path: candidate };
      }
      return { errors: [{ text: `${args.path} was not found at ${target}` }] };
    });
    build.onResolve({ filter: /^[^./]/ }, async (args) => {
      if (args.pluginData === "here" || args.importer.startsWith(path.join(here, "node_modules"))) return undefined;
      const resolveDir = ["clsx", "tailwind-merge"].includes(args.path) ? path.join(here, "..", "..", "..", "ts") : here;
      return build.resolve(args.path, { kind: args.kind, resolveDir, pluginData: "here" });
    });
  },
};

const fontsBesideBundle = {
  name: "fonts-beside-bundle",
  setup(build) {
    build.onLoad({ filter: /[\\/]@betteroffice[\\/]fonts[\\/]dist[\\/]index\.js$/ }, (args) => {
      const source = fs.readFileSync(args.path, "utf8");
      if (!source.includes('new URL("../assets/')) return { errors: [{ text: "@betteroffice/fonts no longer loads its faces from ../assets/; update fontsBesideBundle" }] };
      return { contents: source.replaceAll('new URL("../assets/', 'new URL("./fonts/'), loader: "js" };
    });
  },
};

async function deckFonts() {
  const families = /DECK_FAMILIES = new Set\(\[([^\]]*)\]\)/.exec(fs.readFileSync(OFFICE_CANVAS, "utf8"))?.[1];
  if (!families) throw Error("office-canvas.tsx no longer names DECK_FAMILIES; update deckFonts in build.js");
  const wanted = new Set([...families.matchAll(/"([^"]+)"/g)].map(([, family]) => family));
  const { BUNDLED_FONTS } = await import(path.join(FONTS, "dist", "index.js"));
  const faces = BUNDLED_FONTS.filter((face) => wanted.has(face.family));
  const missing = [...wanted].filter((family) => !faces.some((face) => face.family === family));
  if (missing.length) throw Error(`@betteroffice/fonts has no ${missing.join(", ")}`);
  return faces.map((face) => face.file);
}

async function render(catalogOnly = false, settingsOnly = false, libraryOnly = false) {
  const esbuild = require("esbuild");
  const options = {
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "chrome140",
    minify: true,
    legalComments: "none",
    jsx: "automatic",
    write: false,
    outdir: OUTPUT_DIR,
    define: { "process.env.NODE_ENV": '"production"' },
    loader: { ".woff": "empty", ".woff2": "empty", ".ttf": "empty", ".svg": "dataurl", ".png": "dataurl" },
    plugins: [fontsBesideBundle, packagesFromHere],
    logLevel: "silent",
  };
  const builds = await Promise.all([
    ...(catalogOnly || settingsOnly || libraryOnly ? [] : [esbuild.build({ ...options, entryPoints: [ENTRY], entryNames: "editors" })]),
    ...(settingsOnly || libraryOnly ? [] : [esbuild.build({ ...options, entryPoints: [CATALOG_ENTRY], entryNames: "catalog" })]),
    ...(catalogOnly || libraryOnly ? [] : [esbuild.build({ ...options, entryPoints: [SETTINGS_ENTRY], entryNames: "settings" })]),
    ...(catalogOnly || settingsOnly ? [] : [esbuild.build({ ...options, entryPoints: [LIBRARY_ENTRY], entryNames: "library" })]),
  ]);
  const files = new Map();
  for (const file of builds.flatMap((result) => result.outputFiles)) {
    const name = path.basename(file.path).replace(/\.js$/, ".mjs");
    files.set(name, `${name.endsWith(".css") ? "/*" : "//"} Generated by desktop/ui/editors/build.js from ts/apps/agent-use. Do not edit; run \`npm run build\` in desktop/ui/editors.${name.endsWith(".css") ? " */" : ""}\n${file.text}`);
  }
  if (catalogOnly || settingsOnly || libraryOnly) return files;
  for (const engine of ENGINES) {
    files.set(`generated/${path.basename(engine)}`, fs.readFileSync(engine));
    files.set(`generated/${path.basename(engine, ".wasm")}.LICENSE.txt`, fs.readFileSync(path.join(engine, "..", "..", "..", "LICENSE")));
  }
  const faces = await deckFonts();
  for (const file of faces) files.set(`fonts/${file}`, fs.readFileSync(path.join(FONTS, "assets", file)));
  for (const license of fs.readdirSync(path.join(FONTS, "LICENSES"))) {
    if (faces.some((file) => file.startsWith(license.replace(/^OFL-|\.txt$/g, "")))) files.set(`fonts/${license}`, fs.readFileSync(path.join(FONTS, "LICENSES", license)));
  }
  const fetched = [...files.get("editors.mjs").matchAll(/new URL\("\.\/(generated\/[^"]+)",import\.meta\.url\)/g)].map(([, file]) => file);
  const unshipped = fetched.filter((file) => !files.has(file));
  if (unshipped.length) throw Error(`editors.mjs fetches ${unshipped.join(", ")}, which the build does not copy`);
  if (!ENGINES.every((engine) => fetched.includes(`generated/${path.basename(engine)}`))) throw Error("editors.mjs no longer fetches the engines from generated/; update build.js");
  return files;
}

function differs(file, content) {
  return !fs.existsSync(file) || !fs.readFileSync(file).equals(Buffer.from(content));
}

function strays(files) {
  return ["generated", "fonts"].flatMap((dir) => fs.existsSync(path.join(OUTPUT_DIR, dir)) ? fs.readdirSync(path.join(OUTPUT_DIR, dir)).map((name) => `${dir}/${name}`) : [])
    .filter((name) => !files.has(name));
}

async function main() {
  if (!fs.existsSync(web)) {
    console.log("editors: no web app beside this checkout; keeping the committed bundle.");
    return;
  }
  const catalogOnly = process.argv.includes("--catalog");
  const settingsOnly = process.argv.includes("--settings");
  const libraryOnly = process.argv.includes("--library");
  const partial = catalogOnly || settingsOnly || libraryOnly;
  const files = await render(catalogOnly, settingsOnly, libraryOnly);
  if (process.argv.includes("--check")) {
    const stale = [...[...files].filter(([name, content]) => differs(path.join(OUTPUT_DIR, name), content)).map(([name]) => name), ...(partial ? [] : strays(files))];
    if (stale.length) {
      console.error(`${stale.join(", ")} out of date: run npm run build in desktop/ui/editors`);
      process.exit(1);
    }
    return;
  }
  for (const name of partial ? [] : strays(files)) fs.rmSync(path.join(OUTPUT_DIR, name));
  for (const [name, content] of files) {
    fs.mkdirSync(path.dirname(path.join(OUTPUT_DIR, name)), { recursive: true });
    fs.writeFileSync(path.join(OUTPUT_DIR, name), content);
  }
  for (const [name, content] of files) if (!name.startsWith("fonts/") && !name.endsWith(".txt")) console.log(`${name} ${(Buffer.byteLength(content) / 1024).toFixed(0)} KB`);
  console.log(`fonts/ ${[...files.keys()].filter((name) => name.endsWith(".ttf")).length} faces`);
}

if (require.main === module) main().catch((error) => {
  console.error(error.errors?.map((entry) => entry.text).join("\n") || error);
  process.exit(1);
});

module.exports = { render, OUTPUT_DIR };
