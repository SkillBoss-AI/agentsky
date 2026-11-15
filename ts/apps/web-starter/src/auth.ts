// Who the app acts as: a pasted API key (local development) or a registered app's sign-in (authorization code with
// PKCE at the AgentSky sign-in service). A credential is bound to the API and issuer it was obtained from, so a
// build pointed somewhere else never sends it there.
import type { StarterConfig } from "./config";

export type Credential =
  | { kind: "api_key"; apiKey: string; apiUrl: string }
  | { kind: "oauth"; accessToken: string; refreshToken: string | null; expiresAt: number; clientId: string; apiUrl: string; issuerUrl: string };

/** The browser storage this app uses. Session storage: closing the tab signs out. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const credentialKey = (config: StarterConfig) => `${config.brand.storageKey}:credential`;
const pendingKey = (config: StarterConfig) => `${config.brand.storageKey}:oauth-pending`;
const workspaceKey = (config: StarterConfig) => `${config.brand.storageKey}:workspace`;

/** API keys are `ast_…` (or a partner prefix ending in `_`); anything with whitespace or too short is refused. */
export function validApiKey(value: string): boolean {
  return /^[a-z][a-z0-9]{1,15}_[A-Za-z0-9_-]{16,}$/.test(value.trim());
}

export function loadCredential(config: StarterConfig, store: KeyValueStore): Credential | null {
  const raw = store.getItem(credentialKey(config));
  if (!raw) return null;
  try {
    const credential = JSON.parse(raw) as Credential;
    // Bound to its backend: a credential from another API or issuer is dropped, never sent.
    if (credential.apiUrl !== config.apiUrl) return clear(config, store);
    if (credential.kind === "oauth" && (credential.issuerUrl !== config.issuerUrl || credential.clientId !== config.clientId)) return clear(config, store);
    if (credential.kind === "api_key" && !validApiKey(credential.apiKey)) return clear(config, store);
    return credential;
  } catch {
    return clear(config, store);
  }
}

function clear(config: StarterConfig, store: KeyValueStore): null {
  store.removeItem(credentialKey(config));
  return null;
}

export function saveCredential(config: StarterConfig, store: KeyValueStore, credential: Credential): void {
  store.setItem(credentialKey(config), JSON.stringify(credential));
}

export function forgetCredential(config: StarterConfig, store: KeyValueStore): void {
  store.removeItem(credentialKey(config));
  store.removeItem(pendingKey(config));
  store.removeItem(workspaceKey(config));
}

export function loadWorkspace(config: StarterConfig, store: KeyValueStore): string | null {
  return store.getItem(workspaceKey(config));
}

export function saveWorkspace(config: StarterConfig, store: KeyValueStore, slug: string): void {
  store.setItem(workspaceKey(config), slug);
}

export function bearer(credential: Credential): string {
  return credential.kind === "api_key" ? credential.apiKey.trim() : credential.accessToken;
}

// ---------------------------------------------------------------------------
// OAuth: authorization code + PKCE (S256), as POST /v1/oauth_clients documents for a registered app.
// ---------------------------------------------------------------------------

function base64url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function pkcePair(random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer> = (b) => crypto.getRandomValues(b)): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64url(random(new Uint8Array(32)));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return { verifier, challenge: base64url(digest) };
}

/** Where the issuer sends the person back: this page, without its query. Register exactly this as a redirect URI. */
export function redirectUri(location: Pick<Location, "origin" | "pathname">): string {
  return `${location.origin}${location.pathname}`;
}

/** The authorize URL to send the person to, after remembering the verifier and state for the return. */
export async function beginSignIn(config: StarterConfig, store: KeyValueStore, location: Pick<Location, "origin" | "pathname">): Promise<string> {
  if (!config.clientId) throw new Error("This build has no registered app: set VITE_AGENTSKY_CLIENT_ID, or paste an API key.");
  const { verifier, challenge } = await pkcePair();
  const state = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const redirect = redirectUri(location);
  store.setItem(pendingKey(config), JSON.stringify({ verifier, state, redirect }));
  const query = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: redirect,
    scope: config.scopes.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: config.apiUrl,
  });
  return `${config.issuerUrl}/api/auth/oauth2/authorize?${query}`;
}

type TokenAnswer = { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };

async function tokenRequest(config: StarterConfig, fetcher: typeof fetch, form: Record<string, string>): Promise<TokenAnswer> {
  const response = await fetcher(`${config.issuerUrl}/api/auth/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ client_id: config.clientId, resource: config.apiUrl, ...form }).toString(),
  });
  const body = (await response.json().catch(() => ({}))) as TokenAnswer;
  if (!response.ok || !body.access_token) throw new Error(body.error_description || body.error || `sign-in service answered ${response.status}`);
  return body;
}

function oauthCredential(config: StarterConfig, answer: TokenAnswer, previousRefresh: string | null, now: number): Credential {
  return {
    kind: "oauth",
    accessToken: answer.access_token!,
    refreshToken: answer.refresh_token ?? previousRefresh,
    expiresAt: now + (answer.expires_in ?? 3600) * 1000,
    clientId: config.clientId,
    apiUrl: config.apiUrl,
    issuerUrl: config.issuerUrl,
  };
}

/**
 * Finishes a sign-in when this page is the redirect: checks state, exchanges the code with its verifier, and
 * returns the credential. Returns null when the URL carries no sign-in answer. Throws when the person declined,
 * the state does not match, or the exchange failed.
 */
export async function completeSignIn(config: StarterConfig, store: KeyValueStore, search: string, fetcher: typeof fetch, now = Date.now()): Promise<Credential | null> {
  const params = new URLSearchParams(search);
  const code = params.get("code");
  const error = params.get("error");
  if (!code && !error) return null;
  const pending = store.getItem(pendingKey(config));
  store.removeItem(pendingKey(config));
  if (error) throw new Error(params.get("error_description") || (error === "access_denied" ? "You did not allow the app." : error));
  const saved = pending ? (JSON.parse(pending) as { verifier: string; state: string; redirect: string }) : null;
  if (!saved || saved.state !== params.get("state")) throw new Error("This sign-in answer was not started here. Sign in again.");
  const answer = await tokenRequest(config, fetcher, { grant_type: "authorization_code", code: code!, redirect_uri: saved.redirect, code_verifier: saved.verifier });
  return oauthCredential(config, answer, null, now);
}

/** A new access token for an app credential, or null when it cannot be refreshed (the person must sign in again). */
export async function refreshCredential(config: StarterConfig, credential: Credential, fetcher: typeof fetch, now = Date.now()): Promise<Credential | null> {
  if (credential.kind !== "oauth" || !credential.refreshToken) return null;
  try {
    return oauthCredential(config, await tokenRequest(config, fetcher, { grant_type: "refresh_token", refresh_token: credential.refreshToken }), credential.refreshToken, now);
  } catch {
    return null;
  }
}

/** Ends an app sign-in at the issuer (the refresh token stops working). An API key is only forgotten here: revoke it on the Developer page. */
export async function revokeCredential(config: StarterConfig, credential: Credential, fetcher: typeof fetch): Promise<void> {
  if (credential.kind !== "oauth" || !credential.refreshToken) return;
  await fetcher(`${config.issuerUrl}/api/auth/oauth2/revoke`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: credential.refreshToken, token_type_hint: "refresh_token", client_id: config.clientId }).toString(),
  }).catch(() => undefined);
}
