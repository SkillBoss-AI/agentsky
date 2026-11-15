const MAC_ONLY_CODE = "mac_only_mode";

/**
 * Refuses a cloud session call (start, send, continue in the cloud) while "Only on this Mac" is on.
 * The error carries `code: "mac_only_mode"` and a calm message the composer shows as is.
 *
 * @param {() => boolean} macOnly Reads the setting at call time.
 * @throws {Error & { code: "mac_only_mode" }} when the cloud is off.
 */
function assertCloudSessionAllowed(macOnly) {
  if (!macOnly()) return;
  const err = new Error("Turn the cloud back on to use this. “Only on this Mac” is on in Settings › This Mac, so chats run on this Mac.");
  err.code = MAC_ONLY_CODE;
  throw err;
}

module.exports = { assertCloudSessionAllowed, MAC_ONLY_CODE };
