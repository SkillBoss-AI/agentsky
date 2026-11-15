/** A pressure warning's one line: its title, then the first sentence of its body (the number and when it resets), "." dropped. */
export function pressureLine(notice) {
  const first = String(notice?.body ?? "").split(/(?<=\.)\s/)[0].replace(/\.$/, "");
  return [notice?.title, first].filter(Boolean).join(" · ");
}

const MOVE_NOW = new Set(["memory", "plan", "battery"]);

/**
 * Where a pressure notice on a chat running on this Mac is said: "card" above the composer only when the person has
 * to act now (out of memory, so macOS may close the agent; the plan's limit reached; a dying battery), "mark" for the
 * quiet icon in the row under the composer otherwise, and null when there is nothing to say. A disk about to fill is
 * a mark too: the action items already ask for space.
 */
export function pressurePlacement(notice) {
  if (notice?.level !== "warn" && notice?.level !== "critical") return null;
  return notice.level === "critical" && MOVE_NOW.has(notice.kind) ? "card" : "mark";
}
