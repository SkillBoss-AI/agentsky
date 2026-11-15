"use client";

import { useState } from "react";
import { KeyRound } from "lucide-react";
import { AppSelect, Button, Card, Checkbox, Input } from "../ds";
import { secretServices, type SecretHint, type SecretInjection } from "./detection";

/** An inline secure form for a credential recognized in the composer. */
export function SecretPasteGuard({ hint, busy, error, canStore = true, onStore, onRemove, onKeep }: {
  hint: SecretHint;
  busy: boolean;
  error: string | null;
  canStore?: boolean;
  onStore: (entry: { name: string; host: string; injection?: SecretInjection }) => void;
  onRemove: () => void;
  onKeep: () => void;
}) {
  const [serviceName, setServiceName] = useState("");
  const [hostedConfirmed, setHostedConfirmed] = useState(false);
  const service = secretServices.find(item => item.name === serviceName);
  const suggested = hint.suggestedHost && hint.injection ? { name: hint.suggestedName, host: hint.suggestedHost, injection: hint.injection } : null;
  const destination = suggested ? (hint.hostAmbiguous && !hostedConfirmed ? undefined : suggested) : service;
  return <Card variant="panel" role="group" aria-label="Pasted credential" className="mb-2 flex flex-col gap-3 p-3">
    <div className="flex items-center gap-2 text-ui font-medium">
      <KeyRound className="size-4 shrink-0 text-muted-ink" aria-hidden />
      <span>Add {service?.label ?? hint.kind}</span>
    </div>
    <p className="text-meta text-muted-ink">Encrypted in Secrets. Only a reference stays in chat.</p>
    {hint.injection && !hint.suggestedHost && canStore && <AppSelect value={serviceName} onChange={setServiceName} disabled={busy}
      options={secretServices.map(item => ({ value: item.name, label: item.label }))}
      placeholder="Which service is this for?" aria-label="Service for this secret" />}
    {suggested && hint.hostAmbiguous && canStore && <label className="flex items-start gap-2 text-ui text-ink">
      <Checkbox checked={hostedConfirmed} disabled={busy} onCheckedChange={checked => setHostedConfirmed(checked === true)} aria-label={`This ${hint.kind} is for ${suggested.host}`} className="mt-0.5" />
      <span>This {hint.kind} is for <span className="font-mono">{suggested.host}</span>, not a self-hosted instance. For a self-hosted instance, remove it here and add it on the Vaults page.</span>
    </label>}
    <Input type="password" value={hint.value} readOnly aria-label="Secret value" autoComplete="off" className="font-mono" />
    {error && <p role="alert" className="text-meta text-destructive">{error}</p>}
    {!canStore && <p role="status" className="text-meta text-muted-ink">Saving secrets is unavailable here. Remove the value before sending.</p>}
    {!hint.injection && <p className="text-meta text-muted-ink">This credential needs a secure setup for its service.</p>}
    <div className="flex flex-wrap items-center gap-2">
      {hint.injection && canStore && <Button type="button" size="sm" disabled={busy || !destination} aria-busy={busy} onClick={() => { if (destination) onStore(destination); }}>{busy ? "Saving…" : "Save"}</Button>}
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onRemove}>Remove from message</Button>
    </div>
    <details className="text-meta text-muted-ink">
      <summary className="cursor-pointer">Not a secret?</summary>
      <p className="mt-2">Keeping it shares the value with the agent and saves it in this conversation.</p>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onKeep}>Keep in message</Button>
    </details>
  </Card>;
}
