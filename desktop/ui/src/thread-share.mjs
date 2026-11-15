import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import { browserLogins, localSync, on, share as bridge } from "./bridge.mjs";
import { isSkyThread } from "./sky-thread.mjs";
import { t } from "./i18n.mjs";
import { Icon } from "./icons.mjs";
import { Button, IconButton, Input, Switch, Checkbox, Select } from "./parts.mjs";
import { AccessSelect, ShareDialog } from "./share-dialog.mjs";
import { THREAD_SHARE_COPY, threadShareLevel, threadShareLevelName, threadShareLevels, threadShareLinkPayer, threadShareRole } from "./web-app-copy.mjs";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const emailsIn = (text) => text.split(/[\s,;]+/).map((part) => part.trim()).filter(Boolean);

const linkOf = (link) => (link && link !== "loading" && link !== "unavailable" ? link : null);

/** Where the thread stands: "link" when its link is on, else its visibility. */
export function shareLevel(access, link) {
  return threadShareLevel(access?.visibility, Boolean(linkOf(link)));
}

/** The levels the owner may pick: a private thread can be opened to the workspace, never closed again once open. */
/** A level's words in the person's language: the workspace's name goes in after the sentence is translated. */
function levelWords(level, workspace) {
  return level === "workspace" ? t(THREAD_SHARE_COPY.levels.workspace, { workspace }) : t(threadShareLevelName(level, workspace));
}

export function levelOptions(access, link) {
  const workspace = access?.workspace?.name ?? "workspace";
  return threadShareLevels(shareLevel(access, link), workspace, link !== "unavailable", access?.visibility).map((option) => ({ ...option, label: levelWords(option.value, workspace) }));
}

/** Whether a viewer was emailed. Someone added before these emails existed says nothing. */
function ViewerNotification({ state }) {
  if (state === "sent") return html`<small class="share-notified" data-viewer-notification="sent"><${Icon} name="lucide-check" size=${13} />${t(THREAD_SHARE_COPY.viewerNotification.sent)}</small>`;
  if (state === "not_sent") return html`<small class="share-not-notified" data-viewer-notification="not_sent">${t(THREAD_SHARE_COPY.viewerNotification.not_sent)}</small>`;
  return null;
}

function Viewers({ access, pending, onChange, onError }) {
  const [emails, setEmails] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    const list = emailsIn(emails);
    const invalid = list.filter((email) => !EMAIL.test(email));
    if (invalid.length) { onError(t("Check these addresses: {value}", { value: invalid.join(", ") })); return; }
    if (list.length && await onChange({ addViewers: list })) setEmails("");
  };
  return html`
    <section class="share-section" aria-label=${t("People with access")}>
      <form class="share-row" onSubmit=${submit}>
        <${Input} class="share-emails" value=${emails} aria-label=${t("Emails that can read")} placeholder=${t("Add people by email")} disabled=${pending} onInput=${(event) => setEmails(event.target.value)} data-share-emails />
        ${emails.trim() ? html`<${Button} type="submit" size="sm" disabled=${pending}>${t("Add viewer")}</${Button}>` : null}
      </form>
      <ul class="share-people">
        <li>
          <span class="share-avatar is-owner">${access.owner.name?.charAt(0)?.toUpperCase() ?? "?"}</span>
          <span class="share-person"><span>${access.owner.name ?? t("You")}</span>${access.owner.email ? html`<small>${access.owner.email}</small>` : null}</span>
          <small class="share-role">${t("Owner")}</small>
        </li>
        ${(access.viewers ?? []).map((viewer) => html`
          <li key=${viewer.email} data-viewer-row>
            <span class="share-avatar">${viewer.email.charAt(0).toUpperCase()}</span>
            <span class="share-person"><span>${viewer.email}</span><${ViewerNotification} state=${viewer.notification} /></span>
            <${AccessSelect} label=${t("Access for {value}", { value: viewer.email })} value=${t("Can view")} />
            <${IconButton} icon="lucide-x" size="icon-sm" label=${t("Remove {email}", { email: viewer.email })} disabled=${pending} onClick=${() => void onChange({ removeViewers: [viewer.email] })} />
          </li>
        `)}
      </ul>
    </section>
  `;
}

