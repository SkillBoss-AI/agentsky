import { html, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { openPage } from "./pages.mjs";
import { copyText } from "./notices.mjs";
import { OFF, chatOptions, defaultDeliveryLabel, precheckResult } from "./settings-routine-model.mjs";
import { t } from "./i18n.mjs";
import { StatePanel, Section as SectionCard, Select, SettingRow, SkeletonRows } from "./parts.mjs";

const setting = (id, which, method = "GET", body) => bridge.routines.setting({ id, which, method, body });

const NOT_CHATS = new Set(["API", "WEB", "LOOPBACK"]);

function Section({ title, data, children }) {
  return html`
    <h3 class="settings-heading">${title}</h3>
    <${SectionCard} aria-label=${title} ...${data}>${children}</${SectionCard}>
  `;
}

function ResultEmail({ id, disabled }) {
  const [enabled, setEnabled] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { setting(id, "result-email").then((data) => setEnabled(data.result_email.enabled), () => setError(t("This setting could not be loaded. Try again."))); }, [id]);
  const change = async (next) => {
    setBusy(true); setError(null);
    try { setEnabled((await setting(id, "result-email", next ? "PUT" : "DELETE")).result_email.enabled); } catch { setError(t("That choice could not be saved. Try again.")); } finally { setBusy(false); }
  };
  return html`
    <${Section} title=${t("When a run finishes")} data=${{ "data-routine-result-email": "" }}>
      <div class="setting">
        <div class="setting-text"><strong>${t("Email me the result")}</strong>${error ? html`<span class="wrap is-alert" role="alert">${error}</span>` : null}</div>
        <${Select} aria-label=${t("Email me the result")} value=${enabled ? "on" : "off"} disabled=${enabled === null || busy || disabled} onChange=${(event) => change(event.target.value === "on")}>
          <option value="on">${t("On")}</option><option value="off">${t("Off")}</option>
        </${Select}>
      </div>
    <//>
  `;
}

function Precheck({ id, disabled }) {
  const [precheck, setPrecheck] = useState(undefined);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    setting(id, "precheck").then((data) => { setPrecheck(data.precheck ?? null); setUrl(data.precheck?.url ?? ""); }, () => setError(t("This setting could not be loaded. Try again.")));
  }, [id]);
  const save = async () => {
    setBusy(true); setError(null);
    try { const data = await setting(id, "precheck", "PUT", { url: url.trim() }); setPrecheck(data.precheck); setUrl(data.precheck.url); }
    catch { setError(t("Use a public https:// address.")); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true); setError(null);
    try { await setting(id, "precheck", "DELETE"); setPrecheck(null); setUrl(""); } catch { setError(t("The check could not be removed. Try again.")); } finally { setBusy(false); }
  };
  const changed = url.trim() !== (precheck?.url ?? "");
  return html`
    <${Section} title=${t("Only run when something changed")} data=${{ "data-routine-precheck": "" }}>
      <div class="setting setting-column">
        ${precheck === undefined && !error ? html`<${SkeletonRows} rows=${2} label=${t("Loading")} />` : null}
        ${precheck !== undefined ? html`
          <input class="settings-input is-wide" type="url" inputmode="url" aria-label=${t("Address to check")} data-tooltip=${t("Checked before each scheduled run; unchanged means the run is skipped.")} placeholder="https://example.com/updates" value=${url} disabled=${busy || disabled} onInput=${(event) => setUrl(event.target.value)} />
          ${precheck && !changed ? html`<p data-precheck-result=${precheck.last_result ?? "none"} class=${precheck.last_result === "failed" ? "alert" : "quiet wrap"}>${precheckResult(precheck)}</p>` : null}
          <div class="settings-inline">
            ${changed && url.trim() ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || disabled} onClick=${save}>${precheck ? t("Save Address") : t("Check This Address")}</button>` : null}
            ${precheck ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${remove}>${t("Remove")}</button>` : null}
          </div>
        ` : null}
        ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
      </div>
    <//>
  `;
}

