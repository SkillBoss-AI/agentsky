import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { Button, Dialog, ConfirmDialog, Input, StatePanel, Switch, Tabs, Section, Select, SettingRow } from "./parts.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { StatusBar } from "./status-bar.mjs";
import * as bridge from "./bridge.mjs";
import { t } from "./i18n.mjs";

import { BROWSER_LOGINS_COPY } from "./web-browser-logins.mjs";

const CATEGORIES = [
  { id: "passwords", icon: "lucide-key-round" },
  { id: "cookies", icon: "lucide-cookie" },
  { id: "history", icon: "history" },
  { id: "extensions", icon: "lucide-puzzle" },
].map((category) => ({ ...category, label: BROWSER_LOGINS_COPY.importData.categories[category.id] }));
const ERRORS = BROWSER_LOGINS_COPY.importData.errors;
const errorText = (code) => t(ERRORS[code] || ERRORS.import_failed);

/** The Chrome profile picker and per-category results, shared by the browser and Settings. */
export function BrowserImportDialog({ onClose, onImported }) {
  const [profiles, setProfiles] = useState(null);
  const [profileId, setProfileId] = useState("");
  const [selected, setSelected] = useState(["passwords", "cookies", "history"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [siteResult, setSiteResult] = useState(null);
  // null: every site. A Set: only these sites, chosen from the profile's own list (names and counts, no secrets).
  const [sites, setSites] = useState(null);
  const [siteList, setSiteList] = useState(null);
  const chooseSites = async () => {
    setError(null);
    try {
      const answer = await bridge.browserData.sites({ profileId });
      if (answer.error) { setError(errorText(answer.error)); return; }
      setSiteList(answer.sites);
      setSites(new Set());
    } catch { setError(errorText("import_failed")); }
  };
  const load = async () => {
    setError(null);
    try {
      const answer = await bridge.browserData.profiles();
      setProfiles(answer.profiles);
      setProfileId(answer.profiles[0]?.id || "");
    } catch { setError(errorText("import_failed")); }
  };
  useEffect(() => { void load(); }, []);
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const answer = await bridge.browserData.import({ profileId, kinds: selected, ...(sites ? { sites: [...sites] } : {}) });
      if (answer.error) setError(errorText(answer.error));
      else {
        setResult(answer.result);
        setSiteResult(answer.sites ?? null);
        if (Object.values(answer.result).some((entry) => !entry.error && entry.imported > 0)) onImported?.();
      }
    } catch { setError(errorText("import_failed")); }
    finally { setBusy(false); }
  };
  return html`<${Dialog} title=${t("Import from your browser")} size="wide" dismissible=${!busy} onClose=${onClose}
    footer=${html`<${Button} variant="secondary" disabled=${busy} onClick=${onClose}>${t(result ? "Done" : "Cancel")}</${Button}>
      ${!result ? html`<${Button} disabled=${busy || !profileId || !selected.length || (sites && !sites.size)} onClick=${start}>${busy ? html`<${Spinner} />` : null}${t("Import")}</${Button}>` : null}`}>
    ${result ? html`<${Section} role="status">${CATEGORIES.filter(({ id }) => result[id]).map(({ id, label }) => html`
      <div class="setting"><div class="setting-text"><strong>${t(label)}</strong>
        <span>${t("{imported} imported, {skipped} skipped", result[id])}</span>
        ${result[id].error ? html`<span>${errorText(result[id].error)}</span>` : null}</div></div>`)}
      ${siteResult ? Object.entries(siteResult).map(([site, counts]) => html`<${SettingRow} key=${site} data-import-site-result title=${site} description=${t("{imported} imported, {skipped} skipped", counts)} />`) : null}
    </${Section}>` : html`
      <p class="sheet-text">${t("Choose data to bring over to the built-in browser.")}</p>
      ${profiles?.length ? html`<${Section}><div class="setting"><label for="chrome-profile">${t("From")}</label>
        <${Select} id="chrome-profile" value=${profileId} disabled=${busy} onChange=${(event) => setProfileId(event.target.value)}>
          ${profiles.map((profile) => html`<option value=${profile.id}>${t("Google Chrome")} — ${profile.name}</option>`)}
        </${Select}></div></${Section}>` : profiles ? html`<${StatePanel} kind="empty" title=${t("No Chrome profiles found")} action=${html`<${Button} variant="secondary" onClick=${load}>${t("Try again")}</${Button}>`} />` : !error ? html`<${StatePanel} kind="loading" />` : null}
      <p class="sheet-text">${t("Close Google Chrome completely before importing.")}</p>
      <${Section}>${CATEGORIES.map(({ id, label, icon }) => html`<div class="setting" key=${id}>
        <${Icon} name=${icon} /><div class="setting-text"><strong>${t(label)}</strong></div>
        <${Switch} label=${t(label)} checked=${selected.includes(id)} disabled=${busy} onChange=${(on) => setSelected((current) => on ? [...current, id] : current.filter((kind) => kind !== id))} />
      </div>`)}</${Section}>
      ${profileId && selected.some((kind) => kind !== "extensions") ? html`<${Section} data-import-sites>
        <${SettingRow} title=${t("Sites")} description=${sites ? t("Only the sites you choose") : t("Every site")}>
          <${Button} variant="secondary" size="sm" disabled=${busy} onClick=${() => sites ? (setSites(null), setSiteList(null)) : void chooseSites()}>${sites ? t("Every site") : t("Choose sites")}</${Button}></${SettingRow}>
        ${sites && siteList ? siteList.length ? siteList.map((entry) => html`<${SettingRow} key=${entry.site} title=${entry.site} description=${t("{cookies} cookies, {passwords} passwords", entry)}>
          <${Switch} label=${entry.site} checked=${sites.has(entry.site)} disabled=${busy} onChange=${(on) => setSites((current) => { const next = new Set(current); if (on) next.add(entry.site); else next.delete(entry.site); return next; })} />
        </${SettingRow}>`) : html`<p class="sheet-text">${t("This profile has no saved sign-ins.")}</p>` : null}
      </${Section}>` : null}
      <p class="sheet-text">${t("Passwords and history stay encrypted on this Mac. Cookies follow your browser-sharing settings.")}</p>
      ${selected.includes("extensions") ? html`<p class="sheet-text">${t("Some Chrome extensions are incompatible with AgentSky. Review imported extensions after import.")}</p>` : null}
    `}
    ${error ? html`<${StatePanel} kind="error" inline action=${!profiles ? html`<${Button} variant="secondary" onClick=${load}>${t("Try again")}</${Button}>` : null}>${error}</${StatePanel}>` : null}
  </${Dialog}>`;
}

