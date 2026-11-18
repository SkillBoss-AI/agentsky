import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@agentsky/sdk": fileURLToPath(new URL("../sdk/src/index.ts", import.meta.url)),
      "@agentsky/runtime": fileURLToPath(new URL("../../packages/runtime/src/index.ts", import.meta.url)),
    },
  },
  esbuild: { jsx: "automatic" },
  test: {
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
    environment: "node",
    testTimeout: 20_000,
  },
});
