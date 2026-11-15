import { workspaceBillingCopy } from "./web-workspace-billing-copy.mjs";
import { html, render as renderDialogRoot, useCallback, useEffect, useLayoutEffect, useRef, useState } from "htm/preact/standalone";
import { mountInviteFeedback, mountMemberDirectory, mountMemberInviteForm, mountWorkspaceBilling } from "/editors/settings.mjs";
import * as bridge from "./bridge.mjs";
import { showMenu } from "./menu.mjs";
import { Dialog, StatePanel, Section, SettingRow, SkeletonRows } from "./parts.mjs";
import { CloudGate } from "./cloud-state.mjs";
import { Spinner } from "./icons.mjs";
import { copyText } from "./notices.mjs";
import { emailsIn } from "./settings-schedule.mjs";
import { chooseWorkspace, currentWorkspace, onWorkspaceChanged } from "./thread-actions.mjs";
import { t } from "./i18n.mjs";

/** Rollout only, for an API older than the members list's `can`: the controls this Mac drew from the role before,
 *  less Resend on an admin's invitation for an admin, which the platform always refused. Remove once every API
 *  answers `can`. */
function roleActions(role) {
  const manager = role === "owner" || role === "admin";
  return { invite: manager, invite_admin: role === "owner", revoke_invite: manager, set_role: role === "owner", remove: role === "owner", leave: role === "admin" || role === "member" };
}

const ROLE_LABEL = { owner: t("Owner"), admin: t("Admin"), member: t("Member") };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Reads `load` now, again whenever the window comes back to the front (the web flows finish in the browser), and
 *  again when the app switches workspace, since these pages describe the selected workspace. */
export function useFresh(load) {
  const [value, setValue] = useState(null);
  const [error, setError] = useState(null);
  const scope = useRef(currentWorkspace());
  const generation = useRef(0);
  const mounted = useRef(true);
  const refresh = useCallback(async () => {
    if (!mounted.current || currentWorkspace() !== scope.current) return;
    const attempt = ++generation.current;
    const current = () => mounted.current && currentWorkspace() === scope.current && generation.current === attempt;
    try {
      const next = await load();
      if (current()) { setValue(next); setError(null); }
    } catch (cause) { if (current()) setError(cause.message); }
  }, [load]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    window.addEventListener("focus", refresh);
    const stop = onWorkspaceChanged(() => { generation.current++; setValue(null); setError(null); });
    return () => { mounted.current = false; generation.current++; window.removeEventListener("focus", refresh); stop(); };
  }, [refresh]);
  return { value, error, refresh, setValue, setError };
}

export { Plans } from "./settings-plans.mjs";

function expiry(iso) {
  const days = Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
  if (days <= 0) return t("Expired");
  return days === 1 ? t("Expires tomorrow") : t("Expires in {count} days", { count: days });
}

const REMOVES = [
  ["sessions", "{count} chat", "{count} chats"], ["agents", "{count} agent", "{count} agents"], ["artifacts", "{count} file", "{count} files"],
  ["files", "{count} task file", "{count} task files"], ["memory_stores", "{count} memory store", "{count} memory stores"], ["routines", "{count} automation", "{count} automations"],
  ["channels", "{count} channel connection", "{count} channel connections"], ["webhooks", "{count} webhook", "{count} webhooks"], ["api_keys", "{count} API key", "{count} API keys"],
  ["vaults", "{count} secret group", "{count} secret groups"], ["skills", "{count} skill", "{count} skills"], ["environments", "{count} environment", "{count} environments"],
  ["connections", "{count} connected app", "{count} connected apps"], ["traces", "{count} uploaded trace", "{count} uploaded traces"],
  ["members", "{count} other member", "{count} other members"], ["invites", "{count} pending invitation", "{count} pending invitations"],
];

