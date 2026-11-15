"use strict";

const { ReminderError } = require("../reminders");

const TIME_HINT = "A time like 09:00 in this Mac's time zone; leave out both from and to for all day.";

function tool(description, properties = {}, required = []) {
  return { description, inputSchema: { type: "object", properties, required } };
}

const fields = {
  title: { type: "string", description: "What the notification says, in the person's own words and language (\"Drink some water\", \"站起来活动一下\"). At most 80 characters." },
  body: { type: "string", description: "One optional line under the title. At most 240 characters." },
  every_minutes: { type: "number", description: "How often it repeats, in minutes (5 to 1440). Every 2 hours is 120." },
  from: { type: "string", description: `When reminders start each day. ${TIME_HINT}` },
  to: { type: "string", description: `When reminders stop each day. ${TIME_HINT}` },
  days: { type: "string", enum: ["every", "weekdays"], description: "Every day (default) or Monday to Friday only." },
  enabled: { type: "boolean", description: "Whether the reminder is on. Defaults to true; false saves it disabled without scheduling a notification." },
};

const TOOLS = {
  list_reminders: tool("List the break reminders on the person's Mac (drink water, stand up, rest your eyes, and any they added) with their ids, schedule, whether each is on, when it is due next, and whether all are paused. Call it before update_reminder, snooze_reminder or delete_reminder to find an id."),
  create_reminder: tool("Add a repeating reminder on the person's Mac, shown as a macOS notification with Done and Snooze buttons, for example \"remind me to drink water every 2 hours from 9 to 6\". It starts enabled unless enabled is false; the first notification comes a whole interval from now. The built-in presets (water, stand, eyes) already exist: turn one on with update_reminder instead of adding a copy.", fields, ["title", "every_minutes"]),
  update_reminder: tool("Change a reminder, or turn it on or off with enabled. Only the fields given change; pass an empty string for from and to to make it all day.", {
    id: { type: "string", description: "The id from list_reminders (a preset's is water, stand or eyes)." },
    ...fields,
    enabled: { type: "boolean", description: "true turns it on, false off." },
  }, ["id"]),
  delete_reminder: tool("Delete a reminder the person or an agent added. Deleting a preset turns it off and restores its original words.", {
    id: { type: "string", description: "The id from list_reminders." },
  }, ["id"]),
  snooze_reminder: tool("Snooze one enabled reminder for ten minutes, exactly like its notification button. This changes only its next due time, not the repeating interval, daily hours, weekdays or other reminders. Normal delivery hours and Pause all still apply. Call list_reminders to choose its id. A disabled or missing reminder is refused.", { id: { type: "string", minLength: 1, maxLength: 300, description: "The exact id from list_reminders." } }, ["id"]),
  test_reminder: tool("Send a sample notification now without changing the reminder schedule.", { id: { type: "string", description: "The id from list_reminders." } }, ["id"]),
  pause_reminders: tool("Pause every reminder for a while, for example during a meeting; 0 resumes them now.", {
    minutes: { type: "number", description: "How long to pause, in minutes (0 to 10080)." },
  }, ["minutes"]),
};

function toolList() {
  return Object.entries(TOOLS).map(([name, entry]) => ({ name, description: entry.description, inputSchema: entry.inputSchema }));
}

const ok = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const failure = (text) => ({ isError: true, content: [{ type: "text", text }] });

/** The reminder fields of an agent's arguments, in the scheduler's names. */
function reminderInput(args) {
  const { title, body, every_minutes: everyMinutes, from, to, days, enabled } = args;
  return Object.fromEntries(Object.entries({ title, body, everyMinutes, from, to, days, enabled }).filter(([, value]) => value !== undefined));
}

/** Snoozes through the scheduler and refuses inactive ids instead of reporting a successful no-op. */
function snoozeReminder(reminders, id) {
  const result = reminders.snooze(id);
  if (!result) throw new ReminderError("No enabled reminder has that id. Call list_reminders to choose one.");
  return result;
}

/** Runs one reminder tool against `ctx.reminders` (a Reminders). A wrong argument is the agent's to fix, answered as a tool error. */
async function callTool(name, args = {}, { reminders }) {
  if (!TOOLS[name]) return failure(`Unknown tool: ${name}.`);
  try {
    switch (name) {
      case "list_reminders": return ok(reminders.list());
      case "create_reminder": return ok(reminders.create(reminderInput(args), "agent"));
      case "update_reminder": return ok(reminders.update(String(args.id ?? ""), reminderInput(args)));
      case "delete_reminder": return ok(reminders.remove(String(args.id ?? "")));
      case "snooze_reminder": return ok(snoozeReminder(reminders, String(args.id ?? "")));
      case "test_reminder": return ok(await reminders.test(String(args.id ?? "")));
      case "pause_reminders": return ok(reminders.pause(args.minutes));
      default: return failure(`Unknown tool: ${name}.`);
    }
  } catch (error) {
    if (error instanceof ReminderError) return failure(error.message);
    throw error;
  }
}

module.exports = { toolList, callTool, TOOLS, reminderInput, snoozeReminder };
