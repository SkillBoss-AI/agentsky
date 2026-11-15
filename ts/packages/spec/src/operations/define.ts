// The operation table: one definition per public operation, projected onto every surface that exposes it.
//
// A definition is static data: Next.js has no startup hook that shares module instances with a request, so a registry
// filled at boot would see a different module copy. It lives on this subpath, not the spec root, because
// the root is imported by the browser and the table pulls in zod schemas; and it must not import from any app or from
// `ast-db`, so the table can be read by every service without a cycle.
//
// Adding an operation: define it here, serve it with the host's `route()` adapter, and the MCP tool, OpenAPI entry and
// `sky` reference follow. A route under a piloted group that is not in the table fails the agent-surface gate.
import { z } from "zod";

export type Host = "asteroids" | "agent-use" | "chat-proxy" | "channel-service";
export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type Scope = "read" | "write" | "admin";
/** How much an operation changes. `destructive` is the only one that sets MCP's destructive hint. */
export type Effect = "read" | "create" | "change" | "destructive";
export type Client = "web" | "mac";

/**
 * What an agent may do with an operation, a tool or a plugin without a person: `allow` runs it, `ask` turns the call
 * into a confirmation a person approves or rejects before it runs (202 `confirmation_required`), `deny` refuses it
 * (403 `policy_denied`). A person's own call is never asked: the setting is about agents.
 */
export type Permission = "allow" | "ask" | "deny";
export const PERMISSIONS: readonly Permission[] = ["allow", "ask", "deny"];

/**
 * How much authority an operation, a tool or a plugin needs, lowest first: `read` reads, `write` changes the
 * person's own work, `device` acts on a person's device (their Mac's reach, apps, folders, sign-in), `trust` moves
 * money, makes or shows a secret, or changes who may do what (members, roles, access, plugin sources). A plugin states
 * its tier in its manifest, and nothing it declares may need a higher one. The default permission follows the tier.
 */
export type Tier = "read" | "write" | "device" | "trust";
export const TIERS: readonly Tier[] = ["read", "write", "device", "trust"];

/** The default permission of a tier: the low tiers run, the high ones ask a person first. */
export const TIER_PERMISSION: Readonly<Record<Tier, Permission>> = { read: "allow", write: "allow", device: "ask", trust: "ask" };

/** Whether `tier` needs no more than `ceiling`. */
export function withinTier(tier: Tier, ceiling: Tier): boolean {
  return TIERS.indexOf(tier) <= TIERS.indexOf(ceiling);
}

type PathParam<P extends string> = P extends `${string}{${infer Name}}${infer Rest}` ? Name | PathParam<Rest> : never;

/** The arguments an MCP tool takes, and how they reach the HTTP call. */
export type McpSurface = {
  name: string;
  title: string;
  /** The tool's arguments as the agent sees them: this schema is published, so it is written for the agent. */
  input: Record<string, z.ZodType>;
  /** Tool argument -> path parameter or body field, for an argument whose name differs on the wire. */
  args?: Record<string, string>;
  /** Sent in the body when the agent leaves the argument out. */
  defaults?: Record<string, unknown>;
  /** Whether the same call twice leaves the same outcome. Defaults to true, as MCP's hint does. */
  idempotent?: boolean;
  /** Refuse arguments the tool does not name, rather than dropping them. */
  strict?: boolean;
  /** Send no body rather than an empty one: for a call whose route reads nothing from it. */
  noBody?: boolean;
  /** The tool has no `workspace` argument: the call is not about a workspace. */
  noWorkspace?: boolean;
  /** The scope the tool checks when it differs from the route's: a read-only tool over a write route, say. */
  scope?: Scope;
  /** Replaces the generated request, for a tool whose arguments choose between calls or change a value on the way. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  request?: (args: Record<string, any>) => ToolRequest;
};

export type OpenApiSurface = {
  summary: string;
  description?: string;
  tags?: string[];
  operationId?: string;
  /** Status code -> response object. Errors are added by the document that lists the operation. */
  responses: Record<string, unknown>;
  /** Body fields the public reference leaves out, such as a field only the platform's own routine sends. */
  omit?: string[];
  /** The documented body, for an operation whose input the domain checks and the table cannot state. */
  body?: object;
  /** Whether the reference states the body as required. Defaults to true; null leaves `required` out, as the reference does. */
  bodyRequired?: boolean | null;
  /** Path parameter -> what the reference says about it. */
  params?: Record<string, string>;
  /** Security as the reference states it, for an operation with no credential. Defaults to the bearer key; null leaves it out, as the reference does. */
  security?: unknown[] | null;
  /** The documented parameters as written, for a query the table's permissive schema would describe worse. */
  parameters?: ({ name: string; in: string } & Record<string, unknown>)[];
  /** Marked deprecated in the reference: still served, its replacement named in `description`, removed after one release. */
  deprecated?: boolean;
};

