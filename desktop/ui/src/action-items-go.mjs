import { app as appBridge, local, meetingNotes } from "./bridge.mjs";
import { openDocument } from "./artifacts.mjs";
import { meetingNoteSource } from "./library-meeting-notes.mjs";
import { noteOpened } from "./action-items-live.mjs";
import { openPage } from "./pages.mjs";
import { openTeamThread } from "./thread-actions.mjs";

/** Takes the person to where an Ask is answered in full: its chat, its note, Settings, the storage settings, the restart for an update, or the person's own browser for a signature. */
export async function goToActionItem(item) {
  if (item.kind === "update") return appBridge.restartToUpdate();
  if (item.kind === "disk") return local.pressureAction({ chatId: item.source.id.slice("disk:".length), action: "storage" });
  if (item.kind === "note") {
    const file = item.source.id.slice("note:".length);
    const note = (await meetingNotes.list()).find((entry) => entry.file === file);
    noteOpened(file);
    return note ? openDocument(meetingNoteSource(note), { label: note.title }) : undefined;
  }
  if (item.kind === "signature") return appBridge.openExternal({ url: item.answer.url });
  if (item.source.type === "session") return openTeamThread({ sessionId: item.source.id, title: item.who.name });
  if (item.kind === "reconnect") return openPage("settings", { section: "plans" });
  if (item.kind === "credits") return openPage("settings", { section: "billing" });
  return undefined;
}
