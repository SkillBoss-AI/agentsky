// Kilo Code (VS Code extension: kilocode.kilo-code)
// Tasks: <vscode-globalStorage>/kilocode.kilo-code/tasks/<id>/api_conversation_history.json
// Same format as Cline. See _cline-family.mjs.

import path from "node:path";
import { clineRoots, collectClineRoot } from "./_cline-family.mjs";

export default {
  id: "kilo-code",
  name: "Kilo Code (VS Code extension)",
  kind: "local",
  roots: (home) => clineRoots(home, "kilocode.kilo-code"),
  *collect(root) { yield* collectClineRoot(root, "kilo-code"); },
};
