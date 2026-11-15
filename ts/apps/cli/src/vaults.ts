// Vaults over the CLI: credentials a session is granted when it starts. A
// secret's value is read from stdin or a hidden prompt, goes into the request
// body once, and is never printed or stored by sky.
import { createInterface } from "node:readline";
import { api, ApiError } from "./api.js";

export type Vault = { id: string; display_name: string; created_at: string; updated_at: string };
export type VaultSecret = {
  id: string;
  display_name: string;
  auth_type: "static_bearer" | "mcp_oauth" | "environment_variable";
  mcp_server_url?: string;
  secret_name?: string;
  allowed_hosts?: string[];
  status: string;
  expires_at?: string;
  /** The person who saved it; a session's turn uses only the secrets of the person it acts for. Null: the workspace's key. */
  saved_by?: string | null;
};
export type MovedSecret = { from: string; name: string; auth_type: string; outcome: string; source: string; reason?: string };

const vaultPath = (id: string) => `/vaults/${encodeURIComponent(id)}`;

export function secretLine(s: VaultSecret): string {
  const target = s.secret_name ? `$${s.secret_name}` : (s.mcp_server_url ?? "");
  const sites = s.allowed_hosts === undefined ? "" : `  sites: ${s.allowed_hosts.join(", ") || "none"}`;
  const saver = s.saved_by === undefined ? "" : `  saved by: ${s.saved_by ?? "the workspace"}`;
  return `${s.id}  ${s.auth_type.padEnd(20)} ${s.display_name}  ${target}  ${s.status}${s.expires_at ? `  expires ${s.expires_at.slice(0, 10)}` : ""}${sites}${saver}`;
}

/** The secret value: all of stdin when it is piped, otherwise a prompt that
 *  does not echo what is typed. */
export async function readSecretValue(prompt: string, input: NodeJS.ReadStream = process.stdin): Promise<string> {
  if (!input.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of input) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
  }
  const rl = createInterface({ input, output: process.stdout, terminal: true });
  const write = (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput.bind(rl);
  let prompted = false;
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
    if (!prompted) {
      prompted = true;
      write(s);
    }
  };
  const value = await new Promise<string>((done) => rl.question(prompt, done));
  rl.close();
  process.stdout.write("\n");
  return value;
}

export type SecretInput =
  | { kind: "env"; name: string; value: string; hosts: string[]; header?: string; template?: string; displayName?: string }
  | { kind: "mcp"; url: string; token: string; displayName?: string };

/** The POST /vaults/{id}/secrets body for an environment variable or an MCP bearer token. */
export function secretBody(input: SecretInput): object {
  if (input.kind === "mcp") {
    return { display_name: input.displayName ?? new URL(input.url).host, auth: { type: "static_bearer", mcp_server_url: input.url, token: input.token } };
  }
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(input.name)) {
    throw new ApiError(400, "invalid_name", `"${input.name}" is not an environment variable name`);
  }
  if (!input.hosts.length) throw new ApiError(400, "no_hosts", "name at least one --host the secret may be sent to");
  const injection = {
    header: true,
    body: false,
    ...(input.header ? { header_name: input.header } : {}),
    ...(input.template ? { value_template: input.template } : {}),
  };
  return {
    display_name: input.displayName ?? input.name,
    auth: { type: "environment_variable", secret_name: input.name, value: input.value, allowed_hosts: input.hosts, injection_location: injection },
  };
}

export async function listVaults(): Promise<Vault[]> {
  return (await api<{ vaults: Vault[] }>("GET", "/vaults")).vaults;
}

export async function listSecrets(vaultId: string): Promise<VaultSecret[]> {
  return (await api<{ secrets: VaultSecret[] }>("GET", `${vaultPath(vaultId)}/secrets`)).secrets;
}

export async function addSecret(vaultId: string, input: SecretInput): Promise<VaultSecret> {
  return (await api<{ secret: VaultSecret }>("POST", `${vaultPath(vaultId)}/secrets`, secretBody(input))).secret;
}

/** Rotates a secret's value (`value` for environment variables, `token` for
 *  MCP bearer tokens) and/or re-scopes its hosts, keeping its id. */
export async function updateSecret(
  vaultId: string,
  secretId: string,
  patch: { value?: string; token?: string; hosts?: string[]; displayName?: string },
): Promise<VaultSecret> {
  const body = {
    ...(patch.value !== undefined ? { value: patch.value } : {}),
    ...(patch.token !== undefined ? { token: patch.token } : {}),
    ...(patch.hosts !== undefined ? { allowed_hosts: patch.hosts } : {}),
    ...(patch.displayName ? { display_name: patch.displayName } : {}),
  };
  if (!Object.keys(body).length) throw new ApiError(400, "nothing_to_change", "pass a new value, --host, --clear-hosts or --name");
  return (await api<{ secret: VaultSecret }>("PATCH", `${vaultPath(vaultId)}/secrets/${encodeURIComponent(secretId)}`, body)).secret;
}

export async function moveSecrets(intoVault: string, from: string[], dryRun: boolean): Promise<MovedSecret[]> {
  const result = await api<{ secrets: MovedSecret[] }>("POST", `${vaultPath(intoVault)}/secrets/move`, { from, ...(dryRun ? { dry_run: true } : {}) });
  return result.secrets;
}

/** A yes/no question; only an explicit yes counts. */
export function confirmPrompt(question: string): Promise<boolean> {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`${question} [y/N] `, (answer) => {
      rl.close();
      done(/^y(es)?$/i.test(answer.trim()));
    });
  });
}