function deletionLine(workspace, preview, removes) {
  const running = preview.removes.running_sessions ?? 0;
  const parts = [
    removes.length
      ? t("Deleting {workspace} permanently removes {items}.", { workspace: workspace.name, items: removes.map(([key, one, many]) => t(preview.removes[key] === 1 ? one : many, { count: preview.removes[key] })).join(", ") })
      : t("{workspace} is empty.", { workspace: workspace.name }),
    running ? t(running === 1 ? "{count} running chat stops first." : "{count} running chats stop first.", { count: running }) : null,
    preview.wallet ? t("Its {amount} balance goes back to {who}.", { amount: `$${(preview.wallet.balance_micros / 1_000_000).toFixed(2)}`, who: preview.wallet.returns_to ?? t("you") }) : null,
  ];
  return parts.filter(Boolean).join(" ");
}

/** The owner's Danger zone, as the web's: what deleting the workspace removes, then the typed name, then the delete. */
function DeleteWorkspace({ workspace }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [failure, setFailure] = useState(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const begin = () => {
    setOpen(true);
    setTyped("");
    setPreview(null);
    setFailure(null);
    bridge.members.deletion({ slug: workspace.slug }).then(setPreview, (cause) => setFailure(cause.message));
  };
  const remove = async () => {
    const scope = currentWorkspace();
    setBusy(true);
    setFailure(null);
    try {
      await bridge.members.deleteWorkspace({ slug: workspace.slug });
      if (currentWorkspace() === scope) chooseWorkspace("");
    } catch (cause) {
      setFailure(cause.message);
      setBusy(false);
    }
  };
  const removes = preview ? REMOVES.filter(([key]) => (preview.removes[key] ?? 0) > 0) : [];
  const confirmed = typed.trim() === workspace.name.trim();
  return html`
    <${Section} data-danger-zone>
      <div class="setting"><div class="setting-text"><strong class="push-danger-text">${t("Delete workspace")}</strong><span>${t("Removes everything in it")}</span></div>
        ${open ? null : html`<button type="button" class="ui-button" data-variant="destructive" data-size="sm" data-delete-workspace onClick=${begin}>${t("Delete…")}</button>`}
      </div>
      ${open ? html`
        <div class="setting" data-delete-workspace-sheet><div class="setting-text">
          ${failure ? html`<${StatePanel} kind="error" inline>${failure}</${StatePanel}>` : null}
          ${preview === null && !failure ? html`<p class="quiet"><${Spinner} /> ${t("Counting…")}</p>` : null}
          ${preview && !preview.can_delete ? preview.blockers.map((blocker) => html`<${StatePanel} kind="error" inline key=${blocker.code}>${blocker.message}</${StatePanel}>`) : null}
          ${preview && preview.can_delete ? html`
            <span class="wrap">${deletionLine(workspace, preview, removes)}</span>
            <input class="settings-input is-wide" type="text" aria-label=${t("Workspace name")} placeholder=${t("Type {workspace} to confirm", { workspace: workspace.name })} value=${typed} disabled=${busy} autocomplete="off" spellcheck=${false} data-delete-confirm onInput=${(event) => setTyped(event.target.value)} />
          ` : null}
        </div></div>
        <div class="setting"><span class="toolbar-space"></span>
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => setOpen(false)}>${t("Cancel")}</button>
          <button type="button" class="ui-button" data-variant="destructive" data-size="sm" data-delete-workspace-confirm disabled=${busy || !preview?.can_delete || !confirmed} onClick=${remove}>${busy ? t("Deleting…") : t("Delete Workspace")}</button>
        </div>
      ` : null}
    </${Section}>
  `;
}

const CARD_AMOUNTS = ["10", "20", "50", "100"];
const dollars = (money) => `$${(Number(money.amount) / 100).toFixed(2)}`;
const plain = (money) => (money ? (Number(money.amount) / 100).toFixed(2) : "");

