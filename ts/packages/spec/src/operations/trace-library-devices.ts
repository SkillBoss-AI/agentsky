// Which workspace's trace library one of a person's Macs fills. The Mac app reads it before every upload run and
// uploads nothing without a workspace here; the person sets it on the Mac, on the web, with `sky` or through an agent.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Args = Record<string, any>;
const machine = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/).describe("One of the person's Macs: its machine id from list_machines");
const seg = (value: unknown) => encodeURIComponent(String(value));
const ANSWER = {
  description: "OK",
  content: { "application/json": { schema: {
    type: "object",
    required: ["machine_id", "workspace", "enabled_at"],
    properties: {
      machine_id: { type: "string" },
      workspace: { type: ["object", "null"], description: "The one workspace this Mac's sessions go to; null when it uploads nothing", properties: { slug: { type: "string" }, name: { type: "string" } } },
      enabled_at: { type: ["string", "null"], format: "date-time" },
    },
  } } },
};
const NOTE = "A person's key only; workspace keys get 403 person_only, and a Mac that is not the caller's 404 machine_not_found. The Mac app runs the same consented uploader as `sky trace sync`, redacting every session on the Mac before it leaves.";

const read = operation({
  id: "trace_library.device.read",
  host: "asteroids",
  http: { method: "GET", path: "/trace-library/devices/{machine}" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    mcp: { name: "read_mac_trace_library", title: "Read which trace library a Mac fills", input: { machine }, noWorkspace: true, request: (a: Args) => ({ method: "GET", path: `/trace-library/devices/${seg(a.machine)}` }) },
    sky: "trace mac",
    openapi: {
      summary: "Read which trace library a Mac fills [read]",
      description: "Across all the caller's workspaces: the one workspace whose trace library this Mac adds its local agent sessions to, or null. " + NOTE,
      tags: ["trace-library"],
      params: { machine: "One of your Macs' machine id (GET /desktop/machines)" },
      responses: { "200": ANSWER },
    },
  },
  agent: true,
  teach: "Which workspace's trace library one of the person's Macs adds its Claude Code, Codex and other local agent sessions to, or null when it uploads nothing (GET /trace-library/devices/{machine}).",
  clients: ["web", "mac"],
});

const set = operation({
  id: "trace_library.device.set",
  tier: "device",
  host: "asteroids",
  http: { method: "PUT", path: "/trace-library/devices/{machine}" },
  scope: "write",
  effect: "change",
  input: z.object({ enabled: z.boolean() }).strict(),
  surfaces: {
    mcp: { name: "set_mac_trace_library", title: "Turn a Mac's trace library uploads on or off", input: { machine, enabled: z.boolean().describe("true sends this Mac's sessions to the workspace, moving them from any other; false stops them if they go here") } },
    sky: "trace mac",
    openapi: {
      summary: "Turn a Mac's trace library uploads on or off for this workspace [write]",
      description: "enabled true makes the request's workspace the one this Mac's local agent sessions go to, moving them from any other workspace; enabled false stops them if they go here and leaves another workspace's choice alone. 403 when the workspace has task collection turned off. " + NOTE,
      tags: ["trace-library"],
      params: { machine: "One of your Macs' machine id (GET /desktop/machines)" },
      responses: { "200": ANSWER },
    },
  },
  agent: true,
  teach: "Turn on or off whether one of the person's Macs adds every Claude Code, Codex and other local agent session on it, redacted on the Mac first, to this workspace's trace library, which every member can search (PUT /trace-library/devices/{machine}). It shares private transcripts, so only do it when the person asks. One workspace per Mac: turning it on here moves the Mac's uploads from any other.",
  clients: ["web", "mac"],
});

export const traceLibraryDevices = { read, set };

export const TRACE_LIBRARY_DEVICE_OPERATIONS: AnyOperation[] = [read, set];

export const TRACE_LIBRARY_DEVICES_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/trace-library/devices",
  operations: TRACE_LIBRARY_DEVICE_OPERATIONS,
  exceptions: [],
});
