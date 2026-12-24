"use strict";

// Writes the web's copy of the Mac app's plugin manifests, so agentsky.dev's
// Plugins page lists the same plugins, requirements, groups and words as the Mac's.
// The web app is built from ts/ alone, so it reads a snapshot, not this tree.
//
// Source:  desktop/src/main/plugins/manifests.js
// Output:  ts/apps/agent-use/src/lib/plugins/mac-plugins.json, and the platform's
//          compact copy ts/apps/asteroids/src/lib/plugins/mac-plugins.json (what
//          GET /v1/plugins lists as mac:<id>), and the same plugins packaged for
//          local agents: ts/apps/cli/agent-plugins (one marketplace for Claude Code,
//          Codex and Grok, a patch layer for DeepSeek Harness) with the tool list
//          `sky mac plugin-mcp` serves, ts/apps/cli/src/mac-plugin-tools.json
//
//   node scripts/sync-plugin-manifests.js          write the file
//   node scripts/sync-plugin-manifests.js --check  exit 1 if it is out of date

const fs = require("node:fs");
const path = require("node:path");

const OUTPUT = path.join(__dirname, "..", "..", "ts", "apps", "agent-use", "src", "lib", "plugins", "mac-plugins.json");
const PLATFORM_OUTPUT = path.join(__dirname, "..", "..", "ts", "apps", "asteroids", "src", "lib", "plugins", "mac-plugins.json");

function webSourceAvailable() {
  return fs.existsSync(path.join(__dirname, "..", "..", "ts", "apps", "agent-use", "package.json"));
}

function render() {
  const { PLUGINS, BUILT_IN, CONNECTORS_PAGE, REQUIREMENT_GROUPS } = require("../src/main/plugins/manifests");
  return `${JSON.stringify({ connectorsPage: CONNECTORS_PAGE, groups: REQUIREMENT_GROUPS, plugins: PLUGINS, builtIn: BUILT_IN }, null, 2)}\n`;
}

function current() {
  return fs.existsSync(OUTPUT) ? fs.readFileSync(OUTPUT, "utf8") : null;
}

function platformSourceAvailable() {
  return fs.existsSync(path.join(__dirname, "..", "..", "ts", "apps", "asteroids", "package.json"));
}

/// The platform's copy lists the workspace's own plugins too (`listedWith` says which workspace connector lists one),
/// the Mac halves of platform plugins (`partOf`, shown as the part named `part`), and the platform tools that are a
/// plugin's cloud half (`cloudTools`).
function renderPlatform() {
  const { PLUGINS, WORKSPACE_PLUGINS, PARTS } = require("../src/main/plugins/manifests");
  const plugins = [...PLUGINS, ...WORKSPACE_PLUGINS, ...PARTS].map(({ id, name, version, blurb, tagline, category, connectors, requires, skills, routines, listedWith, cloudTools, part, partOf }) => ({
    id, name, version, blurb, tagline, category, connectors,
    permissions: (requires ?? []).filter((requirement) => requirement.kind === "local" && requirement.permission)
      .map(({ id: requirement, label, permission, required }) => ({ id: requirement, label, permission, required })),
    ...(skills?.length ? { skills } : {}),
    ...(routines?.length ? { routines } : {}),
    ...(listedWith ? { listedWith } : {}),
    ...(partOf ? { part, partOf } : {}),
    ...(cloudTools?.length ? { cloudTools } : {}),
  }));
  return `${JSON.stringify({ plugins }, null, 2)}\n`;
}

const CLI = path.join(__dirname, "..", "..", "ts", "apps", "cli");
const AGENT_PLUGINS = path.join(CLI, "agent-plugins");
const PLUGIN_TOOLS = path.join(CLI, "src", "mac-plugin-tools.json");

