"use client";
import { useCallback, useRef, useState, type Dispatch, type SetStateAction, type RefObject } from "react";
import { useSecretVault } from "./vault";
import { vaultReference } from "@uikit/components/credentials/contract";
import { detectPastedSecret, type SecretHint, type SecretInjection } from "./detection";
import { failureCopy } from "../failure-copy";

/** Holds pasted credentials outside the visible and persisted draft until resolved. */
export function useCredentialDraft({ draftKey, inputRef, setInput, draftRevision, writeDraft, clearDraft }: {
  draftKey?: string; inputRef: RefObject<HTMLTextAreaElement | null>;
  setInput: Dispatch<SetStateAction<string>>; draftRevision: RefObject<number>;
  writeDraft: (key: string, text: string) => void; clearDraft: (key: string) => void;
}) {
  const queue = useRef<SecretHint[]>([]);
  const [pastedSecret, setPastedSecret] = useState<{ hint: SecretHint } | null>(null);
  const vault = useSecretVault();
  const canStoreSecret = Boolean(vault?.available && !vault.readOnly);
  const [guardBusy, setGuardBusy] = useState(false);
  const [guardError, setGuardError] = useState<string | null>(null);
  const editDraft = useCallback((text: string) => {
    const safe = queue.current.reduce((draft, hint) => draft.split(hint.value).join(""), text);
    draftRevision.current += 1;
    setInput(safe);
    if (draftKey) {
      if (queue.current.length) clearDraft(draftKey);
      else writeDraft(draftKey, safe);
    }
  }, [draftKey, draftRevision, setInput, clearDraft, writeDraft]);
  const handlePaste = useCallback((event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (event.defaultPrevented) return;
    let text = event.clipboardData?.getData("text") ?? "";
    const hints: SecretHint[] = [];
    let hint = detectPastedSecret(text);
    while (hint) {
      hints.push(hint);
      text = text.split(hint.value).join("");
      hint = detectPastedSecret(text);
    }
    if (!hints.length) return;
    event.preventDefault();
    for (const candidate of hints) {
      if (!queue.current.some(item => item.value === candidate.value)) queue.current.push(candidate);
    }
    setPastedSecret({ hint: queue.current[0] });
    setGuardError(null);
    const target = event.currentTarget;
    const current = target.value;
    editDraft(current.slice(0, target.selectionStart) + text + current.slice(target.selectionEnd));
  }, [editDraft]);
  const replacePastedSecret = useCallback((hint: SecretHint, replacement: string) => {
    queue.current = queue.current.filter(item => item.value !== hint.value);
    setPastedSecret(queue.current[0] ? { hint: queue.current[0] } : null);
    const current = (inputRef.current?.value ?? "").split(hint.value).join("").trimEnd();
    editDraft(replacement ? [current, replacement].filter(Boolean).join(" ") : current);
  }, [editDraft, inputRef]);
  const keepPastedSecret = useCallback(() => {
    const hint = queue.current[0];
    if (!hint) return;
    setGuardError(null);
    replacePastedSecret(hint, hint.value);
  }, [replacePastedSecret]);
  const storePastedSecret = useCallback(async (entry: { name: string; host: string; injection?: SecretInjection }) => {
    const hint = queue.current[0];
    if (!vault || !canStoreSecret || !hint?.injection || guardBusy) return;
    setGuardBusy(true);
    setGuardError(null);
    try {
      await vault.store({ name: entry.name, host: entry.host, ...(entry.injection ?? hint.injection), value: hint.value });
      replacePastedSecret(hint, vaultReference(entry));
    } catch (error) {
      setGuardError(failureCopy(error, "secret"));
    } finally {
      setGuardBusy(false);
    }
  }, [vault, canStoreSecret, guardBusy, replacePastedSecret]);
  const resetSecrets = useCallback(() => {
    queue.current = [];
    setPastedSecret(null);
    setGuardError(null);
  }, []);
  return { editDraft, pastedSecret, handlePaste, guardBusy, guardError, canStoreSecret, storePastedSecret, replacePastedSecret, keepPastedSecret, resetSecrets };
}
