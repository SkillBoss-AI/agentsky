import { describe, expect, it } from "vitest";
import { buildConfig, DEFAULT_API_URL, DEFAULT_ISSUER_URL, resolveEndpoint } from "../src/config";
import { loadCredential, saveCredential, validApiKey } from "../src/auth";
import { MemoryStore } from "./dom";

describe("endpoint rules", () => {
  it("defaults to the AgentSky API and sign-in service", () => {
    const { config, problems } = buildConfig({});
    expect(config.apiUrl).toBe(DEFAULT_API_URL);
    expect(config.issuerUrl).toBe(DEFAULT_ISSUER_URL);
    expect(config.clientId).toBe("");
    expect(problems).toEqual([]);
  });

  it("accepts a local backend on any loopback name and port", () => {
    for (const url of ["http://localhost:3000/v1", "http://127.0.0.1:43123/v1/", "https://[::1]:8443/v1", "http://api.localhost:3000/v1"]) {
      expect(resolveEndpoint("api", url), url).toEqual({ url: url.replace(/\/$/, "") });
    }
    expect(resolveEndpoint("issuer", "http://localhost:3003")).toEqual({ url: "http://localhost:3003" });
  });

  it("accepts only AgentSky's own hosts elsewhere, over https on the default port", () => {
    expect(resolveEndpoint("api", "https://api.agentsky.dev/v1")).toEqual({ url: "https://api.agentsky.dev/v1" });
    expect(resolveEndpoint("api", "https://api.example.com/v1")).toMatchObject({ error: expect.stringContaining("not allowed") });
    expect(resolveEndpoint("api", "http://api.agentsky.dev/v1")).toMatchObject({ error: expect.stringContaining("https") });
    expect(resolveEndpoint("api", "https://api.agentsky.dev:8443/v1")).toMatchObject({ error: expect.stringContaining("default port") });
    expect(resolveEndpoint("api", "https://api.agentsky.dev.evil.test/v1")).toMatchObject({ error: expect.stringContaining("not allowed") });
    expect(resolveEndpoint("issuer", "https://api.agentsky.dev")).toMatchObject({ error: expect.stringContaining("not allowed") });
    expect(resolveEndpoint("api", "https://user:pw@api.agentsky.dev/v1")).toMatchObject({ error: expect.stringContaining("credentials") });
    expect(resolveEndpoint("api", "http://localhost:3000/api")).toMatchObject({ error: expect.stringContaining("/v1") });
  });

  it("falls back to AgentSky and lists what it refused instead of moving silently", () => {
    const { config, problems } = buildConfig({ apiUrl: "https://elsewhere.test/v1", clientId: "not-an-app", brandName: "Forked", storageKey: "forked" });
    expect(config.apiUrl).toBe(DEFAULT_API_URL);
    expect(config.clientId).toBe("");
    expect(config.brand).toEqual({ name: "Forked", storageKey: "forked" });
    expect(problems).toHaveLength(2);
  });
});

describe("credentials", () => {
  it("recognises an API key and refuses anything else", () => {
    expect(validApiKey("ast_mockkey_0123456789abcdefghij")).toBe(true);
    expect(validApiKey("hello world")).toBe(false);
    expect(validApiKey("ast_short")).toBe(false);
  });

  it("drops a stored credential bound to another API, issuer or app", () => {
    const store = new MemoryStore();
    const local = buildConfig({ apiUrl: "http://localhost:3000/v1", issuerUrl: "http://localhost:3003", clientId: "app_0123456789abcdef01234567" }).config;
    saveCredential(local, store, { kind: "oauth", accessToken: "a", refreshToken: "r", expiresAt: 0, clientId: local.clientId, apiUrl: local.apiUrl, issuerUrl: local.issuerUrl });
    expect(loadCredential(local, store)?.kind).toBe("oauth");
    const other = buildConfig({ apiUrl: "http://127.0.0.1:3000/v1", issuerUrl: "http://localhost:3003", clientId: local.clientId }).config;
    expect(loadCredential(other, store)).toBeNull();
    expect(store.map.size).toBe(0);

    saveCredential(local, store, { kind: "oauth", accessToken: "a", refreshToken: "r", expiresAt: 0, clientId: local.clientId, apiUrl: local.apiUrl, issuerUrl: local.issuerUrl });
    const otherApp = buildConfig({ apiUrl: local.apiUrl, issuerUrl: local.issuerUrl, clientId: "app_ffffffffffffffffffffffff" }).config;
    expect(loadCredential(otherApp, store)).toBeNull();
  });

  it("keeps two forks' credentials apart on one origin", () => {
    const store = new MemoryStore();
    const a = buildConfig({ storageKey: "fork-a" }).config;
    const b = buildConfig({ storageKey: "fork-b" }).config;
    saveCredential(a, store, { kind: "api_key", apiKey: "ast_mockkey_0123456789abcdefghij", apiUrl: a.apiUrl });
    expect(loadCredential(a, store)?.kind).toBe("api_key");
    expect(loadCredential(b, store)).toBeNull();
  });
});
