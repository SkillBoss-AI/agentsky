import { readFile } from "node:fs/promises";
import openapiTS, { astToString } from "openapi-typescript";

const HEADER = "// Generated from openapi.json by `npm run generate -w @agentsky/sdk`. Do not edit.\n\n";

/** The schema module text for the OpenAPI document at `openapiPath`. */
export async function schemaSource(openapiPath) {
  const document = JSON.parse(await readFile(openapiPath, "utf8"));
  return HEADER + astToString(await openapiTS(document));
}
