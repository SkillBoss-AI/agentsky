/**
 * activity-lines unit tests.
 *
 * Evidence contract:
 * - Known tool (by any alias) → its specific canonical key
 * - Unknown tool → generic key (NEVER model text or undefined)
 * - Every category's failure renders a distinct error key, error tone, and a
 *   failure-worded English string (never success wording) — review rule D2
 * - A locale registered at runtime resolves, and falls back to en per BCP-47
 * - en.json resolves every key the built-in renderers can produce
 */

import { describe, expect, it } from "vitest";
import {
  renderActivity,
  createTranslate,
  getRegisteredLocales,
  registerLocale,
  CANONICAL_TOOL_ALIASES,
  TOOL_LOOKUP,
  toCanonical,
  toCanonicalApp,
  activityLinesToDisplay,
  getRendererUsageCounts,
} from "../index";
import type { ActivityEvent } from "../core";
import { LOCALE_BUNDLES } from "../locales/index";

/**
 * One representative alias per canonical name, paired with the locale-key
 * family its renderer emits (terminal uses the "run" family, not "terminal").
 */
const CANONICAL_KEY_FAMILY: Record<string, string> = {
  terminal: "activity.run",
};

function keyFamily(canonical: string): string {
  return CANONICAL_KEY_FAMILY[canonical] ?? `activity.${canonical}`;
}

// ── Locale bundle coverage ─────────────────────────────────────────────────

describe("locale bundle coverage", () => {
  it("en is the only bundled locale (E13: no non-English bundles committed)", () => {
    expect(Object.keys(LOCALE_BUNDLES)).toEqual(["en"]);
  });

  it("every key producible by built-in renderers resolves in the en bundle", () => {
    const t = createTranslate("en");
    const enKeys = new Set(Object.keys(LOCALE_BUNDLES.en ?? {}));
    const phases: ActivityEvent[] = [];
    for (const canonical of Object.keys(CANONICAL_TOOL_ALIASES)) {
      const alias = CANONICAL_TOOL_ALIASES[canonical]?.[0] ?? canonical;
      phases.push(
        { tool: alias, phase: "start", target: "t", count: 1 },
        { tool: alias, phase: "end", target: "t", count: 1, ok: true },
        { tool: alias, phase: "end", target: "t", count: 1, ok: false },
      );
    }
    // Terminal with no command line exercises the plain-run family.
    phases.push(
      { tool: "bash", phase: "start" },
      { tool: "bash", phase: "end", ok: true },
      { tool: "bash", phase: "end", ok: false },
    );
    // Unknown tool exercises the generic fallback family.
    phases.push(
      { tool: "totally_unknown_tool", phase: "start" },
      { tool: "totally_unknown_tool", phase: "end", ok: true },
      { tool: "totally_unknown_tool", phase: "end", ok: false },
    );

    const missing: string[] = [];
    for (const event of phases) {
      const line = renderActivity(event);
      if (!enKeys.has(line.key)) missing.push(`${event.tool}/${event.phase}: ${line.key}`);
      // A resolved key never renders as the raw key itself.
      expect(t(line.key, line.params)).not.toBe(line.key);
    }
    expect(missing, `Renderer keys absent from en.json: ${missing.join(", ")}`).toEqual([]);
  });
});

// ── D2: failure states across every category ───────────────────────────────

