import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon } from "./icons.mjs";
import { Button, IconButton, Notice, Popover, Tabs, Checkbox, Section, Select, SettingRow } from "./parts.mjs";
import { ShareDialog } from "./share-dialog.mjs";
import { currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { BROWSER_LOGINS_COPY as COPY, blockedNotice, browserChoices, browserWhereLine, choiceHint, delegatedHint, choiceLabel, choiceOf, sharedWithText, siteDetail } from "./browser-logins-model.mjs";
import { navigate } from "./navigate.mjs";
import { CloudGate, useMacOnlyMode } from "./cloud-state.mjs";
import { t } from "./i18n.mjs";
import { StatusBar } from "./status-bar.mjs";
import { LiveBrowserShareOption } from "./live-browser-share.mjs";

const POLL_MS = 20_000;
const CHROME_IMPORT_REFUSED = {
  no_chrome: () => t("AgentSky could not reach Chrome. Open Chrome with the AgentSky extension turned on, then try again."),
  not_a_site: () => t("The tab in front in Chrome is not an https site. Open the site you are signed in to, then try again."),
  google: () => t("Google's own sign-in stays in Chrome. Open the site you signed in to with Google, then import that."),
  changed: () => t("The tab in Chrome moved to another page. Try again."),
  empty: () => t("Chrome has no sign-in for that site."),
};
const SAVED_NOTE_MS = 6_000;

function SiteRows({ profile, busy, onRemove, onSignIn, empty }) {
  if (!profile.sites.length) return html`<div class="setting"><div class="setting-text"><span>${empty}</span></div></div>`;
  return profile.sites.map((site) => html`
    <div class="setting browser-login" key=${site.site} data-site=${site.site}>
      <span class=${`browser-login-dot ${site.status === "ready" ? "is-ready" : "is-lost"}`} aria-hidden="true"></span>
      <div class="setting-text"><strong>${site.site}</strong><span class="wrap">${siteDetail(site)}</span></div>
      ${onSignIn && site.status === "needs_signin" ? html`<span class="browser-login-actions">
        <button type="button" class="ui-button" data-variant="primary" data-size="sm" disabled=${busy} data-browser-sign-in-again onClick=${() => onSignIn(site)}>${COPY.site.signInAgain}</button>
      </span>` : null}
      ${onRemove ? html`<span class="browser-login-actions">
        <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => onRemove(site)}>${site.status === "removing" ? COPY.site.retry : COPY.site.signOut}</button>
      </span>` : null}
    </div>
  `);
}

/** A chat's browser logins behind one key icon at the end of the Browser tab's address bar — an advanced setting, not part of browsing — that opens a panel with the choice of browser (mine, one shared with me, or signed out), where the chat runs and why it starts signed out when the platform says so, its sites — with Sign out on my own — and Manage logins. A quiet "Saved" shows beside it when a sign-in is kept. */
export function BrowserLoginsButton(props) {
  return useMacOnlyMode() === false ? html`<${BrowserLoginsButtonContent} ...${props} />` : null;
}