type QueryShape = Record<string, z.ZodType>;

export type Operation<Path extends string = string, Input extends z.ZodType = z.ZodType, Query extends QueryShape = QueryShape> = {
  /** Stable identity, `concept.verb`. */
  id: string;
  host: Host;
  http: {
    method: Method;
    /** Path under `/v1`, with `{name}` parameters. */
    path: Path;
    /** `optional`: an unreadable body reads as `{}`. `ignored`: the body is never read. Otherwise an unreadable body reads as null and fails the input. */
    body?: "required" | "optional" | "ignored";
    /** Body field -> path parameter that overwrites it, before the input is checked. */
    fromPath?: Record<string, string>;
    /** The message for any invalid input, instead of naming the first bad field. */
    invalid?: string;
    /** Answer with the first issue's own message, without its field name. */
    bareIssue?: boolean;
    /** Query parameters, read as text (the first of a repeated name), before the body. A failed one answers with its schema's own message. */
    query?: Query;
    /** `none`: the operation takes no credential; something in the call proves the caller. Served by `publicRoute`. */
    credential?: "none";
  };
  scope: Scope;
  effect: Effect;
  input: Input;
  surfaces: { mcp?: McpSurface; sky?: string; openapi: OpenApiSurface };
  /** Whether an agent can do this. An operation agents cannot do has no MCP tool. */
  agent: boolean;
  /** What an agent is taught about this operation; it is the tool's description. */
  teach: string;
  /** Which of the person's apps call it. Empty when only agents do. */
  clients: Client[];
  /** Required when only the web app calls it. */
  clientsNote?: string;
  /** The authority it needs; absent is `read` for a read and `write` otherwise. */
  tier?: Tier;
  /** What an agent may do with it when the workspace and the person set nothing; absent follows the tier. */
  permission?: Permission;
  /** The permission is fixed: a workspace or a person cannot change it (a person's own approval of a confirmation). */
  permissionLocked?: true;
  /** The operation this one is an old name of: see {@link aliasNote}. */
  aliasOf?: string;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyOperation = Operation<string, any, any>;
export type InputOf<O extends AnyOperation> = z.output<O["input"]>;
/** The query parameters of an operation, each as its schema reads it. */
export type QueryOf<O extends AnyOperation> = { [K in keyof NonNullable<O["http"]["query"]>]: z.output<NonNullable<O["http"]["query"]>[K]> };
export type ParamsOf<O extends AnyOperation> = Record<PathParam<O["http"]["path"]>, string>;

/** The input of an operation whose path says everything. */
export const noInput = z.object({}).strict();

const hasBody = (method: Method) => method === "POST" || method === "PUT" || method === "PATCH";

export function operation<const Path extends string, Input extends z.ZodType, const Query extends QueryShape = QueryShape>(def: Operation<Path, Input, Query>): Operation<Path, Input, Query> {
  if (def.clients.length === 1 && def.clients[0] === "web" && !def.clientsNote) throw new Error(`${def.id}: an operation only the web app calls states why in clientsNote`);
  if (!def.agent && def.surfaces.mcp) throw new Error(`${def.id}: an operation agents cannot do has no MCP tool`);
  if (def.permissionLocked && !def.permission) throw new Error(`${def.id}: a locked permission is stated`);
  if (!hasBody(def.http.method) && (def.input instanceof z.ZodObject ? Object.keys(def.input.shape).length > 0 : def.http.method === "GET")) throw new Error(`${def.id}: ${def.http.method} takes no input yet; query parameters are not projected`);
  if (def.http.method === "GET" && def.effect !== "read") throw new Error(`${def.id}: a GET reads`);
  for (const param of def.surfaces.openapi.parameters ?? []) if (param.in === "query" && !def.http.query?.[param.name]) throw new Error(`${def.id}: the query parameter ${param.name} is documented but not read`);
  for (const param of Object.values(def.http.fromPath ?? {})) if (!pathParams(def.http.path).includes(param)) throw new Error(`${def.id}: ${param} is not a path parameter`);
  return def;
}

/** Routes under one path prefix that all live in the table, except the listed ones. */
export type OperationGroup = {
  host: Host;
  prefix: string;
  operations: AnyOperation[];
  exceptions: { method: Method; path: string; reason: string }[];
  /**
   * The prefix this group's prefix is an old name of (`/sessions` for `/tasks`): see {@link prefixAliasNote}. Every
   * route under the group is served exactly as before and documented as an old name; the group takes no new route.
   */
  aliasOf?: string;
};

export function operationGroup(group: OperationGroup): OperationGroup {
  return group;
}

/**
 * What the reference and a tool say about an old name. `target` is the operation that carries the name now: its id on
 * the table (`session.record.add`), or `METHOD /path` for one the table does not hold yet (`POST /sessions`). An alias is
 * documentation only: the old name is served exactly as before, with the same input, answer, permission and charge.
 */
export function aliasNote(target: string): string {
  return `Old name: an alias of ${target}, served exactly as before. It takes no additions; new callers use ${target}.`;
}

/**
 * What the reference says about a route under a prefix that is an old name (`/tasks`, of `/sessions`). It names the
 * prefix that carries the name now, not a route under it: a route here need not have one of the same shape there.
 */
export function prefixAliasNote(prefix: string, target: string): string {
  return `Old name: ${prefix} is an alias of ${target}, served exactly as before. It takes no additions; new work uses ${target}.`;
}

/** A tool's description: what the operation teaches, and for an old name, what it is an alias of. */
export function toolDescription(op: { teach: string; aliasOf?: string }): string {
  return op.aliasOf ? `${op.teach} ${aliasNote(op.aliasOf)}` : op.teach;
}

type DocumentedOperation = { description?: string };

/**
 * An OpenAPI `paths` object with its old names marked: an operation that states `aliasOf` says so in its description,
 * and every other route under a group that does says its prefix is an old name. A route documented by hand under such
 * a group is marked too, so the whole prefix reads the same way. The paths given are not changed.
 */
export function withAliasNotes<P extends object>(paths: P, groups: readonly OperationGroup[]): P {
  const stated = new Map<string, string>();
  for (const group of groups) for (const op of group.operations) if (op.aliasOf) stated.set(`${op.http.method} ${op.http.path}`, aliasNote(op.aliasOf));
  const aliased = groups.filter((group) => group.aliasOf);
  const out: Record<string, unknown> = {};
  for (const [path, item] of Object.entries(paths as Record<string, Record<string, DocumentedOperation | undefined>>)) {
    const group = aliased.find((entry) => path === entry.prefix || path.startsWith(`${entry.prefix}/`));
    const marked: Record<string, unknown> = { ...item };
    for (const method of ["get", "post", "put", "patch", "delete"]) {
      const documented = item?.[method];
      const note = stated.get(`${method.toUpperCase()} ${path}`) ?? (group ? prefixAliasNote(group.prefix, group.aliasOf!) : null);
      if (documented && note) marked[method] = { ...documented, description: documented.description ? `${documented.description} ${note}` : note };
    }
    out[path] = marked;
  }
  return out as P;
}

const seg = encodeURIComponent;

export function pathParams(path: string): string[] {
  return [...path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]);
}

