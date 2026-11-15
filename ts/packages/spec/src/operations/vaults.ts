// Vaults. The MCP tool adds a secret; the rest of the prefix is recorded below.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";
import { jsonResponse } from "./wording";

const id = (what: string) => z.string().trim().min(1).max(200).describe(what);
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const ERROR_RESPONSE = {
  description: "Error — { error: { code, message } }",
  content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } },
};

const secrets = operation({
  id: "vault.secrets.list",
  host: "asteroids",
  http: { method: "GET", path: "/vaults/{id}/secrets" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "List a vault's secrets [read]", tags: ["vaults"], params: { id: "The vault id (vlt_…)" }, responses: { "200": jsonResponse("OK", ref("VaultSecretList")) } } },
  agent: true,
  teach: "The secrets in a vault, without their values (GET /vaults/{id}/secrets). Each names saved_by: a session's turn uses only the secrets saved by the person it acts for.",
  clients: ["web", "mac"],
});

const addSecret = operation({
  id: "vault.secrets.add", tier: "trust",
  host: "asteroids",
  http: { method: "POST", path: "/vaults/{id}/secrets", body: "optional" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { mcp: { name: "add_vault_secret", title: "Add a secret to a vault", input: { vault_id: id("Vault id"), display_name: z.string().trim().min(1).max(128), auth: z.object({ type: z.enum(["static_bearer", "mcp_oauth", "environment_variable"]) }).passthrough() }, args: { vault_id: "id" }, strict: true, idempotent: false, noWorkspace: true }, openapi: { summary: "Add a secret to a vault [write]", description: "`auth.type` picks the kind: static_bearer and mcp_oauth authenticate an MCP server at `mcp_server_url`; environment_variable exposes `secret_name` to the pod. The value is encrypted at rest and never returned.", tags: ["vaults"], params: { id: "The vault id (vlt_…)" }, body: ref("CreateVaultSecret"), responses: { "201": jsonResponse("Created", { type: "object", required: ["secret"], properties: { secret: ref("VaultSecret") } }) } } },
  agent: true,
  teach: "Add a secret to a vault, as the vault's Add secret form does (POST /vaults/{id}/secrets). auth.type static_bearer or mcp_oauth authenticates an MCP server at mcp_server_url; environment_variable exposes secret_name to the pod. Encrypted at rest and never returned. It is saved as the person this call acts for (in a session, the person whose turn it is): only that person's turns use it, never another participant's in a shared Session. describe_api has every auth field. AgentSky masks the secret in this call's task story, session transcript and work graph event, but your own client and its model provider keep it as sent, and a session running on AgentSky keeps it in that session's raw trace and model call capture.",
  clients: ["web", "mac"],
});

export const vaults = { secrets: secrets, addSecret: addSecret };

export const VAULT_OPERATIONS: AnyOperation[] = [secrets, addSecret];

export const VAULTS_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/vaults",
  operations: VAULT_OPERATIONS,
  exceptions: [
    { method: "DELETE", path: "/vaults/{id}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /vaults." },
    { method: "DELETE", path: "/vaults/{id}/secrets/{secretId}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /vaults." },
    { method: "GET", path: "/vaults", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /vaults." },
    { method: "GET", path: "/vaults/{id}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /vaults." },
    { method: "PATCH", path: "/vaults/{id}/secrets/{secretId}", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /vaults." },
    { method: "POST", path: "/vaults", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /vaults." },
    { method: "POST", path: "/vaults/{id}/secrets/move", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /vaults." },
    { method: "POST", path: "/vaults/{id}/secrets/{secretId}/validate", reason: "Not yet pinned; no MCP tool forwards to it. Moves with the rest of /vaults." },
  ],
});
