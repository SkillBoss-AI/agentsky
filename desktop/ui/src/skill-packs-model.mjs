import { SKILL_PACKS_COPY, isSkillPack, parsePluginId } from "./web-plugins.mjs";

/** What Plugins › Skills lists from the catalog: a skill pack, or one skill. The Plugins tabs list neither. */
export const isSkillEntry = (plugin) => isSkillPack(plugin) || parsePluginId(plugin.id)?.source === "skill";

/**
 * The skill packs Plugins › Skills lists, read through the plugins bridge (`GET /v1/plugins?use=skills`): the added
 * packs and skills, and Discover for `query` with the server's next page. Only skill packs and skills are kept.
 */
export async function readSkillPacks(catalog, query = "") {
  const q = query.trim();
  const [yours, discover] = await Promise.all([catalog({ view: "yours", use: "skills" }), catalog({ view: "discover", use: "skills", q })]);
  return { added: (yours?.data ?? []).filter(isSkillEntry), discover: (discover?.data ?? []).filter(isSkillEntry), next: discover?.next_cursor ?? null };
}

/** The shelf with Discover's next server page appended. */
export async function moreSkillPacks(catalog, shelf, query = "") {
  const answer = await catalog({ view: "discover", use: "skills", q: query.trim(), cursor: shelf.next });
  return { ...shelf, discover: [...shelf.discover, ...(answer?.data ?? []).filter(isSkillEntry)], next: answer?.next_cursor ?? null };
}

/** The first `shown` Discover packs, and whether Show more has more to show (loaded or on the server). */
export function skillPackPage(shelf, shown = SKILL_PACKS_COPY.page) {
  return { rows: shelf.discover.slice(0, shown), more: shown < shelf.discover.length || shelf.next !== null, loaded: shown < shelf.discover.length };
}
