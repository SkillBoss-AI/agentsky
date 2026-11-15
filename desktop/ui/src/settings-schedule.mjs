import { LANGUAGE, LOCALE, clockTime, t } from "./i18n.mjs";

const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

/** The words of an automation: the text parts of the message each run starts with. */
export function routinePrompt(routine) {
  return (routine.initial_events ?? []).flatMap((event) => event.parts ?? event.content ?? []).filter((part) => part.type === "text").map((part) => part.text).join("\n\n");
}

/** Whether the automation's words can be edited here: one message of one text part. */
export function canEditPrompt(routine) {
  const events = routine.initial_events ?? [];
  const parts = events[0]?.parts ?? events[0]?.content;
  return events.length === 1 && Boolean(parts) && parts.length === 1 && parts[0].type === "text";
}

/** The schedule alone, whatever the automation's state: the list shows its state on its own. */
export function cadenceLabel(routine, localZone) {
  return scheduleLabel({ ...routine, status: "active", archived_at: null }, localZone);
}

/** When an automation runs, in plain words; an unfamiliar cron expression is shown as it is. */
export function scheduleLabel(routine, localZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (routine.archived_at) return t("Deleted");
  if (routine.status === "paused") return t("Paused");
  if (!routine.schedule) return t("Manual");
  const { expression, timezone } = routine.schedule;
  const [minute, hour, day, month, weekday] = expression.trim().split(/\s+/);
  const zone = timezone === localZone ? "" : ` · ${timezone}`;
  if (day === "*" && month === "*" && weekday === "*" && hour === "*" && /^\d{1,2}$/.test(minute) && Number(minute) < 60) return `${t("Every hour at :{minute}", { minute: minute.padStart(2, "0") })}${zone}`;
  if (day === "*" && month === "*" && /^\d+$/.test(minute) && /^\d+$/.test(hour)) {
    const h = Number(hour);
    const m = Number(minute);
    if (h < 24 && m < 60) {
      const at = clockTime(h, m);
      const when = weekday === "*" ? "Every day" : weekday === "1-5" ? "Weekdays" : /^[0-6]$/.test(weekday) ? DAYS[Number(weekday)] : null;
      if (when) return `${t("{when} at {time}", { when: t(when), time: at })}${zone}`;
    }
  }
  return `${expression} · ${timezone}`;
}

/** The API's next occurrence still ahead of `now`, in the schedule's own timezone, or "Due now" when every listed one has passed; never infer a fire from the edited form. */
export function nextRunLabel(routine, now = Date.now()) {
  if (routine.archived_at) return t("Deleted");
  if (routine.status === "paused") return routine.paused_reason?.message ? t("Paused: {reason}", { reason: routine.paused_reason.message }) : t("Paused");
  if (!routine.schedule) return t("Runs only when started manually");
  const next = routine.schedule.upcoming_runs_at?.find((at) => Date.parse(at) > now) ?? routine.schedule.upcoming_runs_at?.[0];
  if (!next) return t("Next run time is unavailable");
  if (Date.parse(next) <= now) return t("Due now");
  try {
    const time = new Intl.DateTimeFormat(LOCALE, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: routine.schedule.timezone, timeZoneName: LANGUAGE === "zh" ? undefined : "short" }).format(new Date(next));
    return t("Next run {time}", { time });
  } catch { return t("Next run time is unavailable"); }
}

/** The editor's controls for a cron expression it could have produced; anything else is edited as written. */
export function scheduleForm(expression) {
  const custom = { frequency: "custom", minute: "0", time: "09:00", day: "1", expression };
  const [minute, hour, dayOfMonth, month, weekday, ...rest] = expression.trim().split(/\s+/);
  if (rest.length || dayOfMonth !== "*" || month !== "*" || !/^\d{1,2}$/.test(minute ?? "") || Number(minute) > 59) return custom;
  if (hour === "*" && weekday === "*") return { ...custom, frequency: "hourly", minute: String(Number(minute)) };
  if (!/^\d{1,2}$/.test(hour ?? "") || Number(hour) > 23) return custom;
  const time = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
  if (weekday === "*") return { ...custom, frequency: "daily", time };
  if (weekday === "1-5") return { ...custom, frequency: "weekdays", time };
  if (/^[0-6]$/.test(weekday)) return { ...custom, frequency: "weekly", time, day: weekday };
  return custom;
}

/** The cron expression the editor's controls stand for. */
export function scheduleExpression(form) {
  if (form.frequency === "custom") return form.expression;
  if (form.frequency === "hourly") return `${Number(form.minute)} * * * *`;
  const [hour, minute] = form.time.split(":");
  return `${Number(minute)} ${Number(hour)} * * ${form.frequency === "weekly" ? form.day : form.frequency === "weekdays" ? "1-5" : "*"}`;
}

/** The addresses in a pasted list, split on spaces, commas and semicolons. */
export function emailsIn(text) {
  return String(text).split(/[\s,;]+/).map((part) => part.trim()).filter(Boolean);
}

/** A US dollar amount as Settings shows it. */
export function dollars(amount) {
  return `$${(Number(amount) || 0).toFixed(2)}`;
}

/** Converts the API's integer cents to the dollar amount shown in the budget editor. */
export function budgetDollars(amount) {
  if (amount == null || amount === "") return "";
  if (!/^\d+$/.test(String(amount))) return "";
  const cents = BigInt(amount);
  return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

/** Converts a positive dollar limit to exact API cents, rejecting fractions of a cent. */
export function budgetCents(amount) {
  const text = String(amount).trim();
  if (!text) return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new Error(t("Enter a budget in US dollars with at most two decimal places."));
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (cents < 1n || cents > 9999999999999n) throw new Error(t("Enter a positive run budget within the supported limit."));
  return String(cents);
}
