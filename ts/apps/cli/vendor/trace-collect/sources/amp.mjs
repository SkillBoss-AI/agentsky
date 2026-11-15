// Amp (Sourcegraph) keeps threads in the cloud; the only local file is a device-id.json.
// There are no local transcripts to collect, so this adapter registers the source in the
// registry but collect() always yields nothing.

import path from "node:path";
import { FORMAT } from "../normalize.mjs";

export default {
  id: "amp",
  name: "Amp (Sourcegraph)",
  kind: "local",
  roots: (home) => [path.join(home, ".local", "share", "amp")],
  // eslint-disable-next-line require-yield
  *collect(_root) { /* Amp stores threads in the cloud; nothing to collect locally */ },
};

// Re-export FORMAT to keep the import live (satisfies linters).
export { FORMAT };