/** The owner's switch for letting everyone who can continue this chat use their logins, with the one line saying what that means and which sites. */
function SharedLogins({ logins, pending, onChange }) {
  const words = THREAD_SHARE_COPY.logins;
  const [mine, setMine] = useState(null);
  useEffect(() => {
    let live = true;
    browserLogins.list().then((profiles) => {
      if (live) setMine((profiles?.find((profile) => profile.scope === "mine")?.sites ?? []).filter((site) => site.shareable !== false && site.status === "ready").map((site) => site.site));
    }, () => {});
    return () => { live = false; };
  }, [logins.enabled]);
  const picked = logins.sites;
  // Nothing to share: no saved logins, so the switch would only add words. A switch the owner turned on stays so it can be turned off; the team default is on without anyone choosing it.
  if (!mine?.length && (!logins.enabled || logins.default)) return null;
  const sites = [...new Set([...(mine ?? []), ...(picked ?? [])])].sort();
  const send = (next) => void onChange({ loginsShared: { enabled: true, ...(next ? { sites: next } : {}) } });
  return html`
    <section class="share-section" aria-label=${t(words.label)} data-share-logins>
      <div class="share-row">
        <h3 class="share-heading">${t(words.label)}</h3>
        <${Switch} label=${t(words.label)} checked=${logins.enabled} disabled=${pending} onChange=${(enabled) => void onChange({ loginsShared: { enabled } })} data-share-logins-switch />
      </div>
      <p class="share-note" data-share-logins-warning>${t(words.warning)}</p>
      ${logins.suspended ? html`<p class="share-note" data-share-logins-suspended>${t(logins.suspended === "unavailable" ? words.unavailable : words.suspended)}</p>` : null}
      ${logins.enabled ? html`
        <${Select} class="share-select" aria-label=${t(words.sites)} value=${picked ? "some" : "every"} disabled=${pending || !sites.length} onChange=${(event) => send(event.target.value === "every" ? null : picked ?? sites)} data-share-logins-sites>
          <option value="every">${t(words.every)}</option>
          <option value="some">${t(words.some)}</option>
        </${Select}>
        ${picked ? html`<ul class="share-people">
          ${sites.map((site) => html`<li key=${site}><label class="share-person">
            <${Checkbox} checked=${picked.includes(site)} disabled=${pending || (picked.length === 1 && picked[0] === site)} aria-label=${site}
              onChange=${(event) => send(event.target.checked ? [...picked, site] : picked.filter((entry) => entry !== site))} />
            <span>${site}</span>
          </label></li>`)}
        </ul>` : null}
      ` : null}
    </section>
  `;
}

