import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// A static single-page build: `npm run build` writes dist/ (index.html plus hashed assets) and nothing runs on a
// server. The SDK is read from its source so the starter builds without building the SDK first.
export default defineConfig({
  base: "./",
  resolve: {
    alias: {
      "@agentsky/sdk": fileURLToPath(new URL("../sdk/src/index.ts", import.meta.url)),
      "@agentsky/runtime": fileURLToPath(new URL("../../packages/runtime/src/index.ts", import.meta.url)),
    },
  },
  esbuild: { jsx: "automatic" },
  build: { outDir: "dist", emptyOutDir: true, sourcemap: true, target: "es2022" },
  server: { port: 5173, strictPort: false },
});