describe("D2 — every category renders a real failure state", () => {
  const canonicals = Object.keys(CANONICAL_TOOL_ALIASES);

  it.each(canonicals)(
    "%s end/ok=false → dedicated .end.error key, error tone, failure wording",
    (canonical) => {
      const alias = CANONICAL_TOOL_ALIASES[canonical]?.[0] ?? canonical;
      const failure = renderActivity({
        tool: alias,
        phase: "end",
        target: "subject",
        count: 3,
        ok: false,
      });
      const success = renderActivity({
        tool: alias,
        phase: "end",
        target: "subject",
        count: 3,
        ok: true,
      });

      expect(failure.key).toBe(`${keyFamily(canonical)}.end.error`);
      expect(failure.tone).toBe("error");
      // The failure must not reuse the success key — that was the D2 defect.
      expect(failure.key).not.toBe(success.key);

      const t = createTranslate("en");
      const failureText = t(failure.key, failure.params);
      const successText = t(success.key, success.params);
      expect(failureText).not.toBe(successText);
      expect(failureText).toMatch(/fail|error/i);
    },
  );

  it("unknown tool end/ok=false → generic error key with failure wording", () => {
    const line = renderActivity({ tool: "mystery_op", phase: "end", ok: false });
    expect(line.key).toBe("activity.generic.end.error");
    expect(line.tone).toBe("error");
    expect(createTranslate("en")(line.key, line.params)).toMatch(/failed/i);
  });

  it("a failed search reports failure, not a result count or an empty result", () => {
    const line = renderActivity({ tool: "grep", phase: "end", count: 0, ok: false });
    expect(line.key).toBe("activity.search.end.error");
    expect(line.tone).toBe("error");
    expect(line.key).not.toBe("activity.search.end.empty");
  });

  it("distinguishes a recorded success from an unknown result", () => {
    const explicit = renderActivity({ tool: "write", phase: "end", target: "a.ts", ok: true });
    const unknown = renderActivity({ tool: "write", phase: "end", target: "a.ts" });
    expect(explicit.key).toBe("activity.write.end");
    expect(unknown.key).toBe("activity.end.unknown");
    expect(unknown.tone).toBe("default");
  });

  it.each([...canonicals, "unregistered_operation"])(
    "%s without a result does not claim success or output counts",
    tool => {
      const line = renderActivity({tool, phase: "end", target: "example", count: 99, sizeKB: 72});
      expect(createTranslate("en")(line.key, line.params)).toBe("No result recorded");
      expect(line.tone).toBe("default");
      expect(line.params).toBeUndefined();
    },
  );

  it("retains renderer usage counting for an unknown result", () => {
    const before = getRendererUsageCounts().get("read") ?? 0;
    renderActivity({tool: "read", phase: "end"});
    expect(getRendererUsageCounts().get("read")).toBe(before + 1);
  });
});

// ── toCanonical ────────────────────────────────────────────────────────────

describe("toCanonical", () => {
  it("lowercases and maps known alias", () => {
    expect(toCanonical("Read")).toBe("read");
    expect(toCanonical("read_file")).toBe("read");
    expect(toCanonical("WebSearch")).toBe("web_search");
    expect(toCanonical("exec_command")).toBe("terminal");
    expect(toCanonical("apply_patch")).toBe("edit");
  });

  it("returns normalised name for unknown tools", () => {
    expect(toCanonical("my_custom_tool")).toBe("my_custom_tool");
  });

  it("handles empty string without crashing", () => {
    expect(toCanonical("")).toBe("tool");
  });
});

// ── toCanonicalApp ─────────────────────────────────────────────────────────

describe("toCanonicalApp", () => {
  // toCanonicalApp is now equivalent to toCanonical: the seven tyny-specific
  // categories (task, doc, email, git, metric, browse, comment) that it once
  // needed to exclude are no longer in CANONICAL_TOOL_ALIASES.
  it("maps all 10 categories correctly (identical to toCanonical)", () => {
    expect(toCanonicalApp("Read")).toBe("read");
    expect(toCanonicalApp("read_file")).toBe("read");
    expect(toCanonicalApp("Write")).toBe("write");
    expect(toCanonicalApp("write_file")).toBe("write");
    expect(toCanonicalApp("Edit")).toBe("edit");
    expect(toCanonicalApp("apply_patch")).toBe("edit");
    expect(toCanonicalApp("Grep")).toBe("search");
    expect(toCanonicalApp("Glob")).toBe("search");
    expect(toCanonicalApp("WebSearch")).toBe("web_search");
    expect(toCanonicalApp("WebFetch")).toBe("web_fetch");
    expect(toCanonicalApp("Bash")).toBe("terminal");
    expect(toCanonicalApp("exec_command")).toBe("terminal");
    expect(toCanonicalApp("agent")).toBe("delegate");
    expect(toCanonicalApp("delegate_task")).toBe("delegate");
    expect(toCanonicalApp("spawn_agent")).toBe("delegate");
    expect(toCanonicalApp("skill")).toBe("skill");
    expect(toCanonicalApp("todo_write")).toBe("todo");
  });

  it("returns normalized raw name for aliases no longer in the table", () => {
    // These were tyny-specific aliases removed from CANONICAL_TOOL_ALIASES.
    // They fall through to their raw normalized form, not a mapped canonical.
    expect(toCanonicalApp("tyctl_task")).toBe("tyctl_task");
    expect(toCanonicalApp("tyctl_doc")).toBe("tyctl_doc");
    expect(toCanonicalApp("dashboard")).toBe("dashboard");
    expect(toCanonicalApp("browser")).toBe("browser");
  });

  it("returns normalized raw name for unknown tools", () => {
    expect(toCanonicalApp("my_custom_tool")).toBe("my_custom_tool");
  });

  it("handles empty string without crashing", () => {
    expect(toCanonicalApp("")).toBe("tool");
  });
});

