"use client";

import type { ComponentType, ReactNode } from "react";

export type DirectoryMember = { id: string; avatar: string; name: string; detail?: string | null; you?: string; role: string; roleLabel: string; editable: boolean; removable: boolean; actionSpace?: boolean; roleControlLabel: string };
export type DirectoryInvite = { id: string; avatar: string; name: string; detail: string; roleLabel?: string; resend: boolean; withdraw: boolean; copyId?: string };
export type DirectoryLink = { id: string; name: string; detail: string; title?: string };
export type DirectoryRowProps = { kind: "member" | "invite" | "link"; id: string; avatar: string; name: string; linked?: boolean; children?: ReactNode };
export type DirectoryIdentityStyle = { containerTag: "div" | "span"; nameTag: "strong" | "span"; containerClass?: string; nameClass?: string; detailClass?: string; youClass?: string; nameTitle: boolean; showEmptyDetail: boolean };

/** The name, optional self marker and detail share one field tree across both row frames. */
export function DirectoryIdentity({ name, detail, you, title, styles }: { name: string; detail?: string | null; you?: string; title?: string; styles: DirectoryIdentityStyle }) {
  const Container = styles.containerTag, Name = styles.nameTag;
  return <Container className={styles.containerClass}>
    <Name className={styles.nameClass} title={styles.nameTitle && !you ? name : undefined}>{name}{you && <> <span className={styles.youClass}>{you}</span></>}</Name>
    {(styles.showEmptyDetail || detail) && <span className={styles.detailClass} title={title}>{detail}</span>}
  </Container>;
}

export type DirectoryGroupProps = { kind: "directory" | "links"; label?: string; children: ReactNode };
export type DirectoryRoleProps = { kind: "member" | "invite"; value: string; label: string; disabled: boolean; onChange?: (value: string) => void };
export type DirectoryActionsProps = { kind: "member" | "invite"; name: string; disabled: boolean; spacer?: boolean; children?: ReactNode };
export type DirectoryActionProps = { action: "remove" | "resend" | "withdraw"; disabled: boolean; onClick: () => void };
export type DirectoryCopyProps = { name: string; getValue: () => string };
export type MemberDirectoryProps = {
  members: readonly DirectoryMember[];
  invites: readonly DirectoryInvite[];
  links: readonly DirectoryLink[];
  linksPlacement: "before" | "after";
  label: string;
  identity: DirectoryIdentityStyle;
  busy: boolean;
  onRole: (id: string, role: string) => void;
  onRemove: (id: string) => void;
  onResend: (id: string) => void;
  onWithdraw: (id: string) => void;
  getCopyValue: (id: string) => string;
  Row: ComponentType<DirectoryRowProps>;
  Group: ComponentType<DirectoryGroupProps>;
  RoleSelect: ComponentType<DirectoryRoleProps>;
  RoleLabel: ComponentType<DirectoryRoleProps>;
  Actions: ComponentType<DirectoryActionsProps>;
  Action: ComponentType<DirectoryActionProps>;
  Copy: ComponentType<DirectoryCopyProps>;
};

/** The complete people/invitation directory; permission and mutation decisions remain with each host. */
export function MemberDirectory({ members, invites, links, linksPlacement, label, identity, busy, onRole, onRemove, onResend, onWithdraw, getCopyValue, Row, Group, RoleSelect, RoleLabel, Actions, Action, Copy }: MemberDirectoryProps) {
  const linkRows = links.map(link => <Row key={link.id} kind="link" id={link.id} avatar={link.name} name={link.name} linked>
    <DirectoryIdentity name={link.name} detail={link.detail} title={link.title} styles={identity} />
    <Copy name={link.name} getValue={() => getCopyValue(link.id)} />
    {linksPlacement === "after" && <Actions kind="invite" name={link.name} disabled={busy} spacer />}
  </Row>);
  return <>
    {linksPlacement === "before" && links.length > 0 && <Group kind="links">{linkRows}</Group>}
    <Group kind="directory" label={label}>
      {members.map(member => <Row key={member.id} kind="member" id={member.id} avatar={member.avatar} name={member.name}>
        <DirectoryIdentity name={member.name} detail={member.detail} you={member.you} styles={identity} />
        {member.editable ? <RoleSelect kind="member" value={member.role} label={member.roleControlLabel} disabled={busy} onChange={role => onRole(member.id, role)} /> : <RoleLabel kind="member" value={member.role} label={member.roleLabel} disabled={busy} />}
        {(member.removable || member.actionSpace) && <Actions kind="member" name={member.name} disabled={busy} spacer={!member.removable}>
          {member.removable && <Action action="remove" disabled={busy} onClick={() => onRemove(member.id)} />}
        </Actions>}
      </Row>)}
      {invites.map(invite => <Row key={invite.id} kind="invite" id={invite.id} avatar={invite.avatar} name={invite.name} linked={Boolean(invite.copyId)}>
        <DirectoryIdentity name={invite.name} detail={invite.detail} styles={identity} />
        {invite.copyId && <Copy name={invite.name} getValue={() => getCopyValue(invite.copyId!)} />}
        {invite.roleLabel && <RoleLabel kind="invite" value="" label={invite.roleLabel} disabled={busy} />}
        {(invite.resend || invite.withdraw) && <Actions kind="invite" name={invite.name} disabled={busy}>
          {invite.resend && <Action action="resend" disabled={busy} onClick={() => onResend(invite.id)} />}
          {invite.withdraw && <Action action="withdraw" disabled={busy} onClick={() => onWithdraw(invite.id)} />}
        </Actions>}
      </Row>)}
      {linksPlacement === "after" && linkRows}
    </Group>
  </>;
}
