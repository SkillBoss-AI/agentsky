import { describe, expect, it } from "vitest";
import { AGENT_TYPE_META, CHATGPT_PLAN_MODELS, CLAUDE_PLAN_MODELS, HARNESS_TRAITS, MAC_MIRROR_HARNESSES, acceptsNativeContext, enforcesNativeToolPolicy,
  enforcesNativeToolPolicyAtAll, isMacMirrorHarness, modelSubscriptionProviderFor, nativePlanLoginOf, nativeSubscriptionAuthentication,
  subscriptionApiFallbackEligible, allowedLlms, type AgentType } from "./index";

describe("enforcesNativeToolPolicy", () => {
  it("answers per harness and execution protocol, in either spelling", () => {
    expect(enforcesNativeToolPolicy("CLAUDE_CODE", "legacy")).toBe(true);
    expect(enforcesNativeToolPolicy("claude_code", "runs")).toBe(false);
    expect(enforcesNativeToolPolicy("CODEX", "legacy")).toBe(true);
    expect(enforcesNativeToolPolicy("codex", "runs")).toBe(true);
  });

  it("answers no for a harness with no trait and for a name that is no harness", () => {
    expect(enforcesNativeToolPolicy("HERMES", "legacy")).toBe(false);
    expect(enforcesNativeToolPolicy("OPENCLAW", "runs")).toBe(false);
    expect(enforcesNativeToolPolicy("constructor", "legacy")).toBe(false);
  });

  it("gives the browser profile to the three harnesses that carry one, and the browser skill to the two without a browser of their own", () => {
    const withProfile = Object.entries(HARNESS_TRAITS).filter(([, traits]) => traits?.browserProfile).map(([name]) => name).sort();
    const withSkill = Object.entries(HARNESS_TRAITS).filter(([, traits]) => traits?.agentBrowserSkill).map(([name]) => name).sort();
    expect(withProfile).toEqual(["claude_code", "codex", "hermes"]);
    expect(withSkill).toEqual(["claude_code", "codex"]);
  });
});

describe("traits that replaced harness-name checks", () => {
  const harnesses = Object.keys(AGENT_TYPE_META) as AgentType[];

  it("names the Mac-mirror harnesses", () => {
    expect([...MAC_MIRROR_HARNESSES].sort()).toEqual(["claude_code", "codex"]);
    expect(isMacMirrorHarness("codex")).toBe(true);
    expect(isMacMirrorHarness("hermes")).toBe(false);
    expect(isMacMirrorHarness(undefined)).toBe(false);
  });

  it("signs in natively exactly where it did before", () => {
    const openai = ["codex", "hermes", "openclaw", "opencode", "pi"];
    for (const harness of harnesses) {
      expect(nativeSubscriptionAuthentication(harness, "openai")).toBe(openai.includes(harness));
      expect(nativeSubscriptionAuthentication(harness, "anthropic")).toBe(harness === "claude_code");
      expect(nativeSubscriptionAuthentication(harness, "cursor")).toBe(true);
    }
  });

  it("falls back to a paid backend exactly where it did before", () => {
    for (const harness of harnesses) {
      for (const llm of allowedLlms[harness] ?? []) {
        const before = modelSubscriptionProviderFor(harness, llm) !== null && llm !== "harness-default"
          && (harness === "muse_code" ? llm === "muse-spark-1.2" : harness === "claude_code" && CLAUDE_PLAN_MODELS.has(llm) || harness === "codex" && CHATGPT_PLAN_MODELS.has(llm));
        expect(subscriptionApiFallbackEligible(harness, llm), `${harness} ${llm}`).toBe(before);
      }
    }
  });

  it("accepts native context and enforces run-protocol approvals only where it did before", () => {
    expect(harnesses.filter((harness) => acceptsNativeContext(harness))).toEqual(["claude_code"]);
    expect(acceptsNativeContext("CLAUDE_CODE")).toBe(true);
    expect(harnesses.filter((harness) => enforcesNativeToolPolicy(harness, "runs"))).toEqual(["codex"]);
    expect(harnesses.filter((harness) => enforcesNativeToolPolicyAtAll(harness)).sort()).toEqual(["claude_code", "codex"]);
    expect(nativePlanLoginOf("CLAUDE_CODE")).toBe("anthropic");
    expect(nativePlanLoginOf("cursor")).toBeNull();
  });
});
