"use strict";

/// What each plugin has and lacks, requirement by requirement, from its
/// manifest and what the Mac, the platform, the gateway and the plugin itself
/// answer. Pure in `resolveStatus`, so a test states every state; `collect`
/// only gathers the answers, once for every plugin.
///
/// Every answer that cannot be read is `unknown`, never `connected`: a settings
/// page that shows a green check for a connector the platform did not confirm
/// is worse than one that says it does not know.

const { PLUGINS, REQUIREMENT_GROUPS } = require("./manifests");

const DEAD = new Set(["disconnected", "revoked", "deleted", "expired", "error"]);

function liveConnection(connections, app) {
  if (!Array.isArray(connections)) return undefined;
  return connections.find((row) => row?.app === app && row?.id && row.healthy !== false && row.dead !== true && !DEAD.has(String(row.status ?? "").toLowerCase())) ?? null;
}

function permissionState(permissions, name) {
  const value = permissions?.[name];
  if (value === "granted" || value === true) return "connected";
  if (value === "denied" || value === "restricted" || value === "not-determined" || value === false) return "missing";
  return "unknown";
}

/// Whether the workspace rule that turns a plugin off is in force. Plugins
/// without a workspace switch answer `{ enabled: null }`.
function workspaceSwitch(rules, toggle) {
  if (!toggle) return { enabled: null, rule: null };
  if (!Array.isArray(rules)) return { enabled: null, rule: null };
  const wanted = Array.isArray(toggle) ? toggle : [toggle];
  const off = rules.find((rule) => rule && rule.enabled !== false && isSwitchRule(rule, wanted));
  return { enabled: !off, rule: off ?? null };
}

function isSwitchRule(rule, wanted) {
  return wanted.some((entry) => rule.point === entry.point && rule.action === entry.action
    && Object.entries(entry.match).every(([key, value]) => rule.match?.[key] === value));
}

/**
 * The workspace's whole rule list with a plugin's workspace switch set: its
 * block rules removed to turn it on, appended to turn it off. Every other rule
 * is kept as the platform described it, `id` included, because the platform
 * replaces the list with exactly what it is sent.
 */
function workspaceRules(rules, toggle, enabled) {
  const wanted = Array.isArray(toggle) ? toggle : [toggle];
  const kept = rules.filter((rule) => !isSwitchRule(rule, wanted))
    .map(({ id, point, action, match, webhook_id, enabled: on }) => ({ id, point, action, match, webhook_id: webhook_id ?? null, enabled: on !== false }));
  return enabled ? kept : [...kept, ...wanted.map(({ point, action, match }) => ({ point, action, match, webhook_id: null, enabled: true }))];
}

/**
 * One plugin's state. `answers` holds what was read, each `undefined` when it
 * could not be: `permissions` (name → granted|denied|not-determined|unknown, or
 * a boolean), `connections` (the person's own, `{id, app, label, status}`),
 * `workspaceConnectors` (`{id, kind, name}`), `rules` (the workspace's hook
 * rules), `gateway` (endpoint id → `{pricing_available}` or null), `checks`
 * (probe name → `true | false | {ok, note}`).
 */
function resolveStatus({ manifest, enabled, answers = {} }) {
  const workspace = workspaceSwitch(answers.rules, manifest.toggle?.workspace);
  const requirements = manifest.requires.map((requirement) => {
    const apps = requirement.apps ?? (requirement.kind === "connector" ? [requirement.app] : requirement.any?.filter((option) => option.kind === "connector").map((option) => option.app) ?? []);
    const row = { id: requirement.id, kind: requirement.kind, label: requirement.label, detail: requirement.detail, required: requirement.required === true, connect: requirement.connect ?? null, apps };
    switch (requirement.kind) {
      case "local": {
        if (!requirement.permission) return { ...row, state: "connected", note: "built in" };
        const state = permissionState(answers.permissions, requirement.permission);
        return { ...row, permission: requirement.permission, state, note: state === "missing" ? "macOS has not allowed it yet" : null };
      }
      case "connector": {
        const found = liveConnection(answers.connections, requirement.app);
        if (found === undefined) return { ...row, state: "unknown", note: "the platform could not be reached" };
        return found ? { ...row, state: "connected", note: found.label ?? null } : { ...row, state: "missing", note: "not connected on agentsky.dev" };
      }
      case "capability": {
        let unknown = false;
        for (const option of requirement.any ?? []) {
          if (option.kind === "gateway") {
            const endpoint = answers.gateway?.[option.endpoint];
            if (endpoint === undefined) { unknown = true; continue; }
            if (endpoint && endpoint.pricing_available === true) return { ...row, state: "connected", note: option.note ?? "platform capability" };
          } else if (option.kind === "connector") {
            const found = liveConnection(answers.connections, option.app);
            if (found === undefined) { unknown = true; continue; }
            if (found) return { ...row, state: "connected", note: [option.note, found.label].filter(Boolean).join(" · ") || `own ${option.app} connection` };
          }
        }
        return unknown ? { ...row, state: "unknown", note: "it could not be checked" } : { ...row, state: "missing", note: requirement.missingNote ?? "nothing that provides it is available" };
      }
      case "workspace-connector": {
        const list = answers.workspaceConnectors;
        if (!Array.isArray(list)) return { ...row, state: "unknown", note: "the workspace's connectors could not be read" };
        const found = list.find((connector) => connector?.kind === requirement.connector);
        return found ? { ...row, state: "connected", note: found.name ?? found.kind } : { ...row, state: "missing", note: `the workspace has not installed a ${requirement.connector} connector` };
      }
      case "platform":
        return { ...row, state: "included", note: null };
      case "check": {
        const value = answers.checks?.[requirement.probe];
        if (value === undefined || value === null) return { ...row, state: "unknown", note: "not reported" };
        const ok = typeof value === "object" ? value.ok === true : value === true;
        const note = typeof value === "object" && typeof value.note === "string" ? value.note : null;
        return { ...row, state: ok ? "connected" : "missing", note };
      }
      default:
        return { ...row, state: "unknown", note: null };
    }
  });
  const builtIn = !manifest.toggle;
  const on = builtIn || enabled === true;
  const missingRequired = requirements.filter((row) => row.required && row.state !== "connected" && row.state !== "included");
  return {
    id: manifest.id,
    version: manifest.version,
    name: manifest.name,
    blurb: manifest.blurb ?? null,
    summary: manifest.summary,
    tagline: manifest.tagline ?? null,
    faq: manifest.faq ?? [],
    groups: REQUIREMENT_GROUPS,
    icon: manifest.icon ?? null,
    category: manifest.category ?? null,
    builtIn,
    opens: manifest.opens ?? null,
    enabled: builtIn ? null : enabled === true,
    workspace,
    // Everything the plugin needs to do all of its job; the optional pieces
    // only widen it. Off at the workspace counts as not ready for everyone.
    ready: on && workspace.enabled !== false && missingRequired.length === 0,
    requirements,
    missing: requirements.filter((row) => row.state === "missing").map((row) => row.id),
  };
}