/** The request a tool call makes: the shape `forwardToApi` sends with the caller's own key. */
export type ToolRequest = { method: Method; path: string; workspace?: string; query?: Record<string, string | number | boolean | undefined>; idempotencyKey?: string; body?: unknown };

/** One tool for the MCP server, built from the operation. Registration adds the transport and the scope check. */
export function operationTool(op: AnyOperation | ToolOperation) {
  const mcp = op.surfaces.mcp as McpSurface & { annotations?: ToolHints };
  if (!mcp) throw new Error(`${op.id} has no MCP surface`);
  const toWire = (arg: string) => mcp.args?.[arg] ?? arg;
  const toolScope = mcp.scope ?? op.scope;
  return {
    name: mcp.name,
    title: mcp.title,
    description: toolDescription(op),
    input: mcp.noWorkspace ? mcp.input : { ...mcp.input, workspace: WORKSPACE },
    readOnly: op.effect === "read",
    destructive: op.effect === "destructive",
    idempotent: mcp.idempotent ?? true,
    ...(mcp.strict ? { strictInput: true } : {}),
    ...(toolScope === "read" ? {} : { scope: toolScope }),
    request: mcp.request ?? ((args: Record<string, unknown>): ToolRequest => {
      if (!("http" in op)) throw new Error(`${op.id}: a tool with no route of its own states its call in mcp.request`);
      const { workspace, ...rest } = args;
      const named = mcp.noWorkspace ? args : rest;
      const fields: Record<string, unknown> = { ...mcp.defaults };
      for (const [arg, value] of Object.entries(named)) if (value !== undefined) fields[toWire(arg)] = value;
      const path = op.http.path.replace(/\{([^}]+)\}/g, (_, name: string) => {
        const value = fields[name];
        delete fields[name];
        return seg(String(value));
      });
      const queryNames = Object.keys(op.http.query ?? {});
      const query = Object.fromEntries(queryNames.filter((name) => fields[name] !== undefined).map((name) => [name, fields[name] as string | number | boolean]));
      for (const name of queryNames) delete fields[name];
      return { method: op.http.method, path, workspace: mcp.noWorkspace ? undefined : (workspace as string | undefined), ...(Object.keys(query).length ? { query } : {}), ...(hasBody(op.http.method) && !mcp.noBody ? { body: fields } : {}) };
    }),
  };
}