function ThreadShare({ chat, onClose, onState }) {
  const sessionId = chat.sessionId;
  const [access, setAccess] = useState(null);
  const shareTitle = chat.title?.trim() || access?.title;
  const [link, setLink] = useState("loading");
  const [legacy, setLegacy] = useState({ status: "none" });
  const [lookups, setLookups] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const [linkError, setLinkError] = useState(null);
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(null);
  const generation = useRef(0);
  const copyGeneration = useRef(0);

  useEffect(() => {
    let live = true;
    const started = generation.current;
    Promise.all([bridge.access({ sessionId }), bridge.link({ sessionId }).catch(() => "unavailable")]).then(([nextAccess, nextLink]) => {
      if (live && generation.current === started) { setAccess(nextAccess); setLink(nextLink); }
    }, (cause) => { if (live) setError(cause.message || t("Sharing is unavailable.")); });
    return () => { live = false; };
  }, [sessionId]);

  useEffect(() => { if (access) onState(shareLevel(access, link)); }, [access, link]);

  const owner = access?.access === "owner";
  useEffect(() => {
    if (!owner || !chat.id) return undefined;
    let live = true;
    setLegacy({ status: "loading" });
    bridge.snapshot({ threadId: chat.id, sessionId }).then(
      (answer) => { if (live) setLegacy(answer?.url ? { status: "found", url: answer.url } : { status: "none" }); },
      (cause) => { if (live) setLegacy({ status: "error", message: cause.message || t("The public snapshot link could not be checked.") }); },
    );
    return () => { live = false; };
  }, [owner, chat.id, sessionId, lookups]);

  const changeAccess = useCallback(async (change) => {
    setPending(true);
    setError(null);
    try {
      const next = await bridge.changeAccess({ sessionId, ...change, ...(change.addViewers?.length ? { browserVisible: true } : {}) });
      generation.current += 1;
      setAccess(next);
      return true;
    } catch (cause) {
      setError(cause.message || t("Sharing could not be changed."));
      return false;
    } finally {
      setPending(false);
    }
  }, [sessionId]);

  const turnLinkOn = async (linkAccess = "view") => {
    setPending(true);
    setLinkError(null);
    try {
      setLink(await bridge.linkOn({ sessionId, access: linkAccess, browserVisible: true }));
      setError(null);
      copyGeneration.current += 1;
      setCopied(false);
      setManual(null);
    } catch (cause) {
      setLinkError(cause.message || "The link could not be created.");
    } finally {
      setPending(false);
    }
  };

  const turnLinkOff = async () => {
    setPending(true);
    setError(null);
    try {
      setLink(await bridge.linkOff({ sessionId }));
      copyGeneration.current += 1;
      setCopied(false);
      setManual(null);
      return true;
    } catch (cause) {
      setError(cause.message || t("The link could not be removed."));
      return false;
    } finally {
      setPending(false);
    }
  };

  const changeLevel = async (level) => {
    if (!access) return;
    const current = shareLevel(access, link);
    if (current === level) return;
    if (level === "link") { await turnLinkOn(); return; }
    if (current === "link" && !await turnLinkOff()) return;
    if (level === "workspace" || access.visibility !== "private") await changeAccess({ visibility: level });
  };

  const stopLegacy = async () => {
    setPending(true);
    setError(null);
    try {
      const answer = await bridge.snapshotStop({ threadId: chat.id, sessionId });
      if (answer?.url !== null) throw new Error("The public link could not be confirmed as stopped.");
      setLegacy({ status: "none" });
    } catch (cause) {
      setError(cause.message || t("The public link could not be stopped."));
    } finally {
      setPending(false);
    }
  };

  const copy = async () => {
    if (!access) return;
    const started = ++copyGeneration.current;
    setCopied(false);
    setError(null);
    const url = link && link !== "loading" && link !== "unavailable" ? link.url : null;
    try {
      await bridge.copy({ sessionId, url });
      if (copyGeneration.current !== started) return;
      setCopied(true);
      setManual(null);
    } catch (cause) {
      if (copyGeneration.current !== started) return;
      setManual(url);
      setError(cause.message || null);
    }
  };

  const level = access ? shareLevel(access, link) : "private";
  const linkAccess = linkOf(link)?.access ?? null;
  const explanation = access && pending ? "Saving…" : null;
  const state = levelWords(level, access?.workspace?.name ?? "workspace");

  return html`
    <${ShareDialog} kind="thread" title=${t("Share chat")} subject=${shareTitle || null} onClose=${onClose} loading=${!access}
      people=${access && owner ? html`<${Viewers} access=${access} pending=${pending} onChange=${changeAccess} onError=${setError} />` : null}
      level=${access ? level : null} levels=${levelOptions(access, link)} onLevel=${owner ? (next) => { if (!pending) void changeLevel(next); } : null}
      levelName=${state} explanation=${explanation} role=${threadShareRole(level, linkAccess) ? t(threadShareRole(level, linkAccess)) : null}
      roles=${owner && linkAccess ? THREAD_SHARE_COPY.linkRoles : null} roleValue=${linkAccess} onRole=${(next) => { if (!pending && next !== linkAccess) void turnLinkOn(next); }}
      detail=${access && linkAccess === "prompt" ? threadShareLinkPayer(access) : null}
      error=${error}
      copy=${{ onCopy: copy, copied, disabled: !access }}>
      ${owner && access.logins_shared && !access.workspace?.personal ? html`<${SharedLogins} logins=${access.logins_shared} pending=${pending} onChange=${changeAccess} />` : null}
      ${access && !owner && access.logins_shared?.enabled && !access.logins_shared.suspended ? html`<p class="share-note" data-share-logins-teammate>${t(THREAD_SHARE_COPY.logins.teammate, { owner: access.owner?.name ?? t("the owner") })}</p>` : null}
      ${linkError ? html`<div class="share-row" data-link-error><p role="alert" class="share-alert">${linkError}</p><${Button} variant="secondary" size="sm" onClick=${() => { setLinkError(null); void changeLevel("link"); }} data-retry-link>${t("Try again")}</${Button}></div>` : null}
      ${owner && legacy.status === "loading" ? html`<p role="status" class="share-note">${t("Checking for a public snapshot link…")}</p>` : null}
      ${owner && legacy.status === "error" ? html`
        <section class="share-section" aria-label=${t("Public snapshot link")}>
          <h3 class="share-heading">${t("Public snapshot link")}</h3>
          <p role="alert" class="share-alert">${t("{message} An older public link may still exist.", { message: legacy.message })}</p>
          <${Button} variant="secondary" size="sm" class="share-start" onClick=${() => setLookups((count) => count + 1)}>${t("Try again")}</${Button}>
        </section>
      ` : null}
      ${owner && legacy.status === "found" ? html`
        <section class="share-section" aria-label=${t("Public snapshot link")} data-legacy-snapshot>
          <h3 class="share-heading">${t("Public snapshot link")}</h3>
          <p class="share-note">${t("Anyone with this older link, including an agent, can still read a snapshot of the text messages. It can no longer be created again.")}</p>
          <div class="share-row">
            <${Input} size="sm" readonly aria-label=${t("Public snapshot URL")} value=${legacy.url} onFocus=${(event) => event.target.select()} />
            <${Button} variant="secondary" size="sm" disabled=${pending} onClick=${stopLegacy} data-stop-legacy-snapshot>${t("Stop sharing")}</${Button}>
          </div>
        </section>
      ` : null}
      ${manual ? html`
        <div>
          <p role="alert" class="share-note">${t("Copying was blocked. Select the link and copy it.")}</p>
          <${Input} size="sm" readonly aria-label=${t("Chat link")} value=${manual} onFocus=${(event) => event.target.select()} />
        </div>
      ` : null}
    </${ShareDialog}>
  `;
}

