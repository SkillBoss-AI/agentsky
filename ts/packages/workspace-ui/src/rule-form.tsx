"use client";

import type { ComponentType } from "react";

export type RuleFormValues = { point: string; tool: string; toolName: string; amount: string; action: string; webhook: string; url: string };
export type RuleFormField = keyof RuleFormValues;
export type RuleFormOption = { value: string; label: string };
export type RuleFormControlProps = { field: RuleFormField; label: string; value: string; disabled: boolean; onChange: (value: string) => void };
export type RuleFormSelectProps = RuleFormControlProps & { options: readonly RuleFormOption[] };
export type RuleFormInputProps = RuleFormControlProps & { description?: string; tool?: string };
export type RuleFormProps = {
  values: RuleFormValues;
  busy: boolean;
  options: { points: readonly RuleFormOption[]; tools: readonly RuleFormOption[]; actions: readonly RuleFormOption[]; webhooks: readonly RuleFormOption[] };
  labels: { when: string; whichTool: string; appName: string; toolId: string; appDescription?: string; toolDescription?: string; amount: string; then: string; webhook: string; address: string };
  onChange: (field: RuleFormField, value: string) => void;
  Select: ComponentType<RuleFormSelectProps>;
  Input: ComponentType<RuleFormInputProps>;
};

/** One condition/field order; hosts own drafts, validation, submission and control primitives. */
export function RuleFormFields({ values, busy, options, labels, onChange, Select, Input }: RuleFormProps) {
  const control = (field: RuleFormField, label: string): RuleFormControlProps => ({ field, label, value: values[field], disabled: busy, onChange: (value) => onChange(field, value) });
  return <>
    <Select {...control("point", labels.when)} options={options.points} />
    {values.point === "tool.call" && <Select {...control("tool", labels.whichTool)} options={options.tools} />}
    {values.point === "tool.call" && values.tool !== "any" && <Input {...control("toolName", values.tool === "app" ? labels.appName : labels.toolId)} tool={values.tool} description={values.tool === "app" ? labels.appDescription : labels.toolDescription} />}
    {values.point === "spend" && <Input {...control("amount", labels.amount)} />}
    <Select {...control("action", labels.then)} options={options.actions} />
    {values.action === "notify" && <Select {...control("webhook", labels.webhook)} options={options.webhooks} />}
    {values.action === "notify" && values.webhook === "new" && <Input {...control("url", labels.address)} />}
  </>;
}
