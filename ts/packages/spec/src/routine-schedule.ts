const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const NUMBER = /^\d+$/;
const pad = (value: string) => value.padStart(2, "0");

/** A five-field cron schedule in plain English where it has a common shape ("every weekday at 09:00"), else the expression itself. */
export function describeSchedule(expression: string): string {
  const [minute, hour, day, month, weekday] = expression.trim().split(/\s+/);
  const at = NUMBER.test(minute ?? "") && NUMBER.test(hour ?? "") ? `at ${pad(hour)}:${pad(minute)}` : null;
  if (at && day === "*" && month === "*") {
    if (weekday === "*") return `every day ${at}`;
    if (weekday === "1-5") return `every weekday ${at}`;
    if (weekday === "0,6" || weekday === "6,0") return `every weekend day ${at}`;
    const days = (weekday ?? "").split(",");
    if (days.every((value) => NUMBER.test(value) && Number(value) <= 7)) {
      const names = days.map((value) => DAYS[Number(value) % 7]);
      return `every ${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]} ${at}`;
    }
  }
  if (at && NUMBER.test(day ?? "") && month === "*" && weekday === "*") return `on day ${Number(day)} of every month ${at}`;
  if (NUMBER.test(minute ?? "") && day === "*" && month === "*" && weekday === "*") {
    if (hour === "*") return `every hour at ${pad(minute)} past`;
    const every = /^\*\/(\d+)$/.exec(hour ?? "");
    if (every) return `every ${every[1]} hours at ${pad(minute)} past`;
  }
  return `on the schedule "${expression.trim()}"`;
}

/** A run time as a person in the schedule's timezone reads it: "Mon, Nov 16, 09:00 EST". */
export function formatRunTime(at: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short",
  }).format(at);
}
