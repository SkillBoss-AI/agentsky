"use strict";

// The apps Mac app access covers; none in a build without it, so no app tool is offered.
const { MAC_APPS: APPS } = require("../closed-features");
const TOOLS = {};
const TEXT = { type: "string" };
for (const [app, label] of Object.entries(APPS)) {
  for (const action of ["list", "search", "read"]) {
    const name = `${action}_${app}`;
    TOOLS[name] = {
      app, action,
      description: `${action === "read" ? "Read one item by id" : action === "search" ? "Search titles/names" : "List item summaries"} in ${label} on this Mac${app === "mail" ? " (inbox only)" : app === "reminders" ? " (incomplete reminders)" : ""}. Uses verified account-owner defaults or separate, revocable app consent. Calendar lists/searches require an ISO start and end (at most 31 days). Results default to 20, at most 100.`,
      inputSchema: { type: "object", properties: { id: TEXT, query: TEXT, start: TEXT, end: TEXT, limit: { type: "integer", minimum: 1, maximum: 100 } }, required: action === "read" ? ["id"] : action === "search" ? ["query"] : [], additionalProperties: false },
      change: null,
    };
  }
  if (app === "contacts") continue;
  const name = app === "mail" ? "draft_mail" : `create_${app === "calendar" ? "calendar_event" : app === "reminders" ? "reminder" : "note"}`;
  TOOLS[name] = {
    app, action: "create",
    description: `${app === "mail" ? "Save a draft email; never sends" : `Create one item in ${label}`}. Uses the device's automation authorization; otherwise the person approves the complete content first.`,
    inputSchema: { type: "object", properties: { title: TEXT, body: TEXT, to: TEXT, start: TEXT, end: TEXT, due: TEXT }, required: app === "mail" ? ["title", "body", "to"] : app === "calendar" ? ["title", "start", "end"] : ["title"], additionalProperties: false },
    change: async (args) => {
      validate(name, args);
      return `${app === "mail" ? "Save draft in Mail (never send)" : `Create in ${label}`}\n\n${Object.entries(args).map(([key, value]) => `${key}: ${value}`).join("\n")}`;
    },
  };
}

/** Validates app requests before either the consent window or native process can run. */
function validate(name, args) {
  const entry = TOOLS[name];
  if (!entry || !args || typeof args !== "object" || Array.isArray(args)) throw new Error("Invalid app request.");
  for (const key of Object.keys(args)) {
    if (!Object.hasOwn(entry.inputSchema.properties, key)) throw new Error(`Unknown argument: ${key}.`);
    if (key === "limit") {
      if (!Number.isInteger(args[key]) || args[key] < 1 || args[key] > 100) throw new Error("limit must be 1–100.");
    } else if (typeof args[key] !== "string" || args[key].length > 30_000) throw new Error(`${key} must be text of at most 30000 characters.`);
  }
  for (const key of entry.inputSchema.required) if (!args[key]?.trim()) throw new Error(`${key} is required.`);
  if (entry.app === "calendar" && entry.action !== "read" || args.due) {
    const keys = args.due ? ["due"] : ["start", "end"];
    for (const key of keys) if (!Number.isFinite(Date.parse(args[key])) || !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(args[key])) throw new Error(`${key} must be an ISO timestamp with a timezone.`);
    if (!args.due && (Date.parse(args.end) <= Date.parse(args.start) || Date.parse(args.end) - Date.parse(args.start) > 31 * 86400_000)) throw new Error("Choose a time window of at most 31 days.");
  }
}

/** Runs only the named app operation through the separate app consent owner. */
async function run(name, args, host, appAuthorization, options = {}) {
  validate(name, args);
  const { app, action } = TOOLS[name];
  if (!host.apps) throw new Error("App access is unavailable. Update AgentSky on this Mac.");
  return host.apps.call(app, action, args, appAuthorization, options);
}

module.exports = { TOOLS, run, validate };