// ── TOOL_LOOKUP coverage ────────────────────────────────────────────────────

describe("TOOL_LOOKUP", () => {
  it("every alias in CANONICAL_TOOL_ALIASES is reachable via TOOL_LOOKUP", () => {
    for (const [canonical, aliases] of Object.entries(CANONICAL_TOOL_ALIASES)) {
      for (const alias of aliases) {
        expect(TOOL_LOOKUP.get(alias), `alias "${alias}" missing from TOOL_LOOKUP`).toBe(
          canonical,
        );
      }
    }
  });
});

// ── renderActivity — known tools ───────────────────────────────────────────

describe("renderActivity — known tools", () => {
  it("Read → activity.read.start on start phase", () => {
    const line = renderActivity({ tool: "Read", phase: "start", target: "config.ts" });
    expect(line.key).toBe("activity.read.start");
  });

  it("Read → activity.read.end on end phase", () => {
    const line = renderActivity({ tool: "Read", phase: "end", target: "config.ts", ok: true });
    expect(line.key).toBe("activity.read.end");
  });

  it("Read with ok=false → activity.read.end.error with error tone", () => {
    const line = renderActivity({ tool: "Read", phase: "end", target: "missing.ts", ok: false });
    expect(line.key).toBe("activity.read.end.error");
    expect(line.tone).toBe("error");
  });

  it("Read with ok=false and sizeKB → error key wins over sized key", () => {
    const line = renderActivity({ tool: "Read", phase: "end", target: "f.ts", ok: false, sizeKB: 5 });
    expect(line.key).toBe("activity.read.end.error");
    expect(line.tone).toBe("error");
  });

  it("read_file alias resolves to same renderer as Read", () => {
    const line = renderActivity({ tool: "read_file", phase: "start" });
    expect(line.key).toBe("activity.read.start");
  });

  it("Read with sizeKB → sized key", () => {
    const line = renderActivity({ tool: "Read", phase: "end", target: "big.ts", sizeKB: 12.3, ok: true });
    expect(line.key).toBe("activity.read.end.sized");
    expect(line.params?.sizeKB).toBe(12.3);
  });

  it("Write → activity.write.start on start phase", () => {
    const line = renderActivity({ tool: "Write", phase: "start" });
    expect(line.key).toBe("activity.write.start");
  });

  it("Bash → activity.run.start on start phase", () => {
    const line = renderActivity({ tool: "Bash", phase: "start", target: "npm test" });
    expect(line.key).toBe("activity.run.start");
  });

  it("exec_command alias → terminal renderer", () => {
    const line = renderActivity({ tool: "exec_command", phase: "end", ok: true, target: "npm test" });
    expect(line.key).toBe("activity.run.end");
  });

  it("WebSearch → activity.web_search.start (distinct from local search)", () => {
    const line = renderActivity({ tool: "WebSearch", phase: "start", target: "next.js docs" });
    expect(line.key).toBe("activity.web_search.start");
  });

  it("web_search alias → same renderer", () => {
    const line = renderActivity({ tool: "web_search", phase: "start" });
    expect(line.key).toBe("activity.web_search.start");
  });

  it("Grep → activity.search.start", () => {
    const line = renderActivity({ tool: "Grep", phase: "start", target: "TODO" });
    expect(line.key).toBe("activity.search.start");
  });

  it("Bash end ok=false → activity.run.end.error", () => {
    const line = renderActivity({ tool: "Bash", phase: "end", ok: false, target: "npm run deploy" });
    expect(line.key).toBe("activity.run.end.error");
    expect(line.tone).toBe("error");
  });

  it("Bash end with no command resolves the plain run line, never the raw name", () => {
    // Previously this fell back to the generic line, which rendered the
    // harness's raw tool identifier ("Bash done"). kimi_code posts every
    // terminal call with empty args (real-kimi-code fixture), so the
    // no-command case is a real stream, not an edge case.
    const line = renderActivity({ tool: "Bash", phase: "end", ok: true });
    expect(line.key).toBe("activity.run.plain.end");
    expect(line.params).toBeUndefined();
  });

  it("Bash end ok=false with no command resolves the plain run error line", () => {
    const line = renderActivity({ tool: "Bash", phase: "end", ok: false });
    expect(line.key).toBe("activity.run.plain.end.error");
    expect(line.tone).toBe("error");
  });

  it("todo_write alias → todo renderer", () => {
    const line = renderActivity({ tool: "todo_write", phase: "start" });
    expect(line.key).toBe("activity.todo.start");
  });

  it("delegate_task alias → delegate renderer", () => {
    const line = renderActivity({ tool: "delegate_task", phase: "start", target: "Sub task" });
    expect(line.key).toBe("activity.delegate.start");
  });
});

