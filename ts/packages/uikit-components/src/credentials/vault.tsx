"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { DELIVERY_UNCONFIRMED, providedSecretMessage, sessionSecretInputSchema, sessionSecretNames, sessionSecretRevisions, type SecretRequest, type SecretRequestReference, type SecretStoreResult, type SessionSecretInput, type StoredSessionSecret } from "@uikit/components/credentials/contract";
import { failureCopy } from "../failure-copy";

type VaultApi = (path: string, method: "GET" | "POST", body?: unknown, sessionId?: string) => Promise<unknown>;
async function publicVaultApi(path: string, method: "GET" | "POST", body?: unknown): Promise<unknown> {
  const response = await fetch(`/api/v1${path}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), cache: "no-store" });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload?.error?.code === "already_exists" ? "This secret is already saved. You can replace it in Settings › Secrets." : failureCopy(payload?.error, "Could not complete that."));
  return payload;
}

const NO_REFERENCES: ReadonlySet<string> = new Set();

/** What a host's ordinary sender reports. Both hosts answer `ok: false` for a
 *  refusal the platform actually returned and for a response that was lost
 *  after the request left; only the code tells those apart. */
export type SendOutcome = { ok: boolean; error?: string; code?: string };
const UNCONFIRMED_CODES: ReadonlySet<string> = new Set([DELIVERY_UNCONFIRMED, "QUESTION_UNCONFIRMED"]);

/** The reference turn was handed to the host's sender and neither accepted
 *  nor refused: the transcript, not this card, will say whether it landed. */
export class UnconfirmedDeliveryError extends Error {
  constructor() {
    super("Could not confirm the reference was sent. If it does not appear in the conversation, tell the agent again.");
    this.name = "UnconfirmedDeliveryError";
  }
}

export type SecretVault = {
  sessionId: string;
  manageHref?: string;
  readOnly: boolean;
  /** null until the first read answers, false when it failed. */
  available: boolean | null;
  /** Names the viewer's own secrets in the conversation's Vault hold right now, read from the Vault API; never values,
   *  never hosts. Another participant's secret of the same name is not counted: it is never used in the viewer's turns. */
  secretNames: readonly string[];
  /** The signed-in viewer's user id, so a credential request addressed to someone else shows no form; null when unknown. */
  viewerUserId?: string | null;
  /** The Vault's revision for each of those names, so a card can tell the
   *  secret it stored from another one saved under the same name later. */
  secretRevisions: Readonly<Record<string, string>>;
  /** Vault references the person's own transcript turns already carry. */
  sentReferences: ReadonlySet<string>;
  /** The composer's paste guard: value to the vault, nothing to the agent. */
  store: (input: SessionSecretInput) => Promise<StoredSessionSecret>;
  /** The transcript card: value to the vault, then the reference to the agent. */
  answer: (reference: SecretRequestReference, value: string, request?: SecretRequest) => Promise<SecretStoreResult>;
  /** The reference alone, for an answer the vault holds but the agent was not told about. */
  deliver: (reference: SecretRequestReference, request?: SecretRequest) => Promise<"sent">;
};

const SecretVaultContext = createContext<SecretVault | null>(null);

/** The session-owned credential port, or null where no signed-in session vault exists. */
export function useSecretVault(): SecretVault | null {
  return useContext(SecretVaultContext);
}

/** Test seam and host boundary: supplies a vault port to cards and composers below. */
export function SecretVaultProvider({ value, children }: { value: SecretVault | null; children: ReactNode }) {
  return <SecretVaultContext.Provider value={value}>{children}</SecretVaultContext.Provider>;
}

/** Uses existing Vault CRUD and the host's ordinary message sender. The
 *  durable state a card recovers from is the Vault's own secret list and the
 *  references already posted in the transcript, which the host supplies.
 *  The Vault a card writes into is the host's to name: either a `binding`
 *  the host resolved on its server from the session's attached Vaults, or,
 *  when the host's `api` adapter surfaces `credentialVaultId` on the session
 *  read, that field. The public session response carries neither, so a host
 *  using the public adapter must pass a `binding`; `{ vaultId: null }` says
 *  the session has no single writable Vault. */
export function ConnectedSecretVaultProvider({ sessionId, enabled = true, readOnly = false, manageHref = "/developer/vaults", api = publicVaultApi, binding, onSend, sentReferences = NO_REFERENCES, children }: {
  sessionId: string;
  enabled?: boolean;
  manageHref?: string;
  readOnly?: boolean;
  api?: VaultApi;
  binding?: { vaultId: string | null };
  onSend?: (text: string) => Promise<SendOutcome>;
  sentReferences?: ReadonlySet<string>;
  children: ReactNode;
}) {
  return enabled ? <Connection key={sessionId} sessionId={sessionId} readOnly={readOnly} manageHref={manageHref} api={api} binding={binding} onSend={onSend} sentReferences={sentReferences}>{children}</Connection> : children;
}

type ConnectionProps = { sessionId: string; readOnly: boolean; manageHref: string; api: VaultApi; binding?: { vaultId: string | null }; onSend?: (text: string) => Promise<SendOutcome>; sentReferences: ReadonlySet<string>; children: ReactNode };
function Connection({ sessionId, readOnly, manageHref, api, binding, onSend, sentReferences, children }: ConnectionProps) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [vaultId, setVaultId] = useState<string | null>(null);
  const [secretNames, setSecretNames] = useState<string[]>([]);
  const [secretRevisions, setSecretRevisions] = useState<Record<string, string>>({});
  const [viewerUserId, setViewerUserId] = useState<string | null>(null);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const attempt = ++generation.current;
    try {
      const { session } = await api(`/sessions/${encodeURIComponent(sessionId)}`, "GET", undefined, sessionId) as {
        session: { credentialVaultId?: string; status: "provisioning" | "idle" | "running" | "terminated" };
      };
      const target = binding ? binding.vaultId : session.credentialVaultId;
      if (!target || session.status === "terminated") throw new Error("This conversation has nowhere to save secrets. Start a new conversation.");
      const [{ secrets: listed }, viewer] = await Promise.all([
        api(`/vaults/${encodeURIComponent(target)}/secrets`, "GET", undefined, sessionId) as Promise<{
          secrets: Array<{ auth_type: string; secret_name?: string; updated_at?: string; saved_by?: string | null }>;
        }>,
        viewerOf(api),
      ]);
      if (attempt !== generation.current) return;
      setVaultId(target); setAvailable(true); setViewerUserId(viewer);
      setSecretNames(sessionSecretNames(listed, viewer));
      setSecretRevisions(sessionSecretRevisions(listed, viewer));
    } catch {
      if (attempt !== generation.current) return;
      setVaultId(null); setSecretNames([]); setSecretRevisions({}); setAvailable(false);
      setViewerUserId(await viewerOf(api));
    }
  }, [api, binding, sessionId]);
  useEffect(() => {
    if (readOnly) return;
    void refresh();
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    return () => { ++generation.current; window.removeEventListener("focus", onFocus); };
  }, [refresh, readOnly]);
  const store: SecretVault["store"] = async (input) => {
    if (readOnly || !vaultId || !available) throw new Error("This conversation has nowhere to save secrets.");
    const parsed = sessionSecretInputSchema.safeParse(input);
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "This credential cannot be stored.");
    const checked = parsed.data;
    const written = await api(`/vaults/${encodeURIComponent(vaultId)}/secrets`, "POST", {
      display_name: checked.name,
      auth: { type: "environment_variable", secret_name: checked.name, value: checked.value, allowed_hosts: [checked.host], injection_location: { header: true, body: false, header_name: checked.header, value_template: checked.valueTemplate } },
    }, sessionId) as { secret?: { updated_at?: string } };
    setSecretNames(current => current.includes(checked.name) ? current : [...current, checked.name]);
    const revision = written?.secret?.updated_at;
    setSecretRevisions(current => revision ? { ...current, [checked.name]: revision } : current);
    return { vaultName: vaultId, name: checked.name, host: checked.host, ...(revision ? { revision } : {}) };
  };
  const deliver: SecretVault["deliver"] = async (_reference, request) => {
    if (readOnly || !onSend || !request) throw new Error("Send the secret reference from the conversation composer.");
    let result: SendOutcome;
    try { result = await onSend(providedSecretMessage(request)); }
    catch { throw new UnconfirmedDeliveryError(); }
    if (!result.ok) {
      if (result.code !== undefined && UNCONFIRMED_CODES.has(result.code)) throw new UnconfirmedDeliveryError();
      throw new Error(result.error ?? "The reference was not sent.");
    }
    return "sent";
  };
  const answer: SecretVault["answer"] = async (reference, value, request) => {
    if (!request) throw new Error("This secret request is unavailable.");
    const stored = await store({ ...request, value });
    try { return { stored, delivery: await deliver(reference, request) }; }
    catch (error) { return { stored, deliveryError: failureCopy(error, "The reference was not sent.") }; }
  };
  return <SecretVaultProvider value={{ sessionId, manageHref, readOnly, available, secretNames, secretRevisions, viewerUserId, sentReferences, store, answer, deliver }}>{children}</SecretVaultProvider>;
}

/** The signed-in person, by the same API the vault is read through; null when it does not say. */
async function viewerOf(api: VaultApi): Promise<string | null> {
  try {
    const id = ((await api("/whoami", "GET")) as { user?: { id?: unknown } } | null)?.user?.id;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}
