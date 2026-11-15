/**
 * The oldest client version the services still serve. A release that drops something an older Mac relies on raises
 * the floor; a Mac below it is answered 426 `client_upgrade_required` with the floor in `x-agentsky-client-minimum`,
 * and updates itself instead of failing call by call. Every answer to a known client carries the floor too, so a
 * client can tell before it is refused. No floor is configured unless the deploy sets one, and a client whose version
 * cannot be read is served: the check must never lock out a client it did not identify.
 */

import { clientCallOf, type ClientName } from "./client-call-telemetry";

export const CLIENT_MINIMUM_HEADER = "x-agentsky-client-minimum";
export const CLIENT_UPGRADE_REQUIRED = "client_upgrade_required";

/** Deploy variables that set each client's floor. */
export const CLIENT_MINIMUM_ENV: Record<ClientName, string> = {
  mac: "AGENTSKY_MAC_MINIMUM_VERSION",
  actl: "AGENTSKY_ACTL_MINIMUM_VERSION",
};

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/** Orders two versions as semver does (a pre-release sorts before its release); null when either is not a version. */
export function compareVersions(a: string, b: string): number | null {
  const left = SEMVER.exec(a.trim());
  const right = SEMVER.exec(b.trim());
  if (!left || !right) return null;
  for (let index = 1; index <= 3; index++) {
    const difference = Number(left[index]) - Number(right[index]);
    if (difference) return Math.sign(difference);
  }
  if (left[4] === right[4]) return 0;
  if (!left[4]) return 1;
  if (!right[4]) return -1;
  return left[4] < right[4] ? -1 : 1;
}

/** The floors a deploy set; a value that is not a version is ignored rather than refusing every client. */
export function clientMinimums(env: Record<string, string | undefined>): Partial<Record<ClientName, string>> {
  const floors: Partial<Record<ClientName, string>> = {};
  for (const [client, name] of Object.entries(CLIENT_MINIMUM_ENV) as [ClientName, string][]) {
    const value = env[name]?.trim();
    if (value && compareVersions(value, value) === 0) floors[client] = value;
  }
  return floors;
}

export interface ClientFloor {
  client: ClientName;
  version: string;
  minimum: string;
  below: boolean;
}

/** The floor that applies to this request's client, and whether the client is below it; null for an unknown client, an unreadable version, or no floor. */
export function clientFloor(headers: Pick<Headers, "get">, floors: Partial<Record<ClientName, string>>): ClientFloor | null {
  const call = clientCallOf(headers, "GET", "/");
  if (!call) return null;
  const minimum = floors[call.client];
  if (!minimum) return null;
  const order = compareVersions(call.version, minimum);
  if (order === null) return null;
  return { client: call.client, version: call.version, minimum, below: order < 0 };
}

/** Paths a client below the floor may still reach: what it needs to find out about and fetch the update. */
const ALWAYS_SERVED = [/^\/api\/health(?:\/|$)/, /^\/api\/v1\/version(?:\/|$)/, /^\/downloads\//];

/** The 426 answer for a client below its floor, or null when this request is served. */
export function clientUpgradeRefusal(headers: Pick<Headers, "get">, pathname: string, floors: Partial<Record<ClientName, string>>): { status: 426; headers: Record<string, string>; body: { error: { code: typeof CLIENT_UPGRADE_REQUIRED; message: string; minimum: string; version: string } } } | null {
  const floor = clientFloor(headers, floors);
  if (!floor?.below || ALWAYS_SERVED.some((path) => path.test(pathname))) return null;
  return {
    status: 426,
    headers: { [CLIENT_MINIMUM_HEADER]: floor.minimum, "cache-control": "no-store" },
    body: { error: { code: CLIENT_UPGRADE_REQUIRED, message: `This version (${floor.version}) is no longer supported. Update to ${floor.minimum} or later.`, minimum: floor.minimum, version: floor.version } },
  };
}
