"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { PluginViewAction } from "@agent/spec/plugin-view";
import { Button, Label, Spinner, StatePanel, Textarea } from "@uikit/components/ds";
import { PLUGIN_VIEW_ACTION_COPY as copy, pluginViewActionError } from "@uikit/components/plugins";

export type PluginViewActionHandler = (action: PluginViewAction, input: Record<string, string>, requestId: string) => Promise<unknown>;

/** The form is trusted host UI. The sandbox never receives this handler. */
export function PluginViewActionForm({ action, invoke }: { action: PluginViewAction; invoke: PluginViewActionHandler }) {
  const id = useId();
  const [input, setInput] = useState(action.input);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<"saved" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const attempt = useRef<{ input: string; id: string } | null>(null);
  useEffect(() => () => { generation.current++; }, []);
  const submit = async () => {
    if (busy) return;
    const current = generation.current;
    const fingerprint = JSON.stringify(input);
    if (attempt.current?.input !== fingerprint) attempt.current = { input: fingerprint, id: crypto.randomUUID() };
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await invoke(action, input, attempt.current.id);
      if (current === generation.current) { attempt.current = null; setStatus("saved"); }
    } catch (cause) {
      if (current === generation.current) setError(pluginViewActionError((cause as { code?: string })?.code));
    } finally {
      if (current === generation.current) setBusy(false);
    }
  };
  return <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    {action.editable.map((field) => <div key={field} className="flex flex-col gap-1">
      <Label htmlFor={`${id}-${field}`}>{field.replaceAll("_", " ")}</Label>
      <Textarea id={`${id}-${field}`} value={input[field]} maxLength={4000} required disabled={busy} rows={3}
        onChange={(event) => { setInput({ ...input, [field]: event.target.value }); setError(null); setStatus(null); }} />
    </div>)}
    <Button type="submit" variant="secondary" size="sm" disabled={busy} className="self-start">{busy ? <><Spinner size="xs" />{copy.working}</> : action.label}</Button>
    {error ? <StatePanel kind="error" inline>{error}</StatePanel> : status ? <p role="status" className="text-meta text-muted-ink">{copy.saved}</p> : null}
  </form>;
}
