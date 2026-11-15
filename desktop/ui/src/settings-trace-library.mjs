import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { ConfirmDialog, Switch, SettingRow } from "./parts.mjs";
import { useFresh } from "./settings-workspace.mjs";
import { currentWorkspace } from "./thread-actions.mjs";
import { t } from "./i18n.mjs";
import { traceLibraryLine } from "./settings-trace-library-model.mjs";

/**
 * Settings › This Mac › Also add to the trace library: off until the person
 * turns it on for the current workspace, after a dialog that shows what the
 * uploader reads and where each session goes, as `sky trace sync --enable`
 * prints it. One workspace at a time: turning it on here moves this Mac's
 * uploads from any other workspace.
 */
export function TraceLibrarySwitch({ workspaceName }) {
  const read = useCallback(() => bridge.traceLibrary.status(), []);
  const { value: status, error, setValue: setStatus, setError } = useFresh(read);
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => bridge.on("traceLibrary:changed", (next) => { if (next) setStatus((previous) => ({ ...previous, ...next })); }), []);
  const slug = currentWorkspace() || status?.defaultWorkspace || "";
  const on = Boolean(status?.workspace && status.workspace.slug === slug);
  const label = t("Also add to the trace library");
  const name = workspaceName || t("this workspace");
  const change = async (next) => {
    setError(null);
    if (!next) {
      setBusy(true);
      try { setStatus(await bridge.traceLibrary.configure({ workspace: slug, enabled: false })); } catch (cause) { setError(cause.message); } finally { setBusy(false); }
      return;
    }
    setAsking({ loading: true });
    try { setAsking({ disclosure: await bridge.traceLibrary.disclosure(slug) }); } catch (cause) { setAsking({ error: cause.message }); }
  };
  const confirm = async () => {
    setBusy(true);
    try {
      setStatus(await bridge.traceLibrary.configure({ workspace: slug, enabled: true }));
      setAsking(null);
    } catch (cause) { setAsking((previous) => ({ ...previous, error: cause.message })); } finally { setBusy(false); }
  };
  const line = traceLibraryLine(status, slug);
  return html`
    <${SettingRow} title=${label} description=${t("Searchable by everyone in {workspace}", { workspace: name })} data-trace-library>
      <${Switch} label=${label} checked=${on} disabled=${!status?.available || busy} onChange=${change} />
    </${SettingRow}>
    ${error || line ? html`<p class="quiet pad" role="status" data-trace-library-status>${error || line}</p>` : null}
    ${asking ? html`
      <${ConfirmDialog} title=${t("Add this Mac's chats to the trace library?")}
        description=${t("Everyone in {workspace} can search them. Nothing leaves this Mac until you turn this on; turning it off stops further uploads.", { workspace: name })}
        confirmLabel=${t("Turn on")} busyLabel=${t("Turning on…")} busy=${busy} disabled=${!asking.disclosure} error=${asking.error}
        onConfirm=${confirm} onClose=${() => !busy && setAsking(null)} data-trace-library-consent>
        ${asking.loading ? html`<p class="quiet">${t("Checking what would be read…")}</p>` : null}
        ${asking.disclosure ? html`
          <p>${t("It reads only:")}</p>
          <ul class="wrap" data-trace-library-folders>${asking.disclosure.folders.map((folder) => html`<li key=${folder}><code>${folder}</code></li>`)}</ul>
          <p>${t("and sends each chat, redacted on this Mac first, to:")}</p>
          <ul class="wrap" data-trace-library-routes>${asking.disclosure.routes.map((route) => html`<li key=${route}>${route}</li>`)}</ul>
          ${status?.workspace && status.workspace.slug !== slug ? html`<p class="quiet">${t("This moves this Mac's uploads from {workspace}.", { workspace: status.workspace.name })}</p>` : null}
        ` : null}
      </${ConfirmDialog}>` : null}
  `;
}
