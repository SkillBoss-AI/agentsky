import { html, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Spinner } from "./icons.mjs";
import { Notice, Switch, StatePanel, Section, Select, SettingRow } from "./parts.mjs";
import { useGrants } from "./views.mjs";
import { t } from "./i18n.mjs";

/** The intervals the picker offers, in minutes; a reminder an agent set to another keeps its own as an extra choice. */
export const INTERVALS = [20, 30, 45, 60, 90, 120, 180, 240];

/** An interval in words: "20 min", "1 hour", "1.5 hours". */
export function intervalLabel(minutes) {
  if (minutes < 60) return t("{count} min", { count: minutes });
  const hours = minutes / 60;
  return t(hours === 1 ? "{count} hour" : "{count} hours", { count: Number.isInteger(hours) ? hours : hours.toFixed(1).replace(/\.0$/, "") });
}

const every = (minutes) => t("Every {interval}", { interval: intervalLabel(minutes) });

/** One reminder's schedule in a line: "Every 1 hour · 09:00–18:00 · Weekdays". */
export function scheduleLine(reminder) {
  const parts = [every(reminder.everyMinutes)];
  if (reminder.from && reminder.to) parts.push(`${reminder.from}–${reminder.to}`);
  if (reminder.days === "weekdays") parts.push(t("Weekdays"));
  return parts.join(" · ");
}

/** When it comes next, for a reminder that is on: "Next at 14:30", "Next Tue 09:00". */
export function nextLine(nextAt, now = Date.now()) {
  if (!nextAt) return null;
  const at = new Date(nextAt);
  const time = at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return new Date(now).toDateString() === at.toDateString() ? t("Next at {time}", { time }) : t("Next {day} {time}", { day: at.toLocaleDateString(undefined, { weekday: "short" }), time });
}

const SOURCE = { agent: "Added by an agent", you: null, preset: null };

function IntervalSelect({ value, onChange, disabled, label }) {
  const options = INTERVALS.includes(value) ? INTERVALS : [...INTERVALS, value].sort((a, b) => a - b);
  return html`
    <${Select} aria-label=${label} value=${String(value)} disabled=${disabled} onChange=${(event) => onChange(Number(event.target.value))}>
      ${options.map((minutes) => html`<option value=${String(minutes)}>${every(minutes)}</option>`)}
    </${Select}>
  `;
}

/** Hours and days for one reminder, opened from its row. */
function Hours({ reminder, onSave, busy }) {
  const [from, setFrom] = useState(reminder.from ?? "");
  const [to, setTo] = useState(reminder.to ?? "");
  const allDay = !from && !to;
  return html`
    <form class="setting reminder-hours" data-reminder-hours=${reminder.id} onSubmit=${(event) => { event.preventDefault(); onSave({ from: from || "", to: to || "" }); }}>
      <div class="setting-text"><strong>${t("Hours")}</strong><span>${allDay ? t("All day") : t("Only between these times")}</span></div>
      <input class="settings-input" type="time" aria-label=${t("{name} from", { name: reminder.title })} value=${from} disabled=${busy} onInput=${(event) => setFrom(event.target.value)} />
      <span class="grant">${t("to")}</span>
      <input class="settings-input" type="time" aria-label=${t("{name} to", { name: reminder.title })} value=${to} disabled=${busy} onInput=${(event) => setTo(event.target.value)} />
      <button type="submit" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy}>${t("Save")}</button>
    </form>
    <${SettingRow} title=${t("Weekdays only")} description=${t("Skip Saturday and Sunday.")}>
      <${Switch} label=${t("{name} weekdays only", { name: reminder.title })} checked=${reminder.days === "weekdays"} disabled=${busy} onChange=${(on) => onSave({ days: on ? "weekdays" : "every" })} />
    </${SettingRow}>
  `;
}

