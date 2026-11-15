import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { SKILL_NAME, skillFiles } from "../src/skill.js";

const PLUGIN_SKILL = join(import.meta.dirname, "../../../examples/claude-code-agentsky-plugin/skills", SKILL_NAME);

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [relative(PLUGIN_SKILL, join(dir, entry.name))],
  );
}

describe("the Claude Code plugin's agentsky skill", () => {
  it("carries the bytes sky setup installs (rerun scripts/write-claude-plugin-skill.ts)", () => {
    const expected = skillFiles();
    expect(filesUnder(PLUGIN_SKILL).sort()).toEqual(Object.keys(expected).sort());
    for (const [path, content] of Object.entries(expected)) {
      expect(readFileSync(join(PLUGIN_SKILL, path), "utf8"), path).toBe(content);
    }
  });
});
