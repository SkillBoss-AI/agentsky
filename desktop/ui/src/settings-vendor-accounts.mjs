import { html, useCallback, useEffect, useLayoutEffect, useRef, useState } from "htm/preact/standalone";
import { mountVendorAccounts } from "/editors/settings.mjs";
import * as bridge from "./bridge.mjs";
import { AGENT_LOGOS } from "./web-logos.mjs";
import { onWorkspaceChanged } from "./thread-actions.mjs";
import { CloudGate } from "./cloud-state.mjs";
import { t } from "./i18n.mjs";
import { StatePanel } from "./parts.mjs";

const STATUS_TEXT = { active: "Connected", exhausted: "No usage left", needs_reconnect: "Needs reconnecting" };

/** Cloud access and credentials stay in the host; the rows and form use the shared view. */
export function VendorAccounts(props = {}) {
  return html`<${CloudGate} feature="Vendor accounts"><${VendorAccountsContent} ...${props} /></${CloudGate}>`;
}

function VendorAccountsContent({ embedded = false }) {
  const [vendors, setVendors] = useState(null);
  const [error, setError] = useState(null);
  const [connecting, setConnecting] = useState(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [formError, setFormError] = useState(null);
  const context = useRef(0), request = useRef(0), live = useRef(false), pending = useRef(false);
  const host = useRef(null), mounted = useRef(null);
  const generation = context.current;
  const current = () => live.current && generation === context.current;
  const refresh = useCallback(async () => {
    const own = context.current, attempt = ++request.current;
    try {
      const next = await bridge.vendors.list();
      if (live.current && own === context.current && attempt === request.current) { setVendors(next); setError(null); }
    } catch (cause) { if (live.current && own === context.current && attempt === request.current) setError(cause.message); }
  }, []);
  useEffect(() => {
    live.current = true;
    void refresh();
    const reset = () => {
      context.current++; request.current++; pending.current = false;
      setVendors(null); setConnecting(null); setKey(""); setError(null); setFormError(null); setNotice(null); setBusy(false);
      void refresh();
    };
    const stopWorkspace = onWorkspaceChanged(reset);
    const stopAuth = bridge.on("auth:changed", reset);
    return () => { live.current = false; context.current++; request.current++; stopWorkspace(); stopAuth(); };
  }, [refresh]);
  useEffect(() => () => { mounted.current?.destroy(); mounted.current = null; }, []);
  const begin = (vendor) => {
    if (!current() || pending.current || !vendor.offered) return;
    setConnecting(vendor.id); setKey(""); setFormError(null); setNotice(null);
  };
  const cancel = () => {
    if (!current() || pending.current) return;
    setConnecting(null); setKey(""); setFormError(null);
  };
  const connect = async (vendor) => {
    if (!current() || pending.current || connecting !== vendor.id || !vendor.offered || !key.trim()) return;
    pending.current = true; setBusy(true); setFormError(null);
    try {
      const { vendorName } = await bridge.vendors.connect({ vendor: vendor.id, key });
      if (!current()) return;
      setConnecting(null); setKey(""); setNotice({ text: t("{vendor} account connected", { vendor: vendorName }), alert: false });
      await refresh();
    } catch (cause) { if (current()) setFormError(cause.message); }
    finally { if (current()) { pending.current = false; setBusy(false); } }
  };
  const disconnect = async (account) => {
    if (!current() || pending.current) return;
    pending.current = true; setBusy(true); setNotice(null);
    try {
      await bridge.vendors.disconnect({ id: account.id });
      if (!current()) return;
      setNotice({ text: t("{account} disconnected", { account: account.label }), alert: false });
      await refresh();
    } catch (cause) { if (current()) setNotice({ text: cause.message, alert: true }); }
    finally { if (current()) { pending.current = false; setBusy(false); } }
  };
  const props = {
    vendors: (vendors ?? []).map(vendor => ({ ...vendor, accounts: vendor.accounts.map(account => ({ ...account, statusLabel: STATUS_TEXT[account.status] ? t(STATUS_TEXT[account.status]) : account.status, agentNames: account.agents })) })),
    connecting, value: key, busy, saving: busy && connecting !== null, error: formError,
    onBegin: begin, onChange: value => { if (current() && !pending.current) setKey(value); }, onCancel: cancel, onConnect: connect, onDisconnect: disconnect,
    labels: { connect: t("Connect"), reconnect: t("Reconnect"), disconnect: t("Disconnect"), save: t("Save"), cancel: t("Cancel"), key: name => t("{vendor} account key", { vendor: name }), placeholder: name => t("Paste your {vendor} account key", { vendor: name }), usedBy: agents => t("Used by {agents}", { agents }), unused: "" },
    marks: AGENT_LOGOS,
  };
  useLayoutEffect(() => {
    if (!host.current) { mounted.current?.destroy(); mounted.current = null; return; }
    if (mounted.current) mounted.current.update(props);
    else mounted.current = mountVendorAccounts(host.current, props);
  });
  if (error) return html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${refresh}>${t("Try again")}</button>`}>${t("Your vendor accounts could not be loaded.")}</${StatePanel}>`;
  if (!vendors?.length) return null;
  const rows = html`<div ref=${host} style="display:contents" data-vendor-accounts-view />`;
  if (embedded) return html`${notice ? html`<p class=${`plan-hint ${notice.alert ? "is-alert" : ""}`} role=${notice.alert ? "alert" : "status"}>${notice.text}</p>` : null}${rows}`;
  return html`<section class="settings-stack" aria-label=${t("Vendor accounts")} data-vendor-accounts>
    <h3 class="settings-heading">${t("Vendor accounts")}</h3>
    ${notice ? html`<p class=${notice.alert ? "alert" : "quiet"} role=${notice.alert ? "alert" : "status"}>${notice.text}</p>` : null}
    <div class="plans-card">${rows}</div>
  </section>`;
}
