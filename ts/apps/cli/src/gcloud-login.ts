// The person's local gcloud login, saved to their vault by `sky setup secrets`, so a cloud session
// reaches Google Cloud as them. What is saved is the login's refresh grant: the platform renews the access token
// (the vault's refresh job) and the sandbox's egress sets it as the Authorization header on the Google API hosts
// below. The sandbox itself only ever sees a placeholder in GOOGLE_OAUTH_ACCESS_TOKEN.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The vault name the login is saved under, and the variable whose placeholder the sandbox sees. */
export const GCLOUD_SECRET_NAME = "GOOGLE_OAUTH_ACCESS_TOKEN";
export const GCLOUD_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

/**
 * The Google API hosts the access token is sent to. Each counts toward a sandbox's ten credential hosts, so the list
 * is kept short; `sky vault secret rotate --host` changes it per person. `storage.googleapis.com` is left out on
 * purpose: the platform's own downloads use it, and a header set there would reach them too.
 */
export const GCLOUD_HOSTS = [
  "cloudresourcemanager.googleapis.com",
  "compute.googleapis.com",
  "run.googleapis.com",
  "logging.googleapis.com",
  "iam.googleapis.com",
] as const;

/** A gcloud user login: who it is, and the refresh grant gcloud itself holds. */
export type GcloudLogin = {
  account: string | null;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  /** Where it was read, for the person; never printed with its contents. */
  source: string;
};

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

function iniValue(text: string, section: string, key: string): string | null {
  let inSection = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      inSection = line === `[${section}]`;
      continue;
    }
    if (!inSection) continue;
    const match = /^([^=]+?)\s*=\s*(.*)$/.exec(line);
    if (match && match[1] === key) return match[2].trim() || null;
  }
  return null;
}

function authorizedUser(raw: unknown, account: string | null, source: string): GcloudLogin | null {
  if (!raw || typeof raw !== "object") return null;
  const cred = raw as Record<string, unknown>;
  if (cred.type !== "authorized_user") return null;
  const { client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken } = cred;
  if (typeof clientId !== "string" || typeof clientSecret !== "string" || typeof refreshToken !== "string") return null;
  if (!clientId || !clientSecret || !refreshToken) return null;
  return { account, clientId, clientSecret, refreshToken, source };
}

/** gcloud's configuration folder: `CLOUDSDK_CONFIG`, else `~/.config/gcloud`. */
export function gcloudConfigDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  return env.CLOUDSDK_CONFIG?.trim() || join(home, ".config", "gcloud");
}

/**
 * The login gcloud uses on this computer: the active configuration's account (`gcloud auth login`, kept by gcloud
 * under `legacy_credentials/<account>/adc.json`), else the application default login (`gcloud auth
 * application-default login`). A service account key is not a person's login and is left alone. Null when neither
 * is there.
 */
export function findGcloudLogin(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): GcloudLogin | null {
  const dir = gcloudConfigDir(env, home);
  if (!existsSync(dir)) return null;
  let config = env.CLOUDSDK_ACTIVE_CONFIG_NAME?.trim();
  if (!config) {
    try {
      config = readFileSync(join(dir, "active_config"), "utf8").trim() || "default";
    } catch {
      config = "default";
    }
  }
  let account = env.CLOUDSDK_CORE_ACCOUNT?.trim() || null;
  if (!account) {
    try {
      account = iniValue(readFileSync(join(dir, "configurations", `config_${config}`), "utf8"), "core", "account");
    } catch {
      account = null;
    }
  }
  if (account && !/[\\/]|^\.\.?$/.test(account)) {
    const legacy = join(dir, "legacy_credentials", account, "adc.json");
    const found = authorizedUser(readJson(legacy), account, legacy);
    if (found) return found;
  }
  const adc = join(dir, "application_default_credentials.json");
  return authorizedUser(readJson(adc), account, adc);
}

/** A fresh access token for the login, from Google's token endpoint, so the vault starts with one that works. */
export async function mintGcloudAccessToken(login: GcloudLogin, fetchImpl: typeof fetch = fetch): Promise<{ accessToken: string; expiresAt: string }> {
  const res = await fetchImpl(GCLOUD_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: login.refreshToken, client_id: login.clientId, client_secret: login.clientSecret }),
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: unknown; expires_in?: unknown; error?: unknown };
  if (!res.ok || typeof body.access_token !== "string" || !body.access_token) {
    // Google's error code only (e.g. invalid_grant); the response never carries the grant back.
    throw new Error(`Google refused the gcloud login (${typeof body.error === "string" ? body.error : `http ${res.status}`}); run \`gcloud auth login\` and try again`);
  }
  const seconds = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : 3600;
  return { accessToken: body.access_token, expiresAt: new Date(Date.now() + seconds * 1000).toISOString() };
}

/** The vault secret the login is saved as: an environment variable sent as a bearer to the Google API hosts, with
 *  the refresh grant the platform renews it by. */
export function gcloudVaultSecret(login: GcloudLogin, minted: { accessToken: string; expiresAt: string }) {
  return {
    display_name: login.account ? `gcloud (${login.account})` : "gcloud",
    auth: {
      type: "environment_variable" as const,
      secret_name: GCLOUD_SECRET_NAME,
      value: minted.accessToken,
      allowed_hosts: [...GCLOUD_HOSTS],
      injection_location: { header: true, body: false, header_name: "Authorization", value_template: "Bearer {secret}" },
      expires_at: minted.expiresAt,
      refresh: {
        token_endpoint: GCLOUD_TOKEN_ENDPOINT,
        client_id: login.clientId,
        client_secret: login.clientSecret,
        refresh_token: login.refreshToken,
        token_endpoint_auth: "client_secret_post" as const,
      },
    },
  };
}
