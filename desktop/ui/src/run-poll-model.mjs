/**
 * Whether a chat's runs are read again on a timer: while any run is open, and while the platform last said the
 * Session itself is running or starting. A cloud agent whose events carry no run id has no open run of its own, so
 * without the second half a "running" read mid-turn would never be read again and the chat would say Working… after
 * the turn ended.
 */
export function keepsReadingRuns(open, status) {
  return Boolean(open) || status === "running" || status === "provisioning";
}
