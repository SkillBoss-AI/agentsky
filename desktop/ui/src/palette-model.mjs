import { RAIL_PLACES, SEARCH_PLACES, SETTINGS_SEARCH_WORDS, SETTINGS_SECTIONS } from "./web-app-copy.mjs";

/** New chat, the rail's places in its order, then Settings: the web's Search actions. */
export const ACTIONS = [
  { key: "new-chat", label: "New chat", icon: "lucide-plus" },
  ...RAIL_PLACES,
  { key: "settings", label: "Settings", icon: "lucide-settings" },
];

/** What typing also finds: every Settings section, the Mac's own, and the web's places inside Files, Plugins and Help. */
export const TYPED_ACTIONS = [
  ...SETTINGS_SECTIONS.flatMap((group) => group.items).map(({ key, label, icon }) => ({ key: `settings-${key}`, label, icon, within: "Settings", section: key === "account" ? "you" : key, keywords: SETTINGS_SEARCH_WORDS[key] })),
  { key: "settings-mac", label: "This Mac", icon: "lucide-monitor", within: "Settings", section: "mac", keywords: ["sync", "permissions", "voice", "shortcuts", "notifications", "call notes", "权限", "快捷键", "通知"] },
  { key: "settings-computer-history", label: "Computer history", icon: "lucide-history", within: "Settings", section: "computer-history", keywords: ["activity", "recording", "local memories", "历史"] },
  ...SEARCH_PLACES.map(({ key, label, within, icon, mac, keywords }) => ({ key, label, within, icon, keywords, ...mac })),
];

/** The rows the typed words find; with nothing typed, the primary commands. */
export function actionsFor(needle, translate = (text) => text) {
  const lowered = needle.trim().toLowerCase();
  if (!lowered) return ACTIONS;
  return [...ACTIONS, ...TYPED_ACTIONS].filter((action) => translate(action.label).toLowerCase().includes(lowered) || action.label.toLowerCase().includes(lowered) || action.keywords?.some((word) => word.includes(lowered)));
}

/** A name that starts with what was typed is what the person came for: it leads, ahead of chats that mention the words. */
export function actionsLead(needle, actions, translate = (text) => text) {
  const lowered = needle.trim().toLowerCase();
  return lowered.length >= 2 && actions.some((action) => translate(action.label).toLowerCase().startsWith(lowered) || action.label.toLowerCase().startsWith(lowered));
}
