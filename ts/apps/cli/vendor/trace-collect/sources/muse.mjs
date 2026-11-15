// Muse (Meta AI): "Download your agent data" export. Parsing lives in ../muse.mjs.
import { readMuseTranscript, museSessions } from "../muse.mjs";

export default {
  id: "muse",
  name: "Muse (Meta AI)",
  kind: "export",
  how: "Muse → Settings → Download your agent data",
  sniff: (l) => l.names.some((n) => /(^|\/)Conversation with Muse.*\.txt$/i.test(n)),
  *collect(input) { yield* museSessions(readMuseTranscript(input)); },
};
