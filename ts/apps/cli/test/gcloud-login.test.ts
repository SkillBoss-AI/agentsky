import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findGcloudLogin, GCLOUD_HOSTS, GCLOUD_SECRET_NAME, gcloudVaultSecret, mintGcloudAccessToken } from "../src/gcloud-login.js";

const dirs: string[] = [];
function gcloudHome(): { home: string; dir: string } {
  const home = mkdtempSync(join(tmpdir(), "sky-gcloud-"));
  dirs.push(home);
  const dir = join(home, ".config", "gcloud");
  mkdirSync(join(dir, "configurations"), { recursive: true });
  return { home, dir };
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const user = (refresh: string) => JSON.stringify({ type: "authorized_user", client_id: "cid", client_secret: "csecret", refresh_token: refresh });

describe("finding the gcloud login", () => {
  it("reads the active configuration's account from gcloud's own store", () => {
    const { home, dir } = gcloudHome();
    writeFileSync(join(dir, "active_config"), "work\n");
    writeFileSync(join(dir, "configurations", "config_work"), "[core]\naccount = ada@example.test\nproject = p\n");
    mkdirSync(join(dir, "legacy_credentials", "ada@example.test"), { recursive: true });
    writeFileSync(join(dir, "legacy_credentials", "ada@example.test", "adc.json"), user("1//account"));
    writeFileSync(join(dir, "application_default_credentials.json"), user("1//adc"));
    const login = findGcloudLogin({}, home);
    expect(login).toMatchObject({ account: "ada@example.test", refreshToken: "1//account", clientId: "cid" });
  });

  it("falls back to the application default login, and leaves a service account key alone", () => {
    const { home, dir } = gcloudHome();
    writeFileSync(join(dir, "application_default_credentials.json"), user("1//adc"));
    expect(findGcloudLogin({}, home)).toMatchObject({ account: null, refreshToken: "1//adc" });
    writeFileSync(join(dir, "application_default_credentials.json"), JSON.stringify({ type: "service_account", private_key: "k" }));
    expect(findGcloudLogin({}, home)).toBeNull();
  });

  it("honors CLOUDSDK_CONFIG and finds nothing without gcloud", () => {
    const { home } = gcloudHome();
    const other = mkdtempSync(join(tmpdir(), "sky-gcloud-cfg-"));
    dirs.push(other);
    writeFileSync(join(other, "application_default_credentials.json"), user("1//elsewhere"));
    expect(findGcloudLogin({ CLOUDSDK_CONFIG: other }, home)?.refreshToken).toBe("1//elsewhere");
    expect(findGcloudLogin({}, join(home, "nobody"))).toBeNull();
  });
});

describe("saving it", () => {
  it("becomes a renewable environment secret sent only to Google API hosts, never storage", () => {
    const login = { account: "ada@example.test", clientId: "cid", clientSecret: "csecret", refreshToken: "1//r", source: "x" };
    const secret = gcloudVaultSecret(login, { accessToken: "ya29.a", expiresAt: "2026-11-15T00:00:00.000Z" });
    expect(secret.auth).toMatchObject({ type: "environment_variable", secret_name: GCLOUD_SECRET_NAME, value: "ya29.a", expires_at: "2026-11-15T00:00:00.000Z" });
    expect(secret.auth.refresh).toMatchObject({ token_endpoint: "https://oauth2.googleapis.com/token", refresh_token: "1//r", token_endpoint_auth: "client_secret_post" });
    expect(secret.auth.allowed_hosts).toEqual([...GCLOUD_HOSTS]);
    expect(secret.auth.allowed_hosts.length).toBeLessThanOrEqual(5);
    expect(secret.auth.allowed_hosts).not.toContain("storage.googleapis.com");
    expect(secret.display_name).not.toContain("1//r");
  });

  it("a refused login names Google's error code, never the grant", async () => {
    const login = { account: null, clientId: "cid", clientSecret: "csecret-xyz", refreshToken: "1//dead-grant", source: "x" };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), { status: 400 }));
    const error = await mintGcloudAccessToken(login, fetchImpl as unknown as typeof fetch).catch((e: Error) => e);
    expect(String(error)).toContain("invalid_grant");
    for (const value of ["1//dead-grant", "csecret-xyz"]) expect(String(error)).not.toContain(value);
  });

  it("mints a first access token with the expiry Google gives", async () => {
    const login = { account: null, clientId: "cid", clientSecret: "cs", refreshToken: "1//ok", source: "x" };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ access_token: "ya29.fresh", expires_in: 3599 }), { status: 200 }));
    const minted = await mintGcloudAccessToken(login, fetchImpl as unknown as typeof fetch);
    expect(minted.accessToken).toBe("ya29.fresh");
    expect(Date.parse(minted.expiresAt) - Date.now()).toBeGreaterThan(3500_000);
  });
});
