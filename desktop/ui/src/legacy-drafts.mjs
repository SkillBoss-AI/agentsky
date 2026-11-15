import { draftPrincipals, sameDraftOwner, writeDraft } from "./drafts.mjs";
import { t } from "./i18n.mjs";

const parse = (raw) => { try { return JSON.parse(raw); } catch { return null; } };
const owned = (saved) => Boolean(saved?.ownerId || saved?.ownerEmail || saved?.ownerLocalId);
const principal = (saved) => ({ userId: saved?.ownerId, email: saved?.ownerEmail, localCredentialId: saved?.ownerLocalId });
const recoveryId = (key, location, raw) => JSON.stringify([key, location, raw]);

/** Historical content is previewed on this Mac only; listing never adopts, expires or sends it. */
export function listLegacyRecovery(storage) {
  const entries = [], issues = [];
  try {
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) {
      if (typeof key !== "string" || !(key.startsWith("agentsky:queue:") || key.startsWith("draft:"))) continue;
      const snapshot = storage.getItem(key), saved = parse(snapshot);
      if (key.startsWith("agentsky:queue:")) {
        if (!Array.isArray(saved?.items)) { issues.push({ key, raw: snapshot, reason: t("This old message record could not be read. Keep or copy the original data.") }); continue; }
        saved.items.forEach((item, index) => {
          if (typeof item?.text !== "string" || !item.text.trim()) {
            issues.push({ key, raw: JSON.stringify(item), reason: t("This old message has no recoverable text. Its original data is kept.") });
            return;
          }
          entries.push({ id: recoveryId(key, index, snapshot), key, kind: "queue", index, snapshot,
            text: item.text, uncertain: item.delivery !== "pending", attachmentCount: Array.isArray(item.files) ? item.files.length : 0,
            interactionMode: ["plan", "build"].includes(item.interactionMode) ? item.interactionMode : null });
        });
      } else {
        const nested = saved?.legacyRecovery;
        if (nested && typeof nested.raw !== "string") {
          issues.push({ key, raw: JSON.stringify(nested), reason: t("This old draft could not be read. Keep or copy the original data.") });
          continue;
        }
        const raw = nested?.raw ?? (!owned(saved) && saved?.machineLocal !== true ? snapshot : null);
        if (!raw) continue;
        const original = parse(raw);
        if (typeof original?.text !== "string" || !original.text.trim()) {
          issues.push({ key, raw, reason: t("This old draft could not be read. Keep or copy the original data.") });
          continue;
        }
        entries.push({ id: recoveryId(key, "draft", raw), key, kind: "draft", nested: Boolean(nested), snapshot,
          text: original.text, uncertain: false, attachmentCount: 0, interactionMode: null });
      }
    }
  } catch { issues.push({ key: null, raw: null, reason: t("Local recovery storage is unavailable. Nothing was changed.") }); }
  return { entries, issues };
}

/** Explicitly adopts text into an unsent owner-scoped draft, preserving source data until the write is durable. */
export async function adoptLegacyRecovery(storage, entry, owner, now = Date.now(), uuid = () => crypto.randomUUID(), isCurrent = () => true, authorize = null) {
  if (!isCurrent()) throw new Error("The account changed. Refresh recovery before continuing.");
  const current = listLegacyRecovery(storage).entries.find((candidate) => candidate.id === entry?.id);
  if (!current || current.snapshot !== entry.snapshot) throw new Error("This recovery record changed. Refresh the list before recovering it.");
  entry = current;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(entry.id));
  if (authorize && !(await authorize())) throw new Error("Recovery authorization changed. Refresh the list before continuing.");
  if (!isCurrent()) throw new Error("The account changed. Refresh recovery before continuing.");
  if (storage.getItem(entry.key) !== entry.snapshot) throw new Error("This recovery record changed. Refresh the list before recovering it.");
  const receiptId = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  let key = null;
  for (let index = 0; index < storage.length; index += 1) {
    const name = storage.key(index);
    if (!name?.startsWith("draft:")) continue;
    const saved = parse(storage.getItem(name));
    if (saved?.legacyAdoption !== receiptId) continue;
    if (owned(saved) ? !sameDraftOwner(principal(saved), owner) : draftPrincipals(owner).length > 0) {
      throw new Error("This content was recovered by another account. The original is kept on this Mac.");
    }
    key = name.slice("draft:".length);
    break;
  }
  if (!key) {
    key = `new:${uuid()}`;
    if (storage.getItem(`draft:${key}`) !== null) throw new Error("The recovery draft already exists. Retry recovery.");
    writeDraft(storage, key, entry.text, now, owner, receiptId);
    const raw = storage.getItem(`draft:${key}`), saved = parse(raw);
    if (saved?.text !== entry.text || (draftPrincipals(owner).length ? !sameDraftOwner(principal(saved), owner) : !saved.machineLocal)) {
      throw new Error("The recovered draft could not be saved. The original is kept on this Mac.");
    }
    if (parse(storage.getItem(`draft:${key}`))?.legacyAdoption !== receiptId) throw new Error("Recovery could not be confirmed. The original is kept on this Mac.");
  }
  try {
    if (storage.getItem(entry.key) !== entry.snapshot) throw new Error("The old record changed while recovering it.");
    const saved = parse(entry.snapshot);
    if (entry.kind === "queue") {
      const items = saved.items.filter((_, index) => index !== entry.index);
      if (items.length) storage.setItem(entry.key, JSON.stringify({ ...saved, items }));
      else storage.removeItem(entry.key);
    } else if (entry.nested) {
      const { legacyRecovery, ...remaining } = saved;
      if (Object.keys(remaining).length) storage.setItem(entry.key, JSON.stringify(remaining));
      else storage.removeItem(entry.key);
    } else storage.removeItem(entry.key);
    if (listLegacyRecovery(storage).entries.some((candidate) => candidate.id === entry.id)) throw new Error("The original record could not be retired.");
    return { key, retired: true, error: null };
  } catch (cause) {
    return { key, retired: false, error: `${cause.message} The recovered draft is saved; the original is also kept. Refresh and retry to finish recovery.` };
  }
}


/** An existing durable adoption receipt, visible only to its current draft owner. */
export function findLegacyAdoption(storage, id, owner, now = Date.now()) {
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) return null;
  for (let index = 0; index < storage.length; index += 1) {
    const name = storage.key(index);
    if (!name?.startsWith("draft:new:")) continue;
    const saved = parse(storage.getItem(name));
    if (saved?.legacyAdoption !== id || typeof saved.text !== "string" || !saved.text || !Number.isFinite(saved.expires) || now > saved.expires) continue;
    if (owned(saved) ? sameDraftOwner(principal(saved), owner) : saved.machineLocal === true && draftPrincipals(owner).length === 0) return name.slice("draft:".length);
  }
  return null;
}
