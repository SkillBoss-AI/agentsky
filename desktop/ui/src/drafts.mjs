import { createCloseGuard } from "./web-view-contract.mjs";

const PREFIX = "draft:";

/** How long an unsent draft is kept, as on the web: a day after it was last edited. */
export const DRAFT_EXPIRY_MS = 24 * 60 * 60 * 1000;

const safe = (work, fallback) => {
  try { return work(); } catch { return fallback; }
};

const principalOf = (owner) => typeof owner === "string" ? { email: owner } : owner ?? {};
const ownerOf = (saved) => saved?.ownerId || saved?.ownerEmail || saved?.ownerLocalId
  ? { userId: saved.ownerId ?? null, email: saved.ownerEmail ?? null, localCredentialId: saved.ownerLocalId ?? null } : null;

/** Canonical draft principal followed by existing email and local-credential aliases. */
export function draftPrincipals(owner) {
  const { userId, email, localCredentialId } = principalOf(owner);
  return [userId ? `user:${userId}` : null, email || null, localCredentialId ? `credential:${localCredentialId}` : null].filter(Boolean);
}

/** Whether two explicit draft owners identify the same account, preferring authoritative user IDs. */
export function sameDraftOwner(saved, current) {
  const a = principalOf(saved), b = principalOf(current);
  if (a.userId && b.userId) return a.userId === b.userId;
  return Boolean((a.localCredentialId && a.localCredentialId === b.localCredentialId) || (a.email && a.email === b.email));
}

/** Unexpired draft text visible to `owner`; another account's records are untouched. */
export function readDraft(storage, key, now = Date.now(), owner = null) {
  return safe(() => {
    const raw = storage.getItem(`${PREFIX}${key}`);
    if (!raw) return "";
    const saved = JSON.parse(raw);
    const previous = ownerOf(saved);
    if (previous && !sameDraftOwner(previous, owner)) return "";
    if (!previous && saved?.machineLocal !== true) return "";
    if (typeof saved?.text !== "string" || !Number.isFinite(saved.expires) || now > saved.expires) {
      if (saved.legacyRecovery) storage.setItem(`${PREFIX}${key}`, JSON.stringify({ legacyRecovery: saved.legacyRecovery }));
      else storage.removeItem(`${PREFIX}${key}`);
      return "";
    }
    const current = principalOf(owner);
    if (previous && !previous.userId && current.userId) safe(() => storage.setItem(`${PREFIX}${key}`, JSON.stringify({ ...saved, ownerId: current.userId })));
    return saved.text;
  }, "");
}

/** The explicit owner of a draft, or null for a legacy ownerless record. */
export function draftOwner(storage, key) {
  return safe(() => ownerOf(JSON.parse(storage.getItem(`${PREFIX}${key}`))), null);
}

function experienceMetadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !["experience", "title", "placeholder", "examples", "attempt"].includes(key))) return null;
  if (typeof value.experience !== "string" || !value.experience || value.experience.length > 500 || typeof value.title !== "string" || value.title.length > 2000) return null;
  if (value.placeholder !== undefined && typeof value.placeholder !== "string") return null;
  if (value.examples !== undefined && (!Array.isArray(value.examples) || value.examples.some((item) => typeof item !== "string"))) return null;
  const attempt = value.attempt;
  if (attempt !== undefined && (!attempt || typeof attempt !== "object" || Array.isArray(attempt)
    || Object.keys(attempt).some((key) => !["requestId", "text", "workspace", "playgroundId", "sessionId"].includes(key))
    || typeof attempt.requestId !== "string" || !attempt.requestId || typeof attempt.text !== "string"
    || !(attempt.workspace === null || typeof attempt.workspace === "string")
    || (attempt.playgroundId !== undefined && (typeof attempt.playgroundId !== "string" || !attempt.playgroundId))
    || (attempt.sessionId !== undefined && (typeof attempt.sessionId !== "string" || !attempt.sessionId)))) return null;
  return value;
}

