import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn());
vi.mock("../src/api.js", async () => ({ ...(await vi.importActual<object>("../src/api.js")), api }));

const {
  claimCreditInvite,
  inviteCode,
  linkToken,
  listAppGrants,
  renderAppGrant,
  renderCreditInviteClaim,
  revokeAppGrant,
  sendViaLink,
  stopViaLink,
  unsubscribeMarketing,
} = await import("../src/account-access.js");

const TOKEN = "AbCdEfGhIjKlMnOpQrStUv";

beforeEach(() => {
  api.mockReset();
  api.mockResolvedValue({});
});

describe("share links", () => {
  it("takes a token or the /s/<token> URL it came in", () => {
    expect(linkToken(TOKEN)).toBe(TOKEN);
    expect(linkToken(`https://platform.agentsky.dev/s/${TOKEN}`)).toBe(TOKEN);
    expect(linkToken(`https://platform.agentsky.dev/s/${TOKEN}/?x=1`)).toBe(TOKEN);
    expect(() => linkToken("https://example.com/nope")).toThrow(/share link/);
  });

  it("sends with the given idempotency key and stops through the link routes", async () => {
    await sendViaLink(`https://platform.agentsky.dev/s/${TOKEN}`, "hello", "key-1");
    expect(api).toHaveBeenCalledWith("POST", `/links/${TOKEN}/messages`, { text: "hello" }, { idempotencyKey: "key-1" });

    await stopViaLink(TOKEN);
    expect(api).toHaveBeenLastCalledWith("POST", `/links/${TOKEN}/interrupt`);
  });
});

describe("credit invites", () => {
  it("claims the code from an /i/<code> URL", async () => {
    api.mockResolvedValue({ status: "granted", amount_usd: 20 });

    const claim = await claimCreditInvite("https://agentsky.dev/i/sky-abc123");

    expect(api).toHaveBeenCalledWith("POST", "/billing/credit-invites/claim", { code: "sky-abc123" });
    expect(renderCreditInviteClaim(claim)).toBe("Added $20.00 of credit to your balance");
    expect(renderCreditInviteClaim({ status: "already_claimed", amount_usd: 5 })).toMatch(/Already claimed/);
    expect(inviteCode(" sky-x ")).toBe("sky-x");
    expect(() => inviteCode("  ")).toThrow(/credit invite/);
  });
});

describe("apps with access", () => {
  it("lists and revokes the caller's own grants", async () => {
    api.mockResolvedValue({ oauth_grants: [{ client_id: "app_1", name: "Notes", scopes: ["openid", "read"], review_status: "unreviewed", allowed_at: "2026-10-01T00:00:00.000Z" }] });

    const grants = await listAppGrants();
    expect(api).toHaveBeenCalledWith("GET", "/oauth_grants");
    expect(renderAppGrant(grants[0])).toBe("app_1  Notes  openid read  since 2026-10-01  (unreviewed)");

    await revokeAppGrant("app_1");
    expect(api).toHaveBeenLastCalledWith("DELETE", "/oauth_grants/app_1");
  });
});

describe("marketing email", () => {
  it("unsubscribes through the notification preferences", async () => {
    api.mockResolvedValue({ notification_preferences: { email: { needs_you: true, done: false, marketing: false }, push: {} } });

    expect(await unsubscribeMarketing()).toEqual({ marketing: false });
    expect(api).toHaveBeenCalledWith("PATCH", "/notification-preferences", { email: { marketing: false } });
  });
});