function ReminderRow({ reminder, busy, onChange, onTest, onRemove }) {
  const [open, setOpen] = useState(false);
  const source = SOURCE[reminder.source] ? t(SOURCE[reminder.source]) : null;
  const detail = [scheduleLine(reminder), reminder.enabled ? nextLine(reminder.nextAt) : null, source].filter(Boolean).join(" · ");
  return html`
    <div class="setting" data-reminder=${reminder.id} data-enabled=${reminder.enabled ? "true" : "false"}>
      <div class="setting-text"><strong>${reminder.title}</strong><span class="wrap">${detail}</span></div>
      <${IntervalSelect} label=${t("{name} interval", { name: reminder.title })} value=${reminder.everyMinutes} disabled=${busy} onChange=${(everyMinutes) => onChange({ everyMinutes })} />
      <button type="button" class="ui-button" data-variant="secondary" data-size="sm" aria-expanded=${open ? "true" : "false"} onClick=${() => setOpen(!open)}>${t("Hours")}</button>
      <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${onTest}>${t("Test")}</button>
      ${reminder.source !== "preset" ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${onRemove}>${t("Delete")}</button>` : null}
      <${Switch} label=${reminder.title} checked=${reminder.enabled} disabled=${busy} onChange=${(enabled) => onChange({ enabled })} />
    </div>
    ${open ? html`<${Hours} reminder=${reminder} busy=${busy} onSave=${onChange} />` : null}
  `;
}

function NewReminder({ onCreate, busy }) {
  const [title, setTitle] = useState("");
  const [everyMinutes, setEvery] = useState(60);
  const submit = async (event) => {
    event.preventDefault();
    if (await onCreate({ title: title.trim(), everyMinutes })) setTitle("");
  };
  return html`
    <${Section} as="form" onSubmit=${submit} data-new-reminder>
      <${SettingRow} title=${t("New reminder")}>
        <input class="settings-input" type="text" maxlength="80" aria-label=${t("New reminder")} placeholder=${t("Take a short walk")} value=${title} disabled=${busy} onInput=${(event) => setTitle(event.target.value)} />
        <${IntervalSelect} label=${t("New reminder interval")} value=${everyMinutes} disabled=${busy} onChange=${setEvery} />
        <button type="submit" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy || !title.trim()}>${t("Add")}</button>
      </${SettingRow}>
    </${Section}>
  `;
}

/** Settings › This Mac › Break reminders: water, standing up, resting your eyes, and the person's own, as notifications on this Mac. */
export function Reminders() {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const grant = useGrants();
  useEffect(() => {
    bridge.reminders.list().then(setState, (cause) => setError(cause.message));
    return bridge.on("reminders:changed", setState);
  }, []);
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try {
      const next = await work();
      if (next?.reminders) setState(next);
      else setState(await bridge.reminders.list());
      return true;
    } catch (cause) {
      setError(cause.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const notifications = grant.grants?.notifications;
  if (!state) return html`<div class="settings-stack"><p class="quiet">${error ?? html`<${Spinner} />`}</p></div>`;
  const presets = state.reminders.filter((reminder) => reminder.source === "preset");
  const own = state.reminders.filter((reminder) => reminder.source !== "preset");
  const row = (reminder) => html`<${ReminderRow} key=${reminder.id} reminder=${reminder} busy=${busy}
    onChange=${(patch) => run(() => bridge.reminders.update({ id: reminder.id, ...patch }))}
    onTest=${() => run(() => bridge.reminders.test({ id: reminder.id }))}
    onRemove=${() => run(() => bridge.reminders.remove({ id: reminder.id }))} />`;
  return html`
    <div class="settings-stack" data-reminders-page>
      ${notifications && notifications !== "granted" ? html`
        <${Notice} tone="warning">
          ${t("Reminders arrive as notifications, which are off for AgentSky.")}
          <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${grant.busy === "notifications"} onClick=${notifications === "denied" ? grant.notificationSettings : grant.enableNotifications}>${notifications === "denied" ? t("Open Settings") : t("Turn on")}</button>
        <//>
      ` : null}
      <h3 class="settings-heading">${t("Breaks")}</h3>
      <${Section} data-reminder-presets>${presets.map(row)}</${Section}>
      <h3 class="settings-heading" data-tooltip=${t("Agents on this Mac can set these too. Ask in a chat: \"remind me to drink water every 2 hours\".")}>${t("Your reminders")}</h3>
      ${own.length ? html`<${Section} data-reminder-own>${own.map(row)}</${Section}>` : null}
      <${NewReminder} busy=${busy} onCreate=${(input) => run(() => bridge.reminders.create(input))} />
      <${Section}>
        <div class="setting">
          <div class="setting-text"><strong data-tooltip=${state.pausedUntil ? null : t("Reminders wait when you have been away from this Mac for 5 minutes.")}>${state.pausedUntil ? t("Paused") : t("Pause all")}</strong>${state.pausedUntil ? html`<span>${t("Until {time}", { time: new Date(state.pausedUntil).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) })}</span>` : null}</div>
          ${state.pausedUntil
            ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => run(() => bridge.reminders.pause({ minutes: 0 }))}>${t("Resume")}</button>`
            : html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => run(() => bridge.reminders.pause({ minutes: 60 }))}>${t("Pause 1 Hour")}</button>`}
        </div>
      </${Section}>
      <p class="quiet wrap">${t("Reminders stop when you quit AgentSky.")}</p>
      ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
    </div>
  `;
}
