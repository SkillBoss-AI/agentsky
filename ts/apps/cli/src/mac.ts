// sky mac — the person's Macs through the This Mac relay (/v1/desktop/…):
// what each one lends now, and asking one to lend a folder, a browser window,
// its screen or its apps and files (host). The person answers on the Mac; the CLI only asks and waits.
import { api } from "./api.js";

export type ReachKind = "folder" | "browser" | "chrome" | "screen" | "host";
export type MacMount = { id: string; kind: ReachKind; label: string; root?: string; created_at: string };
export type Mac = {
  id: string;
  name: string;
  online: boolean;
  last_seen_at: string | null;
  reach: { kinds: ReachKind[]; screen: "ready" | "off" | "needs_permission" | "unavailable" } | null;
  mounts?: MacMount[];
};
export type ReachRequest = {
  id: string;
  machine_id: string;
  kind: ReachKind;
  reason: string;
  status: "pending" | "asking" | "granted" | "denied" | "unavailable" | "expired";
  mount: MacMount | null;
  error: { code: string; message: string } | null;
  deadline_at: string;
};

export const REACH_KINDS: readonly ReachKind[] = ["folder", "browser", "chrome", "screen", "host"];
const OPEN = new Set(["pending", "asking"]);
const MAX_WAIT_SECONDS = 25;

export async function listMacs(signal?: AbortSignal): Promise<Mac[]> {
  return (await api<{ machines: Mac[] }>("GET", "/desktop/machines", undefined, signal ? { signal } : {})).machines;
}

export async function askMac(machine: string, kind: string, reason: string, workspace?: string | null, signal?: AbortSignal): Promise<{ reach_request: ReachRequest; mcp_url: string }> {
  if (!REACH_KINDS.includes(kind as ReachKind)) throw new Error(`kind must be one of ${REACH_KINDS.join(", ")}`);
  return api("POST", `/desktop/machines/${encodeURIComponent(machine)}/reach-requests${deviceWorkspaceQuery(workspace)}`, { kind, reason }, signal ? { signal } : {});
}

export async function readReachRequest(id: string, waitSeconds = 0): Promise<ReachRequest> {
  const wait = Math.min(Math.max(Math.floor(waitSeconds), 0), MAX_WAIT_SECONDS);
  return (await api<{ reach_request: ReachRequest }>("GET", `/desktop/reach-requests/${encodeURIComponent(id)}${wait ? `?wait=${wait}` : ""}`)).reach_request;
}

/** Waits until the person answered or the ask closed, or `budgetSeconds` passed. */
export async function waitForAnswer(id: string, budgetSeconds: number): Promise<ReachRequest> {
  const until = Date.now() + budgetSeconds * 1000;
  for (;;) {
    const left = Math.ceil((until - Date.now()) / 1000);
    const request = await readReachRequest(id, Math.max(left, 0));
    if (!OPEN.has(request.status) || left <= 0) return request;
  }
}

export async function takeBack(mount: string): Promise<void> {
  await api("DELETE", `/desktop/mounts/${encodeURIComponent(mount)}`);
}

export function renderMac(mac: Mac): string {
  const lends = mac.reach ? mac.reach.kinds.join(", ") || "nothing" : "unknown (update the Mac app)";
  const screen = mac.reach && !mac.reach.kinds.includes("screen") ? `  screen: ${mac.reach.screen}` : "";
  const lines = [`${mac.id}  ${mac.name}  ${mac.online ? "online" : "offline"}  can lend: ${lends}${screen}`];
  for (const mount of mac.mounts ?? []) lines.push(`  ${mount.id}  ${mount.kind.padEnd(7)}  ${mount.root ?? mount.label}`);
  return lines.join("\n");
}

export function renderReachRequest(request: ReachRequest): string {
  if (request.status === "granted" && request.mount) return `${request.id}  granted  ${request.mount.id} (${request.mount.kind}${request.mount.root ? ` ${request.mount.root}` : ""})`;
  return `${request.id}  ${request.status}${request.error ? `  ${request.error.code}: ${request.error.message}` : ""}`;
}

export type DeviceTool = { name: string; description: string; inputSchema: Record<string, unknown> };
export type DeviceToolResult = { content: Array<{ type: string; text?: string }>; isError?: boolean };

function deviceWorkspaceQuery(workspace: string | null | undefined): string {
  if (workspace === undefined) return "";
  if (workspace === null) return "?workspace=";
  if (typeof workspace !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(workspace)) throw new Error("workspace must be a workspace slug; use the explicit personal-workspace option for your default workspace");
  return `?workspace=${encodeURIComponent(workspace)}`;
}

/** Discover operations on an existing host mount; each call still requires the Mac's current authorization. */
export async function listDeviceTools(mount: string, workspace?: string | null): Promise<DeviceTool[]> {
  return (await api<{ tools: DeviceTool[] }>("GET", `/desktop/mounts/${encodeURIComponent(mount)}/tools${deviceWorkspaceQuery(workspace)}`)).tools;
}

/** Invoke one of the concrete host/device operations advertised by this Mac.
 * No raw IPC name, arbitrary SettingsStore patch, credential or MCP URL is used. */
export async function callDeviceTool(mount: string, tool: string, args: Record<string, unknown>, requestId: string, workspace?: string | null, signal?: AbortSignal): Promise<DeviceToolResult> {
  if (!/^[a-z][a-z0-9_]{0,99}$/.test(tool)) throw new Error("tool must be a concrete host/device operation from sky mac tools");
  if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("arguments must be a JSON object");
  if (typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{16,200}$/.test(requestId)) throw new Error("request id must be 16 to 200 letters, digits, underscores or hyphens; reuse it only when retrying the same call");
  return api("POST", `/desktop/mounts/${encodeURIComponent(mount)}/tools/${encodeURIComponent(tool)}${deviceWorkspaceQuery(workspace)}`, { arguments: args, request_id: requestId }, signal ? { signal } : {});
}
