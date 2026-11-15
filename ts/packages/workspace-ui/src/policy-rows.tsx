"use client";

import type { ComponentType, ElementType, HTMLAttributes, ReactNode } from "react";

export type PolicyRuleRow = { id: string; name: string; kind: string; enabled: boolean; config: unknown };
export type PolicyHookRow = { event: string; command: string };
export type PolicyActionProps = {
  action: "toggle" | "remove";
  disabled: boolean;
  pending: boolean;
  onClick: () => void | Promise<void>;
  children: ReactNode;
};

const MAX_PATTERNS_SHOWN = 3;
const MAX_PATTERN_CHARS = 60;

type RowFrame = {
  Button: ComponentType<PolicyActionProps>;
  Row?: ElementType<HTMLAttributes<HTMLElement>>;
  NameTag?: ElementType;
  DetailTag?: ElementType;
  canEdit: boolean;
  busy?: string | null;
};

/** The commands a rule is limited to: without them a rule on some commands reads as a rule on every call. */
function commandPatternsSummary(value: unknown): string {
  const patterns = Array.isArray(value) ? value.filter((pattern): pattern is string => typeof pattern === "string") : [];
  if (!patterns.length) return "";
  const shown = patterns.slice(0, MAX_PATTERNS_SHOWN).map((pattern) =>
    `"${pattern.length > MAX_PATTERN_CHARS ? `${pattern.slice(0, MAX_PATTERN_CHARS)}…` : pattern}"`);
  const more = patterns.length - shown.length;
  return ` commands=${shown.join(", ")}${more > 0 ? ` +${more} more` : ""}`;
}

/** A rule's settings in one line. */
export function policyRuleSummary({ kind, config }: Pick<PolicyRuleRow, "kind" | "config">): string {
  const c = (config ?? {}) as Record<string, unknown>;
  if (kind === "TOOL_CALL") return `action=${c.action}${c.matcher ? ` matcher=${c.matcher}` : ""}${commandPatternsSummary(c.commandPatterns)}`;
  if (kind === "SPEND_CAP") return `hard=$${((c.hardCapUsdMicros as number) / 1e6).toFixed(2)}${c.warnUsdMicros != null ? ` warn=$${((c.warnUsdMicros as number) / 1e6).toFixed(2)}` : ""}`;
  if (kind === "CALL_COUNT") return `limit=${c.limitPerSession}/session`;
  return Object.entries(c).map(([key, value]) => `${key}=${value}`).join(", ") || "(none)";
}

/** The workspace's policy rules as rows. Hosts keep their frames, controls and writers. */
export function PolicyRuleRows({ rules, kindLabel, labels, onToggle, onRemove, classes, Button, Row = "div", NameTag = "div", DetailTag = "div", canEdit, busy = null }: RowFrame & {
  rules: readonly PolicyRuleRow[];
  kindLabel: (kind: string) => string;
  labels: { enable: string; disable: string; remove: string; off?: string };
  onToggle: (rule: PolicyRuleRow) => void | Promise<void>;
  onRemove: (rule: PolicyRuleRow) => void | Promise<void>;
  classes: { row: string; text: string; name?: string; detail: string };
}) {
  return rules.map((rule) => (
    <Row key={rule.id} className={classes.row} data-policy-rule={rule.id}>
      <div className={classes.text}>
        <NameTag className={classes.name}>{rule.name}</NameTag>
        <DetailTag className={classes.detail}>{kindLabel(rule.kind)} · {policyRuleSummary(rule)}{!rule.enabled && labels.off ? ` · ${labels.off}` : ""}</DetailTag>
      </div>
      {canEdit ? <>
        <Button action="toggle" disabled={busy !== null} pending={busy === rule.id} onClick={() => onToggle(rule)}>{rule.enabled ? labels.disable : labels.enable}</Button>
        <Button action="remove" disabled={busy !== null} pending={false} onClick={() => onRemove(rule)}>{labels.remove}</Button>
      </> : null}
    </Row>
  ));
}

/** The workspace's shared hooks as rows: event then command on one line, or the command over its event. */
export function PolicyHookRows({ hooks, layout, removeLabel, onRemove, classes, Button, Row = "div", NameTag = "span", DetailTag = "span", canEdit, busy = null }: RowFrame & {
  hooks: readonly PolicyHookRow[];
  layout: "inline" | "stacked";
  removeLabel: string;
  onRemove: (index: number) => void | Promise<void>;
  classes: { row: string; text?: string; command?: string; event?: string };
}) {
  return hooks.map((hook, index) => (
    <Row key={`${hook.event}-${index}`} className={classes.row} data-policy-hook={index}>
      {layout === "inline"
        ? <><span className={classes.event}>{hook.event}</span><span className={classes.command}>{hook.command}</span></>
        : <div className={classes.text}><NameTag className={classes.command}>{hook.command}</NameTag><DetailTag className={classes.event}>{hook.event}</DetailTag></div>}
      {canEdit ? <Button action="remove" disabled={busy !== null} pending={busy === `hook-${index}`} onClick={() => onRemove(index)}>{removeLabel}</Button> : null}
    </Row>
  ));
}
