import { writeFileSync } from "node:fs";
import { servedSkillModule, SERVED_SKILL_PATH } from "../src/served-skill.js";

writeFileSync(new URL(SERVED_SKILL_PATH, import.meta.url), servedSkillModule());
