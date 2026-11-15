// The one vocabulary for how much a chat on this Mac asks before acting: the composer's picker, Settings › This Mac and
// the approval card all name a mode with these words, never by its id (bypass, auto, manual).

/** This Mac's permission modes, in the order the picker lists them: their ids, names and what each one does. */
export const PERMISSION_MODES = [
  { id: "bypass", label: "Allow all", detail: "Agents never stop to ask. They can do anything you can on this Mac, including tools added later." },
  { id: "auto", label: "Ask for risky steps", detail: "Agents work without asking, and ask only before something leaves this Mac or is hard to undo." },
  { id: "manual", label: "Ask each time", detail: "Agents ask you each time." },
];

/** A mode's name as a person reads it ("manual" → "Ask each time"), in English for the caller to translate; null for an unknown id. */
export function permissionModeName(id) {
  return PERMISSION_MODES.find((entry) => entry.id === id)?.label ?? null;
}