/** The thread's Share button and dialog, as the web's conversation header offers it. */
export function ThreadShareButton({ chat }) {
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState(null);
  const [shareable, setShareable] = useState(true);
  useEffect(() => {
    setLevel(null);
    setShareable(true);
    if (!chat.sessionId) return undefined;
    let live = true;
    Promise.all([bridge.access({ sessionId: chat.sessionId }), bridge.link({ sessionId: chat.sessionId }).catch(() => "unavailable")])
      .then(([access, link]) => { if (live) { setShareable(access?.shareable !== false); setLevel(shareLevel(access, link)); } }, () => {});
    return () => { live = false; };
  }, [chat.sessionId]);
  if (!chat.sessionId || !shareable || isSkyThread(chat.id)) return null;
  const label = level ? levelWords(level, t("the workspace")) : "Share";
  return html`
    <${Button} variant="secondary" size="sm" aria-label=${level ? t("Share · {label}", { label }) : t("Share")} data-tooltip=${level ? t("Shared with: {label}", { label }) : null} onClick=${() => setOpen(true)} data-thread-share data-share-state=${level ?? "private"}>
      <${Icon} name="lucide-share-2" size=${14} />
      <span>${t("Share")}</span>
    </${Button}>
    ${open ? html`<${ThreadShare} chat=${chat} onClose=${() => setOpen(false)} onState=${setLevel} />` : null}
  `;
}

/** A chat on this Mac shares through its synced copy, with the same button and dialog as a cloud chat. Nothing shows
 *  until it has synced, or when it is left out of sync: then it is on this Mac only. */
export function LocalThreadShareButton({ chat }) {
  const [synced, setSynced] = useState(null);
  useEffect(() => {
    let live = true;
    setSynced(null);
    const read = () => localSync.thread({ chatId: chat.id }).then((answer) => { if (live) setSynced(answer?.sessionId ? answer : null); }, () => {});
    read();
    const stop = on("localSync:changed", read);
    return () => { live = false; stop(); };
  }, [chat.id]);
  if (!synced) return null;
  return html`<${ThreadShareButton} chat=${{ id: synced.playgroundId ?? "", sessionId: synced.sessionId }} />`;
}
