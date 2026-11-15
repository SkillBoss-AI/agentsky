import { adoptLegacyRecovery, findLegacyAdoption, listLegacyRecovery } from "./legacy-drafts.mjs";

const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))), byte => byte.toString(16).padStart(2, "0")).join("");
const SHA256 = /^[a-f0-9]{64}$/;

/** Serves only fixed owner-admin recovery actions, keeping the account's canonical renderer store. */
export function listenLegacyRecovery({ bridge, storage, identity, now = Date.now }) {
  let alive = true;
  const listener = async request => {
    if (!request || typeof request.requestId !== "string" || !["list", "adopt"].includes(request.action)) return;
    const readIdentity = () => { try { return identity(); } catch { return null; } };
    const initial = { ...readIdentity() };
    const current = () => {
      const value = readIdentity();
      return alive && Number.isFinite(request.expiresAt) && now() < request.expiresAt && initial?.userId
        && value?.userId === initial.userId && initial.userId === request.owner?.userId
        && (value.localCredentialId ?? null) === (request.owner.localCredentialId ?? null)
        && value.generation === request.generation && initial.generation === request.generation;
    };
    const envelope = { requestId: request.requestId, generation: request.generation, workspace: request.workspace ?? null };
    try {
      if (!current()) throw new Error("Recovery account changed.");
      const source = storage();
      const listed = listLegacyRecovery(source);
      if (listed.issues.some(issue => issue.key === null)) throw new Error("Recovery storage is unavailable.");
      const entries = [];
      for (const entry of listed.entries) {
        const id = await digest(entry.id);
        if (!current()) throw new Error("Recovery account changed.");
        entries.push({ id, entry });
      }
      let value;
      if (request.action === "list") {
        const { offset = 0, limit = 100, version: expectedVersion } = request.input ?? {};
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Invalid recovery page.");
        const version = await digest(JSON.stringify(entries.map(item => item.id)));
        if (!current() || (expectedVersion !== undefined && expectedVersion !== version)) throw new Error("Recovery list changed.");
        value = { scope: "account", sent: false, version, total: entries.length, issueCount: listed.issues.length,
          nextOffset: offset + limit < entries.length ? offset + limit : null,
          entries: entries.slice(offset, offset + limit).map(({ id, entry }) => ({ id, kind: entry.kind, preview: entry.text.slice(0, 500), uncertain: entry.uncertain, attachmentCount: entry.attachmentCount })) };
      } else {
        const id = request.input?.id;
        if (typeof id !== "string" || !SHA256.test(id)) throw new Error("Invalid recovery item.");
        const entry = entries.find(item => item.id === id)?.entry;
        const authorize = async () => {
          if (!current()) return false;
          const result = await bridge.app.legacyRecoveryCheck(envelope);
          return result?.allowed === true && current();
        };
        if (entry) {
          const saved = await adoptLegacyRecovery(source, entry, request.owner, now(), undefined, current, authorize);
          value = { scope: "account", sent: false, key: saved.key, retired: saved.retired };
        } else {
          if (!(await authorize())) throw new Error("Recovery authorization changed.");
          const key = findLegacyAdoption(source, id, request.owner, now());
          if (!key) throw new Error("Recovery item changed. Refresh the list.");
          value = { scope: "account", sent: false, key, retired: true };
        }
      }
      if (!current()) return;
      await bridge.app.legacyRecoveryReply({ ...envelope, value });
    } catch {
      if (alive) { try { await bridge.app.legacyRecoveryReply({ ...envelope, error: { code: "required_action" } }); } catch {} }
    }
  };
  const off = bridge.on("app:legacy-recovery-request", listener);
  const principal = identity();
  const readiness = { userId: principal?.userId, localCredentialId: principal?.localCredentialId ?? null, generation: principal?.generation };
  const announce = async ready => {
    try {
      const response = await bridge.app.legacyRecoveryReady({ ...readiness, ready });
      const current = identity();
      if (ready && alive && response?.challenge && current?.userId === readiness.userId
        && current.generation === readiness.generation && (current.localCredentialId ?? null) === readiness.localCredentialId) {
        await bridge.app.legacyRecoveryReady({ ...readiness, ready: true, challenge: response.challenge });
      }
    } catch {}
  };
  announce(true);
  return () => { alive = false; off?.(); announce(false); };
}
