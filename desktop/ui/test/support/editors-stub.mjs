// Import this first in a UI component test that loads a module reaching /editors/… (see editors-hooks.mjs).
import fs from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const sources = path.join(here, "..", "..", "src");
const exportsBySpecifier = {};
for (const file of fs.readdirSync(sources).filter((name) => name.endsWith(".mjs"))) {
  const text = fs.readFileSync(path.join(sources, file), "utf8");
  for (const match of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*"(\/editors\/[^"]+)"/g)) {
    const names = match[1].split(",").map((entry) => entry.trim().split(/\s+as\s+/)[0]).filter(Boolean);
    exportsBySpecifier[match[2]] = [...new Set([...(exportsBySpecifier[match[2]] ?? []), ...names])];
  }
}
register(pathToFileURL(path.join(here, "editors-hooks.mjs")), { data: exportsBySpecifier });