/** The hints a tool publishes, stated as they always were. `effect` is the summary; this keeps a client's view byte-for-byte. */
export type ToolHints = { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean };

/** The MCP surface of a {@link ToolOperation}: an {@link McpSurface} that states its own input and its hints. */
export type ToolSurface<S extends Record<string, z.ZodType>> = Omit<McpSurface, "input"> & { input: S; annotations?: ToolHints };

/**
 * An MCP tool on the table with no route of its own in it: the name, title, teaching, input and hints are table data,
 * and what it runs is either the MCP server's own handler (no `routes`: long logic over domain functions, kept in
 * the server unchanged) or a forward named by `routes` (the routes it may call, with `mcp.request` building the call).
 *
 * A tool that is one route's plain forward stays an `operation()`. A `ToolOperation` is for a tool whose logic cannot be
 * one route: it merges calls, chooses between routes, adds checks around the route, shares one route with other tools,
 * or calls the domain in-process. It projects the same way, so the gate reads every tool from one place.
 */
export type ToolOperation<S extends Record<string, z.ZodType> = Record<string, z.ZodType>> = {
  /** Stable identity, `tool.<name>`. */
  id: string;
  scope: Scope;
  effect: Effect;
  teach: string;
  surfaces: { mcp: ToolSurface<S> };
  /** For a forward, the `METHOD path` routes it may call, in the path syntax of the table. Absent for a server handler. */
  routes?: string[];
  /** As on an {@link Operation}. */
  tier?: Tier;
  permission?: Permission;
  aliasOf?: string;
};

/** The tier of an operation or a tool: as stated, else `read` for a read and `write` for anything else. */
export function tierOf(op: { tier?: Tier; effect: Effect }): Tier {
  return op.tier ?? (op.effect === "read" ? "read" : "write");
}

