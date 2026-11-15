"use client";

import type { ComponentType, ReactNode } from "react";

export type VendorAccount = { id: string; label: string; plan: string | null; status: string; statusLabel: string; agentNames: readonly string[] };
export type AccountVendor = { id: string; name: string; offered: boolean; accounts: readonly VendorAccount[] };
export type VendorActionProps = { action: "connect" | "disconnect" | "save" | "cancel"; disabled: boolean; pending?: boolean; onClick?: () => void; children: ReactNode };
export type VendorInputProps = { label: string; placeholder: string; value: string; disabled: boolean; onChange: (value: string) => void };
export type VendorAccountsViewProps = {
  vendors: readonly AccountVendor[];
  connecting: string | null;
  value: string;
  busy: boolean;
  saving: boolean;
  cancelDisabled?: boolean;
  error: string | null;
  onBegin: (vendor: AccountVendor) => void;
  onChange: (value: string) => void;
  onCancel: () => void;
  onConnect: (vendor: AccountVendor) => void;
  onDisconnect: (account: VendorAccount) => void;
  labels: { connect: string; reconnect: string; disconnect: string; save: string; cancel: string; key: (name: string) => string; placeholder: (name: string) => string; usedBy: (names: string) => string; unused: string };
  classes: { section: string; head: string; mark?: string; title: string; row: string; dot: string; activeDot?: string; inactiveDot?: string; identity: string; name: string; detail: string; plan: string; status: string; agents: string; form: string };
  sectionTag: "div" | "section";
  titleTag: "h2" | "h3";
  detailTag: "span" | "small";
  detailSeparator: string;
  Action: ComponentType<VendorActionProps>;
  Input: ComponentType<VendorInputProps>;
  Error: ComponentType<{ children: ReactNode }>;
  mark?: (vendor: AccountVendor) => ReactNode;
};

/** The account rows and password form are one tree; hosts own credentials, authority and requests. */
export function VendorAccountsView({ vendors, connecting, value, busy, saving, cancelDisabled = busy, error, onBegin, onChange, onCancel, onConnect, onDisconnect, labels, classes: c, sectionTag: Section, titleTag: Title, detailTag: Detail, detailSeparator, Action, Input, Error, mark }: VendorAccountsViewProps) {
  return <>{vendors.map(vendor => <Section key={vendor.id} className={c.section} aria-label={vendor.name} data-vendor={vendor.id}>
    <div className={c.head}>
      {mark && <span className={c.mark} aria-hidden="true">{mark(vendor)}</span>}
      <Title className={c.title}>{vendor.name}</Title>
      {vendor.offered && connecting !== vendor.id && <Action action="connect" disabled={busy} onClick={() => onBegin(vendor)}>{vendor.accounts.length ? labels.reconnect : labels.connect}</Action>}
    </div>
    {vendor.accounts.map(account => <div key={account.id} className={c.row} data-account={account.id} data-vendor-account={account.id}>
      <span className={[c.dot, account.status === "active" ? c.activeDot : c.inactiveDot].filter(Boolean).join(" ")} data-state={account.status === "active" ? "on" : "broken"} aria-hidden="true" />
      <span className={c.identity}>
        <span className={c.name}>{account.label}</span>
        <Detail className={c.detail}>{account.plan && <><span className={c.plan}>{account.plan}</span>{detailSeparator}</>}<span className={c.status}>{account.statusLabel}</span></Detail>
      </span>
      {(account.agentNames.length > 0 || labels.unused) && <span className={c.agents}>{account.agentNames.length ? labels.usedBy(account.agentNames.join(", ")) : labels.unused}</span>}
      <Action action="disconnect" disabled={busy} onClick={() => onDisconnect(account)}>{labels.disconnect}</Action>
    </div>)}
    {vendor.offered && connecting === vendor.id && <form className={c.form} data-vendor-key={vendor.id} onSubmit={event => { event.preventDefault(); if (!busy && value.trim()) onConnect(vendor); }}>
      <Input label={labels.key(vendor.name)} placeholder={labels.placeholder(vendor.name)} value={value} disabled={busy} onChange={onChange} />
      <Action action="save" disabled={busy || !value.trim()} pending={saving}>{labels.save}</Action>
      <Action action="cancel" disabled={cancelDisabled} onClick={onCancel}>{labels.cancel}</Action>
      {error && <Error>{error}</Error>}
    </form>}
  </Section>)}</>;
}
