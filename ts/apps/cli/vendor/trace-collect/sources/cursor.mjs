// Cursor agent transcripts: read in place by the scan (lib/normalize.mjs); listed here so every agent shows up in one registry.
import path from "node:path";

export default { id: "cursor", name: "Cursor agent transcripts", kind: "native", roots: (home) => [path.join(home, ".cursor/projects")] };
