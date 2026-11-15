// What Settings shows for a device plugin (computer use, browser use) that is not running: the plugin is closed
// and bundled by the official build, so an open-source build may not have it. `state` is the app's
// `devicePlugins.state(id)`; null while it is active, or when the app is too old to say.

export function pluginOffer(state) {
  if (!state || state.status === "active") return null;
  if (state.status === "not-installed") return state.installable ? { status: "Not available.", action: "install", button: "Install" } : { status: "Not available.", action: null };
  if (state.status === "disabled") return { status: "Off", action: "enable", button: "Turn on" };
  return { status: "Not available.", action: null };
}