/** A workspace's balance as the web's Workspace billing has it: adding credit from your balance or card, members' monthly limits and their requests for more. */
function WorkspaceBilling({ workspace }) {
  const load = useCallback(() => bridge.members.wallet({ slug: workspace.slug }), [workspace.slug]);
  const { value: view, error, refresh } = useFresh(load);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [done, setDone] = useState(null);
  const [amount, setAmount] = useState("");
  const [card, setCard] = useState("20");
  const [limits, setLimits] = useState({});
  const run = async (work, message, after) => {
    setBusy(true);
    setFailure(null);
    setDone(null);
    try { await work(); after?.(); setDone(message); await refresh(); return true; } catch (cause) { setFailure(cause.message); return false; } finally { setBusy(false); }
  };
  const slug = workspace.slug;
  const month = view ? new Date(view.month_start).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" }) : "";
  return html`
    ${error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${refresh}>${t("Try again")}</button>`}>${t("Workspace billing could not be loaded.")} ${error}</${StatePanel}>` : null}
    ${view === null && !error ? html`<${SkeletonRows} rows=${3} label=${t("Loading")} />` : null}
    ${view ? html`<${WorkspaceBillingFields} layout="inline" renderDialog=${renderBillingDialog} problem=${failure} notice=${done} onClearProblem=${() => setFailure(null)} hasWallet=${Boolean(view.wallet)} cardOnly=${view.wallet?.can_transfer_from_default === false || view.wallet?.holder === "owner"} busy=${busy} fundReady=${Boolean(amount.trim())} balance=${view.wallet ? dollars(view.wallet.balance) : ""}
      amount=${amount} cardAmount=${card} cardOptions=${CARD_AMOUNTS.map(value => ({ value, label: `$${value}` }))}
      identity=${{ containerTag: "div", nameTag: "strong", containerClass: "setting-text", nameTitle: false, showEmptyDetail: false }}
      classes=${{ overviewIdentity: "setting-text", table: "billing-table", tableHead: "billing-table-head", nameCell: "billing-name-cell", valueCell: "billing-value-cell", mobileLabel: "billing-mobile-label", memberActions: "billing-member-actions", memberIdentity: "billing-member-identity", requestDetail: "billing-request-detail", memberName: "billing-member-name", modalForm: "billing-dialog-form", modalField: "field", modalHelp: "ui-dialog-description", modalError: "alert", status: "quiet", history: "billing-history", historySummary: "settings-heading", heading: "settings-heading", list: "group", requestRow: "setting", memberRow: "setting", fundingRow: "setting", balanceRow: "setting", balanceLabel: "quiet", balanceValue: "billing-balance-value", spent: "settings-value billing-member-spent", fundingAmount: "settings-value" }}
      labels=${{ member: t("Member"), spent: t("Spent"), monthlyLimit: t("Monthly limit"), review: t("Review requests"), reviewTitle: name => t("Requests for {name}", { name }), requestsEmpty: t("No pending requests."), close: t("Done"), addCredit: t("Add credit"), method: t("Payment method"), balanceMethod: t(workspaceBillingCopy.balanceMethod), cardMethod: t("Card"), cancel: t("Cancel"), noLimitHelp: t("Blank means no limit"), fundHelp: t(workspaceBillingCopy.fundHelp), cardHelp: t(workspaceBillingCopy.cardHelp), missingName: t("Workspace balance"), missingDetail: t("No one can start a new chat until it has credit"), missingTooltip: t("New chats in {workspace} are paid from this balance. Set it up and add credit.", { workspace: workspace.name }), setup: busy ? t("Setting Up…") : t("Set Up"), balance: t("Workspace balance"), fundLabel: t("Amount to move, in dollars"), fundPlaceholder: t("Amount in dollars"), fundSubmit: busy ? t("Moving…") : t(workspaceBillingCopy.fundSubmit), cardLabel: t(workspaceBillingCopy.cardLabel), cardSubmit: busy ? t("Charging…") : t(workspaceBillingCopy.cardSubmit), requests: t("Waiting for a higher limit"), decline: t("Not Now"), members: t("Spent in {month}", { month }), noLimit: t("No limit"), save: t("Save"), funding: t("Credit added") }}
      requests=${(view.wallet ? view.limit_requests ?? [] : []).map(request => { const waiting = request.held > 0 ? t(request.held === 1 ? "{count} message waiting" : "{count} messages waiting", { count: request.held }) : t("Waiting to continue"); return { id: request.id, memberId: request.member.user_id, name: request.member.name || request.member.email || t("A member"), detail: `${request.title ? `${request.title} · ` : ""}${waiting}`, raiseLabel: t("Raise to {amount}", { amount: dollars(request.raise_to) }), menuLabel: t("More actions for {name}", { name: request.member.name || request.member.email || t("A member") }) }; })}
      members=${(view.wallet ? view.members : []).map(member => { const name = member.name || member.email || t("Member"); const draft = limits[member.user_id] ?? plain(member.monthly_limit); return { id: member.user_id, name, spent: dollars(member.spent), draft, changed: draft.trim() !== plain(member.monthly_limit), inputLabel: t("Monthly limit for {name}, in dollars", { name }), limitLabel: member.monthly_limit ? dollars(member.monthly_limit) : t("No limit"), tooltip: t("At the limit, their chats wait until you raise it.") }; })}
      funding=${(view.wallet ? view.funding : []).map(entry => ({ id: entry.id, name: entry.added_by ?? t("A teammate"), date: new Date(entry.created_at).toLocaleDateString(), amount: dollars(entry.amount) }))}
      onSetup=${() => run(() => bridge.members.createWallet({ slug }), t("The workspace now has its own balance."))}
      onAmount=${setAmount} onFund=${() => run(() => bridge.members.fundWallet({ slug, dollars: amount }), t("Credit moved to the workspace."), () => setAmount(""))}
      onCardAmount=${setCard} onCard=${() => run(() => bridge.members.cardTopUp({ slug, dollars: card }), t("{amount} added to the workspace.", { amount: `$${card}` }))}
      onLimitDraft=${(id, value) => setLimits(earlier => ({ ...earlier, [id]: value }))}
      onLimit=${async id => { const member = view.members.find(member => member.user_id === id); if (!member) return false; const draft = limits[id] ?? plain(member.monthly_limit); return run(() => bridge.members.setLimit({ slug, userId: id, dollars: draft }), draft.trim() ? t("Limit saved.") : t("Limit removed."), () => setLimits(({ [id]: _saved, ...rest }) => rest)); }}
      onShowRequestMenu=${async (element, detail, label, ariaLabel, onDecline) => { const picked = await showMenu({ anchor: element.getBoundingClientRect(), align: "end", label: ariaLabel, rows: [{ heading: true, label: detail }, { label }] }); if (picked === 1) onDecline(); }}
      onRequest=${(id, answer) => { const request = view.limit_requests?.find(request => request.id === id); if (!request) return; const who = request.member.name || request.member.email || t("A member"); void run(() => bridge.members.answerLimit({ slug, requestId: id, answer }), answer === "raise" ? t("{name}'s limit is now {amount}.", { name: who, amount: dollars(request.raise_to) }) : t("Request closed.")); }} />` : null}
  `;
}

