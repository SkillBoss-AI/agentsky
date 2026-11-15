"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { KeyRound } from "lucide-react";
import { AskCard, Checkbox } from "../ds";
import { useSecretVault } from "./vault";
import { detectPastedSecret, detectSecretServices } from "./detection";
import { renderedHeaderError, secretRequestSchema, secretValueSchema, sentReferenceKey, type SecretRequest, type SecretRequestReference } from "@uikit/components/credentials/contract";
import { credentialAudience, credentialAudienceLine, credentialTitle } from "./audience";
import { failureCopy } from "../failure-copy";
type ToolRendererProps = { call: { id: string; input: unknown } };

type SecretRequestSource = { messageId: string; callId: string };
const SourceContext = createContext<SecretRequestSource | null>(null);

/** Carries the original stream event identity, never an identifier parsed from text. */
export function SecretRequestSourceProvider({ source, children }: { source: SecretRequestSource; children: ReactNode }) {
  return <SourceContext.Provider value={source}>{children}</SourceContext.Provider>;
}

/** Tool registration for the session transcript: renders `request_secret` calls as a card. */
export function SecretRequestToolRenderer({ call }: ToolRendererProps) {
  const source = useContext(SourceContext);
  const vault = useSecretVault();
  if (!source || source.callId !== call.id) {
    return <p role="status" className="text-ui text-muted-foreground">This credential request is not connected to its original message.</p>;
  }
  return <SecretRequestCard reference={{ ...source, sessionId: vault?.sessionId ?? "" }} args={call.input} />;
}

/** Renders only a validated credential request; the value goes to the vault, never into the transcript. */
export function SecretRequestCard({ reference, args }: { reference: SecretRequestReference; args: unknown }) {
  const parsed = secretRequestSchema.safeParse(args);
  if (!parsed.success || parsed.data.requestId !== reference.callId) {
    return <p role="alert" className="text-ui text-muted-foreground">This credential request could not be displayed.</p>;
  }
  return <SecretRequestBody key={JSON.stringify([reference, parsed.data])} reference={reference} request={parsed.data} />;
}

/** A request addressed to someone else: no form, no host, no reason; only whom it waits for. */
function OthersCredentialRequest({ request, answered }: { request: SecretRequest; answered: boolean }) {
  return <AskCard icon={KeyRound} title="Credential request" status={credentialAudienceLine(request, answered)} />;
}

type Phase = "pending" | "stored" | "sent";
type CardState = { phase: Phase; busy: boolean; error: string | null };

