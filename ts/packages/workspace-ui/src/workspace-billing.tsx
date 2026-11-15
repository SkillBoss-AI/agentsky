"use client";

import { useEffect, useId, useRef, useState, type ComponentType, type ReactNode, type RefObject } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@uikit/components/table";
import { DirectoryIdentity, type DirectoryIdentityStyle } from "./member-directory";

export type BillingInputProps = { kind: "fund" | "limit"; value: string; label: string; placeholder: string; tooltip?: string; autoFocus?: boolean; disabled: boolean; onChange: (value: string) => void };
export type BillingButtonProps = { kind: "setup" | "fund" | "card" | "raise" | "limit" | "add" | "edit" | "cancel" | "review"; label: string; disabled: boolean; ariaLabel?: string; formId?: string; submit?: boolean; onClick?: (element: HTMLButtonElement) => void };
export type BillingSelectProps = { value: string; label: string; disabled: boolean; options: readonly { value: string; label: string }[]; onChange: (value: string) => void };
export type BillingMember = { id: string; name: string; spent: string; draft: string; changed: boolean; inputLabel: string; limitLabel: string; tooltip?: string; editable?: boolean };
export type BillingRequest = { id: string; memberId: string; name: string; detail: string; raiseLabel: string; menuLabel: string };
export type BillingFunding = { id: string; name: string; date: string; amount: string };
export type BillingClasses = {
  section?: string; heading: string; list: string; requestRow: string; memberRow: string; fundingRow: string;
  balanceRow?: string; balanceLabel: string; balanceValue: string; balanceHelp?: string;
  spent?: string;
  overviewIdentity: string; memberName: string; modalForm: string; modalField: string; modalHelp: string; modalError: string; status: string; history: string; historySummary: string;
  table: string; tableHead: string; nameCell: string; valueCell: string; mobileLabel: string; memberActions: string; memberIdentity: string; requestDetail: string;
  fundingDate?: string; fundingAmount: string;
};
export type WorkspaceBillingProps = {
  layout: "inline" | "stacked"; hasWallet: boolean; busy: boolean; fundReady: boolean; balance: string;
  /** The selected wallet is also the transfer source, so only card funding is offered. */
  cardOnly?: boolean;
  amount: string; cardAmount: string; cardOptions: BillingSelectProps["options"];
  members: readonly BillingMember[]; requests: readonly BillingRequest[]; funding: readonly BillingFunding[];
  identity: DirectoryIdentityStyle; classes: BillingClasses;
  problem?: string | null; notice?: string | null;
  labels: {
    member: string; spent: string; monthlyLimit: string; review: string; reviewTitle: (name: string) => string; requestsEmpty: string; close: string;
    addCredit: string; method: string; balanceMethod: string; cardMethod: string; cancel: string; noLimitHelp: string;
    missingName: string; missingDetail: string; missingTooltip?: string; setup: string;
    balance: string; fundLabel: string; fundPlaceholder: string; fundSubmit: string; fundHelp?: string;
    cardLabel: string; cardSubmit: string; cardHelp?: string;
    requests: string; decline: string; members: string; membersAria?: string; memberHelp?: string; noLimit: string; save: string; funding: string;
  };
  onSetup: () => void; onAmount: (value: string) => void; onFund: () => Promise<boolean>;
  onCardAmount: (value: string) => void; onCard: () => Promise<boolean>; onLimitDraft: (id: string, value: string) => void; onLimit: (id: string) => Promise<boolean>;
  onRequest: (id: string, answer: "raise" | "decline") => void;
  onClearProblem: () => void;
  Modal: ComponentType<{ open: boolean; title: string; busy: boolean; onClose: () => void; children: ReactNode; footer: ReactNode; finalFocus: RefObject<HTMLElement | null> }>;
  RequestMenu: ComponentType<{ detail: string; label: string; ariaLabel: string; disabled: boolean; onDecline: () => void }>;
  MissingPanel: ComponentType<{ tooltip?: string; children: ReactNode }>;
  BalancePanel: ComponentType<{ children: ReactNode }>;
  Input: ComponentType<BillingInputProps>; Select: ComponentType<BillingSelectProps>; Button: ComponentType<BillingButtonProps>;
};