/** The current workspace's billing, using the same wallet capability in every workspace. */
export function WorkspaceBillingPage() {
  return html`<${CloudGate} feature="Billing"><${WorkspaceBillingContent} /><//>`;
}

function WorkspaceBillingContent() {
  const load = useCallback(() => bridge.members.list(), []);
  const { value: view, error, refresh } = useFresh(load);
  if (error) return html`<${StatePanel} kind="error" inline action=${html`<button class="ui-button" data-variant="secondary" data-size="sm" onClick=${refresh}>${t("Try again")}</button>`}>${error}</${StatePanel}>`;
  if (!view) return html`<${SkeletonRows} rows=${3} label=${t("Loading")} />`;
  if (view.role !== "owner" && view.role !== "admin") return html`<p class="quiet">${t("Only the owner and admins of this workspace can see its billing.")}</p>`;
  return html`<div class="settings-stack"><${WorkspaceBilling} key=${view.workspace.slug} workspace=${view.workspace} /></div>`;
}

/** Members: the people in the person's workspace, the invitations waiting, and the actions their role allows. */
export function Members(props) {
  return html`<${CloudGate} feature="Team members"><${MembersContent} ...${props} /></${CloudGate}>`;
}

function MembersContent({ email }) {
  const load = useCallback(() => bridge.members.list(), []);
  const { value: view, error, refresh } = useFresh(load);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [draft, setDraft] = useState("");
  const [role, setRole] = useState("member");
  const [links, setLinks] = useState([]);
  const [notice, setNotice] = useState(null);
  const me = (email ?? "").toLowerCase();
  // What the platform's one membership rule lets this person do here; the routes refuse anything else.
  const can = view?.can ?? roleActions(view?.role);
  const manager = Boolean(can.invite);
  const run = async (work) => {
    setBusy(true);
    setFailure(null);
    try { await work(); await refresh(); } catch (cause) { setFailure(cause.message); } finally { setBusy(false); }
  };
  const invite = (event) => {
    event.preventDefault();
    const emails = [...new Set(emailsIn(draft).map((entry) => entry.toLowerCase()))];
    const bad = emails.filter((entry) => !EMAIL.test(entry));
    setNotice(null);
    if (bad.length) { setFailure(t("Not an email address: {emails}", { emails: bad.join(", ") })); return; }
    if (emails.length > 200) { setFailure(t("Invite at most 200 people at a time.")); return; }
    void run(async () => {
      const made = await bridge.members.invite({ slug: view.workspace.slug, emails, role });
      setLinks((earlier) => [...made.links, ...earlier.filter((link) => !made.links.some((next) => next.email === link.email))]);
      if (made.skipped?.length) setNotice(t("Already members: {emails}.", { emails: made.skipped.join(", ") }));
      setDraft("");
    });
  };
  const invites = can.revoke_invite ? view?.invites ?? [] : [];
  return html`
    <div class="settings-stack" data-members>
      ${error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${refresh}>${t("Try again")}</button>`}>${t("Members could not be loaded.")} ${error}</${StatePanel}>` : null}
      <${MemberInviteFeedback} problem=${failure} notice=${notice} order="problem-first" classes=${{ status: "quiet", error: "alert" }} taggedNotice=${true} />
      ${view === null && !error ? html`<${SkeletonRows} rows=${3} label=${t("Loading members…")} />` : null}
      ${view ? html`
        <div class="settings-row"><strong>${view.workspace.name}</strong><span class="grant" data-members-count>${t(view.members.length === 1 ? "{count} member" : "{count} members", { count: view.members.length })}${invites.length ? ` · ${t("{count} invited", { count: invites.length })}` : ""}</span></div>
        ${manager ? html`
          <${MemberInviteFields} emails=${draft} role=${role} busy=${busy} ready=${Boolean(draft.trim())} showRole=${Boolean(can.invite_admin)} autoFocus=${false}
            labels=${{ emails: t("Emails to invite"), placeholder: t("name@example.com, another@example.com"), role: t("Role"), submit: t("Invite") }}
            roleOptions=${[{ value: "member", label: t("Member") }, { value: "admin", label: t("Admin") }]} classes=${{ form: "settings-row" }}
            onEmailsChange=${setDraft} onRoleChange=${setRole} onSubmit=${invite} />
        ` : null}
        <${MemberRows}
          members=${view.members.map(member => {
            const self = (member.email ?? "").toLowerCase() === me;
            const shown = member.name ?? member.email ?? t("Member");
            const others = member.role !== "owner" && !self;
            return { id: member.user_id, avatar: ((member.name ?? member.email ?? "?").trim()[0] ?? "?").toUpperCase(), name: self ? t("{name} (you)", { name: shown }) : shown, detail: member.email ?? "", role: member.role, roleLabel: ROLE_LABEL[member.role] ?? member.role, editable: Boolean(can.set_role) && others, removable: Boolean(can.remove) && others, roleControlLabel: t("Role of {name}", { name: member.email ?? member.name }) };
          })}
          invites=${invites.map(entry => ({ id: entry.id, avatar: (entry.email[0] ?? "?").toUpperCase(), name: entry.email, detail: `${t("Invited as {role}", { role: ROLE_LABEL[entry.role] ?? entry.role })} · ${expiry(entry.expires_at)}`, resend: Boolean(can.invite) && (entry.role !== "admin" || Boolean(can.invite_admin)), withdraw: Boolean(can.revoke_invite) }))}
          links=${links.map(link => ({ id: link.email, name: link.email, detail: link.delivery === "sent" ? t("Invitation emailed") : t("Email failed. Share the link."), title: link.url }))}
          linksPlacement="before" label="" busy=${busy}
          roleOptions=${[{ value: "member", label: t("Member") }, { value: "admin", label: t("Admin") }]}
          actionLabels=${{ remove: t("Remove…"), resend: t("Resend"), withdraw: t("Withdraw") }} copyLabel=${t("Copy Link")} onCopy=${url => void copyText(url, { done: t("Link copied") })}
          onRole=${(id, role) => run(() => bridge.members.role({ slug: view.workspace.slug, userId: id, role }))}
          onRemove=${id => { const member = view.members.find(member => member.user_id === id); if (member) void run(() => bridge.members.remove({ slug: view.workspace.slug, userId: id, name: member.name ?? member.email })); }}
          onResend=${id => { const entry = invites.find(entry => entry.id === id); if (entry) void run(async () => { const made = await bridge.members.invite({ slug: view.workspace.slug, emails: [entry.email], role: entry.role }); setLinks(earlier => [...made.links, ...earlier.filter(link => !made.links.some(next => next.email === link.email))]); }); }}
          onWithdraw=${id => run(() => bridge.members.revoke({ slug: view.workspace.slug, inviteId: id }))}
          getCopyValue=${id => links.find(link => link.email === id)?.url ?? ""} />
        ${can.leave ? html`
          <${Section} data-leave-workspace>
            <${SettingRow} title=${t("Leave workspace")} description=${t("Your chats stay.")}>
              <button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-tooltip=${t("Apps you shared with it stop being shared.")} disabled=${busy} onClick=${() => run(() => bridge.members.leave({ slug: view.workspace.slug, name: view.workspace.name }))}>${t("Leave…")}</button>
            </${SettingRow}>
          </${Section}>
        ` : null}
        ${view.role === "owner" && !view.workspace.personal ? html`<${DeleteWorkspace} workspace=${view.workspace} />` : null}
      ` : null}
    </div>
  `;
}

