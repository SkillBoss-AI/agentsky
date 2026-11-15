import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { library as bridge, artifacts, app, meetingNotes } from "./bridge.mjs";
import { AccessSelect, ShareDialog } from "./share-dialog.mjs";
import { Button, IconButton, Input, Select } from "./parts.mjs";
import { copyText } from "./notices.mjs";
import { t } from "./i18n.mjs";
import { refreshAfterSave } from "./artifacts.mjs";
import { fileShareAdd, fileShareLevel, fileShareLevelChange, fileShareLevels, frameSitesFrom, libraryFileRef, libraryLinkRequest, libraryShareKey } from "./library-share-model.mjs";
import { THREAD_SHARE_COPY } from "./web-app-copy.mjs";

/** One sharing state/interaction owner, used by rows and document previews. */
export function useLibrarySharing(source, title) {
  const [mode, setMode] = useState(null);
  useEffect(() => { setMode(null); }, [libraryShareKey(source)]);
  const items = source ? [
    { id: "share", label: t("Share…"), run: () => setMode("share") },
    ...(libraryFileRef(source)?.kind === "artifact" ? [] : [{ id: "publish", label: t("Publish…"), run: () => setMode("publish") }]),
  ] : [];
  return { items, dialog: mode ? html`<${LibraryFileSharing} key=${libraryShareKey(source)} source=${source} title=${title} mode=${mode} onClose=${() => setMode(null)} />` : null };
}

const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;