function saveDraft(storage, key, text, now, owner, options) {
  return safe(() => {
    if (typeof text !== "string") return false;
    const raw = storage.getItem(`${PREFIX}${key}`);
    const saved = safe(() => JSON.parse(raw), null);
    const previous = ownerOf(saved);
    const current = principalOf(owner);
    if (previous && draftPrincipals(current).length && !sameDraftOwner(previous, current)) return false;
    const legacyRecovery = saved?.legacyRecovery ?? (raw && !previous && saved?.machineLocal !== true
      ? { raw } : null);
    const retained = { ...(legacyRecovery ? { legacyRecovery } : {}),
      ...((options.legacyAdoption ?? saved?.legacyAdoption) ? { legacyAdoption: options.legacyAdoption ?? saved.legacyAdoption } : {}) };
    let experience = options.experience === undefined ? (text ? experienceMetadata(saved?.experience) : null) : options.experience;
    if (experience?.attempt && experience.attempt.text !== text) {
      const { attempt, ...selection } = experience;
      experience = selection;
    }
    if (!text && !experience) {
      if (legacyRecovery) storage.setItem(`${PREFIX}${key}`, JSON.stringify({ legacyRecovery }));
      else storage.removeItem(`${PREFIX}${key}`);
    } else {
      const identity = previous ? { ...current, ...Object.fromEntries(Object.entries(previous).filter(([, value]) => value)) } : current;
      const value = JSON.stringify({ text, expires: now + DRAFT_EXPIRY_MS, ...retained,
        ...(experience ? { experience } : {}),
        ...(identity.userId ? { ownerId: identity.userId } : {}),
        ...(identity.email ? { ownerEmail: identity.email } : {}),
        ...(identity.localCredentialId ? { ownerLocalId: identity.localCredentialId } : {}),
        ...(!draftPrincipals(identity).length ? { machineLocal: true } : {}),
      });
      storage.setItem(`${PREFIX}${key}`, value);
      return storage.getItem(`${PREFIX}${key}`) === value;
    }
    return true;
  }, false);
}

/** Writes an edit while retaining unclaimed historical content in the same atomic record. */
export function writeDraft(storage, key, text, now = Date.now(), owner = null, legacyAdoption = null) {
  return saveDraft(storage, key, text, now, owner, { legacyAdoption });
}

/** The current principal's unexpired experience selection and durable start attempt. */
export function readDraftExperience(storage, key, owner = null, now = Date.now()) {
  return safe(() => {
    const saved = JSON.parse(storage.getItem(`${PREFIX}${key}`));
    const previous = ownerOf(saved);
    if (previous ? !sameDraftOwner(previous, owner) : saved?.machineLocal !== true || draftPrincipals(owner).length) return null;
    if (!Number.isFinite(saved.expires) || now > saved.expires) return null;
    return experienceMetadata(saved.experience);
  }, null);
}

/** Atomically keeps a selection and attempt with its draft; null explicitly clears the selection. */
export function writeDraftExperience(storage, key, text, metadata, now = Date.now(), owner = null) {
  const experience = metadata === null ? null : experienceMetadata(metadata);
  if (metadata !== null && !experience) return false;
  const saved = safe(() => JSON.parse(storage.getItem(`${PREFIX}${key}`)), null);
  const previous = ownerOf(saved);
  if (previous && !sameDraftOwner(previous, owner)) return false;
  return saveDraft(storage, key, text, now, owner, { experience });
}

/** Visible unexpired drafts by key; another owner's records are left untouched. */
export function readDrafts(storage, now = Date.now(), owner = null) {
  const keys = safe(() => Array.from({ length: storage.length }, (_, index) => storage.key(index)), []);
  const drafts = {};
  for (const name of keys) {
    if (typeof name !== "string" || !name.startsWith(PREFIX)) continue;
    const key = name.slice(PREFIX.length);
    const text = readDraft(storage, key, now, owner);
    if (text) drafts[key] = text;
  }
  return drafts;
}

/** Persists edits under their initiating owner or per-key owner resolver; unchanged records are untouched. */
export function persistDrafts(storage, before, after, now = Date.now(), owner = null) {
  for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
    if ((before?.[key] ?? "") !== (after?.[key] ?? "")) writeDraft(storage, key, after?.[key] ?? "", now, typeof owner === "function" ? owner(key) : owner);
  }
}

/** Other unsent new tasks available to reopen, using the existing draft store. */
export function newChatDrafts(drafts, currentKey) {
  return Object.entries(drafts).filter(([key, text]) => key !== currentKey && /^new(?::[a-f0-9-]{36})?$/.test(key) && text.trim()).map(([key, text]) => ({ key, text }));
}

let documentDatabase = null;
let documentWrites = 0;
const documentActivities = new Map();
const documentFailures = new Map();
const volatileDocuments = new Map();
const documentWaiters = new Set();

function documentWorkState() {
  const states = [...documentActivities.values()];
  const error = documentFailures.values().next().value ?? states.find((state) => state.error)?.error ?? null;
  return { ready: !error && documentWrites === 0 && !states.some((state) => state.pending), error };
}
function notifyDocumentWork() {
  const state = documentWorkState();
  if (!state.ready && !state.error) return;
  for (const resolve of documentWaiters) resolve(state);
  documentWaiters.clear();
}

