import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { schemaSource } from "../scripts/schema-source.mjs";

const file = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

it("the typed schema is generated from the current openapi.json", async () => {
  const expected = await schemaSource(file("../openapi.json"));
  expect(await readFile(file("../src/schema.ts"), "utf8"), "run: npm run generate -w @agentsky/sdk").toBe(expected);
});

it("types every documented operation", async () => {
  const document = JSON.parse(await readFile(file("../openapi.json"), "utf8")) as { paths: Record<string, Record<string, unknown>> };
  const schema = await readFile(file("../src/schema.ts"), "utf8");
  const missing = Object.keys(document.paths).filter((path) => !schema.includes(`    "${path}": {`));
  expect(missing).toEqual([]);
});
