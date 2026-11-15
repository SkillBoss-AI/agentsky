import { t } from "./i18n.mjs";
import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Dialog, Notice, Section, SettingRow } from "./parts.mjs";
import { sameDraftOwner } from "./drafts.mjs";
import { copyText } from "./notices.mjs";
import { adoptLegacyRecovery, listLegacyRecovery } from "./legacy-drafts.mjs";

const recoveredSuffix = " The recovered draft is saved; the original is also kept. Refresh and retry to finish recovery.";
const recoveryError = (message) => message.endsWith(recoveredSuffix)
  ? t("{reason} The recovered draft is saved; the original is also kept. Refresh and retry to finish recovery.", { reason: t(message.slice(0, -recoveredSuffix.length)) })
  : t(message);

/** Explicit local review and adoption of old content with no known account owner; nothing while there is none. */
export function LegacyDraftRecovery({ auth }) {
  const currentAuth = useRef(auth);
  currentAuth.current = auth;
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const [found, setFound] = useState(() => listLegacyRecovery(localStorage));
  const [open, setOpen] = useState(false);
  const [entry, setEntry] = useState(null);
  const [saved, setSaved] = useState(null);
  const [error, setError] = useState(null);
  const [opening, setOpening] = useState(false);
  const [saving, setSaving] = useState(false);
  const review = () => { setFound(listLegacyRecovery(localStorage)); setEntry(null); setSaved(null); setError(null); setOpen(true); };
  const close = () => { if (saving) return; setOpen(false); setEntry(null); setSaved(null); setError(null); };
  const adopt = async () => {
    setError(null);
    setSaving(true);
    try {
      const scope = auth;
      const isCurrent = () => live.current && currentAuth.current?.signedIn === scope?.signedIn && currentAuth.current?.generation === scope?.generation && (!scope?.signedIn || sameDraftOwner(scope, currentAuth.current));
      const receipt = await adoptLegacyRecovery(localStorage, entry, auth?.signedIn ? auth : null, undefined, undefined, isCurrent);
      setSaved(receipt);
      setFound(listLegacyRecovery(localStorage));
      if (!receipt.retired) setError(receipt.error || t("Your new draft was saved, but the original record remains. Try cleanup again."));
    } catch (cause) { setError(cause.message || t("The draft could not be saved. Its original content is kept.")); }
    finally { setSaving(false); }
  };
  const openSaved = async () => {
    setOpening(true);
    setError(null);
    try { await bridge.app.openWindow({ draftKey: saved.key }); }
    catch (cause) { setError(cause.message || t("The saved draft could not be opened. Try again.")); }
    finally { setOpening(false); }
  };
  const count = found.entries.length + found.issues.length;
  if (count === 0 && !open) return null;
  return html`
    <${Section} data-legacy-draft-recovery>
      <${SettingRow} title=${t("Old content on this Mac")} description=${count ? t(count === 1 ? "{count} unclaimed record" : "{count} unclaimed records", { count }) : t("No unclaimed records")}><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${review}>${t("Review")}</button></${SettingRow}>
    </${Section}>
    ${open ? html`
      <${Dialog} title=${t("Old content on this Mac")} description=${t("These records have no known account owner. Review locally before saving a copy to your drafts.")} size="wide" dismissible=${!saving} onClose=${close}
        footer=${entry ? html`
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${saving} onClick=${() => { setEntry(null); setSaved(null); setError(null); }}>${t("Back")}</button>
          ${saved ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${opening || saving} onClick=${openSaved}>${opening ? t("Opening…") : t("Open saved draft")}</button>` : null}
          ${!saved || !saved.retired ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${auth === null || saving} onClick=${adopt}>${saving ? t("Saving…") : saved ? t("Try again") : t("Save to my drafts")}</button>` : null}
        ` : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${close}>${t("Done")}</button>`}>
        ${error ? html`<${Notice} tone="danger">${recoveryError(error)}<//>` : null}
        ${entry ? html`
          ${entry.uncertain ? html`<${Notice} tone="warning">${t("This message may already have been sent. Saving a draft does not send it again.")}<//>` : null}
          ${entry.attachmentCount ? html`<p class="quiet">${t("Old attachments must be selected again.")}</p>` : null}
          <textarea aria-label=${t("Old local content")} rows="10" readonly value=${entry.text}></textarea>
          <p class="quiet">${saved ? t("Saved as a new unsent draft.") : auth?.signedIn ? t("Save a new unsent draft for this account on this Mac. Nothing is sent.") : t("Save a new unsent draft on this Mac. Nothing is sent.")}</p>
        ` : html`
          ${found.entries.length === 0 && found.issues.length === 0 ? html`<p class="quiet">${t("No unclaimed records on this Mac.")}</p>` : null}
          <${Section}>
            ${found.entries.map((item, index) => html`<${SettingRow} key=${item.id} title=${html`${item.kind === "queue" ? t("Old message") : t("Old draft")} ${index + 1}`} description=${item.uncertain ? t("May already have been sent") : t("Account owner unknown")}><button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => { setEntry(item); setSaved(null); setError(null); }}>${t("Preview")}</button></${SettingRow}>`)}
            ${found.issues.map((issue, index) => html`<div class="setting" key=${index}><div class="setting-text"><strong>${t("Unreadable local record")}</strong><span class="wrap">${t(issue.reason)}</span></div>${issue.raw === null ? null : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => copyText(issue.raw).catch((cause) => setError(cause.message))}>${t("Copy original data")}</button>`}</div>`)}
          </${Section}>
        `}
      <//>
    ` : null}
  `;
}