/** The wallet overview and its focused editors; hosts retain financial drafts, validation and writes. */
export function WorkspaceBillingView({ layout, hasWallet, cardOnly = false, busy, fundReady, balance, amount, cardAmount, cardOptions, members, requests, funding, identity, classes, labels, problem, notice, onSetup, onAmount, onFund, onCardAmount, onCard, onLimitDraft, onLimit, onRequest, onClearProblem, MissingPanel, BalancePanel, Input, Select, Button, Modal, RequestMenu }: WorkspaceBillingProps) {
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const reviewName = useRef("");
  const reviewOpener = useRef<HTMLElement | null>(null), memberRows = useRef(new Map<string, HTMLTableRowElement>());
  const creditFormId = useId(), limitFormId = useId();
  const creditOpener = useRef<HTMLElement | null>(null), limitOpener = useRef<HTMLElement | null>(null);
  const busyNow = useRef(busy), closeAfter = useRef<"credit" | "limit" | null>(null);
  busyNow.current = busy;
  const [creditOpen, setCreditOpen] = useState(false);
  const [method, setMethod] = useState(cardOnly ? "card" : "balance");
  const [editingId, setEditingId] = useState<string | null>(null);
  useEffect(() => {
    if (!busy && closeAfter.current) {
      const target = closeAfter.current; closeAfter.current = null;
      if (target === "credit") setCreditOpen(false); else setEditingId(null);
    }
  }, [busy]);
  const complete = (target: "credit" | "limit") => {
    if (busyNow.current) { closeAfter.current = target; return; }
    if (target === "credit") setCreditOpen(false); else setEditingId(null);
  };
  const editing = members.find(member => member.id === editingId);
  const inline = layout === "inline";
  const closeCredit = () => { if (!busy) { closeAfter.current = null; setCreditOpen(false); onClearProblem(); } };
  const closeLimit = () => { if (!busy) { closeAfter.current = null; setEditingId(null); onClearProblem(); } };
  const closeReview = () => { if (!busy) { setReviewingId(null); onClearProblem(); } };
  const directory: BillingMember[] = [...members];
  for (const request of requests) {
    if (!directory.some(member => member.id === request.memberId)) directory.push({ id: request.memberId, name: request.name, spent: "—", draft: "", changed: false, inputLabel: "", limitLabel: "—", editable: false });
  }
  const reviewing = directory.find(member => member.id === reviewingId);
  const reviewRequests = requests.filter(request => request.memberId === reviewingId);
  useEffect(() => {
    if (reviewingId && reviewOpener.current && !reviewOpener.current.isConnected) reviewOpener.current = memberRows.current.get(reviewingId) ?? null;
  }, [reviewingId, requests]);
  const problemNode = problem ? <p className={classes.modalError} role="alert">{problem}</p> : null;
  if (!hasWallet) return <>{problemNode}{notice && <p className={classes.status} role="status">{notice}</p>}<MissingPanel tooltip={labels.missingTooltip}>
    {inline ? <DirectoryIdentity name={labels.missingName} detail={labels.missingDetail} styles={identity} /> : <p className={classes.balanceHelp}>{labels.missingDetail}</p>}
    <Button kind="setup" label={labels.setup} disabled={busy} onClick={onSetup} />
  </MissingPanel></>;
  return <>
    {!creditOpen && !editing && !reviewingId && problemNode}
    {notice && <p className={classes.status} role="status">{notice}</p>}
      <BalancePanel><div className={classes.balanceRow}>
        <div className={classes.overviewIdentity}><p className={classes.balanceLabel}>{labels.balance}</p><p className={classes.balanceValue} data-workspace-balance>{balance}</p></div>
        <Button kind="add" label={labels.addCredit} disabled={busy} onClick={element => { creditOpener.current = element; onClearProblem(); setCreditOpen(true); }} />
      </div></BalancePanel>
      <section className={classes.section} aria-label={labels.membersAria ?? labels.members}>
        <h3 className={classes.heading}>{labels.members}</h3>
        <Table className={classes.table} data-billing-members>
          <TableHeader><TableRow><TableHead className={classes.tableHead}>{labels.member}</TableHead><TableHead className={classes.tableHead}>{labels.spent}</TableHead><TableHead className={classes.tableHead}>{labels.monthlyLimit}</TableHead></TableRow></TableHeader>
          <TableBody>{directory.map(member => {
            const pending = requests.filter(request => request.memberId === member.id);
            return <TableRow key={member.id} data-billing-member-row tabIndex={-1} ref={node => { if (node) memberRows.current.set(member.id, node); else memberRows.current.delete(member.id); }}>
              <TableCell className={classes.nameCell}><div className={classes.memberIdentity}><span className={classes.memberName}>{member.name}</span>
                {pending.length > 0 && <Button kind="review" label={labels.review} ariaLabel={labels.reviewTitle(member.name)} disabled={busy} onClick={element => { reviewOpener.current = element; reviewName.current = member.name; onClearProblem(); setReviewingId(member.id); }} />}
              </div></TableCell>
              <TableCell className={classes.valueCell}><span className={classes.mobileLabel}>{labels.spent}</span><span data-member-spent>{member.spent}</span></TableCell>
              <TableCell className={classes.valueCell}><span className={classes.mobileLabel}>{labels.monthlyLimit}</span><div className={classes.memberActions}>
                {member.editable === false ? <span>{member.limitLabel}</span> : <Button kind="edit" label={member.limitLabel} ariaLabel={member.inputLabel} disabled={busy} onClick={element => { limitOpener.current = element; onClearProblem(); setEditingId(member.id); }} />}
              </div></TableCell>
            </TableRow>;
          })}</TableBody>
        </Table>
      </section>
    {funding.length > 0 && <details className={classes.history} data-funding-history>
      <summary className={classes.historySummary}>{labels.funding}</summary>
      <ul className={classes.list} data-funding>
        {funding.map(entry => <li key={entry.id} className={classes.fundingRow} data-funding-row>
          {inline ? <DirectoryIdentity name={entry.name} detail={entry.date} styles={identity} /> : <span className={identity.containerClass}>{entry.name}</span>}
          {!inline && <span className={classes.fundingDate}>{entry.date}</span>}
          <span className={classes.fundingAmount}>{entry.amount}</span>
        </li>)}
      </ul>
    </details>}
    <Modal finalFocus={reviewOpener} open={Boolean(reviewingId)} title={labels.reviewTitle(reviewing?.name ?? reviewName.current)} busy={busy} onClose={closeReview}
      footer={<Button kind="cancel" label={labels.close} disabled={busy} onClick={closeReview} />}>
      {reviewRequests.length === 0 ? <p className={classes.status}>{labels.requestsEmpty}</p> : <div className={classes.list} data-limit-requests>{reviewRequests.map(request => <div key={request.id} className={classes.requestRow} data-limit-request-row>
        <p className={classes.requestDetail}>{request.detail}</p>
        <div className={classes.memberActions}><Button kind="raise" label={request.raiseLabel} disabled={busy} onClick={() => onRequest(request.id, "raise")} /><RequestMenu ariaLabel={request.menuLabel} detail={request.detail} label={labels.decline} disabled={busy} onDecline={() => onRequest(request.id, "decline")} /></div>
      </div>)}</div>}
      {problemNode}
    </Modal>
    <Modal finalFocus={creditOpener} open={creditOpen} title={labels.addCredit} busy={busy} onClose={closeCredit}
      footer={<><Button kind="cancel" label={labels.cancel} disabled={busy} onClick={closeCredit} /><Button kind={method === "balance" ? "fund" : "card"} label={method === "balance" ? labels.fundSubmit : labels.cardSubmit} disabled={busy || method === "balance" && !fundReady} formId={creditFormId} submit /></>}>
      <form id={creditFormId} className={classes.modalForm} data-workspace-credit-form onSubmit={async event => { event.preventDefault(); if (busy || method === "balance" && !fundReady) return; if (await (method === "balance" ? onFund() : onCard())) complete("credit"); }}>
        {!cardOnly && <label className={classes.modalField}>{labels.method}<Select value={method} label={labels.method} disabled={busy} options={[{ value: "balance", label: labels.balanceMethod }, { value: "card", label: labels.cardMethod }]} onChange={next => { setMethod(next); onClearProblem(); }} /></label>}
        {method === "balance" ? <Input kind="fund" value={amount} label={labels.fundLabel} placeholder={labels.fundPlaceholder} disabled={busy} autoFocus onChange={onAmount} /> : <Select value={cardAmount} label={labels.cardLabel} disabled={busy} options={cardOptions} onChange={onCardAmount} />}
        <p className={classes.modalHelp}>{method === "balance" ? labels.fundHelp : labels.cardHelp}</p>
        {problemNode}
      </form>
    </Modal>
    <Modal finalFocus={limitOpener} open={Boolean(editing)} title={editing?.inputLabel ?? ""} busy={busy} onClose={closeLimit}
      footer={<><Button kind="cancel" label={labels.cancel} disabled={busy} onClick={closeLimit} /><Button kind="limit" label={labels.save} disabled={busy || !editing?.changed} formId={limitFormId} submit /></>}>
      {editing && <form id={limitFormId} className={classes.modalForm} data-workspace-limit-form onSubmit={async event => { event.preventDefault(); if (busy || !editing.changed) return; if (await onLimit(editing.id)) complete("limit"); }}>
        <Input kind="limit" value={editing.draft} label={editing.inputLabel} placeholder={labels.noLimit} tooltip={editing.tooltip} disabled={busy} autoFocus onChange={value => onLimitDraft(editing.id, value)} />
        <p className={classes.modalHelp}>{labels.noLimitHelp}</p>
        {(labels.memberHelp || editing.tooltip) && <p className={classes.modalHelp}>{labels.memberHelp || editing.tooltip}</p>}
        {problemNode}
      </form>}
    </Modal>
  </>;
}