function InboundUrl({ id, disabled }) {
  const [inbound, setInbound] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { setting(id, "inbound-url").then((data) => setInbound(data.inbound_url), () => setError(t("The address could not be loaded."))); }, [id]);
  const change = async (method) => {
    setBusy(true); setError(null);
    try { setInbound((await setting(id, "inbound-url", method)).inbound_url ?? null); }
    catch { setError(method === "POST" ? t("The address could not be made. Try again.") : t("The address could not be removed. Try again.")); }
    finally { setBusy(false); }
  };
  const copy = (url) => void copyText(url, { done: t("Address copied") });
  return html`
    <${Section} title=${t("Start from another service")} data=${{ "data-routine-inbound": "" }}>
      <div class="setting setting-column">
        ${inbound === undefined && !error ? html`<${SkeletonRows} rows=${2} label=${t("Loading")} />` : null}
        ${inbound === null ? html`
          <div class="settings-inline"><button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-tooltip=${t("Each post to it starts a run with what it sends.")} disabled=${busy || disabled} onClick=${() => change("POST")}>${t("Make an Address")}</button></div>
        ` : null}
        ${inbound?.url ? html`
          <p>${t("Copy it now. It is shown only once.")}</p>
          <code class="developer-snippet wrap" data-inbound-url>${inbound.url}</code>
          <div class="settings-inline"><button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-tooltip=${t("Anyone who has it can start runs.")} onClick=${() => copy(inbound.url)}>${t("Copy Address")}</button></div>
        ` : null}
        ${inbound && !inbound.url ? html`<p class="quiet">${inbound.prefix}… · ${inbound.last_used_at ? t("Last used {time}", { time: new Date(inbound.last_used_at).toLocaleString() }) : t("Not used yet")}</p>` : null}
        ${inbound ? html`
          <div class="settings-inline">
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || disabled} onClick=${() => change("POST")}>${t("Replace")}</button>
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => change("DELETE")}>${t("Remove")}</button>
          </div>
        ` : null}
        ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
      </div>
    <//>
  `;
}

function Connect() {
  return html`<p class="quiet">${t("No connected chat.")} <button type="button" class="link" onClick=${() => openPage("plugins", { use: "message" })}>${t("Connect one")}</button></p>`;
}

