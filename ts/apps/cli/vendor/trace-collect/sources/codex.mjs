// Codex (CLI, IDE and desktop app): read in place by the scan (lib/normalize.mjs); listed here so every agent shows up in one registry.
import path from "node:path";

export default { id: "codex", name: "Codex (CLI, IDE and desktop app)", kind: "native", roots: (home) => [path.join(home, ".codex/sessions"), path.join(home, ".codex/archived_sessions")] };
