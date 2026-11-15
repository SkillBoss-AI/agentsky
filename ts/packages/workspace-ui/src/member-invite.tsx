"use client";

import type { ComponentType, FormEvent, ReactNode } from "react";

export type InviteFeedbackProps = { notice?: string | null; problem?: string | null; order: "notice-first" | "problem-first"; classes: { status: string; error?: string }; taggedNotice?: boolean; Notice?: ComponentType<{ children: ReactNode }> };

/** Invitation messages, with each host retaining its existing position and error primitive. */
export function InviteFeedback({ notice, problem, order, classes, taggedNotice, Notice }: InviteFeedbackProps) {
  const status = notice ? <p className={classes.status} role="status" {...(taggedNotice ? { "data-invite-notice": true } : {})}>{notice}</p> : null;
  const error = problem ? Notice ? <Notice>{problem}</Notice> : <p className={classes.error} role="alert">{problem}</p> : null;
  return order === "notice-first" ? <>{status}{error}</> : <>{error}{status}</>;
}

export type InviteEmailProps = { value: string; label: string; placeholder: string; disabled: boolean; autoFocus: boolean; onChange: (value: string) => void };
export type InviteRoleProps = { value: string; label: string; disabled: boolean; options: readonly { value: string; label: string }[]; onChange: (value: string) => void };
export type InviteSubmitProps = { disabled: boolean; label: string };
export type MemberInviteFormProps = {
  emails: string; role: string; busy: boolean; ready: boolean; showRole: boolean; autoFocus: boolean;
  labels: { emails: string; placeholder: string; role: string; submit: string };
  roleOptions: InviteRoleProps["options"];
  classes: { form: string; controls?: string };
  taggedForm?: boolean;
  feedback?: InviteFeedbackProps;
  onEmailsChange: (value: string) => void;
  onRoleChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  Email: ComponentType<InviteEmailProps>;
  Role: ComponentType<InviteRoleProps>;
  Submit: ComponentType<InviteSubmitProps>;
};

/** Controlled invitation fields; drafts, parsing, permission, readiness and sending belong to the host. */
export function MemberInviteForm({ emails, role, busy, ready, showRole, autoFocus, labels, roleOptions, classes, taggedForm, feedback, onEmailsChange, onRoleChange, onSubmit, Email, Role, Submit }: MemberInviteFormProps) {
  const controls = <>
    <Email value={emails} label={labels.emails} placeholder={labels.placeholder} disabled={busy} autoFocus={autoFocus} onChange={onEmailsChange} />
    {showRole && <Role value={role} label={labels.role} disabled={busy} options={roleOptions} onChange={onRoleChange} />}
    <Submit disabled={busy || !ready} label={labels.submit} />
  </>;
  return <form onSubmit={onSubmit} className={classes.form} {...(taggedForm ? { "data-invite-form": true } : {})}>
    {classes.controls ? <div className={classes.controls}>{controls}</div> : controls}
    {feedback && <InviteFeedback {...feedback} />}
  </form>;
}
