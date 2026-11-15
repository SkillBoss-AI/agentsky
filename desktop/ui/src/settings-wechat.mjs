import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Spinner } from "./icons.mjs";
import { SetupStep, Switch, StatePanel, Section, SettingRow } from "./parts.mjs";
import { authorizeLabel, chatPatch, chatRows, chatsLabel, importLabel, lastSentLabel, readsSomething, syncDestinationLabel, wechatProblem } from "./wechat-model.mjs";
import { t } from "./i18n.mjs";
import { StatusBar } from "./status-bar.mjs";

const KEY_ERRORS = new Set(["no_key", "no_keys_stored", "wrong_key", "keys_need_permission"]);

/**
 * The WeChat reader's page below its switch: one setup checklist (Full Disk
 * Access, the keys, the chats, then the plugin's other `steps` drawn by
 * `renderStep(step, index)`), then the last send with Sync now, and Forget.
 * `requirements` are the plugin's resolved requirements; `onChanged`
 * refreshes them.
 */
export function WechatDetails({ workspaceName, requirements = [], steps = [], renderStep, onChanged = () => {} }) {
  const [status, setStatus] = useState(null);
  const [chats, setChats] = useState(null);
  const [chatsError, setChatsError] = useState(null);
  const [imported, setImported] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [picking, setPicking] = useState(false);
  const [confirmForget, setConfirmForget] = useState(false);
  const mounted = useRef(true);
  const statusVersion = useRef(0);
  const updateStatus = async (read) => {
    const version = statusVersion.current;
    const next = await read();
    if (mounted.current && version === statusVersion.current) setStatus(next);
    return next;
  };

  const loadChats = () => bridge.wechat.chats().then((next) => { setChats(next.chats ?? []); setChatsError(next.error ?? null); }, () => setChatsError("failed"));
  useEffect(() => {
    mounted.current = true;
    void updateStatus(() => bridge.wechat.status()).catch(() => {});
    const stop = bridge.on("wechat:changed", (next) => {
      if (!mounted.current) return;
      statusVersion.current++;
      setStatus(next);
    });
    return () => { mounted.current = false; statusVersion.current++; stop(); };
  }, []);
  useEffect(() => { if (status?.enabled !== false && picking && chats === null) void loadChats(); }, [picking, status?.enabled]);

  const act = async (work) => {
    setBusy(true);
    setError(null);
    try { return await work(); }
    catch (cause) { setError(cause?.message || t("This WeChat change could not be saved. Try again.")); return null; }
    finally { setBusy(false); onChanged(); }
  };
  const configure = (patch) => act(() => updateStatus(() => bridge.wechat.configure(patch)));
  const importKeys = () => act(async () => {
    const result = await bridge.wechat.importKeys();
    if (!result) return;
    setImported(result);
    if (result.stored) {
      setChats(null);
      setPicking(true);
    }
  });
  const authorize = () => act(async () => {
    setImported({ label: authorizeLabel(await bridge.wechat.authorize()) });
    await updateStatus(() => bridge.wechat.status());
  });
  const forget = () => act(async () => {
    await updateStatus(async () => {
      const next = await bridge.wechat.forget();
      if (!Number.isSafeInteger(next?.keysRemoved) || next.keysRemoved < 0) {
        throw new Error(t("The WeChat keys could not be confirmed as removed. Try Forget again."));
      }
      return next;
    });
    setChats(null);
    setImported(null);
    setPicking(false);
    setConfirmForget(false);
  });

  if (!status) return null;
  const enabled = status.enabled !== false;
  const problem = wechatProblem(status, workspaceName);
  const rows = chatRows(chats, status);
  const chosen = readsSomething(status);
  const picked = status.allowlist?.length ?? 0;
  const off = status.excluded?.length ?? 0;
  const accessDone = status.access === "ok";
  const accounts = requirements.find((row) => row.id === "wechat-accounts");
  const keysDone = !KEY_ERRORS.has(status.lastError) && (accounts?.state === "connected" || imported?.stored > 0);
  const ready = accessDone && keysDone && chosen && steps.every((step) => step.done);
  const chooseButton = html`<button type="button" class="ui-button" data-variant=${chosen && !picking ? "link" : "secondary"} data-size="sm" disabled=${busy || !enabled} onClick=${() => { if (!picking) setChats(null); setPicking(!picking); }}>${picking ? t("Done") : chosen ? t("Edit") : t("Choose…")}</button>`;
  const picker = enabled && picking ? html`
    <div class="setup-picker">
      ${chats === null && !chatsError ? html`<p class="quiet pad"><${Spinner} /> ${t("Loading chats…")}</p>` : null}
      ${chatsError && rows.length === 0 ? html`<p class="quiet pad" data-wechat-chats-empty>${wechatProblem({ lastError: chatsError })?.text}</p>` : null}
      ${chats !== null && !chatsError && rows.length === 0 ? html`<p class="quiet pad">${t("No chats yet.")}</p>` : null}
      ${rows.map((row) => html`
        <${SettingRow} key=${row.table} data-wechat-chat=${row.table} title=${row.label}>
          ${row.kind === "Group" ? html`<span class="quiet">${t("Group")}</span>` : null}
          <${Switch} label=${t("Read {chat}", { chat: row.label })} checked=${row.on} disabled=${busy} onChange=${(next) => configure(chatPatch(status, row.table, next))} />
        </${SettingRow}>`)}
    </div>` : null;
  // Reading every chat (the default), the meta says so; reading picked chats, how many.
  const chatsMeta = status.readAll ? (off ? t("All but {count}", { count: off }) : t("All chats")) : picked ? t(picked === 1 ? "{count} chat" : "{count} chats", { count: picked }) : null;
  const keysAction = problem?.action === "authorize"
    ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !enabled} onClick=${authorize} data-wechat-authorize>${t("Allow…")}</button>`
    : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !enabled} onClick=${importKeys}>${t("Import…")}</button>`;
  const syncButton = problem?.action === "confirm"
    ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !enabled} onClick=${() => configure({ enabled: true })}>${t("Send here")}</button>`
    : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !enabled || status.syncing || !status.active} onClick=${() => act(() => updateStatus(() => bridge.wechat.sweepNow()))}>${t("Sync now")}</button>`;
  return html`
    ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
    ${!enabled ? html`<p class="quiet">${t("WeChat is off. Turn it on to set up or sync. You can still forget its keys here.")}</p>` : null}
    ${problem ? html`<${StatusBar} placement="composer" role="status" data-wechat-problem label=${problem.text} />` : null}
    ${ready ? html`
      <${Section} data-wechat-ready>
        <div class="setting" data-wechat-chats-head>
          <div class="setting-text"><strong data-tooltip=${chatsLabel(status)}>${t("Chats")}</strong><span>${chatsMeta}</span></div>
          ${chooseButton}
        </div>
        ${picker}
        <${SettingRow} data-wechat-status title=${syncDestinationLabel(status)} description=${status.syncing ? t("Sending…") : lastSentLabel(status)}>
          ${syncButton}
        </${SettingRow}>
      </${Section}>` : html`
      <h3 class="settings-heading">${t("Set up")}</h3>
      <${Section} data-plugin-steps>
        <${SetupStep} index=${1} done=${accessDone} title=${t("Allow Full Disk Access")} tooltip=${t("macOS keeps WeChat's files private until you allow AgentSky.")} data-wechat-access=${status.access ?? "unknown"}>
          ${accessDone ? null : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${() => bridge.permissions.openSettings({ pane: "fullDiskAccess" }).catch(() => {})}>${t("Open Settings…")}</button>`}
        </${SetupStep}>
        <${SetupStep} index=${2} done=${keysDone} title=${t("Import WeChat keys")} tooltip=${t("WeChat encrypts its chats. Choose the keys file made for this Mac.")}
          meta=${imported ? imported.label ?? importLabel(imported) : null} data-wechat-keys>
          ${keysDone ? null : keysAction}
        </${SetupStep}>
        <${SetupStep} index=${3} done=${chosen} title=${t("Choose chats")} tooltip=${chatsLabel(status)}
          meta=${chatsMeta} data-wechat-chats-head>
          ${chooseButton}
        </${SetupStep}>
        ${picker}
        ${steps.map((step, index) => renderStep?.(step, 4 + index))}
      </${Section}>`}
    ${!enabled || confirmForget || keysDone || imported || status.lastSentAt || picked || off ? html`
      <div class="setup-forget" data-wechat-forget>
        ${confirmForget
          ? html`<span class="quiet">${t("Remove the keys and the chosen chats from this Mac?")}</span>
              <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${forget}>${t("Forget")}</button>
              <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => setConfirmForget(false)}>${t("Cancel")}</button>`
          : html`${keysDone || problem?.action === "authorize" ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !enabled} onClick=${importKeys} data-wechat-replace-keys>${t("Replace keys…")}</button><span class="quiet">·</span>` : null}
              <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => setConfirmForget(true)}>${t("Forget WeChat on this Mac…")}</button>`}
      </div>` : null}
  `;
}
