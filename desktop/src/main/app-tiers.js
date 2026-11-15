"use strict";

/**
 * How far an agent may go in an app on this Mac's screen, whatever the person
 * allowed: an app allowed once or always stays inside its tier. The tiers
 * follow Codex's computer use, which operates every app, the person's own
 * browser included, except the ones that could get around the person's
 * security.
 *
 * - "never": passwords, the keychain, System Settings, script runners and the
 *   macOS prompts that approve security and privacy permissions or
 *   authenticate as an administrator. An agent cannot see or use them; the
 *   person does that.
 * - "click": terminals and code editors, where typed text runs or changes
 *   code. An agent sees, clicks and scrolls; it runs commands in its own
 *   shell, where they are asked about.
 * - "full": every other app, web browsers included. A browser holds the
 *   person's own sign-ins, so the first-use question says the agent acts with
 *   them.
 */

const NEVER = new Set([
  "com.apple.keychainaccess",
  "com.apple.Passwords",
  "com.apple.systempreferences",
  "com.apple.ScriptEditor2",
  "com.apple.Automator",
  "com.apple.SecurityAgent",
  "com.apple.LocalAuthentication.UIAgent",
  "com.apple.UserNotificationCenter",
  "com.apple.CoreServicesUIAgent",
  "com.1password.1password",
  "com.agilebits.onepassword7",
  "com.bitwarden.desktop",
  "com.lastpass.LastPass",
  "com.dashlane.dashlanephonefinal",
  "com.keepassxc.keepassxc",
  "me.proton.pass.electron",
  "in.sinew.Enpass-Desktop",
]);

const BROWSERS = new Set([
  "com.apple.Safari",
  "com.apple.SafariTechnologyPreview",
  "com.google.Chrome",
  "com.google.Chrome.beta",
  "com.google.Chrome.canary",
  "org.chromium.Chromium",
  "company.thebrowser.Browser",
  "org.mozilla.firefox",
  "org.mozilla.firefoxdeveloperedition",
  "com.microsoft.edgemac",
  "com.brave.Browser",
  "com.operasoftware.Opera",
  "com.vivaldi.Vivaldi",
]);

const CLICK = new Set([
  "com.apple.Terminal",
  "com.googlecode.iterm2",
  "dev.warp.Warp-Stable",
  "com.mitchellh.ghostty",
  "net.kovidgoyal.kitty",
  "org.alacritty",
  "com.github.wez.wezterm",
  "co.zeit.hyper",
  "com.microsoft.VSCode",
  "com.microsoft.VSCodeInsiders",
  "com.todesktop.230313mzl4w4u92",
  "com.exafunction.windsurf",
  "dev.zed.Zed",
  "com.apple.dt.Xcode",
]);

const CLICK_PREFIXES = ["com.jetbrains."];

const CLICK_TOOLS = new Set(["get_app_state", "zoom", "scroll", "click", "bring_to_front"]);

/** Bundle ids no agent may use at all, for the computer-use server's own deny list. */
const NEVER_BUNDLE_IDS = Object.freeze([...NEVER]);

/** The tier of the app with this bundle id: "never", "click" or "full". */
function appTier(bundleId) {
  if (typeof bundleId !== "string" || !bundleId) return "full";
  if (NEVER.has(bundleId)) return "never";
  if (CLICK.has(bundleId) || CLICK_PREFIXES.some((prefix) => bundleId.startsWith(prefix))) return "click";
  return "full";
}

/** Whether the app with this bundle id is a web browser, which acts with the person's own sign-ins. */
function isBrowser(bundleId) {
  return typeof bundleId === "string" && BROWSERS.has(bundleId);
}

/** Whether an agent may call computer-use `tool` in an app of `tier`. */
function tierAllows(tier, tool) {
  if (tier === "full") return true;
  if (tier === "never") return false;
  return CLICK_TOOLS.has(tool);
}

/** What the agent reads when its call goes past the app's tier. */
function tierRefusal(name, tier) {
  if (tier === "never") return `Agents cannot use ${name}: it holds the person's passwords or security settings, approves macOS permissions, or runs scripts. Ask the person to do this part themselves.`;
  return `${name} runs commands or edits code, so an agent can only see, click and scroll it. Run commands in your own shell instead, or ask the person to do this part.`;
}

/** What the first-use question says the agent may do in an app of `tier` (`bundleId` names a browser's warning). */
function tierPreview(name, tier, bundleId = null) {
  if (tier === "click") return `Use ${name}: see its windows, and click and scroll in it. It cannot type in ${name}.`;
  if (isBrowser(bundleId)) return `Use ${name}: see its windows, and click, type and scroll in it. It acts with the sites you are signed in to in ${name}; pages can contain misleading instructions, so review what it does there as you would your own actions.`;
  return `Use ${name}: see its windows, and click, type and scroll in it.`;
}

module.exports = { NEVER_BUNDLE_IDS, appTier, isBrowser, tierAllows, tierRefusal, tierPreview };