function Chats({ id, disabled, onDeliverySaved }) {
  const [chats, setChats] = useState(null);
  const [available, setAvailable] = useState(false);
  const [trigger, setTrigger] = useState(null);
  const [deliverTo, setDeliverTo] = useState(null);
  const [fallback, setFallback] = useState(null);
  const [chat, setChat] = useState(OFF);
  const [prefix, setPrefix] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    setChats(null); setError(null);
    Promise.all([bridge.settings.channels(), setting(id, "channel-trigger"), setting(id, "deliver-to")]).then(([list, started, delivered]) => {
      setAvailable(started.available === true);
      setTrigger(started.channel_trigger ?? null); setChat(started.channel_trigger?.connection_id ?? OFF); setPrefix(started.channel_trigger?.text_prefix ?? "");
      setDeliverTo(delivered.deliver_to ?? null);
      setFallback(delivered.deliver_to ? null : delivered.effective_deliver_to ?? null);
      setChats(list.filter((entry) => !NOT_CHATS.has(String(entry.platform).toUpperCase())).map((entry) => ({ id: entry.id, platform: String(entry.platform).toUpperCase(), label: entry.label })));
    }, () => setError(t("Your chat settings could not be loaded.")));
  }, [id]);
  const change = async (work, failure) => {
    setBusy(true); setError(null);
    try { await work(); } catch (cause) { setError(/Only the person who made/.test(cause?.message ?? "") ? t("Only the person who made this automation can connect it to one of their chats.") : failure); } finally { setBusy(false); }
  };
  const saveTrigger = () => change(async () => {
    if (chat === OFF) { await setting(id, "channel-trigger", "DELETE"); setTrigger(null); setPrefix(""); return; }
    const keepThread = trigger?.connection_id === chat ? trigger.thread_id : null;
    const data = await setting(id, "channel-trigger", "PUT", { connection_id: chat, ...(keepThread ? { thread_id: keepThread } : {}), text_prefix: prefix });
    setTrigger(data.channel_trigger); setChat(data.channel_trigger.connection_id); setPrefix(data.channel_trigger.text_prefix ?? "");
  }, t("This automation could not be saved. Try again."));
  const saveDeliverTo = (next) => change(async () => {
    if (next === OFF) {
      await setting(id, "deliver-to", "DELETE"); setDeliverTo(null);
      setFallback((await setting(id, "deliver-to").catch(() => null))?.effective_deliver_to ?? null);
      onDeliverySaved?.();
      return;
    }
    setDeliverTo((await setting(id, "deliver-to", "PUT", { connection_id: next })).deliver_to);
    onDeliverySaved?.();
  }, t("This automation could not be saved. Try again."));
  if (error && !chats) return html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>`;
  if (!chats) return null;
  const triggerChanged = chat !== (trigger?.connection_id ?? OFF) || (chat !== OFF && prefix.trim() !== (trigger?.text_prefix ?? ""));
  return html`
    ${available ? html`
      <${Section} title=${t("Start from a chat message")} data=${{ "data-routine-chat-trigger": "" }}>
        ${chats.length === 0 && !trigger ? html`<div class="setting"><${Connect} /></div>` : html`
          <${SettingRow} title=${t("Chat")}>
            <${Select} aria-label=${t("Chat that starts a run")} data-tooltip=${t("Your message there starts a run; the answer is posted back.")} value=${chat} disabled=${busy || disabled} onChange=${(event) => setChat(event.target.value)}>
              ${chatOptions(chats, trigger?.connection_id ?? null).map((option) => html`<option key=${option.value} value=${option.value}>${option.label}</option>`)}
            </${Select}>
          </${SettingRow}>
          ${chat !== OFF ? html`<${SettingRow} title=${t("Only messages that start with")}><input class="settings-input" type="text" maxlength="200" aria-label=${t("Only messages that start with")} placeholder=${t("Any message")} value=${prefix} disabled=${busy || disabled} onInput=${(event) => setPrefix(event.target.value)} /></${SettingRow}>` : null}
          ${trigger?.last_matched_at && !triggerChanged ? html`<p class="quiet pad">${t("Last started a run {time}", { time: new Date(trigger.last_matched_at).toLocaleString() })}</p>` : null}
          ${triggerChanged ? html`<div class="setting"><span class="toolbar-space"></span><button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || disabled} onClick=${saveTrigger}>${t("Save")}</button></div>` : null}
        `}
      <//>
    ` : null}
    <${Section} title=${t("Send results to")} data=${{ "data-routine-deliver-to": "" }}>
      <${SettingRow} title=${t("Chat")} description=${t("You are always notified.")}>
        <${Select} aria-label=${t("Chat the result is posted to")} value=${deliverTo?.connection_id ?? OFF} disabled=${busy || disabled} onChange=${(event) => saveDeliverTo(event.target.value)}>
          ${chatOptions(chats, deliverTo?.connection_id ?? null, defaultDeliveryLabel(fallback)).map((option) => html`<option key=${option.value} value=${option.value}>${option.label}</option>`)}
        </${Select}>
      </${SettingRow}>
      ${chats.length === 0 && !deliverTo ? html`<div class="setting"><${Connect} /></div>` : null}
    <//>
    ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
  `;
}

/** What an automation does around its runs, as the web's editor shows it: email the result, check an address first, start from another service or a chat, and post the answer to a chat. */
export function RoutineExtras({ routine, disabled, onDeliverySaved }) {
  if (!routine || routine.archived_at) return null;
  return html`
    ${routine.target?.type === "new_session" ? html`<${ResultEmail} id=${routine.id} disabled=${disabled} />` : null}
    <details data-routine-triggers>
      <summary>${t("Triggers and checks")}</summary>
      <div class="settings-stack">
        ${routine.schedule ? html`<${Precheck} id=${routine.id} disabled=${disabled} />` : null}
        <${InboundUrl} id=${routine.id} disabled=${disabled} />
      </div>
    </details>
    <${Chats} id=${routine.id} disabled=${disabled} onDeliverySaved=${onDeliverySaved} />
  `;
}
