// CLI config: ~/.config/sky/config.json, env-overridable for CI
// (SKY_API_TOKEN / SKY_API_URL / SKY_CONSOLE_URL — no config file needed).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type CliConfig = {
  apiBase?: string;
  consoleBase?: string;
  token?: string;
  currentUniverse?: string;
  email?: string;
};

const DEFAULT_API_BASE = "https://api.agentsky.dev/v1";
const DEFAULT_CONSOLE_BASE = "https://agentsky.dev";

export function configPath(): string {
  return join(process.env.SKY_CONFIG_DIR ?? join(homedir(), ".config", "sky"), "config.json");
}

export function loadConfig(): CliConfig {
  try {
    return JSON.parse(readFileSync(configPath(), "utf8")) as CliConfig;
  } catch {
    return {};
  }
}

export function saveConfig(config: CliConfig): void {
  const path = configPath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

export function apiBase(): string {
  return (process.env.SKY_API_URL ?? loadConfig().apiBase ?? DEFAULT_API_BASE).replace(/\/$/, "");
}

/**
 * Origin of the login consent page: a web route, not an API route, so it is never
 * reachable under {@link apiBase}. On the hosted service it is the consumer site,
 * because some home networks block the developer console's host.
 */
export function consoleBase(): string {
  const configured = process.env.SKY_CONSOLE_URL ?? loadConfig().consoleBase;
  if (configured) return configured.replace(/\/$/, "");
  const api = apiBase();
  if (api === DEFAULT_API_BASE) return DEFAULT_CONSOLE_BASE;
  return api.replace(/\/(?:api\/)?v1$/, "") || api;
}

export function apiToken(): string | undefined {
  return process.env.SKY_API_TOKEN ?? loadConfig().token;
}

export function currentUniverse(): string | undefined {
  return process.env.SKY_WORKSPACE ?? process.env.SKY_UNIVERSE ?? loadConfig().currentUniverse;
}