function BrowserLoginsButtonContent({ sessionId }) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState(null);
  const [reach, setReach] = useState({});
  const [loadedSession, setLoadedSession] = useState(null);
  const context = useRef(sessionId);
  context.current = sessionId;
  const [profiles, setProfiles] = useState(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const lastSaved = useRef(undefined);

  const refresh = useCallback(async () => {
    const [session, listed] = await Promise.all([bridge.browserLogins.session({ sessionId }).catch(() => null), bridge.browserLogins.list().catch(() => null)]);
    if (context.current !== sessionId) return;
    setProfiles(listed);
    if (!session) return;
    setChoice(session.choice);
    setReach({ blocked: session.blocked ?? null, host: session.host, delegated: session.delegated ?? null });
    setLoadedSession(sessionId);
    if (lastSaved.current !== undefined && session.savedAt && session.savedAt !== lastSaved.current) setSaved(true);
    lastSaved.current = session.savedAt;
  }, [sessionId]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    const off = bridge.on("browserLogins:saved", () => { setSaved(true); void refresh(); });
    return () => { clearInterval(timer); off?.(); };
  }, [refresh]);

  useEffect(() => {
    if (!saved) return undefined;
    const timer = setTimeout(() => setSaved(false), SAVED_NOTE_MS);
    return () => clearTimeout(timer);
  }, [saved]);

  if (!choice || !profiles || loadedSession !== sessionId) return null;
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try { await work(); await refresh(); } catch (cause) { if (context.current === sessionId) setError(cause.message); } finally { setBusy(false); }
  };
  const choose = async (next) => {
    const result = await bridge.browserLogins.choose({ sessionId, choice: next });
    if (context.current === sessionId) setChoice(result.choice);
  };
  const browsers = browserChoices(profiles);
  const profile = choice === "fresh" ? null : browsers.find((entry) => choiceOf(entry) === choice) ?? null;
  const notShared = choice !== "fresh" && !profile;
  const shownChoice = profile ? choiceOf(profile) : "fresh";
  const blocked = blockedNotice(reach.blocked);
  const opensWith = reach.blocked || reach.delegated ? null : profile;
  const tabs = [...browsers.map((entry) => ({ id: choiceOf(entry), label: choiceLabel(entry) })), { id: "fresh", label: choiceLabel(null) }];
  return html`
    <span class="browser-logins-control">
      <span class="browser-logins-saved" role="status" aria-live="polite">${saved ? COPY.saved : ""}</span>
      <button type="button" class=${`ui-button ${open ? "is-on" : ""}`} data-variant="ghost" data-size="icon-sm" aria-label=${t("Browser logins")} data-tooltip=${t("Browser logins")} aria-haspopup="dialog" aria-expanded=${open} onClick=${() => setOpen(!open)}><${Icon} name="lucide-key-round" /></button>
      ${open ? html`
        <${Popover} label=${t("Browser logins")} align="end" onClose=${() => setOpen(false)}>
          <section class="browser-logins" aria-label=${t("Browser logins")}>
            <div class="browser-logins-head">
              <${Tabs} label=${t("Browser")} value=${shownChoice} disabled=${busy} tabs=${tabs} onChange=${(id) => id !== choice && run(() => choose(id))} />
            </div>
            <p class="browser-logins-where">${browserWhereLine({ choice, ...reach }, profile)}</p>
            <${StatusBar} placement="composer" label=${blocked ?? (reach.delegated ? delegatedHint(reach.delegated) : notShared ? COPY.notShared : choiceHint(profile))} />
            ${error ? html`<${StatusBar} placement="composer" tone="danger" role="alert" label=${error} />` : null}
            ${opensWith ? html`<${Section} class="browser-logins-sites"><${SiteRows} profile=${opensWith} busy=${busy}
              empty=${opensWith.scope === "mine" ? COPY.site.emptyBar : COPY.site.emptyShared}
              onRemove=${opensWith.scope === "mine" ? (site) => run(() => bridge.browserLogins.remove({ site: site.site, siteId: site.id })) : null}
              onSignIn=${opensWith.scope === "mine" ? (site) => run(async () => {
                const { state } = await bridge.browserLogins.signInAgain({ sessionId, site: site.site });
                if (context.current === sessionId) setNotice(t(state === "opened" ? COPY.site.signInOpened : COPY.site.signInPending, { site: site.site }));
              }) : null} /></${Section}>` : null}
            ${notice ? html`<${StatusBar} placement="composer" role="status" label=${notice} />` : null}
            <${LiveBrowserShareOption} sessionId=${sessionId} />
            <p class="popover-foot"><button type="button" class="link" onClick=${() => { setOpen(false); navigate({ view: "settings", section: "browser-logins" }); }}>${COPY.manage}</button></p>
          </section>
        <//>
      ` : null}
    </span>
  `;
}