// ── renderActivity — actl capability ──────────────────────────────────────

describe("renderActivity — actl capability commands", () => {
  // actl capability calls run inside the terminal tool. The command string is
  // the event.target. The renderer matches the function name against
  // CAPABILITY_META and produces semantic activity lines derived from it.

  it("actl capability web.search --vendor exa → capability.start with label+vendor", () => {
    const line = renderActivity({
      tool: "Bash",
      phase: "start",
      target: "actl capability web.search query=next.js --vendor exa",
    });
    expect(line.key).toBe("activity.run.capability.start");
    expect(line.params?.label).toBe("Search web");
    expect(line.params?.vendor).toBe("TinyFish");
  });

  it("actl capability web.fetch resolves each CLI vendor selector to its own capability", () => {
    const fetchLine = (vendor: string) => renderActivity({
      tool: "Bash",
      phase: "start",
      target: `actl capability web.fetch url=https://example.com --vendor ${vendor}`,
    });
    expect(fetchLine("exa").params).toEqual({ label: "Fetch web page", vendor: "Exa" });
    expect(fetchLine("tinyfish").params).toEqual({ label: "Fetch JS-heavy page", vendor: "TinyFish" });
  });

  it("actl capability web.search end/ok=true → capability.end", () => {
    const line = renderActivity({
      tool: "Bash",
      phase: "end",
      ok: true,
      target: "actl capability web.search query=test --vendor exa",
    });
    expect(line.key).toBe("activity.run.capability.end");
    expect(line.params?.label).toBe("Search web");
    expect(line.params?.vendor).toBe("TinyFish");
  });

  it("actl capability image.generate --out hero.png → capability.end.out with basename", () => {
    const line = renderActivity({
      tool: "Bash",
      phase: "end",
      ok: true,
      target: "actl capability image.generate prompt=hero --vendor gptimage --out /tmp/hero.png",
    });
    expect(line.key).toBe("activity.run.capability.end.out");
    expect(line.params?.label).toBe("Generate image");
    expect(line.params?.vendor).toBe("OpenAI");
    expect(line.params?.out).toBe("hero.png");
  });

  it("actl capability image.generate end/ok=false → capability.end.error with error tone", () => {
    const line = renderActivity({
      tool: "Bash",
      phase: "end",
      ok: false,
      target: "actl capability image.generate prompt=hero --vendor gptimage",
    });
    expect(line.key).toBe("activity.run.capability.end.error");
    expect(line.tone).toBe("error");
    expect(line.params?.label).toBe("Generate image");
    expect(line.params?.vendor).toBe("OpenAI");
  });

  it("actl capability without --vendor falls through to first matching entry", () => {
    // voice.transcribe has one vendor (fish-audio), so the label is unambiguous.
    const line = renderActivity({
      tool: "Bash",
      phase: "start",
      target: "actl capability voice.transcribe file=input.mp3",
    });
    expect(line.key).toBe("activity.run.capability.start");
    expect(line.params?.label).toBe("Transcribe voice");
    expect(line.params?.vendor).toBe("Fish Audio");
  });

  it("actl cap alias is recognised the same as actl capability", () => {
    const line = renderActivity({
      tool: "Bash",
      phase: "start",
      target: "actl cap video.generate prompt=sunset --vendor seedance",
    });
    expect(line.key).toBe("activity.run.capability.start");
    expect(line.params?.label).toBe("Generate video");
    expect(line.params?.vendor).toBe("ByteDance");
  });

  it("actl capability with an unknown function name falls back to generic run", () => {
    const line = renderActivity({
      tool: "Bash",
      phase: "start",
      target: "actl capability nonexistent.function --vendor unknown",
    });
    expect(line.key).toBe("activity.run.start");
  });

  it("non-actl command still uses the regular terminal renderer", () => {
    const line = renderActivity({
      tool: "Bash",
      phase: "start",
      target: "npm run test",
    });
    expect(line.key).toBe("activity.run.start");
    expect(line.params?.target).toContain("npm run test");
  });

  it("capability locale keys resolve in the en bundle", () => {
    const t = createTranslate("en");
    expect(t("activity.run.capability.start", { label: "Search web", vendor: "Exa" })).toBe(
      "Search web · Exa",
    );
    expect(t("activity.run.capability.end", { label: "Search web", vendor: "Exa" })).toBe(
      "Search web · Exa",
    );
    expect(
      t("activity.run.capability.end.out", { label: "Generate image", vendor: "gptimage", out: "hero.png" }),
    ).toBe("Generate image → hero.png · gptimage");
    expect(
      t("activity.run.capability.end.error", { label: "Generate image", vendor: "gptimage" }),
    ).toBe("Generate image failed · gptimage");
  });

  it("capability.end.error wording differs from capability.end (D2)", () => {
    const t = createTranslate("en");
    const success = t("activity.run.capability.end", { label: "Generate image", vendor: "gptimage" });
    const failure = t("activity.run.capability.end.error", {
      label: "Generate image",
      vendor: "gptimage",
    });
    expect(failure).not.toBe(success);
    expect(failure).toMatch(/failed/i);
  });
});

