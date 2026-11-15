"use strict";

// The call-notes events the Meetings device plugin sends the window (`meeting-notes:event`), by type, with the
// fields each carries. This is the open contract between the closed plugin and the open interface; the plugin reads
// it through the host module `meeting-events` and scripts/shell-contract.js documents it.

/** Every call-notes event the page receives, by `type`, and the fields it carries. */
const PAGE_EVENTS = {
  ready: "`mode` (`record` or `detect`), `apps` (the app names watched)",
  "call-start": "`id` (the call's id), `app`, `startedAt`, `file` (the recording, or null), `recordingFailed`, `recordingStartedAt` (the buffered audio origin), `recordingIncomplete`, `manual` (true when the person started it by hand: app `Meeting`, the far side is everything the Mac plays, and it ends when they stop it)",
  transcript: "`callId`, `app`, `side` (`near` for this Mac, `far` for the other end), `text` (all of that side so far), `final`",
  "note-updated": "`callId`, `note` (the same local markdown document, updated during the call)",
  "call-finishing": "`id`, `app`, `startedAt`, `note` (the draft so far, or null): the call hung up and its note is being finished; `call-end` follows when it is done",
  "call-skipped": "`id`, `app`: the person chose to keep no note of this call; its live text and draft are gone",
  "call-unskipped": "`id`, `app`: the skip was taken back while the call was still going",
  "call-end": "`id`, `app`, `startedAt`, `endedAt`, `seconds`, `lines` (`{ side, at, text }`), `meeting`, `attendees`, `audience`, `voices`, `file`, `farHeard`, `silent`, `stopped` or `interrupted` when cut short, `note` (the markdown file), `facts` (its JSON file), `recordingDeleted` (always false: the note no longer deletes its recording, which leaves this Mac only once the cloud timeline holds it), `timeline` (`{ source, day, segment }` where the recording, capture, note and facts are kept in the person's cloud timeline, or null when nothing is uploaded), `shared` (`{ uploaded, artifactId, revision, sha, facts }` from sharing the note as an artifact, `{ uploaded, id, facts }` from an older upload to the workspace's files, or null), `handoffs` (each receiving plugin's receipt by its id, `{ [id]: { sent, reason? } }`, or null); a skipped call ends with only `id`, `app`, `startedAt`, `endedAt`, `skipped: true` and `note: null`, plus `duplicateOf` (the other app) when it heard nobody while another app's call heard the other side",
  error: "`code`, `message` (plain words for the person), `at`, and `callId` when it concerns one call",
  stopped: "nothing: the helper exited",
  pruned: "`removed`: how many recordings the retention sweep deleted",
};

module.exports = { PAGE_EVENTS };