function ImportedData({ onClose }) {
  const [kind, setKind] = useState("passwords");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const load = async () => {
    const current = ++request.current;
    setError(null);
    try {
      const next = await bridge.browserData.list({ kind, search, offset });
      if (current === request.current) setAnswer(next);
    } catch { if (current === request.current) setError(t("Could not load imported data. Try again.")); }
  };
  useEffect(() => { setAnswer(null); void load(); return () => { request.current++; }; }, [kind, search, offset]);
  useEffect(() => { if (notice) { const timer = setTimeout(() => setNotice(null), 4000); return () => clearTimeout(timer); } }, [notice]);
  const act = async (operation) => {
    setBusy(true);
    setError(null);
    try {
      const result = await operation();
      if (result?.error && result.error !== "cancelled") setError(errorText(result.error));
      return result;
    } catch { setError(t("Could not update imported data. Try again.")); }
    finally { setBusy(false); }
  };
  if (removing) return html`<${ConfirmDialog} title=${t("Remove imported item?")} confirmLabel=${t("Remove")} tone="danger" busy=${busy} error=${error}
    onClose=${() => setRemoving(null)} onConfirm=${async () => {
      const result = await act(() => bridge.browserData.remove({ kind, id: removing.id || removing.url }));
      if (result?.removed) { setRemoving(null); await load(); }
    }}><p class="sheet-text">${removing.origin || removing.title || removing.name}</p></${ConfirmDialog}>`;
  return html`<${Dialog} title=${t("Imported browser data")} size="wide" onClose=${onClose} footer=${html`<${Button} onClick=${onClose}>${t("Done")}</${Button}>`}>
    <${Tabs} label=${t("Data type")} value=${kind} disabled=${busy} tabs=${CATEGORIES.filter(({ id }) => id !== "cookies").map(({ id, label }) => ({ id, label: t(label) }))}
      onChange=${(value) => { setKind(value); setOffset(0); }} />
    <${Input} aria-label=${t("Search imported data")} placeholder=${t("Search imported data")} value=${search} onInput=${(event) => { setSearch(event.target.value); setOffset(0); }} />
    ${error ? html`<${StatePanel} kind="error" inline action=${html`<${Button} variant="secondary" onClick=${load}>${t("Try again")}</${Button}>`}>${error}</${StatePanel}>` : null}
    ${notice ? html`<${StatusBar} role="status" label=${notice} />` : null}
    ${answer ? html`<${Section}>${answer.items.length ? answer.items.map((item) => html`<div class="setting" key=${item.id || item.url}>
      <div class="setting-text"><strong>${item.origin || item.title || item.name}</strong><span class="wrap">${item.username || item.url || ""}</span></div>
      ${kind === "passwords" ? html`<${Button} size="sm" variant="secondary" disabled=${busy} onClick=${async () => {
        const result = await act(() => bridge.browserData.copyPassword({ id: item.id }));
        if (result?.copied) setNotice(t("Password copied. The clipboard clears after 30 seconds."));
      }}>${t("Copy password")}</${Button}>` : kind === "history" ? html`<${Button} size="sm" variant="secondary" disabled=${busy} onClick=${() => act(() => bridge.app.openExternal({ url: item.url }))}>${t("Open")}</${Button}>` : null}
      <${Button} size="sm" variant="ghost" disabled=${busy} onClick=${() => setRemoving(item)}>${t("Remove")}</${Button}>
    </div>`) : html`<${StatePanel} kind="empty" title=${t("No imported items")} />`}</${Section}>` : !error ? html`<${StatePanel} kind="loading" />` : null}
    ${answer && (offset || answer.total > 50) ? html`<div class="dialog-actions">
      <${Button} variant="secondary" disabled=${!offset} onClick=${() => setOffset(offset - 50)}>${t("Previous")}</${Button}>
      <${Button} variant="secondary" disabled=${offset + 50 >= answer.total} onClick=${() => setOffset(offset + 50)}>${t("Next")}</${Button}>
    </div>` : null}
  </${Dialog}>`;
}

