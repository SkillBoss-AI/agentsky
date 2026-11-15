import { mirrorFolderNote } from "./web-app-copy.mjs";

/**
 * The line under the question a chat synced from another Mac asks: what continuing in the cloud costs (`cost`), then, once
 * `ask.folder` is known (`{ storedAt }`, or null when no folder is stored for this person), what of the working
 * folder comes along. `t` puts words in the reader's language and `age` writes a moment as how long ago it was.
 */
export function askStatus(ask, cost, t, age) {
  return ask.folder === undefined ? cost : `${cost} · ${mirrorFolderNote(ask.folder?.storedAt, age, t)}`;
}