function LibraryFileSharing({ source, title, mode, onClose }) {
  const changed = useRef(false);
  const close = () => { if (changed.current) void refreshAfterSave("library"); onClose(); };
  const [uploaded, setUploaded] = useState(null);
  const [skillRef, setSkillRef] = useState(null);
  const ref = libraryFileRef(uploaded ?? skillRef ?? source);
  const initialWorkspace = uploaded ? uploaded.workspace : typeof source.workspace === "string" ? source.workspace : source.workspace?.slug ?? source.workspace?.key ?? null;
  const [chosenWorkspace, setChosenWorkspace] = useState(undefined);
  const workspace = chosenWorkspace === undefined ? initialWorkspace : chosenWorkspace;
  const [workspaces, setWorkspaces] = useState([]);
  useEffect(() => { if (ref?.kind === "artifact") artifacts.workspaces().then(setWorkspaces, () => {}); }, [ref?.kind]);
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const [copied, setCopied] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setState(null);
    setError(null);
    if (!ref && source.skillId) {
      bridge.skill({ id: source.skillId }).then((answer) => {
        if (!live) return;
        const file = answer.files.find((file) => /(^|\/)SKILL\.md$/i.test(file.path)) ?? answer.files[0];
        if (file) setSkillRef({ skillId: source.skillId, path: file.path }); else setError(t("This skill has no files to share."));
      }, (cause) => { if (live) setError(cause.message); });
      return () => { live = false; };
    }
    if (!ref) { if (!source.noteFile) setError(t("This file cannot be shared from this location.")); return undefined; }
    bridge.links({ ref, workspace }).then((next) => { if (live) setState(next); }, (cause) => { if (live) setError(cause.message); });
    return () => { live = false; };
  }, [JSON.stringify(ref), workspace, attempt]);
  const link = state?.link;
  const artifact = state?.artifact;
  const reload = async () => setState(await bridge.links({ ref, workspace }));
  const sharedWorkspaces = artifact ? [...new Set([...(artifact.workspace ? [artifact.workspace.slug] : []), ...artifact.grants.filter(grant => grant.workspaceAccess !== "none" || grant.members.length).flatMap(grant => grant.universeSlug ? [grant.universeSlug] : [])])].map(slug => workspaces.find(entry => entry.slug === slug)?.name ?? slug) : [];
  const changeSpendLimit = async (cents) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await bridge.pageSpendLimit({ id: ref.artifactId, cents }); await reload(); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  };
  const changeArtifact = async (work) => {
    if (!artifact || busy) return;
    setBusy(true); setError(null); setCopied(null); setNote(null);
    try { await work(); changed.current = true; await reload(); setNote(t("Sharing saved.")); }
    catch (cause) { setError(cause.message || t("Sharing could not be saved. Reload sharing before trying again.")); }
    finally { setBusy(false); }
  };
  const save = async (change, revoke = false) => {
    if (!link || busy) return;
    setBusy(true); setError(null); setNote(null); setCopied(null);
    try {
      const next = await (revoke ? bridge.deleteLinks : bridge.saveLinks)(libraryLinkRequest({ ref, workspace, link, artifact, change, revoke }));
      setState(next); if (revoke && next.artifact) setAttempt(value => value + 1); changed.current = true; setNote(revoke ? next.artifact ? t("Sharing stopped. Previous links no longer work.") : workspace ? t("Sharing stopped in this workspace.") : t("Sharing stopped for this link.") : t("Sharing saved."));
    } catch (cause) {
      setError(cause.message || t("Sharing could not be saved. Try again."));
    } finally { setBusy(false); }
  };
  const copy = async (url) => {
    setError(null); setCopied(null);
    if (await copyText(url, { done: "Link copied" })) setCopied(url); else setError(t("Copy failed. Try again."));
  };
  const url = mode === "publish" || link?.publicEnabled ? link?.publicUrl ?? link?.sharedUrl : link?.sharedUrl ?? link?.publicUrl;
  const shareFrame = mode === "share" && link;
  const level = fileShareLevel(link);
  const roleOptions = [{ value: "view", label: t("Can view") }, ...(link?.editable ? [{ value: "edit", label: t("Can edit") }] : [])];
  const roleName = (access) => t(access === "edit" ? "Can edit" : "Can view");
  const people = shareFrame ? html`<${FilePeople} link=${link} members=${state.availableMembers ?? []} guests=${!artifact} busy=${busy} roles=${roleOptions} roleName=${roleName} onSave=${save} onError=${setError} />` : null;
  const pageCredits = link?.pageBackend?.spends_owner_credits ? html`<div class="share-section" role="group" aria-label=${t("Who pays")}>
        <p class="share-note" role="status"><strong>${t("Anyone who opens this link uses your credits")}</strong> ${t("Each message to an agent can cost up to {cost}. The page stops at {limit}.", { cost: dollars(link.pageBackend.run_cost?.max_cents_per_message ?? 0), limit: dollars(link.pageBackend.spend.limit_cents) })}</p>
        <p class="share-note">${t("Spent so far: {spent} of {limit}.", { spent: dollars(link.pageBackend.spend.spent_cents), limit: dollars(link.pageBackend.spend.limit_cents) })}${link.pageBackend.spend.paused && link.pageBackend.confirmed ? ` ${t("This page is paused.")}` : ""}</p>
        ${ref?.kind === "platform_artifact" ? html`<form class="share-row" onSubmit=${(event) => { event.preventDefault(); const cents = Math.round(Number(event.currentTarget.elements.limit.value) * 100); if (Number.isFinite(cents) && cents >= 0) void changeSpendLimit(cents); }}><input class="ui-input" name="limit" type="number" min="0" step="0.01" aria-label=${t("Spending limit in dollars")} defaultValue=${(link.pageBackend.spend.limit_cents / 100).toFixed(2)} disabled=${busy} /><${Button} variant="secondary" size="sm" type="submit" disabled=${busy}>${t("Change limit")}</${Button}></form>` : null}
        ${link.pageBackend.confirmed ? null : html`<div class="share-row"><${Button} size="sm" disabled=${busy} onClick=${() => save({ publicEnabled: true, confirmSpendsOwnerCredits: true })}>${link.publicEnabled ? t("Keep this page on my credits") : t("Create public link on my credits")}</${Button}></div>`}
      </div>` : null;
  const embed = link?.embedUrl ? html`<section class="share-section" aria-label=${t("Embed")}><h3 class="share-heading">${t("Embed")}</h3><p class="share-note">${t("Put this file in another page. Leave the sites empty to let any site show it.")}</p>
        <div class="share-row"><${Button} variant="secondary" size="sm" disabled=${busy} onClick=${() => copy(`<iframe src="${link.embedUrl}" width="100%" height="600" style="border:0" loading="lazy"></iframe>`)}>${copied?.startsWith?.("<iframe") ? t("Copied") : t("Copy embed code")}</${Button}></div>
        <form class="share-row" onSubmit=${(event) => { event.preventDefault(); void save({ frameAncestors: frameSitesFrom(event.currentTarget.elements.sites.value) }); }}><input class="ui-input" name="sites" aria-label=${t("Sites that may embed this file")} placeholder="https://www.acme.com" value=${(link.frameAncestors ?? []).join(" ")} disabled=${busy} /><${Button} variant="secondary" size="sm" type="submit" disabled=${busy}>${t("Save")}</${Button}></form>
      </section>` : null;
  const version = artifact && link?.publicEnabled && artifact.versions?.length ? html`<div class="share-row"><span class="share-note">${t("Link shows")}</span><${Select} class="share-select share-select-small" aria-label=${t("Shared version")} disabled=${busy} value=${artifact.publicVersion === null ? "latest" : String(artifact.publicVersion)} onChange=${event => changeArtifact(() => artifacts.share({ artifactId: ref.artifactId, enabled: true, revision: artifact.revision, sharingRevision: artifact.sharingRevision, pin: { publicVersion: event.target.value === "latest" ? null : Number(event.target.value), fromPublicVersion: artifact.publicVersion } }))}><option value="latest">${t("Latest")}</option>${artifact.versions.map(entry => html`<option value=${String(entry.version)}>${t("Version {version}", { version: entry.version })}</option>`)}</${Select}></div>` : null;
  return html`<${ShareDialog} kind="library-file" title=${mode === "publish" && !artifact ? t("Publish file") : t("Share file")} subject=${title || null} onClose=${close} loading=${Boolean(ref || source.skillId) && !state && !error} busy=${busy} error=${error} note=${busy ? (ref ? "Saving sharing…" : "Saving to Files…") : note}
    people=${people}
    level=${shareFrame ? level : null} levels=${fileShareLevels(link).map((value) => ({ value, label: value === "workspace" ? t(THREAD_SHARE_COPY.levels.workspace, { workspace: link.workspace }) : t(THREAD_SHARE_COPY.levels[value]) }))}
    onLevel=${shareFrame ? (next) => { if (next !== level) void save(fileShareLevelChange(next, link)); } : null}
    roles=${shareFrame && level === "workspace" && roleOptions.length > 1 ? roleOptions : null} roleValue=${link?.workspaceAccess} onRole=${(next) => { if (next !== link.workspaceAccess) void save({ workspaceAccess: next }); }}
    role=${shareFrame && level !== "private" ? roleName(level === "workspace" ? link.workspaceAccess : "view") : null}
    copy=${url ? { onCopy: () => copy(url), copied: copied === url, label: mode === "share" ? t("Copy link") : t("Copy public link") } : null}
    footerStart=${error && (ref || source.skillId) ? html`<${Button} variant="secondary" size="sm" disabled=${busy} onClick=${() => setAttempt((n) => n + 1)}>${t("Try again")}</${Button}>` : null}>
    ${!ref && source.noteFile ? html`<p class="share-note">${t("Sharing saves this meeting note as a document in its original workspace. Nothing is sent to other people.")}</p><${Button} size="sm" disabled=${busy} onClick=${async () => {
      setBusy(true); setError(null);
      try { setUploaded(await meetingNotes.upload({ file: source.noteFile })); } catch (cause) { setError(cause.message); } finally { setBusy(false); }
    }}>${t("Save as a document to")} ${mode === "publish" ? "publish" : "share"}</${Button}>` : null}
    ${sharedWorkspaces.length ? html`<p class="share-note" role="status">${t("Shared with {workspaces}.", { workspaces: sharedWorkspaces.join(", ") })}</p>` : null}
    ${artifact ? html`
      <section class="share-section"><h3 class="share-heading">${t("Workspace files")}</h3><div class="share-row"><span class="share-note">${t("Appears in")}</span><${Select} class="share-select" aria-label=${t("File workspace")} disabled=${busy} value=${artifact.workspace?.key ?? ""} onChange=${event => changeArtifact(() => artifacts.placeInWorkspace({ artifactId: ref.artifactId, workspace: event.target.value || null, sharingRevision: artifact.sharingRevision }))}><option value="">${t("Only my files")}</option>${workspaces.map(entry => html`<option value=${entry.key}>${entry.name}</option>`)}</${Select}></div><p class="share-note">${artifact.workspace ? t("Workspace members can open and edit this file.") : t("This file is not in a shared workspace.")}</p></section>
      <section class="share-section"><h3 class="share-heading">${t("Shared access")}</h3><div class="share-row"><span class="share-note">${t("Manage access in")}</span><${Select} class="share-select" aria-label=${t("Sharing workspace")} disabled=${busy} value=${workspace ?? ""} onChange=${event => setChosenWorkspace(event.target.value || null)}><option value="">${t("Personal")}</option>${workspaces.map(entry => html`<option value=${entry.slug}>${artifact.grants.some(grant => grant.universeSlug === entry.slug && (grant.workspaceAccess !== "none" || grant.members.length)) ? t("{workspace} · Shared", { workspace: entry.name }) : entry.name}</option>`)}</${Select}></div></section>
    ` : null}
    ${link && mode === "publish" ? html`
      <section class="share-section"><h3 class="share-heading">${t("Public link")}</h3><p class="share-note">${link.publicEnabled ? t("Anyone with this link can view this file.") : t("Create a link anyone can view.")}</p>${pageCredits}<div class="share-row">${link.publicEnabled || !link.pageBackend?.spends_owner_credits || link.pageBackend.confirmed ? html`<${Button} variant="secondary" size="sm" disabled=${busy} onClick=${() => save({ publicEnabled: !link.publicEnabled })}>${link.publicEnabled ? t("Revoke public link") : t("Create public link")}</${Button}>` : null}</div></section>
    ` : null}
    ${shareFrame ? pageCredits : null}
    ${link ? html`${embed}${version}` : null}
    ${artifact && (artifact.enabled || artifact.workspace || artifact.grants.some(grant => grant.workspaceAccess !== "none" || grant.members.length)) ? html`<${Button} variant="ghost" size="sm" class="share-start" disabled=${busy} onClick=${() => save({}, true)}>${t("Stop all sharing")}</${Button}>` : null}
  </${ShareDialog}>`;
}

