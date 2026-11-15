import React, { createContext, createElement, useContext, useCallback, useLayoutEffect, useRef } from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { WorkspaceBillingView } from "@agent/workspace-ui/workspace-billing";
import { InviteFeedback, MemberInviteForm } from "@agent/workspace-ui/member-invite";
import { MemberDirectory } from "@agent/workspace-ui/member-directory";
import { RuleFormFields } from "@agent/workspace-ui/rule-form";
import { PolicyHookRows, PolicyRuleRows } from "@agent/workspace-ui/policy-rows";

function PolicyAction({ pending, disabled, onClick, children }) {
  return <button type="button" className="ui-button" data-variant="secondary" data-size="sm" disabled={disabled} onClick={onClick}>{pending ? <span className="ui-spinner" data-size="xs" role="status" aria-label="Loading" /> : children}</button>;
}

function NativePolicyRules(props) {
  return <PolicyRuleRows {...props} Button={PolicyAction} NameTag="strong" DetailTag="span"
    classes={{ row: "setting", text: "setting-text", detail: "wrap" }} />;
}

/** The shared policy rule rows in the Mac's settings group. */
export function mountPolicyRules(element, props) {
  const root = createRoot(element);
  root.render(createElement(NativePolicyRules, props));
  return { update: (next) => root.render(createElement(NativePolicyRules, next)), destroy: () => root.unmount() };
}

function NativePolicyHooks(props) {
  return <PolicyHookRows {...props} layout="stacked" Button={PolicyAction} NameTag="strong" classes={{ row: "setting", text: "setting-text" }} />;
}

/** The shared hook rows in the Mac's settings group. */
export function mountPolicyHooks(element, props) {
  const root = createRoot(element);
  root.render(createElement(NativePolicyHooks, props));
  return { update: (next) => root.render(createElement(NativePolicyHooks, next)), destroy: () => root.unmount() };
}

