// Copy the agentsky skill into the Claude Code plugin, byte for byte:
//
//   npx tsx ts/apps/cli/scripts/write-claude-plugin-skill.ts
//
// test/claude-plugin-skill.test.ts fails while the plugin's copy differs.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SKILL_NAME, skillFiles } from "../src/skill.js";

const pluginSkill = join(dirname(fileURLToPath(import.meta.url)), "../../../examples/claude-code-agentsky-plugin/skills", SKILL_NAME);
for (const [path, content] of Object.entries(skillFiles())) {
  mkdirSync(dirname(join(pluginSkill, path)), { recursive: true });
  writeFileSync(join(pluginSkill, path), content);
}
console.log(`wrote ${pluginSkill}`);
