// Lets a test import the renderer's modules in Node as the build bundles them: an absolute `/…` import resolves
// against src/, and the artifact editors (`/editors/*`, a separate bundle loaded at run time) become stubs whose
// named exports are every name the renderer imports from them. Registered by a test with `module.register`.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src");
const EDITORS = "renderer-stub:editors";

function editorExports() {
  const names = new Set();
  for (const file of readdirSync(src).filter((name) => name.endsWith(".mjs"))) {
    for (const match of readFileSync(join(src, file), "utf8").matchAll(/import \{([^}]+)\} from "\/editors\/[^"]+";/g)) {
      for (const name of match[1].split(",")) names.add(name.trim().split(/\s+as\s+/).pop());
    }
  }
  return [...names].filter(Boolean);
}

export function resolve(specifier, context, next) {
  if (specifier.startsWith("/editors/")) return { url: EDITORS, shortCircuit: true };
  if (specifier.startsWith("/")) return { url: pathToFileURL(join(src, specifier)).href, shortCircuit: true };
  return next(specifier, context);
}

export function load(url, context, next) {
  if (url === EDITORS) return { format: "module", shortCircuit: true, source: editorExports().map((name) => `export const ${name} = () => () => {};`).join("\n") };
  return next(url, context);
}
