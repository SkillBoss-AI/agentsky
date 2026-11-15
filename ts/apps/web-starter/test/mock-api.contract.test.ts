// The mock answers only documented operations: each route's method and path must be in the SDK's openapi.json,
// the same document its response types are generated from. A renamed or removed operation fails here.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { startMockApi } from "./mock-api";

const openapi = JSON.parse(readFileSync(new URL("../../sdk/openapi.json", import.meta.url), "utf8")) as { paths: Record<string, Record<string, unknown>> };

describe("the loopback mock", () => {
  it("serves only operations the public API documents", async () => {
    const api = await startMockApi();
    try {
      const undocumented = api.routes.filter((route) => !openapi.paths[route.path]?.[route.method.toLowerCase()]).map((r) => `${r.method} ${r.path}`);
      expect(undocumented).toEqual([]);
      expect(api.routes.length).toBeGreaterThanOrEqual(20);
    } finally {
      await api.close();
    }
  });

  it("covers every operation the starter's source calls", async () => {
    const source = ["App.tsx", "transcript.ts"].map((file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")).join("\n");
    const called = [...source.matchAll(/\.(GET|POST|PUT|PATCH|DELETE)\("([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`);
    const api = await startMockApi();
    try {
      const served = new Set(api.routes.map((r) => `${r.method} ${r.path}`));
      expect([...new Set(called)].filter((op) => !served.has(op))).toEqual([]);
      for (const op of called) {
        const [method, path] = op.split(" ");
        expect(openapi.paths[path!]?.[method!.toLowerCase()], op).toBeTruthy();
      }
    } finally {
      await api.close();
    }
  });
});
