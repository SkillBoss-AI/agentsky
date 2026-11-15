// Finding an API operation by the words a person or an agent uses for it. The one ranking
// behind every search of the API reference, so a query answers the same on every surface.

export type SearchableOperation = {
  method: string;
  path: string;
  operationId?: string;
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: unknown;
  requestBody?: unknown;
  deprecated?: boolean;
};

const STOP_WORDS = new Set(["a", "an", "and", "are", "by", "can", "do", "for", "from", "how", "i", "in", "is", "it", "my", "of", "on", "or", "the", "to", "use", "what", "when", "with"]);
const NAME_WEIGHT = 4;
const FIELD_WEIGHT = 2;
const DESCRIPTION_WEIGHT = 1;

/** The words on a button, and the API's words for the same thing. An agent asked to press a button has only the former. */
const BUTTON_WORDS: Record<string, string[]> = {
  add: ["post", "create"],
  app: ["plugin"],
  automation: ["routine"],
  buy: ["topup"],
  change: ["patch", "update"],
  chat: ["thread"],
  colleague: ["member", "invite"],
  connect: ["connection"],
  // The two words of "Connect app" joined: an app is connected as a plugin. Many operations say "connect" and "app"; the phrase keeps the search among the plugin's own.
  connectapp: ["plugin"],
  conversation: ["thread"],
  create: ["post"],
  credit: ["topup", "billing"],
  edit: ["patch", "update"],
  lend: ["teammate"],
  people: ["member", "invite"],
  remove: ["delete"],
  rename: ["title"],
  schedule: ["routine"],
  stop: ["interrupt"],
  switch: ["change"],
  teammate: ["member", "invite"],
  unpin: ["pin"],
};

/** `pinned` and `pins` are the word `pin`; `mapping` is not. Applied to both sides, so a rough stem only has to be consistent. */
function stem(word: string): string {
  if (word.length <= 3) return word;
  const root = word.replace(/ies$/, "y").replace(/(ing|ed|es|s)$/, "").replace(/e$/, "");
  const base = root.length >= 3 ? root : word;
  return /([b-df-hj-np-tv-z])\1$/.test(base) ? base.slice(0, -1) : base;
}

/** Whole words, so `pin` does not match `mapping`, nor `top` match `stop`. `organizeThread` and `auto-topup` split at their joins. */
function words(text: string): string[] {
  return text.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

const wordSet = (text: string) => new Set(words(text).map(stem));

/** Parameter and body field names under an OpenAPI node, following `$ref` into `components`. */
function fieldNames(node: unknown, components: unknown, seen: Set<string>, out: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) fieldNames(item, components, seen, out);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  const record = node as Record<string, unknown>;
  if (typeof record.$ref === "string") {
    if (seen.has(record.$ref)) return;
    seen.add(record.$ref);
    const target = record.$ref.replace(/^#\/components\//, "").split("/").reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], components);
    fieldNames(target, components, seen, out);
    return;
  }
  if (typeof record.in === "string" && typeof record.name === "string") out.add(record.name);
  if (typeof record.properties === "object" && record.properties !== null) {
    for (const [name, schema] of Object.entries(record.properties)) {
      out.add(name);
      fieldNames(schema, components, seen, out);
    }
  }
  for (const key of ["schema", "items", "allOf", "oneOf", "anyOf", "content", "application/json"]) fieldNames(record[key], components, seen, out);
}

/**
 * A search over `operations`, best first; a deprecated operation always sorts after every current one. Words match
 * whole, so "pin" finds `pinned` and not `mapping`, and adjacent words also match joined, so "top up" finds `topups`.
 * Each word counts once, weighted by where it matched: the method, path, summary, operation id and tags; then parameter
 * and request-body field names; then the description. The words on a button match the API's words for the same thing
 * (`BUTTON_WORDS`). A word few operations name counts for more, so "fork" outranks "earlier". Total weight
 * sorts first, so one word in the path beats two in prose; at equal weight the resource itself comes before what nests under it. Common words such as "when" and "to" are ignored unless the
 * query has nothing else; an empty query lists everything.
 */
export function operationSearch<T extends SearchableOperation>(operations: T[], components?: unknown): (query: string) => T[] {
  const entries = operations.map((op) => {
    const fields = new Set<string>();
    fieldNames(op.parameters, components, new Set(), fields);
    fieldNames(op.requestBody, components, new Set(), fields);
    return {
      op,
      name: wordSet(`${op.method} ${op.path} ${op.operationId ?? ""} ${op.summary ?? ""} ${(op.tags ?? []).join(" ")}`),
      fields: wordSet([...fields].join(" ")),
      description: wordSet(op.description ?? ""),
    };
  });
  type Entry = (typeof entries)[number];
  const seen = new Map<string, number>();
  for (const entry of entries) for (const word of entry.name) seen.set(word, (seen.get(word) ?? 0) + 1);
  const rarity = (word: string) => 1 + Math.log(entries.length / (seen.get(word) ?? entries.length));
  const place = (entry: Entry, word: string) =>
    entry.name.has(word) ? NAME_WEIGHT : entry.fields.has(word) ? FIELD_WEIGHT : entry.description.has(word) ? DESCRIPTION_WEIGHT : 0;
  /** An alias is the same word, so it counts as much as the word the person used. */
  const wordWeight = (entry: Entry, word: string) => {
    const root = stem(word);
    const aliases = (BUTTON_WORDS[root] ?? BUTTON_WORDS[word] ?? []).map(stem);
    return Math.max(place(entry, root) * rarity(root), ...aliases.map((other) => place(entry, other) * Math.max(rarity(root), rarity(other))));
  };

  return (query) => {
    const all = words(query);
    const meaningful = all.filter((word) => !STOP_WORDS.has(word));
    const terms = meaningful.length ? meaningful : all;
    const joined = terms.slice(1).map((word, i) => terms[i] + word);
    return entries
      .map((entry) => {
        let matched = 0;
        let weight = 0;
        for (const word of terms) {
          const hit = wordWeight(entry, word);
          if (hit) matched++;
          weight += hit;
        }
        for (const word of joined) {
          const hit = wordWeight(entry, word);
          if (hit) matched += 2;
          weight += hit * 2;
        }
        return { op: entry.op, matched, weight };
      })
      .filter((row) => terms.length === 0 || row.matched > 0)
      .sort((a, b) =>
        Number(a.op.deprecated ?? false) - Number(b.op.deprecated ?? false) ||
        b.weight - a.weight ||
        b.matched - a.matched ||
        a.op.path.split("/").length - b.op.path.split("/").length ||
        a.op.path.localeCompare(b.op.path))
      .map((row) => row.op);
  };
}