// ── renderActivity — unknown tools ─────────────────────────────────────────

describe("renderActivity — unknown tools", () => {
  it("unknown tool → generic key, never undefined", () => {
    const line = renderActivity({ tool: "some_unknown_tool_xyz", phase: "start" });
    expect(line.key).toBe("activity.generic.start");
    expect(line.params?.tool).toBeDefined();
  });

  it("unknown tool end phase → generic.end", () => {
    const line = renderActivity({ tool: "mystery_op", phase: "end", ok: true });
    expect(line.key).toBe("activity.generic.end");
  });

  it("unknown tool error → generic.end.error with error tone", () => {
    const line = renderActivity({ tool: "mystery_op", phase: "end", ok: false });
    expect(line.key).toBe("activity.generic.end.error");
    expect(line.tone).toBe("error");
  });
});

// ── createTranslate ────────────────────────────────────────────────────────

describe("createTranslate", () => {
  it("en renders English strings", () => {
    const t = createTranslate("en");
    expect(t("activity.read.start", { target: "foo.ts" })).toContain("foo.ts");
  });

  it("a locale registered at runtime is used ahead of en", () => {
    // Host applications ship their own translations this way; the package
    // bundles English only (E13). Pseudo-locale values stay ASCII.
    registerLocale("qps-ploc", { "activity.run.start": "[[ running {target} ]]" });
    const t = createTranslate("qps-ploc");
    expect(t("activity.run.start", { target: "npm test" })).toBe("[[ running npm test ]]");
  });

  it("a registered locale falls back to en for keys it does not define", () => {
    registerLocale("qps-ploc", { "activity.run.start": "[[ running {target} ]]" });
    const tPloc = createTranslate("qps-ploc");
    const tEn = createTranslate("en");
    // Not defined in the pseudo bundle: English template, never the raw key.
    expect(tPloc("activity.read.start", { target: "a.ts" })).toBe(
      tEn("activity.read.start", { target: "a.ts" }),
    );
  });

  it("a regional tag resolves to its primary subtag bundle", () => {
    registerLocale("qps", { "activity.run.start": "[[ primary {target} ]]" });
    const t = createTranslate("qps-Latn-XA");
    expect(t("activity.run.start", { target: "npm test" })).toBe("[[ primary npm test ]]");
  });

  it("an exact regional bundle falls back per key to its primary subtag", () => {
    registerLocale("qps", { "activity.read.start": "[[ primary read {target} ]]" });
    registerLocale("qps-Latn-XA", { "activity.run.start": "[[ exact run {target} ]]" });
    const t = createTranslate("qps-Latn-XA");
    expect(t("activity.read.start", { target: "a.ts" })).toBe("[[ primary read a.ts ]]");
  });

  it("unknown locale falls back to English", () => {
    const tDe = createTranslate("de");
    const tEn = createTranslate("en");
    expect(tDe("activity.generic.start")).toBe(tEn("activity.generic.start"));
  });

  it("{target} param is interpolated", () => {
    const t = createTranslate("en");
    expect(t("activity.read.start", { target: "package.json" })).toContain("package.json");
  });

  it("missing param leaves no {placeholder} in output", () => {
    const t = createTranslate("en");
    const result = t("activity.read.start");
    expect(result).not.toContain("{");
    expect(result).not.toContain("}");
  });

  it("unknown key returns the key itself (never blank)", () => {
    const t = createTranslate("en");
    expect(t("activity.does.not.exist")).toBe("activity.does.not.exist");
  });

  it("getRegisteredLocales() reports en plus any runtime-registered locale", () => {
    expect(getRegisteredLocales()).toContain("en");
    registerLocale("qps-ploc", { "activity.run.start": "[[ running {target} ]]" });
    expect(getRegisteredLocales()).toContain("qps-ploc");
  });

  it("a registered locale renders a different string than en for the same line", () => {
    registerLocale("qps-ploc", { "activity.run.start": "[[ running {target} ]]" });
    const event = renderActivity({ tool: "Bash", phase: "start", target: "npm test" });
    const tEn = createTranslate("en");
    const tPloc = createTranslate("qps-ploc");
    expect(tEn(event.key, event.params)).not.toBe(tPloc(event.key, event.params));
  });
});

