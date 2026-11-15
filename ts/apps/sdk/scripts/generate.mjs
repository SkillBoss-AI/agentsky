import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { schemaSource } from "./schema-source.mjs";

const root = new URL("..", import.meta.url);
const openapi = fileURLToPath(new URL("openapi.json", root));
const target = fileURLToPath(new URL("src/schema.ts", root));
await writeFile(target, await schemaSource(openapi));
console.log(`wrote ${target}`);
