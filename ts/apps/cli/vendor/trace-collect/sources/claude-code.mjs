// Claude Code: read in place by the scan (lib/normalize.mjs); listed here so every agent shows up in one registry.
import path from "node:path";

export default { id: "claude-code", name: "Claude Code", kind: "native", roots: (home) => [path.join(home, ".claude/projects")] };
