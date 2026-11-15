"use strict";

/// The plugin registry: the manifests, each plugin's switch read from the
/// app's settings, and the one way to flip a switch — through the module that
/// already owns that setting, so a plugin card and the older control it
/// replaces can never disagree.

const { PLUGINS, WORKSPACE_PLUGINS, PARTS, BUILT_IN, CATALOG, pluginById, CONNECTORS_PAGE, MEETINGS_MANIFEST, WECHAT_MANIFEST, COMPUTER_USE_MANIFEST, BROWSER_MANIFEST, COMPUTER_HISTORY_MANIFEST, APPS_MANIFEST, CRM_MANIFEST } = require("./manifests");
const { resolveStatus, collectStatus, workspaceSwitch, workspaceRules } = require("./status");

/// Reads a dotted setting path (`wechat.enabled`) from the settings object.
function settingAt(settings, path) {
  return String(path).split(".").reduce((value, key) => (value && typeof value === "object" ? value[key] : undefined), settings ?? {});
}

/// Every plugin is on unless its setting was turned off: `undefined` is on,
/// or, for a switch that was once another's (`toggle.fallback`), whatever that
/// one says. A built-in capability has no switch and answers `null`.
function pluginEnabled(manifest, settings) {
  if (!manifest.toggle) return null;
  const own = settingAt(settings, manifest.toggle.setting);
  const value = own === undefined && manifest.toggle.fallback ? settingAt(settings, manifest.toggle.fallback) : own;
  return value !== false;
}

/**
 * Flips one plugin. `owners` maps a plugin id to the function that owns its
 * setting (`applyMeetingNotes`, the WeChat reader's `configure`, the screen
 * driver's allow), each taking `enabled`.
 */
async function setPluginEnabled(id, enabled, owners) {
  const manifest = pluginById(id);
  if (!manifest) throw new Error(`unknown plugin: ${id}`);
  if (!manifest.toggle) throw new Error(`${manifest.name} is built in and has no switch`);
  const owner = owners?.[id];
  if (typeof owner !== "function") throw new Error(`no switch owner for plugin ${id}`);
  await owner(enabled === true);
  return { id, enabled: enabled === true };
}

module.exports = { PLUGINS, WORKSPACE_PLUGINS, PARTS, BUILT_IN, CATALOG, pluginById, CONNECTORS_PAGE, MEETINGS_MANIFEST, WECHAT_MANIFEST, COMPUTER_USE_MANIFEST, BROWSER_MANIFEST, COMPUTER_HISTORY_MANIFEST, APPS_MANIFEST, CRM_MANIFEST, resolveStatus, collectStatus, workspaceSwitch, workspaceRules, pluginEnabled, setPluginEnabled, settingAt };