function cliSourceAvailable() {
  return fs.existsSync(path.join(CLI, "package.json"));
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/// The tools each plugin's `sky mac plugin-mcp` lists: the Mac's own definitions, by plugin.
function renderPluginTools() {
  const { AGENT_GUIDES, pluginById } = require("../src/main/plugins/manifests");
  const host = require("../src/main/local-tools/host-tools").TOOLS;
  const screen = require("../src/main/local-tools/screen-tools").TOOLS;
  const plugins = {};
  for (const [id, guide] of Object.entries(AGENT_GUIDES)) {
    const tools = guide.reach === "screen" ? Object.entries(screen) : Object.entries(host).filter(([, entry]) => entry.plugin === id);
    // A host tool says whether it only reads, so `sky mac plugin-mcp` can bound a read's wait more tightly than a change's.
    const annotations = (entry) => (guide.reach === "screen" ? {} : { annotations: { readOnlyHint: !entry.change } });
    plugins[id] = { name: pluginById(id).name, reach: guide.reach, tools: tools.map(([name, entry]) => ({ name, description: entry.description, inputSchema: entry.inputSchema, ...annotations(entry) })) };
  }
  return json(plugins);
}

function skillMarkdown(manifest, guide) {
  return [
    "---",
    `name: agentsky-${manifest.id}`,
    `description: ${JSON.stringify(manifest.tagline)}`,
    "---",
    "",
    `# ${manifest.name} (AgentSky)`,
    "",
    manifest.summary,
    "",
    "## Use it",
    "",
    ...guide.steps.map((step) => `- ${step}`),
    "",
    "## When a call fails",
    "",
    "- \"sky is not signed in\": the person runs `sky auth login` once in a terminal.",
    "- \"The … relay did not get an answer from your Mac …\" or \"… timed out waiting for your Mac\": the app on that Mac is closed, asleep or stuck; ask the person to open (or quit and reopen) it, then call again. Do not retry in a loop.",
    "- \"No Mac is online\": AgentSky must be open on this Mac, signed in to the same account.",
    "- \"The Mac did not lend …: Authorize this reach …\": the person allows local agents once in AgentSky › Settings › This Mac; say so and stop.",
    "- \"The Mac did not lend … (…)\": AgentSky asked on the Mac and nobody approved yet; ask the person to answer there, then call again.",
    "- \"… plugin, which is off on this Mac\": the person turns the plugin on in AgentSky › Plugins.",
    "",
  ].join("\n");
}

/// Every file of ts/apps/cli/agent-plugins, by path relative to it.
function renderAgentPlugins() {
  const { PLUGINS, WORKSPACE_PLUGINS, AGENT_GUIDES, claudePluginJson, codexPluginJson } = require("../src/main/plugins/manifests");
  const plugins = [...PLUGINS, ...WORKSPACE_PLUGINS].filter((manifest) => AGENT_GUIDES[manifest.id]);
  const command = (id) => ({ command: "sh", args: ["-c", `command -v sky >/dev/null 2>&1 && exec sky mac plugin-mcp ${id} || exec npx -y @xiaoyinqu/sky mac plugin-mcp ${id}`] });
  const files = {};
  const description = "AgentSky Mac plugins for local agents: Meetings, WeChat, CRM, Computer use and Mac apps, served by your AgentSky Mac app.";
  files[".claude-plugin/marketplace.json"] = json({
    name: "agentsky",
    owner: { name: "AgentSky" },
    metadata: { description },
    plugins: plugins.map((manifest) => ({ name: manifest.id, source: `./plugins/${manifest.id}`, description: manifest.tagline, version: manifest.version, category: manifest.category })),
  });
  // Grok reads its own index first (it would otherwise name the marketplace after the folder) and shows each plugin's
  // skills in its Marketplace tab from plugin-index.json; the plugins themselves are the Claude Code ones.
  files[".grok-plugin/marketplace.json"] = json({
    name: "agentsky",
    description,
    owner: { name: "AgentSky" },
    plugins: plugins.map((manifest) => ({ name: manifest.id, description: manifest.tagline, version: manifest.version, category: manifest.category, source: { type: "local", path: `./plugins/${manifest.id}` } })),
  });
  files[".grok-plugin/plugin-index.json"] = json({
    version: 1,
    plugins: Object.fromEntries(plugins.map((manifest) => [manifest.id, { components: { skills: [
      { name: `agentsky-${manifest.id}`, description: manifest.tagline },
      ...AGENT_GUIDES[manifest.id].skills.map((skill) => ({ name: skill })),
    ] } }])),
  });
  files[".agents/plugins/marketplace.json"] = json({
    name: "agentsky",
    interface: { displayName: "AgentSky" },
    plugins: plugins.map((manifest) => ({ name: manifest.id, source: { source: "local", path: `./plugins/${manifest.id}` }, policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" }, category: manifest.category })),
  });
  files["dsh/agentsky.patch.yml"] = [
    "# AgentSky Mac plugins for DeepSeek Harness: one MCP client per plugin.",
    "# Generated by desktop/scripts/sync-plugin-manifests.js. Boot with",
    "#   dsh <profile> --patch <this file>",
    "# and copy ../plugins/*/skills/* into ~/.dsh/skills for their skills.",
    "- insert:",
    ...plugins.flatMap((manifest) => {
      const { args } = command(manifest.id);
      return [
        `    - id: agentsky-${manifest.id}`,
        "      name: '@deepseek-ai/dsh-mcp-client'",
        "      config:",
        `        serverName: agentsky-${manifest.id}`,
        "        transport: stdio",
        "        command: sh",
        `        args: [${args.map((arg) => `'${arg}'`).join(", ")}]`,
        "        toolCallTimeoutMs: 600000",
      ];
    }),
    "",
  ].join("\n");
  for (const manifest of plugins) {
    const guide = AGENT_GUIDES[manifest.id];
    const root = `plugins/${manifest.id}`;
    files[`${root}/.claude-plugin/plugin.json`] = json(claudePluginJson(manifest));
    files[`${root}/.codex-plugin/plugin.json`] = json(codexPluginJson(manifest));
    files[`${root}/.mcp.json`] = json({ mcpServers: { [`agentsky-${manifest.id}`]: command(manifest.id) } });
    files[`${root}/skills/agentsky-${manifest.id}/SKILL.md`] = skillMarkdown(manifest, guide);
    for (const skill of guide.skills) files[`${root}/skills/${skill}/SKILL.md`] = fs.readFileSync(path.join(__dirname, "..", "skills", skill, "SKILL.md"), "utf8");
  }
  return files;
}

/// [file, next, now] for each generated file under the CLI, plus every stale file left in agent-plugins.
function agentPluginOutputs() {
  const files = renderAgentPlugins();
  const outputs = Object.entries(files).map(([relative, next]) => {
    const file = path.join(AGENT_PLUGINS, relative);
    return [file, next, fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null];
  });
  const listed = new Set(Object.keys(files));
  const walk = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]) : [];
  for (const file of walk(AGENT_PLUGINS)) if (!listed.has(path.relative(AGENT_PLUGINS, file).split(path.sep).join("/"))) outputs.push([file, null, fs.readFileSync(file, "utf8")]);
  outputs.push([PLUGIN_TOOLS, renderPluginTools(), fs.existsSync(PLUGIN_TOOLS) ? fs.readFileSync(PLUGIN_TOOLS, "utf8") : null]);
  return outputs;
}

function currentPlatform() {
  return fs.existsSync(PLATFORM_OUTPUT) ? fs.readFileSync(PLATFORM_OUTPUT, "utf8") : null;
}

if (require.main === module) {
  if (!webSourceAvailable()) {
    console.log("Web source is not beside this desktop export; keeping the existing plugin snapshot.");
    process.exit(0);
  }
  const outputs = [[OUTPUT, render(), current()]];
  if (platformSourceAvailable()) outputs.push([PLATFORM_OUTPUT, renderPlatform(), currentPlatform()]);
  if (cliSourceAvailable()) outputs.push(...agentPluginOutputs());
  for (const [file, next, now] of outputs) {
    if (process.argv.includes("--check")) {
      if (now !== next) {
        console.error(`${path.relative(process.cwd(), file)} is out of date; run node scripts/sync-plugin-manifests.js`);
        process.exitCode = 1;
      }
    } else if (next === null) {
      fs.rmSync(file);
    } else if (now !== next) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, next);
    }
  }
}

module.exports = { render, current, OUTPUT, webSourceAvailable, renderPlatform, currentPlatform, PLATFORM_OUTPUT, platformSourceAvailable, renderAgentPlugins, renderPluginTools, agentPluginOutputs, cliSourceAvailable };
