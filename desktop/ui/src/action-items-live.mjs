import { on } from "./bridge.mjs";

const ready = new Map();

// From the start of the app, so a note made while Files is closed is still listed.
on("meeting-notes:event", (event) => {
  if (event?.type === "call-end" && event.note) ready.set(event.note, { file: event.note, at: new Date().toISOString() });
});

/** The notes ready and not yet opened in this run of the app. */
export const readyNotes = () => [...ready.values()];

/** Forgets a note once it is opened. */
export const noteOpened = (file) => ready.delete(file);