function MemberRows(props) {
  const host = useRef(null), mounted = useRef(null);
  useLayoutEffect(() => {
    mounted.current = mountMemberDirectory(host.current, props);
    return () => { mounted.current?.destroy(); mounted.current = null; };
  }, []);
  useLayoutEffect(() => { mounted.current?.update(props); });
  return html`<div style="display:contents" ref=${host}></div>`;
}

function MemberInviteFields(props) {
  const host = useRef(null), mounted = useRef(null);
  useLayoutEffect(() => {
    mounted.current = mountMemberInviteForm(host.current, props);
    return () => { mounted.current?.destroy(); mounted.current = null; };
  }, []);
  useLayoutEffect(() => { mounted.current?.update(props); });
  return html`<div style="display:contents" ref=${host}></div>`;
}

function MemberInviteFeedback(props) {
  const host = useRef(null), mounted = useRef(null);
  useLayoutEffect(() => {
    mounted.current = mountInviteFeedback(host.current, props);
    return () => { mounted.current?.destroy(); mounted.current = null; };
  }, []);
  useLayoutEffect(() => { mounted.current?.update(props); });
  return html`<div style="display:contents" ref=${host}></div>`;
}

function WorkspaceBillingFields(props) {
  const host = useRef(null), mounted = useRef(null);
  useLayoutEffect(() => {
    mounted.current = mountWorkspaceBilling(host.current, props);
    return () => { mounted.current?.destroy(); mounted.current = null; };
  }, []);
  useLayoutEffect(() => { mounted.current?.update(props); });
  return html`<div style="display:contents" ref=${host}></div>`;
}

function renderBillingDialog(element, { open, title, busy, onClose, attachBody, attachActions, finalFocus }) {
  renderDialogRoot(open ? html`<${Dialog} title=${title} class="billing-dialog" finalFocus=${finalFocus} dismissible=${!busy} onClose=${onClose} footer=${html`<div style="display:contents" ref=${attachActions}></div>`}><div style="display:contents" ref=${attachBody}></div><//>` : null, element);
}