/** Persistent Settings entry and access to the imported password, history and extension store. */
export function BrowserImportSettings() {
  const [open, setOpen] = useState(null);
  if (!bridge.browserData) return null;
  return html`<section><${Section}>
    <${SettingRow} title=${t("Import data from Chrome")}><${Button} variant="secondary" onClick=${() => setOpen("import")}>${t("Import")}</${Button}></${SettingRow}>
    <${SettingRow} title=${t("Imported browser data")}><${Button} variant="secondary" onClick=${() => setOpen("manage")}>${t("Manage")}</${Button}></${SettingRow}>
    </${Section}>${open === "import" ? html`<${BrowserImportDialog} onClose=${() => setOpen(null)} />` : open === "manage" ? html`<${ImportedData} onClose=${() => setOpen(null)} />` : null}</section>`;
}

/** A dismissible browser entry whose dismissal is remembered on this Mac. */
export function BrowserImportBanner() {
  const [visible, setVisible] = useState(false);
  const [open, setOpen] = useState(false);
  const dismiss = () => {
    try { localStorage.setItem("chrome-import-dismissed", "true"); } catch {}
    setVisible(false);
  };
  useEffect(() => {
    let alive = true;
    let dismissed = false;
    try { dismissed = localStorage.getItem("chrome-import-dismissed") === "true"; } catch {}
    if (!dismissed && bridge.browserData) void bridge.browserData.profiles().then(({ profiles }) => { if (alive) setVisible(profiles.length > 0); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return html`${visible ? html`<${StatusBar} label=${t("Import data from Chrome")} detail=${t("Bring your browser data into AgentSky.")} onDismiss=${dismiss}>
    <${Button} variant="secondary" size="sm" onClick=${() => setOpen(true)}>${t("Import")}</${Button}>
  </${StatusBar}>` : null}${open ? html`<${BrowserImportDialog} onClose=${() => setOpen(false)} onImported=${dismiss} />` : null}`;
}
