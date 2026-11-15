import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The reference app imports the package by its published name; its tests read the source, so they need no build.
export default defineConfig({
  resolve: { alias: { "@agentsky/sdk": fileURLToPath(new URL("./src/index.ts", import.meta.url)) } },
});