function SecretRequestBody({ reference, request }: { reference: SecretRequestReference; request: SecretRequest }) {
  const vault = useSecretVault();
  const [value, setValue] = useState("");
  const [consented, setConsented] = useState(false);
  const [skipped, setSkipped] = useState(false);
  const [local, setLocal] = useState<CardState | null>(null);
  const [storedHere, setStoredHere] = useState(false);
  const bound = vault !== null && vault.sessionId === reference.sessionId;
  const loaded = bound && vault.available === true;
  const named = loaded && vault.secretNames.includes(request.name);
  const posted = bound && vault.sentReferences.has(sentReferenceKey(request, reference.callId));
  const names = bound ? vault.secretNames : null;
  const revision = bound ? vault.secretRevisions[request.name] : undefined;
  const namesAtStore = useRef<readonly string[] | null>(null);
  const revisionAtStore = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!storedHere || !names || names === namesAtStore.current) return;
    if (names.includes(request.name) && revision !== undefined && revision === revisionAtStore.current) return;
    setStoredHere(false); setLocal({ phase: "pending", busy: false, error: null });
  }, [names, revision, storedHere, request.name]);
  const historical = !storedHere && named && posted;
  const taken = named && !storedHere && !posted;
  const phase: Phase = storedHere ? (local?.phase === "sent" || posted ? "sent" : "stored") : "pending";
  const busy = local?.busy ?? false;
  const error = local?.error ?? null;
  const locked = !loaded || vault.readOnly || busy || taken;
  // A credential is used only in the turns of the person who saved it, so only the person asked gets the form.
  const audience = credentialAudience(request, bound ? vault.viewerUserId : null);

  async function submit() {
    if (!bound || locked || !consented) return;
    const checked = secretValueSchema.safeParse(value);
    if (!checked.success) { setLocal({ phase, busy: false, error: checked.error.issues[0]?.message ?? "Enter the credential." }); return; }
    const misdirected = issuerMismatch(checked.data, request.host);
    if (misdirected) { setLocal({ phase, busy: false, error: misdirected }); return; }
    const wrapped = detectPastedSecret(checked.data);
    if (wrapped && wrapped.value !== checked.data) { setLocal({ phase, busy: false, error: "Enter only the credential itself, without surrounding spaces, a Bearer prefix, quotes or a label." }); return; }
    const oversized = renderedHeaderError(request.valueTemplate, checked.data);
    if (oversized) { setLocal({ phase, busy: false, error: oversized }); return; }
    setLocal({ phase, busy: true, error: null });
    try {
      const result = await vault.answer(reference, checked.data, request);
      namesAtStore.current = vault.secretNames;
      revisionAtStore.current = result.stored.revision;
      setStoredHere(true);
      setValue("");
      setConsented(false);
      setLocal(result.delivery
        ? { phase: result.delivery, busy: false, error: null }
        : { phase: "stored", busy: false, error: result.deliveryError ?? "The agent was not told." });
    } catch (failure) {
      setLocal({ phase, busy: false, error: failureCopy(failure, "Could not store the credential.") });
    }
  }

  async function deliver() {
    if (!bound || locked) return;
    setLocal({ phase: "stored", busy: true, error: null });
    try {
      const state = await vault.deliver(reference, request);
      setLocal({ phase: state, busy: false, error: null });
    } catch (failure) {
      setLocal({ phase: "stored", busy: false, error: failureCopy(failure, "Could not tell the agent.") });
    }
  }

  const manage = <details className="text-meta text-muted-ink">
    <summary className="cursor-pointer">Details</summary>
    <p className="mt-2 break-words">Encrypted in Secrets. Only a reference is shared in chat. The value is attached to requests to <span className="font-mono">{request.host}</span> as the <span className="font-mono">{request.header}</span> header and to nothing else.</p>
    <Link href={vault?.manageHref ?? "/developer/vaults"} className="underline underline-offset-2 hover:text-ink">Manage secrets</Link>
  </details>;

  if (audience === "other") return <OthersCredentialRequest request={request} answered={posted} />;

  if (bound && vault.readOnly) return <AskCard icon={KeyRound} title={credentialTitle(request)} status="This conversation is read-only.">
    {request.reason && <p className="text-ui text-muted-ink">{request.reason}</p>}
    <p className="text-ui">Requested for <span className="break-all font-mono">{request.host}</span> as the <span className="font-mono">{request.header}</span> header.</p>
    {posted && <p role="status" className="text-ui">A secret reference was sent in the saved conversation.</p>}
  </AskCard>;

  if (phase === "sent") return <AskCard icon={KeyRound} title={credentialTitle(request)} answer="Saved to Secrets. Reference sent to the conversation.">{manage}</AskCard>;

  if (phase === "stored") return <AskCard form="confirm" icon={KeyRound} title={credentialTitle(request)} error={error} disabled={locked}
    actions={[{ label: busy ? "Telling the agent…" : "Tell the agent", busy, onClick: () => void deliver() }]}
    status="Saved to Secrets. The agent has not been told yet.">{manage}</AskCard>;

  if (historical) return <AskCard icon={KeyRound} title={credentialTitle(request)}
    status={<>Your earlier answer to this request is in the conversation, and <span className="font-mono">{request.name}</span> is still in this conversation&rsquo;s Vault. Whether it is still authorized for <span className="font-mono">{request.host}</span> is not visible here; check it under Manage secrets.</>}>{manage}</AskCard>;

  if (skipped) return <AskCard form="confirm" icon={KeyRound} title={credentialTitle(request)}
    actions={[{ label: "Add secret", secondary: true, onClick: () => setSkipped(false) }]}
    status="Not added. This request still needs a secret.">{manage}</AskCard>;

  return <AskCard
    form="fill"
    icon={KeyRound}
    title={credentialTitle(request)}
    secret
    label={`Value for ${request.name}`}
    placeholder="Secret value"
    value={value}
    onValueChange={setValue}
    onSubmit={() => void submit()}
    disabled={locked}
    submitDisabled={!consented}
    busy={busy}
    submitLabel={busy ? "Saving…" : "Add secret"}
    secondary={[{ label: "Skip", disabled: busy, onClick: () => { setValue(""); setConsented(false); setSkipped(true); } }]}
    error={error}
    consent={<>
      {request.reason && <p className="text-ui text-muted-ink">{request.reason}</p>}
      {posted && !named && <p role="status" className="text-ui text-muted-ink">The earlier reference no longer matches a saved secret. Provide it again.</p>}
      {local?.phase === "pending" && local.error === null && !storedHere && !named && !posted && <p role="status" className="text-ui text-muted-ink">The secret saved from this card is no longer in Secrets. Provide it again.</p>}
      <label className="flex items-start gap-2 text-ui text-ink">
        <Checkbox checked={consented} disabled={locked} onCheckedChange={(checked) => setConsented(checked === true)} aria-label={`Allow ${request.host} to receive ${request.name}`} className="mt-0.5" />
        <span>Allow <span className="break-all font-mono">{request.host}</span></span>
      </label>
    </>}
  >
    {!bound && <p role="status" className="text-ui text-muted-foreground">Providing a credential is not connected in this chat.</p>}
    {bound && vault.available === null && <p role="status" className="text-ui text-muted-foreground">Loading your secrets…</p>}
    {bound && vault.available === false && <p role="status" className="text-ui text-muted-foreground">Secrets are unavailable right now. Try again after reconnecting.</p>}
    {taken && <p role="status" className="text-ui text-muted-foreground"><span className="font-mono">{request.name}</span> is already saved in this conversation&rsquo;s Vault. The Vault list does not say which website it is authorized for, so this card cannot reuse it; replace or remove it under Manage secrets, or ask the agent for a different name.</p>}
    {manage}
  </AskCard>;
}

function issuerMismatch(value: string, host: string): string | null {
  const foreign = detectSecretServices(value).filter((service) => service.host !== host && !service.hostAmbiguous);
  if (foreign.length === 0) return null;
  const [service] = foreign;
  return `This looks like a ${service.label}, which only works with ${service.host}. This request would send it to ${host} instead, so it was not saved.`;
}
