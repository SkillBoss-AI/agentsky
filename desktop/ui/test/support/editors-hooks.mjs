// Module hooks for UI component tests: the app serves the editors bundle at /editors/… from its own protocol, which
// Node cannot resolve. Each /editors/ specifier resolves to a stub that exports, as inert functions, exactly the
// names the UI sources import from it (collected by editors-stub.mjs), so a component that pulls one in can load.
const PREFIX = "agentsky-editors-stub:";
let exportsBySpecifier = {};

export function initialize(data) {
  exportsBySpecifier = data ?? {};
}

export async function resolve(specifier, context, next) {
  if (specifier.startsWith("/editors/")) return { url: `${PREFIX}${specifier}`, shortCircuit: true };
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (!url.startsWith(PREFIX)) return next(url, context);
  const names = exportsBySpecifier[url.slice(PREFIX.length)] ?? [];
  const source = names.map((name) => `export function ${name}() { return () => {}; }`).join("\n") || "export {};";
  return { format: "module", source, shortCircuit: true };
}
