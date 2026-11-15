"use strict";

// The Mac plugins' host tools (Meetings, WeChat, CRM, Mac apps) for a local Claude Code or Codex turn on this Mac, answered here
// instead of through the This Mac relay. `sky mac plugin-mcp <plugin>`, the server those plugins install, calls this
// when the turn gives it AGENTSKY_MAC_PLUGINS_URL. Each call is the same host-tools call a relay owner call makes
// without a Settings permit: the plugin switch, the plugin's own checks and every change's question on this Mac apply;
// `confirm` asks under the chat's permission mode.

const hostTools = require("./host-tools");

const PLUGINS = Object.freeze(["meetings", "wechat", "crm", "apps"]);
const NAMES = new Set(Object.entries(hostTools.TOOLS).filter(([, entry]) => PLUGINS.includes(entry.plugin)).map(([name]) => name));
const ENDED = "This chat's turn on this Mac has ended. Send the chat a new message to call this again.";

function failure(message) {
  return { isError: true, content: [{ type: "text", text: message }] };
}

/** The plugin tools that are on, with the host's own definitions. */
async function toolList({ host, isActive = () => true } = {}) {
  if (!host || !isActive()) return [];
  return (await hostTools.toolList({ host })).filter((entry) => NAMES.has(entry.name));
}

/** Runs one plugin tool through host-tools; anything that is not a plugin tool is refused. */
async function callTool(name, args, { host, confirm, isActive = () => true } = {}) {
  if (!NAMES.has(name)) return failure(`${name} is not a Meetings, WeChat, CRM or Mac apps tool.`);
  if (!host || !isActive()) return failure(ENDED);
  return hostTools.callTool(name, args, { host, confirm, isActive });
}

module.exports = { PLUGINS, NAMES, toolList, callTool };
