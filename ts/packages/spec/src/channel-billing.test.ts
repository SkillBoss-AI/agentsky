import { expect, it } from "vitest";
import { channelBillingNotice } from "./channel-billing";
const origin = "https://agentsky.dev";
it.each(["NO_CREDITS", "insufficient_credits", "payment_setup_required", "workspace_wallet_empty", "workspace_wallet_unavailable", "workspace_payer_required", "workspace_payer_unavailable"])("keeps unavailable funding projection %s free of a misleading payment link", code => {
  const known = channelBillingNotice({ code, origin, workspaceSlug: "authorized-team", fundingUnavailable: true, started: true });
  expect(known).toContain("Settings → Members → Workspace billing");
  expect(known).not.toMatch(/https?:\/\/[^\s]*settings|Add credit:/);
  const unknown = channelBillingNotice({ code, origin, fundingUnavailable: true });
  expect(unknown).toContain("who pays for this task");
  expect(unknown).not.toContain("Workspace billing");
  expect(unknown).not.toContain("/settings");
  expect(unknown).toContain("send your request again");
});
it("keeps member-limit reason, action and recovery distinct from credit funding", () => {
  const text = channelBillingNotice({ code: "member_limit_reached", origin, workspaceSlug: "authorized-team", fundingUnavailable: true });
  expect(text).toContain("member running this reached their workspace spending limit");
  expect(text).toContain("admin of workspace authorized-team");
  expect(text).toContain("raise that member's limit");
  expect(text).not.toMatch(/Add credit|adding credit|Workspace billing|\/settings/);
});
it("keeps the same-session budget link and never replaces a missing session with a funding URL", () => {
  expect(channelBillingNotice({ code: "budget_reached", origin, sessionId: "same-session", fundingUnavailable: true })).toContain("/playground/session/same-session");
  const missing = channelBillingNotice({ code: "budget_reached", origin, fundingUnavailable: true });
  expect(missing).toContain("raise or remove its budget");
  expect(missing).not.toMatch(/Add credit|Workspace billing|\/settings/);
});

it.each([
  ["member_limit_reached", false], ["member_limit_reached", true],
  ["budget_reached", false], ["budget_reached", true],
] as const)("preserves whether %s has an existing session to continue: started=%s", (code, started) => {
  const text = channelBillingNotice({ code, origin, sessionId: "same-session", fundingUnavailable: true, started });
  if (started) {
    expect(text).toContain("Then send 'continue'.");
    expect(text).not.toContain("send your request again");
  } else {
    expect(text).toContain("Then send your request again.");
    expect(text).not.toContain("'continue'");
  }
});

it("says a wallet with no credit in one short line, with the link where the person may fund it", () => {
  expect(channelBillingNotice({ code: "insufficient_credits", origin, started: true })).toBe(`Out of credit. Add credit: ${origin}/settings?tab=billing. Then send 'continue'.`);
});

it("translates every line for a person who chose Chinese", () => {
  const text = channelBillingNotice({ code: "insufficient_credits", origin, started: true, language: "zh" });
  expect(text).toContain("余额已用完");
  expect(text).toContain("continue");
  expect(text).not.toContain("Out of credit");
});