/** One editor's existing preparation/write work, including a visible preparation failure. */
export function documentDraftActivity() {
  const id = Symbol();
  return (pending, error = null, scope = null) => {
    if (pending || error) documentActivities.set(id, { pending, error, scope });
    else documentActivities.delete(id);
    notifyDocumentWork();
  };
}

/** The one register of what an open document would lose by closing, keyed by its panel document id: an editor holds
 *  its state there while it is open, and the panel asks it before the document closes. */
export const documentCloseGuard = createCloseGuard();

/** Native close waits for real local durability or a concrete recovery failure. */
export function waitForDocumentDrafts() {
  const state = documentWorkState();
  return state.ready || state.error ? Promise.resolve(state) : new Promise((resolve) => documentWaiters.add(resolve));
}

if (typeof window !== "undefined") window.addEventListener("beforeunload", (event) => {
  if (documentWorkState().ready) return;
  event.preventDefault();
  event.returnValue = "Your latest edits are still being kept on this Mac.";
});
function documentDatabaseOpen() {
  if (!documentDatabase) {
    documentDatabase = new Promise((resolve, reject) => {
      const request = indexedDB.open("agentsky-document-drafts", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("drafts");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((error) => { documentDatabase = null; throw error; });
  }
  return documentDatabase;
}

/** Private to the signed-in principal and document; ids may be reused by other sources. */
export const documentDraftKey = (principal, source) => JSON.stringify([principal, source]);

/** Read or durably replace one unsaved document draft; null explicitly forgets it. */
export async function documentDraft(key, value, ownership) {
  const reading = value === undefined;
  const writingContent = !reading && value !== null;
  if (reading && volatileDocuments.has(key)) return volatileDocuments.get(key).value;
  if (writingContent) documentWrites += 1;
  let ownerMismatch = false;
  let diskOwner = ownership?.previous ?? null;
  const previousFallback = volatileDocuments.get(key);
  try {
    const database = await documentDatabaseOpen();
    const result = await new Promise((resolve, reject) => {
      const transaction = database.transaction("drafts", reading ? "readonly" : "readwrite", { durability: "strict" });
      const store = transaction.objectStore("drafts");
      const request = store.get(key);
      request.onsuccess = () => {
        if (reading) return;
        const current = request.result;
        diskOwner = current?.owner ?? null;
        if (current && ownership && current.owner !== ownership.owner && current.owner !== ownership.previous) {
          ownerMismatch = true;
          transaction.abort();
          return;
        }
        if (value === null) store.delete(key);
        else store.put({ ...value, ...(ownership ? { owner: ownership.owner } : {}) }, key);
      };
      transaction.oncomplete = () => resolve(reading ? request.result ?? null : null);
      transaction.onabort = () => reject(transaction.error || request.error || new Error("A newer draft is open in another editor. Keep this editor open and copy your edits."));
      transaction.onerror = () => {};
    });
    if (!reading && volatileDocuments.get(key) === previousFallback) volatileDocuments.delete(key);
    if (!reading) documentFailures.delete(key);
    // A failed, detached adapter can be recovered by reopening its document.
    // Only a new writer or explicit discard may clear its failure; an old
    // queued write must not clear its own later serialization error.
    if (!reading) for (const [id, activity] of documentActivities) {
      if (activity.error && activity.scope?.key === key && (ownership && (ownership.clearFailure === true || activity.scope.owner !== ownership.owner))) documentActivities.delete(id);
    }

    return result;
  } catch (error) {
    if (writingContent && !ownerMismatch) {
      // A full/unavailable local store must not destroy the only copy when a
      // tab closes. The same reader recovers this copy, and native close waits
      // for successful persistence or an explicit discard after copying it.
      volatileDocuments.set(key, { value: { ...value, owner: diskOwner } });
      documentFailures.set(key, "A document draft could not be kept on this Mac. Copy or save the draft, or retry saving before closing.");
    }
    throw error;
  } finally {
    if (writingContent) documentWrites -= 1;
    notifyDocumentWork();
  }
}

/** Restores edits against their original base; a newer server version must never be overwritten. */
export function recoverDocumentDraft(saved, source) {
  if (!saved || typeof saved.draft !== "string" || !saved.source || typeof saved.source.content !== "string" || !["number", "string"].includes(typeof saved.source.revision) || saved.source.kind !== source.kind || saved.draft === source.content) return null;
  const conflict = String(saved.source.revision) !== String(source.revision);
  return {
    draft: saved.draft,
    source: { ...source, revision: saved.source.revision, content: saved.source.content },
    pending: conflict ? null : saved.pending ?? null,
    conflict,
    recovered: !conflict,
    error: conflict
      ? "This document changed elsewhere. Your recovered draft is kept. Copy or save your draft before reloading the saved version."
      : null,
  };
}
