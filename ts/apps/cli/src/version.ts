// Keep in sync with package.json.
export const CLI_VERSION = "3.41.0";

/** Sent on every request so CLI traffic is attributable (and versionable) in
 *  Cloud Run request logs — the extent of CLI usage logging; no telemetry. */
export const USER_AGENT = `sky-cli/${CLI_VERSION} (${process.platform}; node/${process.versions.node})`;
