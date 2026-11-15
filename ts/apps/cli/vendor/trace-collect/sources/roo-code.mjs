// Roo Code (VS Code extension: rooveterinaryinc.roo-cline)
// Tasks: <vscode-globalStorage>/rooveterinaryinc.roo-cline/tasks/<id>/api_conversation_history.json
// Same format as Cline. See _cline-family.mjs.

import path from "node:path";
import { clineRoots, collectClineRoot } from "./_cline-family.mjs";

export default {
  id: "roo-code",
  name: "Roo Code (VS Code extension)",
  kind: "local",
  roots: (home) => clineRoots(home, "rooveterinaryinc.roo-cline"),
  *collect(root) { yield* collectClineRoot(root, "roo-code"); },
};