// ── activityLinesToDisplay — coalescing ────────────────────────────────────

describe("activityLinesToDisplay — coalescing", () => {
  it("20 rapid same-tool events collapse into one line with repeatCount=20", () => {
    const events: ActivityEvent[] = Array.from({ length: 20 }, (_, i) => ({
      tool: "Read",
      phase: "end" as const,
      target: `file-${i}.ts`,
      ok: true,
    }));
    const lines = activityLinesToDisplay(events);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.repeatCount).toBe(20);
  });

  it("mixed tools produce separate lines (no cross-tool coalescing)", () => {
    const events: ActivityEvent[] = [
      { tool: "Read", phase: "start", target: "a.ts" },
      { tool: "Read", phase: "end", target: "a.ts", ok: true },
      { tool: "Bash", phase: "start", target: "npm test" },
    ];
    const lines = activityLinesToDisplay(events);
    // Read-start and Read-end both map to "read" but different keys (start vs end)
    // — they do NOT coalesce. Bash-start is a third group.
    expect(lines).toHaveLength(3);
  });

  it("distinct unknown tools do not coalesce through the generic renderer", () => {
    const events: ActivityEvent[] = [
      { tool: "unknown_alpha", phase: "start" },
      { tool: "unknown_beta", phase: "start" },
    ];
    expect(activityLinesToDisplay(events)).toHaveLength(2);
  });

  it("error event is never merged into a success group", () => {
    const events: ActivityEvent[] = [
      { tool: "Bash", phase: "end", ok: true },
      { tool: "Bash", phase: "end", ok: true },
      { tool: "Bash", phase: "end", ok: false },
      { tool: "Bash", phase: "end", ok: true },
    ];
    const lines = activityLinesToDisplay(events);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    const errorLine = lines.find((l) => l.tone === "error");
    expect(errorLine).toBeDefined();
  });

  it("empty events list returns empty array", () => {
    expect(activityLinesToDisplay([])).toEqual([]);
  });
});
