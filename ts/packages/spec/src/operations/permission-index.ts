// The default permission of everything an agent can call on the platform, read from the table: one entry per operation
// and per tool-op, keyed by its id, with the MCP tool that reaches it and the `/v1` routes it calls. The server decides
// an agent's call with it (`lib/permissions`), and the apps show it beside each tool.
import { defaultPermission, tierOf, type AnyOperation, type Method, type Permission, type Scope, type Tier, type ToolOperation } from "./define";
import { lifecycleTools } from "./artifact-lifecycle-tools";
import { forwardTools } from "./forward-tools";
import { handlerTools } from "./handler-tools";
import { OPERATION_GROUPS } from "./index";

export type PermissionEntry = {
  /** The operation's or tool's id: `api_key.reveal`, `tool.buy_credit`. What a `permission` rule's target names. */
  target: string;
  tier: Tier;
  default: Permission;
  locked: boolean;
  /** The MCP tool that reaches it, when it has one. */
  tool: string | null;
  /** What it is, in a few words for a person: the tool's title, else the operation's summary. */
  title: string;
  /** The `/v1` routes a call to it makes, `METHOD /path` in the table's syntax. Empty for a server handler. */
  routes: string[];
  /** A server handler: the MCP server runs it in-process, with no route of its own. */
  handler: boolean;
  /** The scope a call to it needs. */
  scope: Scope;
};

function fromOperation(op: AnyOperation): PermissionEntry {
  return { target: op.id, tier: tierOf(op), default: defaultPermission(op), locked: Boolean(op.permissionLocked), tool: op.surfaces.mcp?.name ?? null, title: op.surfaces.mcp?.title ?? op.surfaces.openapi?.summary?.replace(/\s*\[[^\]]*\]\s*$/, "") ?? op.id, routes: [`${op.http.method} ${op.http.path}`], handler: false, scope: op.surfaces.mcp?.scope ?? op.scope };
}

function fromTool(op: ToolOperation): PermissionEntry {
  return { target: op.id, tier: tierOf(op), default: defaultPermission(op), locked: false, tool: op.surfaces.mcp.name, title: op.surfaces.mcp.title ?? op.id, routes: op.routes ?? [], handler: !op.routes, scope: op.surfaces.mcp.scope ?? op.scope };
}

let index: PermissionEntry[] | null = null;

/** Every operation and tool-op of the table, with its default permission. */
export function permissionEntries(): PermissionEntry[] {
  index ??= [
    ...OPERATION_GROUPS.flatMap((group) => group.operations).map(fromOperation),
    ...[...Object.values(handlerTools), ...Object.values(forwardTools), ...Object.values(lifecycleTools)].map((op) => fromTool(op as ToolOperation)),
  ];
  return index;
}

function pattern(template: string): RegExp {
  return new RegExp(`^${template.split(/\{[^}]+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^/]+")}$`);
}

let routeIndex: { method: Method; regex: RegExp; params: number; entries: PermissionEntry[] }[] | null = null;

/**
 * The entries a concrete `/v1` call answers to (`POST /billing/topups`, path without `/v1`): the operation whose route it
 * is and every tool-op that forwards to it. The template with the fewest parameters wins, as at the edge.
 */
export function permissionEntriesOfRoute(method: string, path: string): PermissionEntry[] {
  if (!routeIndex) {
    const byKey = new Map<string, PermissionEntry[]>();
    for (const entry of permissionEntries()) for (const route of entry.routes) byKey.set(route, [...(byKey.get(route) ?? []), entry]);
    routeIndex = [...byKey].map(([key, entries]) => {
      const [verb, template] = key.split(" ");
      return { method: verb as Method, regex: pattern(template), params: (template.match(/\{/g) ?? []).length, entries };
    });
  }
  const verb = method.toUpperCase();
  const hits = routeIndex.filter((route) => route.method === verb && route.regex.test(path)).sort((a, b) => a.params - b.params);
  return hits[0]?.entries ?? [];
}

/** The entry of one MCP tool name, or null for a tool the table does not hold. */
export function permissionEntryOfTool(tool: string): PermissionEntry | null {
  return permissionEntries().find((entry) => entry.tool === tool) ?? null;
}

/** The entry of an operation or tool id, or null. */
export function permissionEntry(target: string): PermissionEntry | null {
  return permissionEntries().find((entry) => entry.target === target) ?? null;
}
