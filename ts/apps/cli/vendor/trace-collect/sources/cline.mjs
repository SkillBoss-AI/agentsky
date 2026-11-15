// Cline (VS Code extension: saoudrizwan.claude-dev)
// Tasks: <vscode-globalStorage>/saoudrizwan.claude-dev/tasks/<id>/api_conversation_history.json
// See _cline-family.mjs for the shared format and conversion logic.

import path from "node:path";
import { clineRoots, collectClineRoot } from "./_cline-family.mjs";

export default {
  id: "cline",
  name: "Cline (VS Code extension)",
  kind: "local",
  roots: (home) => clineRoots(home, "saoudrizwan.claude-dev"),
  *collect(root) { yield* collectClineRoot(root, "cline"); },
};