/** The permission an operation or a tool has when nobody set one: as stated, else its tier's. */
export function defaultPermission(op: { tier?: Tier; effect: Effect; permission?: Permission }): Permission {
  return op.permission ?? TIER_PERMISSION[tierOf(op)];
}

/** Registers a tool that has no `/v1` operation of its own on the table. */
export function toolOperation<const S extends Record<string, z.ZodType>>(def: ToolOperation<S>): ToolOperation<S> {
  const mcp = def.surfaces.mcp;
  if (def.effect === "destructive" && mcp.annotations && mcp.annotations.destructiveHint !== true) throw new Error(`${def.id}: an operation that destroys is published as destructive`);
  if (def.effect === "read" && mcp.annotations && mcp.annotations.readOnlyHint === false) throw new Error(`${def.id}: a read is not published as a write`);
  if (def.routes && !mcp.request) throw new Error(`${def.id}: a forward states the call it makes in mcp.request`);
  if (!def.routes && mcp.request) throw new Error(`${def.id}: a server handler has no mcp.request`);
  return def;
}

/** The `workspace` argument every workspace tool takes; a tool lists it to keep its place among the arguments. */
export const WORKSPACE = z.string().min(1).max(200).optional().describe("Workspace slug; defaults to the connection's workspace.");
const ERROR_RESPONSE = {
  description: "Error",
  content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } },
};

function requestSchema(op: AnyOperation): object | null {
  if (op.surfaces.openapi.body) return op.surfaces.openapi.body;
  if (!hasBody(op.http.method) || !(op.input instanceof z.ZodObject)) return null;
  const shape = op.input.shape as Record<string, z.ZodType>;
  const omit = new Set([...(op.surfaces.openapi.omit ?? []), ...Object.keys(op.http.fromPath ?? {})]);
  const documented = Object.fromEntries(Object.entries(shape).filter(([field]) => !omit.has(field)));
  if (!Object.keys(documented).length) return null;
  const strict = (op.input.def.catchall as { type?: string } | undefined)?.type === "never";
  const { $schema: _, ...schema } = z.toJSONSchema(strict ? z.object(documented).strict() : z.object(documented), { io: "input" }) as Record<string, unknown>;
  return schema;
}

/**
 * The OpenAPI path items of these operations, grouped by path in the order given. A document that fills in errors for
 * every operation itself passes `defaultError: false`.
 */
export function operationPaths(ops: AnyOperation[], options: { defaultError?: boolean; errorResponse?: object } = {}): Record<string, Record<string, unknown>> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of ops) {
    const surface = op.surfaces.openapi;
    const parameters = surface.parameters ?? pathParams(op.http.path).map((name) => ({ name, in: "path", required: true, schema: { type: "string" }, ...(surface.params?.[name] ? { description: surface.params[name] } : {}) }));
    const schema = requestSchema(op);
    (paths[op.http.path] ??= {})[op.http.method.toLowerCase()] = {
      ...(surface.operationId ? { operationId: surface.operationId } : {}),
      summary: surface.summary,
      ...(surface.description ? { description: surface.description } : {}),
      ...(surface.tags ? { tags: surface.tags } : {}),
      ...(surface.deprecated ? { deprecated: true } : {}),
      ...(surface.security === null ? {} : { security: surface.security ?? [{ bearerAuth: [] }] }),
      ...(parameters.length || surface.parameters ? { parameters } : {}),
      ...(schema ? { requestBody: { ...(surface.bodyRequired === null ? {} : { required: surface.bodyRequired ?? true }), content: { "application/json": { schema } } } } : {}),
      responses: options.defaultError === false ? surface.responses : { ...surface.responses, default: options.errorResponse ?? ERROR_RESPONSE },
    };
  }
  return paths;
}

/** What `sky` knows about these operations: one row per command, in the reference's terms. */
export function skyReference(ops: AnyOperation[]): { command: string; operation: string; teach: string }[] {
  return ops.filter((op) => op.surfaces.sky).map((op) => ({ command: op.surfaces.sky!, operation: `${op.http.method} ${op.http.path}`, teach: op.teach }));
}