/** The one Share dialog, for my browser: everyone in the workspace or only me, the people who can use it, and which sites. Nobody is shown the stored logins; a change applies from their next turn. */
function BrowserShare({ shares: initial, sites, keepsGoogle = false, workspace, members, onClose }) {
  const [shares, setShares] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [picked, setPicked] = useState(() => initial.find((share) => share.sites)?.sites ?? null);
  const everyone = shares.find((share) => !share.grantee) ?? null;
  const people = shares.filter((share) => share.grantee);
  const addable = members.filter((member) => !people.some((share) => share.grantee.id === member.id));
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try { await work(); } catch (cause) { setError(cause.message); } finally { setBusy(false); }
  };
  const share = (grantee, list = picked) => run(async () => {
    const row = await bridge.browserLogins.share({ ...(grantee === "workspace" ? {} : { userId: grantee.userId }), sites: list });
    setShares((current) => [...current.filter((entry) => entry.id !== row.id), row]);
  });
  const unshare = (entry) => run(async () => {
    await bridge.browserLogins.unshare({ shareId: entry.id });
    setShares((current) => current.filter((other) => other.id !== entry.id));
  });
  const applySites = (next) => run(async () => {
    setPicked(next);
    const updated = [];
    for (const entry of shares) updated.push(await bridge.browserLogins.share({ ...(entry.grantee ? { userId: entry.grantee.id } : {}), sites: next }));
    setShares(updated);
  });
  const level = everyone ? "workspace" : "private";
  const peopleSection = html`
    <section class="share-section" aria-label=${COPY.share.people}>
      <h3 class="share-heading">${COPY.share.people}</h3>
      <ul class="share-people">
        ${people.map((entry) => html`
          <li key=${entry.id} data-browser-grantee=${entry.grantee.id}>
            <span class="share-avatar">${entry.grantee.name.charAt(0).toUpperCase()}</span>
            <span class="share-person"><span>${entry.grantee.name}</span></span>
            <small class="share-role">${COPY.share.canUse}</small>
            <${IconButton} icon="lucide-x" size="icon-sm" label=${`${COPY.share.remove} ${entry.grantee.name}`} disabled=${busy} onClick=${() => void unshare(entry)} />
          </li>
        `)}
      </ul>
      ${addable.length ? html`
        <${Select} class="share-select" aria-label=${COPY.share.addPerson} value="" disabled=${busy} onChange=${(event) => { const userId = event.target.value; event.target.value = ""; if (userId) void share({ userId }); }} data-browser-add-person>
          <option value="">${COPY.share.addPerson}</option>
          ${addable.map((member) => html`<option key=${member.id} value=${member.id}>${member.name}</option>`)}
        </${Select}>
      ` : null}
    </section>
  `;
  return html`
    <${ShareDialog} kind="browser" title=${COPY.share.title} onClose=${onClose} busy=${busy} people=${peopleSection}
      level=${level} levels=${[{ value: "private", label: COPY.share.onlyMe }, { value: "workspace", label: COPY.share.everyone.replace("{workspace}", workspace) }]}
      onLevel=${(next) => { if (next === "workspace" && !everyone) void share("workspace"); if (next === "private" && everyone) void unshare(everyone); }}
      explanation=${everyone ? COPY.share.everyoneHint : COPY.share.onlyMeHint} role=${everyone ? COPY.share.canUse : null}
      note=${COPY.share.nextTurn} error=${error}>
      <section class="share-section" aria-label=${COPY.share.sites}>
        <h3 class="share-heading">${COPY.share.sites}</h3>
        <${Select} class="share-select" aria-label=${COPY.share.sites} value=${picked ? "some" : "every"} disabled=${busy || !sites.length} onChange=${(event) => void applySites(event.target.value === "every" ? null : picked ?? sites)} data-browser-site-mode>
          <option value="every">${COPY.share.everySite}</option>
          <option value="some">${COPY.share.someSites}</option>
        </${Select}>
        ${picked ? html`<ul class="share-people">
          ${sites.map((site) => html`<li key=${site}><label class="share-person">
            <${Checkbox} checked=${picked.includes(site)} disabled=${busy} aria-label=${site}
              onChange=${(event) => void applySites(event.target.checked ? [...picked, site] : picked.filter((entry) => entry !== site))} />
            <span>${site}</span>
          </label></li>`)}
        </ul>` : null}
        ${keepsGoogle ? html`<p class="quiet wrap" data-browser-share-google>${COPY.share.google}</p>` : null}
      </section>
    <//>
  `;
}

/** Settings → Browser logins: my browser with its sites, Sign out and Share…, then each browser shared with me (read only). */
export function BrowserLogins() {
  return html`<${CloudGate} feature="Browser logins"><${BrowserLoginsContent} /></${CloudGate}>`;
}