function RuleSelect({ label, value, disabled, onChange, options }) {
  const select = useRef(null);
  useLayoutEffect(() => { select.current.value = value; });
  return <div className="setting"><div className="setting-text"><strong>{label}</strong></div>
    <select aria-label={label} ref={select} defaultValue={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
  </div>;
}

function RuleInput({ field, label, tool, value, disabled, onChange }) {
  const input = useRef(null);
  useLayoutEffect(() => { if (input.current.value !== value) input.current.value = value; });
  return <div className="setting"><div className="setting-text"><strong>{label}</strong></div>
    <input className={`settings-input${field === "amount" ? " is-short" : field === "url" ? " is-wide" : ""}`} type={field === "url" ? "url" : "text"}
      inputMode={field === "amount" ? "decimal" : field === "url" ? "url" : undefined} aria-label={label}
      placeholder={field === "amount" ? "5.00" : field === "url" ? "https://example.com/hooks" : tool === "app" ? "slack" : "exa.search"}
      ref={input} defaultValue={value} disabled={disabled} onInput={(event) => onChange(event.target.value)} />
  </div>;
}

function NativeRuleForm(props) {
  return <RuleFormFields {...props} Select={RuleSelect} Input={RuleInput} />;
}

/** Controlled fields only: no draft, credentials, validation or mutation writer lives here. */
export function mountRuleForm(element, props) {
  const root = createRoot(element);
  flushSync(() => root.render(createElement(NativeRuleForm, props)));
  return { update: (next) => flushSync(() => root.render(createElement(NativeRuleForm, next))), destroy: () => root.unmount() };
}

function DirectoryRow({ kind, id, avatar, name, children }) {
  return <div className="setting" {...(kind === "member" ? { "data-member": id } : kind === "invite" ? { "data-invite": name } : {})}>
    {kind !== "link" && <span className={`account-badge${kind === "invite" ? " is-invited" : ""}`}>{avatar}</span>}
    {children}
  </div>;
}
function DirectoryGroup({ kind, children }) {
  return <div className="group" {...(kind === "links" ? { "data-invite-links": "" } : {})}>{children}</div>;
}
const DirectoryControls = createContext(null);
function DirectoryRoleSelect({ value, label, disabled, onChange }) {
  const { roleOptions: options } = useContext(DirectoryControls);
  const select = useRef(null);
  useLayoutEffect(() => { select.current.value = value; });
  return <select ref={select} aria-label={label} defaultValue={value} disabled={disabled} onChange={event => onChange(event.target.value)}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
}
function DirectoryRoleLabel({ label }) { return <span className="grant">{label}</span>; }
function DirectoryActions({ children }) { return <>{children}</>; }
function DirectoryAction({ action, disabled, onClick }) {
  const { actionLabels: labels } = useContext(DirectoryControls);
  return <button type="button" className="ui-button" data-variant="secondary" data-size="sm" disabled={disabled} onClick={onClick}>{labels[action]}</button>;
}
function DirectoryCopy({ getValue }) {
  const { copyLabel, onCopy } = useContext(DirectoryControls);
  return <button type="button" className="ui-button" data-variant="secondary" data-size="sm" onClick={() => onCopy(getValue())}>{copyLabel}</button>;
}
function NativeMemberDirectory({ roleOptions, actionLabels, copyLabel, onCopy, ...props }) {
  return <DirectoryControls.Provider value={{ roleOptions, actionLabels, copyLabel, onCopy }}>
    <MemberDirectory {...props} identity={{ containerTag: "div", nameTag: "strong", containerClass: "setting-text", nameTitle: false, showEmptyDetail: true }} Row={DirectoryRow} Group={DirectoryGroup} RoleSelect={DirectoryRoleSelect} RoleLabel={DirectoryRoleLabel} Actions={DirectoryActions} Action={DirectoryAction} Copy={DirectoryCopy} />
  </DirectoryControls.Provider>;
}

/** Mounts the shared member/invitation directory in the Mac's existing settings host. */
export function mountMemberDirectory(element, props) {
  const root = createRoot(element);
  flushSync(() => root.render(createElement(NativeMemberDirectory, props)));
  return { update: next => flushSync(() => root.render(createElement(NativeMemberDirectory, next))), destroy: () => root.unmount() };
}

function InviteEmail({ value, label, placeholder, disabled, onChange }) {
  const input = useRef(null);
  useLayoutEffect(() => { if (input.current.value !== value) input.current.value = value; });
  return <input ref={input} className="settings-input is-wide" type="text" aria-label={label} placeholder={placeholder} defaultValue={value} disabled={disabled} onInput={event => onChange(event.target.value)} />;
}
function InviteRole({ value, label, disabled, options, onChange }) {
  const select = useRef(null);
  useLayoutEffect(() => { select.current.value = value; });
  return <select ref={select} aria-label={label} defaultValue={value} disabled={disabled} onChange={event => onChange(event.target.value)}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
}
function InviteSubmit({ disabled, label }) { return <button type="submit" className="ui-button" data-variant="secondary" data-size="sm" disabled={disabled}>{label}</button>; }
function NativeMemberInviteForm(props) { return <MemberInviteForm {...props} Email={InviteEmail} Role={InviteRole} Submit={InviteSubmit} />; }

/** Mounts controlled invitation fields with synchronous host-value acknowledgement. */
export function mountMemberInviteForm(element, props) {
  const root = createRoot(element);
  flushSync(() => root.render(createElement(NativeMemberInviteForm, props)));
  return { update: next => flushSync(() => root.render(createElement(NativeMemberInviteForm, next))), destroy: () => root.unmount() };
}

/** Mounts feedback at the native host's existing global-message position. */
export function mountInviteFeedback(element, props) {
  const root = createRoot(element);
  flushSync(() => root.render(createElement(InviteFeedback, props)));
  return { update: next => flushSync(() => root.render(createElement(InviteFeedback, next))), destroy: () => root.unmount() };
}

function BillingMissingPanel({ tooltip, children }) { return <section className="billing-balance-section" data-workspace-wallet-missing><div className="setting" data-tooltip={tooltip}>{children}</div></section>; }
function BillingBalancePanel({ children }) { return <section className="billing-balance-section" data-workspace-billing>{children}</section>; }
function BillingInput({ value, label, placeholder, tooltip, disabled, autoFocus, onChange }) {
  const input = useRef(null);
  useLayoutEffect(() => { if (input.current.value !== value) input.current.value = value; if (autoFocus) input.current.setAttribute("autofocus", ""); });
  return <input ref={input} className="ui-input" type="text" inputMode="decimal" aria-label={label} data-tooltip={tooltip} placeholder={placeholder} defaultValue={value} disabled={disabled} onInput={event => onChange(event.target.value)} />;
}
function BillingSelect({ value, label, disabled, options, onChange }) {
  const select = useRef(null);
  useLayoutEffect(() => { select.current.value = value; });
  return <select ref={select} className="ui-input" aria-label={label} defaultValue={value} disabled={disabled} onChange={event => onChange(event.target.value)}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
}
function BillingButton({ kind, label, ariaLabel, formId, disabled, submit, onClick }) { return <button type={submit ? "submit" : "button"} form={formId} className={`ui-button${kind === "edit" ? " billing-limit-action" : ""}`} data-variant={(kind === "edit" || kind === "review") ? "ghost" : kind === "add" || submit ? "default" : "secondary"} data-size="sm" aria-label={ariaLabel} disabled={disabled} onClick={event => onClick?.(event.currentTarget)}>{label}</button>; }
function BillingModal({ open, title, busy, onClose, children, footer, finalFocus }) {
  const { renderDialog } = useContext(BillingControls);
  const host = useRef(null), body = useRef(null), actions = useRef(null);
  if (!body.current) { body.current = document.createElement("div"); body.current.style.display = "contents"; actions.current = document.createElement("div"); actions.current.style.display = "contents"; }
  const attachBody = useCallback(node => { if (node && body.current.parentNode !== node) node.append(body.current); }, []);
  const attachActions = useCallback(node => { if (node && actions.current.parentNode !== node) node.append(actions.current); }, []);
  useLayoutEffect(() => {
    renderDialog(host.current, { open, title, busy, onClose, attachBody, attachActions, finalFocus });
  });
  useLayoutEffect(() => { const element = host.current; return () => renderDialog(element, { open: false }); }, []);
  return <><div ref={host} style={{ display: "contents" }} />{open && createPortal(children, body.current)}{open && createPortal(footer, actions.current)}</>;
}
const BillingControls = createContext(null);
function BillingRequestMenu({ detail, label, ariaLabel, disabled, onDecline }) {
  const { showMenu: show } = useContext(BillingControls);
  return <button type="button" className="ui-button" data-variant="ghost" data-size="icon-sm" aria-label={ariaLabel} disabled={disabled} onClick={event => show(event.currentTarget, detail, label, ariaLabel, onDecline)}><svg className="icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{WEB_ICONS["lucide-ellipsis"].map(([tag, attrs], index) => createElement(tag, { ...attrs, key: index }))}</svg></button>;
}
function NativeWorkspaceBilling({ onShowRequestMenu, renderDialog, ...props }) { return <BillingControls.Provider value={{ showMenu: onShowRequestMenu, renderDialog }}><WorkspaceBillingView {...props} Modal={BillingModal} RequestMenu={BillingRequestMenu} MissingPanel={BillingMissingPanel} BalancePanel={BillingBalancePanel} Input={BillingInput} Select={BillingSelect} Button={BillingButton} /></BillingControls.Provider>; }

/** Mounts wallet presentation while its host retains drafts and money operations. */
export function mountWorkspaceBilling(element, props) {
  const root = createRoot(element);
  flushSync(() => root.render(createElement(NativeWorkspaceBilling, props)));
  return { update: next => flushSync(() => root.render(createElement(NativeWorkspaceBilling, next))), destroy: () => root.unmount() };
}

export { mountVendorAccounts } from "./settings-vendor-accounts.jsx";
