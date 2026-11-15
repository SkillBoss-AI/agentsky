import React, { createElement, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { VendorAccountsView } from "@agent/workspace-ui/vendor-accounts";

function Action({ action, disabled, pending, onClick, children }) {
  return <button type={action === "save" ? "submit" : "button"} className={`ui-button${action === "disconnect" ? " plan-disconnect" : ""}`} data-variant={action === "disconnect" ? "ghost" : "secondary"} data-size="sm" disabled={disabled} onClick={onClick}>{pending ? <span className="ui-spinner" data-size="xs" role="status" aria-label="Loading" /> : children}</button>;
}
function Input({ label, placeholder, value, disabled, onChange }) {
  const input = useRef(null);
  useLayoutEffect(() => { if (input.current.value !== value) input.current.value = value; });
  return <input ref={input} className="settings-input is-wide" type="password" autoFocus autoComplete="off" spellCheck={false} aria-label={label} placeholder={placeholder} defaultValue={value} disabled={disabled} onInput={event => onChange(event.target.value)} />;
}
function Error({ children }) { return <span className="plan-error" role="alert">{children}</span>; }
const classes = { section: "plan-section", head: "plan-head", mark: "plan-mark", title: "", row: "plan-row", dot: "plan-dot", identity: "plan-name", name: "", detail: "", plan: "", status: "", agents: "plan-line", form: "plan-row plan-paste" };
function NativeVendorAccounts({ marks, ...props }) {
  return <VendorAccountsView {...props} classes={classes} sectionTag="section" titleTag="h3" detailTag="small" detailSeparator=" · " Action={Action} Input={Input} Error={Error}
    mark={vendor => marks[vendor.id] ? <img src={marks[vendor.id].src} alt="" className={marks[vendor.id].invert ? "is-mono" : ""} /> : null} />;
}
/** Re-exported by the existing settings entry: one bundle and one React runtime. */
export function mountVendorAccounts(element, props) {
  const root = createRoot(element);
  flushSync(() => root.render(createElement(NativeVendorAccounts, props)));
  return { update: next => flushSync(() => root.render(createElement(NativeVendorAccounts, next))), destroy: () => root.unmount() };
}
