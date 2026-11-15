import { timeLabel } from "./parts.mjs";
import { t } from "./i18n.mjs";

/** One Mac's state as its row says it: online now, or when it was last seen, and how many folders it lends. Without
 *  `status` the line leaves out the online/offline word, for a row whose status badge already says it. */
export function machineLine(machine, now = new Date(), { status = true } = {}) {
  const when = machine.lastSeenAt ? timeLabel(machine.lastSeenAt, now) : null;
  const seen = status
    ? (machine.online ? t("Online") : when ? t("Offline · last seen {time}", { time: when }) : t("Offline"))
    : (machine.online || !when ? null : t("Last seen {time}", { time: when }));
  const folders = machine.mounts.length === 0 ? null : t(machine.mounts.length === 1 ? "{count} live folder" : "{count} live folders", { count: machine.mounts.length });
  return [seen, folders].filter(Boolean).join(" · ");
}

const activity = (machine) => Math.max(Date.parse(machine.lastSeenAt ?? "") || 0, Date.parse(machine.createdAt ?? "") || 0);
const newestFirst = (a, b) => Number(b.thisMac) - Number(a.thisMac) || Number(b.online) - Number(a.online) || activity(b) - activity(a);

/**
 * The Macs as Settings lists them: registrations under one name are one Mac,
 * registered again by a reinstall or another macOS user. Newest first (this
 * Mac, then online, then most recently seen or registered), each with its
 * older registrations folded under it.
 */
export function groupMachines(machines) {
  const groups = new Map();
  for (const machine of [...machines].sort(newestFirst)) {
    const key = machine.name.trim().toLowerCase();
    if (groups.has(key)) groups.get(key).older.push(machine);
    else groups.set(key, { machine, older: [] });
  }
  return [...groups.values()];
}

/** The fold under a Mac's row: how many older registrations it has, or how to hide them. */
export function olderLabel(count, open) {
  if (open) return t("Hide earlier installs");
  return t(count === 1 ? "{count} earlier install" : "{count} earlier installs", { count });
}