function BrowserLoginsContent() {
  const [workspace, setWorkspace] = useState(() => ({ slug: currentWorkspace() }));
  const context = useRef(workspace);
  const request = useRef(0);
  const [targets, setTargets] = useState(undefined);
  const [profiles, setProfiles] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [imported, setImported] = useState(null);
  const [signingIn, setSigningIn] = useState(null);
  useEffect(() => onWorkspaceChanged((slug) => {
    const next = { slug };
    context.current = next;
    setProfiles(null);
    setTargets(undefined);
    setError(null);
    setBusy(false);
    setSharing(false);
    setWorkspace(next);
  }), []);
  const load = useCallback(async () => {
    if (context.current !== workspace) return;
    const attempt = ++request.current;
    try {
      const [list, whom] = await Promise.all([bridge.browserLogins.list(), bridge.browserLogins.targets().catch(() => null)]);
      if (context.current !== workspace || request.current !== attempt) return;
      setTargets(whom);
      setProfiles(list);
      setError(null);
    } catch (cause) { if (context.current === workspace && request.current === attempt) setError(cause.message); }
  }, [workspace]);
  useEffect(() => { void load(); }, [load]);
  const run = async (work) => {
    if (context.current !== workspace) return;
    setBusy(true);
    try {
      await work();
      if (context.current === workspace) await load();
    } catch (cause) { if (context.current === workspace) setError(cause.message); }
    finally { if (context.current === workspace) setBusy(false); }
  };
  const importFromChrome = () => run(async () => {
    setError(null);
    setImported(null);
    const answer = await bridge.browserLogins.importFromChrome();
    if (answer.imported) setImported(answer.site);
    else if (answer.reason !== "declined") setError(CHROME_IMPORT_REFUSED[answer.reason]());
  });
  const loaded = profiles && targets !== undefined;
  const mine = (profiles ?? []).find((profile) => profile.scope === "mine") ?? { scope: "mine", sites: [], shares: [] };
  const shared = (profiles ?? []).filter((profile) => profile.scope === "shared");
  return html`
    <div class="settings-stack" data-browser-logins>
      ${error ? html`<${Notice} tone="danger">${error} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${load}>${t("Try again")}</button><//>` : null}
      ${loaded ? html`
        <section data-browser="mine">
          <div class="browser-logins-head">
            <h3 class="settings-heading">${COPY.mine.title}</h3>
            <span class="browser-login-actions">
              <${Button} size="sm" variant="secondary" disabled=${busy} onClick=${importFromChrome} data-browser-import-chrome>${t("Import current Chrome site")}</${Button}>
              <${Button} size="sm" variant="secondary" disabled=${busy || !targets} onClick=${() => setSharing(true)} data-browser-share-open>${COPY.share.button}</${Button}>
            </span>
          </div>
          <p class="quiet">${COPY.mine.text}</p>
          <p class="quiet">${t("To bring a sign-in from Chrome, open that site in Chrome, then choose Import from Chrome.")}</p>
          ${imported ? html`<${Notice}>${t("Imported your sign-in to {site}.", { site: imported })}<//>` : null}
          ${signingIn ? html`<${Notice} role="status" data-browser-sign-in-window>${t(COPY.site.signInWindow, { site: signingIn })}<//>` : null}
          <p class="quiet wrap" data-browser-google>${COPY.mine.google}</p>
          <p class="quiet wrap" data-browser-shared-with>${targets ? sharedWithText(mine.shares ?? [], targets.workspace) : COPY.share.personal}</p>
          <${Section}>
            <${SiteRows} profile=${mine} busy=${busy} empty=${COPY.site.emptyList}
              onRemove=${(site) => run(() => bridge.browserLogins.remove({ site: site.site, siteId: site.id }))}
              onSignIn=${(site) => run(async () => { await bridge.browserLogins.signInHere({ site: site.site }); if (context.current === workspace) setSigningIn(site.site); })} />
          </${Section}>
        </section>
        ${shared.length ? html`
          <section data-browser="shared">
            <h3 class="settings-heading">${COPY.shared.title}</h3>
            <p class="quiet">${COPY.shared.text}</p>
            ${shared.map((profile) => html`
              <${Section} key=${profile.owner?.id} data-browser-shared-by=${profile.owner?.id}>
                <${SettingRow} title=${choiceLabel(profile)} />
                <${SiteRows} profile=${profile} busy=${busy} empty=${COPY.site.emptyShared} />
              </${Section}>
            `)}
          </section>
        ` : null}
      ` : null}
      ${sharing && targets ? html`<${BrowserShare} shares=${mine.shares ?? []}
        sites=${mine.sites.filter((site) => site.status !== "removing" && site.shareable !== false).map((site) => site.site)}
        keepsGoogle=${mine.sites.some((site) => site.shareable === false)}
        workspace=${targets.workspace} members=${targets.members}
        onClose=${() => { setSharing(false); void load(); }} />` : null}
    </div>
  `;
}
