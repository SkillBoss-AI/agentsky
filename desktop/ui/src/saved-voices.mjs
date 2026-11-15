import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Button, ConfirmDialog, Dialog, Notice, Section, SettingRow } from "./parts.mjs";
import { Spinner } from "./icons.mjs";
import { t } from "./i18n.mjs";

/** Manages this Mac's enrolled recognition profiles through the existing speaker registry. */
export function SavedVoices() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const version = useRef(0);
  const current = (attempt) => mounted.current && version.current === attempt;
  const close = () => {
    version.current++;
    setOpen(false);
    setRows(null);
    setTarget(null);
    setError(null);
    setBusy(false);
  };
  useEffect(() => {
    mounted.current = true;
    const stop = bridge.on("auth:changed", close);
    return () => { mounted.current = false; version.current++; stop(); };
  }, []);
  const read = async () => {
    const attempt = ++version.current;
    setLoading(true);
    setError(null);
    try {
      const speakers = await bridge.meetingNotes.speakers();
      if (!Array.isArray(speakers) || speakers.some((person) => typeof person?.id !== "string" || !person.id)) throw new Error("invalid registry");
      if (current(attempt)) setRows(speakers.map(({ id, name }) => ({ id, name: typeof name === "string" && name.trim() ? name : "Unnamed person" })));
    } catch {
      if (current(attempt)) setError(t("Saved voices could not be loaded. Try again."));
    } finally {
      if (current(attempt)) setLoading(false);
    }
  };
  const forget = async () => {
    if (busy || !target) return;
    const selected = target;
    const attempt = version.current;
    setBusy(true);
    setError(null);
    try {
      const answer = await bridge.meetingNotes.forgetSpeaker({ id: selected.id });
      if (!current(attempt)) return;
      const receipt = answer?.receipt;
      if (receipt?.id !== selected.id || !Number.isSafeInteger(receipt.centroids) || receipt.centroids < 0 || !Number.isFinite(Date.parse(receipt.at))) {
        throw new Error("The saved voice could not be confirmed as forgotten. Try again, or cancel and refresh the list.");
      }
      setTarget(null);
      setRows(null);
      setBusy(false);
      await read();
    } catch (cause) {
      if (current(attempt)) setError(cause?.message || t("The saved voice could not be forgotten. Try again."));
    } finally {
      if (current(attempt)) setBusy(false);
    }
  };
  return html`
    <${Section}>
      <${SettingRow} data-saved-voices title=${t("Saved voices")} description=${t("People recognised in future calls on this Mac.")}>
        <${Button} size="sm" disabled=${open} onClick=${() => { if (open) return; setOpen(true); void read(); }}>${t("Manage…")}</${Button}>
      </${SettingRow}>
    </${Section}>
    ${open && target ? html`<${ConfirmDialog}
      title=${t("Forget {name}'s saved voice?", { name: target.name })} tone="danger" confirmLabel=${t("Forget voice")} busyLabel=${t("Forgetting…")}
      busy=${busy} error=${error} onConfirm=${forget} onClose=${() => { setTarget(null); setError(null); }} data-forget-voice>
      <p>${t("This removes the saved profile used to recognise this person in future calls on this Mac. Existing meeting notes and recordings stay.")}</p>
    <//>` : open ? html`<${Dialog} title=${t("Saved voices")} onClose=${close} data-saved-voices-dialog
      description=${t("Profiles used to recognise people in future calls on this Mac. Forgetting a profile keeps existing meeting notes and recordings.")}
      footer=${html`<${Button} variant="secondary" disabled=${loading} onClick=${read}>${t("Refresh")}</${Button}><${Button} onClick=${close}>${t("Done")}</${Button}>`}>
      ${error ? html`<${Notice} tone="danger">${error} <${Button} variant="secondary" size="sm" onClick=${read}>${t("Try again")}</${Button}><//>` : null}
      ${loading ? html`<p class="quiet" role="status"><${Spinner} /> ${t("Loading saved voices…")}</p>` : null}
      ${!loading && rows?.length === 0 ? html`<p class="quiet">${t("No saved voices on this Mac.")}</p>` : null}
      ${rows?.length ? html`<${Section}>${rows.map((person) => html`
        <${SettingRow} key=${person.id} data-saved-voice=${person.id} title=${person.name}>
          <${Button} variant="ghost" size="sm" disabled=${loading} onClick=${() => { setError(null); setTarget(person); }}>${t("Forget…")}</${Button}>
        </${SettingRow}>`)}</${Section}>` : null}
    <//>` : null}
  `;
}