/** Who can open a file, as the chat's dialog lists its people: one field to add them by email, then each person with
 *  their role, without a heading. A workspace member is added by their account, anyone else as a guest. */
function FilePeople({ link, members, guests, busy, roles, roleName, onSave, onError }) {
  const [email, setEmail] = useState("");
  const submit = (event) => {
    event.preventDefault();
    const typed = email.trim();
    if (!typed) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed)) { onError(t("Check these addresses: {value}", { value: typed })); return; }
    const change = fileShareAdd(typed, link, members, { guests });
    setEmail("");
    if (change) void onSave(change);
  };
  const granted = link.members.map((grant) => ({ grant, member: members.find((entry) => entry.userId === grant.userId) })).filter(({ member }) => member);
  const setMember = (userId, access) => onSave({ members: [...link.members.filter((entry) => entry.userId !== userId), ...(access === "none" ? [] : [{ userId, access }])] });
  return html`
    <section class="share-section" aria-label=${t("People with access")}>
      <form class="share-row" onSubmit=${submit}>
        <${Input} class="share-emails" value=${email} aria-label=${t("Emails that can read")} placeholder=${t("Add people by email")} disabled=${busy} onInput=${(event) => setEmail(event.target.value)} data-share-emails />
        ${email.trim() ? html`<${Button} type="submit" size="sm" disabled=${busy}>${t("Add")}</${Button}>` : null}
      </form>
      ${granted.length || (guests && link.guests?.length) ? html`<ul class="share-people">
        ${granted.map(({ grant, member }) => html`
          <li key=${member.userId} data-share-member>
            <span class="share-avatar">${(member.name || member.email || "?").charAt(0).toUpperCase()}</span>
            <span class="share-person"><span>${member.name || member.email}</span>${member.name && member.email ? html`<small>${member.email}</small>` : null}</span>
            ${roles.length > 1 ? html`<${Select} class="share-access" aria-label=${t("Access for {value}", { value: member.name || member.email })} disabled=${busy} value=${grant.access} onChange=${(event) => setMember(member.userId, event.target.value)}>
              ${roles.map((option) => html`<option key=${option.value} value=${option.value}>${option.label}</option>`)}
            </${Select}>` : html`<${AccessSelect} label=${t("Access for {value}", { value: member.name || member.email })} value=${roleName(grant.access)} />`}
            <${IconButton} icon="lucide-x" size="icon-sm" label=${t("Remove {email}", { email: member.name || member.email })} disabled=${busy} onClick=${() => setMember(member.userId, "none")} />
          </li>`)}
        ${guests ? (link.guests ?? []).map((guest) => html`
          <li key=${guest.email} data-share-guest>
            <span class="share-avatar">${guest.email.charAt(0).toUpperCase()}</span>
            <span class="share-person"><span>${guest.email}</span></span>
            <${AccessSelect} label=${t("Access for {value}", { value: guest.email })} value=${t("Can view")} />
            <${IconButton} icon="lucide-x" size="icon-sm" label=${t("Remove {email}", { email: guest.email })} disabled=${busy} onClick=${() => onSave({ guests: link.guests.filter((other) => other.email !== guest.email) })} />
          </li>`) : null}
      </ul>` : null}
    </section>
  `;
}