/**
 * Whether a plugin is shown at all: one a workspace installs for itself
 * (`listedWith: { connector }`) only where that workspace connector is
 * installed, never on an answer that could not be read.
 */
function listed(manifest, answers) {
  const kind = manifest.listedWith?.connector;
  if (!kind) return true;
  return Array.isArray(answers.workspaceConnectors) && answers.workspaceConnectors.some((connector) => connector?.kind === kind);
}

/**
 * Reads what every plugin needs, once, and resolves them all. Each probe is
 * independent and best effort: one that fails leaves its answer `undefined`,
 * rendered as unknown. `enabled(manifest)` says whether the plugin's switch is
 * on; `probes()` returns the plugins' own checks (`{ "wechat.accounts": … }`).
 */
async function collectStatus({ plugins = PLUGINS, enabled, api, permissions, gateway, workspace, workspaceFor, configured = () => false, probes }) {
  const settle = async (work) => { try { return await work(); } catch { return undefined; } };
  const selectedWorkspace = workspace?.() || "";
  const endpoints = [...new Set(plugins.flatMap((plugin) => plugin.requires.flatMap((requirement) => (requirement.any ?? []).filter((option) => option.kind === "gateway").map((option) => option.endpoint))))];
  const [perms, connections, workspaceConnectors, rules, recorder, checks] = await Promise.all([
    settle(() => permissions?.()),
    settle(async () => { const body = await api.request("GET", "/plugins?view=yours&source=app&include=connections"); return Array.isArray(body?.connections) ? body.connections : []; }),
    settle(async () => (selectedWorkspace ? (await api.request("GET", "/plugins?view=yours&source=app&include=services", undefined, { workspace: selectedWorkspace }))?.services ?? [] : [])),
    settle(async () => (selectedWorkspace ? (await api.request("GET", "/hook_rules", undefined, { workspace: selectedWorkspace }))?.hook_rules ?? [] : [])),
    settle(async () => {
      const out = {};
      for (const endpoint of endpoints) out[endpoint] = gateway ? await settle(() => gateway(endpoint)) : undefined;
      return out;
    }),
    settle(() => probes?.()),
  ]);
  const answers = { permissions: perms, connections, workspaceConnectors, rules, gateway: recorder, checks };
  const scoped = new Map([[selectedWorkspace, Promise.resolve(answers)]]);
  const statuses = await Promise.all(plugins.map(async (manifest) => {
    const target = workspaceFor?.(manifest) ?? selectedWorkspace;
    if (!scoped.has(target)) scoped.set(target, Promise.all([
      settle(async () => target ? (await api.request("GET", "/plugins?view=yours&source=app&include=services", undefined, { workspace: target }))?.services ?? [] : []),
      settle(async () => target ? (await api.request("GET", "/hook_rules", undefined, { workspace: target }))?.hook_rules ?? [] : []),
    ]).then(([connectors, targetRules]) => ({ ...answers, workspaceConnectors: connectors, rules: targetRules })));
    const scopedAnswers = await scoped.get(target);
    return (listed(manifest, scopedAnswers) || configured(manifest)) ? resolveStatus({ manifest, enabled: enabled(manifest), answers: scopedAnswers }) : null;
  }));
  return statuses.filter(Boolean);
}

module.exports = { resolveStatus, collectStatus, workspaceSwitch, workspaceRules, listed };
