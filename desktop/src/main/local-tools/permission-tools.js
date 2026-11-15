"use strict";

// Claude Code ends an MCP call over HTTP after 60 s, so a wait has to answer well before that to reach the agent.
const MAX_WAIT_SECONDS = 50;

const BRAND = require("../../../brand");

const { PERMISSION_NAMES } = require("../mac-permissions");

const which = { type: "string", enum: PERMISSION_NAMES, description: "The permission: accessibility (computer use), screen (screenshots of app windows), microphone, camera, full_disk (reading app data such as WeChat or Mail), automation (scripting other apps), input_monitoring, notifications." };

const TOOLS = {
  mac_permissions: {
    description: `List the macOS permissions ${BRAND.productName} can need on the person's Mac, what each is for, and whether each is granted, missing, or unknown (macOS does not report automation, input monitoring or notifications). Call it when a computer-use, screen, microphone or app-data step fails or before one that needs a permission.`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  request_mac_permission: {
    description: `Get one missing macOS permission turned on, for the person: shows macOS's own prompt where there is one, opens System Settings at the exact switch, and puts an animated step-by-step guide beside it. Then waits up to wait_seconds for the person to turn it on. Say in the chat what it is for before calling. Answers status (granted or still missing), restart (true when ${BRAND.productName} must be reopened for it to apply: tell the person) and the steps shown, to repeat in the chat if it is still missing. Only the person can flip the switch; never try to do it through computer use.`,
    inputSchema: {
      type: "object",
      properties: {
        which,
        reason: { type: "string", description: "One short sentence, in the person's language, on what you will do with it (\"so I can read your WeChat chats\"). Shown at the top of the guide." },
        wait_seconds: { type: "number", description: `How long to wait for the person to turn it on, 0 to ${MAX_WAIT_SECONDS}. Default ${MAX_WAIT_SECONDS}. Still missing after that? Tell them in the chat, then call again.` },
      },
      required: ["which"],
      additionalProperties: false,
    },
  },
};

function toolList() {
  return Object.entries(TOOLS).map(([name, entry]) => ({ name, description: entry.description, inputSchema: entry.inputSchema }));
}

const ok = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const failure = (text) => ({ isError: true, content: [{ type: "text", text }] });

/** Runs one permission tool against `ctx.permissions` (from `createPermissionRequester`). */
async function callTool(name, args = {}, { permissions }) {
  if (!permissions) return failure("Permissions cannot be checked on this Mac right now.");
  try {
    if (name === "mac_permissions") return ok(permissions.list());
    if (name === "request_mac_permission") {
      const waitSeconds = Number.isFinite(args.wait_seconds) ? args.wait_seconds : MAX_WAIT_SECONDS;
      return ok(await permissions.request(String(args.which ?? ""), { waitMs: Math.max(0, Math.min(waitSeconds, MAX_WAIT_SECONDS)) * 1000, reason: typeof args.reason === "string" ? args.reason : "" }));
    }
    return failure(`Unknown tool: ${name}.`);
  } catch (error) {
    return failure(String(error?.message ?? error));
  }
}

module.exports = { toolList, callTool, TOOLS };
