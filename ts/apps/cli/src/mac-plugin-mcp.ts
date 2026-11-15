// sky mac plugin-mcp <plugin> — one AgentSky Mac plugin (Meetings, WeChat, CRM,
// Computer use, Mac apps) as a local stdio MCP server, so Claude Code, Codex and DeepSeek
// Harness use it as a plugin of their own. The tools and their schemas are the
// Mac's own (generated into mac-plugin-tools.json by
// desktop/scripts/sync-plugin-manifests.js), so the list is ready before the Mac
// answers. A call goes through the This Mac relay with the person's sky key:
// Meetings, WeChat, CRM and Mac apps to a host mount, Computer use to a screen reach. When
// none is lent yet, the first call asks the Mac, and the person answers there.
// Every Mac-side permission, plugin switch and per-read confirmation still applies.
//
// A chat AgentSky Mac runs on this Mac hands its turn AGENTSKY_MAC_PLUGINS_URL, a
// loopback route into the Mac app itself. Meetings, WeChat, CRM and Mac apps calls then go
// there and never leave the Mac; the relay is only for agents the app did not start.
// Every relay request is bounded, so a Mac that does not answer fails in seconds
// with a reason instead of holding the agent's turn.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ApiError } from "./api.js";
import { apiToken } from "./config.js";
import { askMac, callDeviceTool, listMacs, waitForAnswer, type DeviceTool, type DeviceToolResult, type Mac, type ReachKind } from "./mac.js";
import PLUGIN_TOOLS from "./mac-plugin-tools.json";

type PluginTool = DeviceTool & { annotations?: { readOnlyHint?: boolean } };
type PluginEntry = { name: string; reach: "host" | "screen"; tools: PluginTool[] };
const PLUGINS = PLUGIN_TOOLS as Record<string, PluginEntry>;
export const MAC_PLUGIN_IDS = Object.freeze(Object.keys(PLUGINS));
/** Ids a plugin was installed under before it was renamed: agent plugins installed then still start with them. */
const RENAMED: Readonly<Record<string, string>> = { browser: "computer-use" };

const PROTOCOL_VERSION = "2025-06-18";
const ANSWER_SECONDS = 120;
/** The loopback route a local turn of AgentSky Mac gives its plugin servers. */
export const PLUGINS_ENV = "AGENTSKY_MAC_PLUGINS_URL";
/**
 * How long one request may take. Through the relay: a lookup, a read on the Mac, and a change (which may wait for the
 * person's answer on the Mac, kept under the relay's own 100-second gateway limit). On this Mac: a read, and a change
 * that asks the person first.
 */
export type Timeouts = Record<"relayLookup" | "relayRead" | "relayChange" | "localRead" | "localChange", number>;
export const TIMEOUTS: Readonly<Timeouts> = Object.freeze({ relayLookup: 15_000, relayRead: 20_000, relayChange: 90_000, localRead: 30_000, localChange: 600_000 });
const LINE_LIMIT = 4 * 1024 * 1024;

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
type Reach = { kind: "host"; mount: string } | { kind: "screen"; url: string };

export type PluginMcpDeps = {
  listMacs: typeof listMacs;
  askMac: typeof askMac;
  waitForAnswer: typeof waitForAnswer;
  callDeviceTool: typeof callDeviceTool;
  fetch: typeof fetch;
  token: () => string | undefined;
  localMachine: () => string | undefined;
  /** The loopback plugin route the Mac app gave this process, if any. */
  localUrl?: () => string | undefined;
  timeouts?: Partial<Timeouts>;
  machine?: string;
};

/** A loopback http URL with a path, the only shape the Mac app hands out; anything else is ignored. */
export function localPluginUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "http:" && url.hostname === "127.0.0.1" && url.pathname.startsWith("/mcp/") && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const GATEWAY_TIMEOUTS = [502, 503, 504, 520, 522, 524];

/** Whether a relay request failed because the Mac did not answer in time (our bound, or the relay gateway's). */
function relayTimedOut(error: unknown): boolean {
  const name = (error as { name?: string })?.name;
  return name === "TimeoutError" || name === "AbortError" || error instanceof ApiError && GATEWAY_TIMEOUTS.includes(error.status);
}

/** Why a relay request failed, in words an agent can act on. */
function relayFailure(error: unknown, what: string, ms: number): string {
  const name = (error as { name?: string })?.name;
  if (name === "TimeoutError" || name === "AbortError") {
    return `The AgentSky relay did not get an answer from your Mac within ${Math.round(ms / 1000)} seconds (${what}). Check that AgentSky is open and signed in on that Mac, then call again; if this keeps happening, quit and reopen AgentSky.`;
  }
  if (error instanceof ApiError && GATEWAY_TIMEOUTS.includes(error.status)) {
    return `The AgentSky relay timed out waiting for your Mac (HTTP ${error.status}, ${what}). Check that AgentSky is open and signed in on that Mac, then call again; if this keeps happening, quit and reopen AgentSky.`;
  }
  return error instanceof Error ? error.message : String(error);
}

/** The machine id the AgentSky app on this Mac registered as, read from its own profile; nothing else of that file is read. */
export function localMachineId(profile = join(homedir(), "Library", "Application Support", "AgentSky")): string | undefined {
  try {
    const id: unknown = JSON.parse(readFileSync(join(profile, "this-mac.json"), "utf8")).machineId;
    return typeof id === "string" ? id : undefined;
  } catch {
    return undefined;
  }
}

const DEFAULT_DEPS: PluginMcpDeps = { listMacs, askMac, waitForAnswer, callDeviceTool, fetch: (...args) => fetch(...args), token: apiToken, localMachine: () => localMachineId(), localUrl: () => process.env[PLUGINS_ENV] };

/** The Mac that serves this plugin: the named one, else this Mac's own AgentSky app, else the only online Mac that can lend this kind. */
export function pickMac(macs: Mac[], kind: ReachKind, wanted?: string, local?: string): Mac {
  if (wanted) {
    const mac = macs.find((candidate) => candidate.id === wanted || candidate.name === wanted && candidate.online);
    if (!mac) throw new Error(`No Mac named ${wanted}; sky mac list shows yours.`);
    return mac;
  }
  const able = macs.filter((mac) => mac.online && mac.reach?.kinds.includes(kind));
  const here = able.find((mac) => mac.id === local);
  if (here) return here;
  const lending = able.filter((mac) => mac.mounts?.some((mount) => mount.kind === kind));
  if (lending.length === 1) return lending[0]!;
  if (able.length === 1) return able[0]!;
  if (!able.length) throw new Error("No Mac is online with AgentSky open. Open AgentSky on your Mac, signed in to the same account as sky, and try again.");
  throw new Error(`Several Macs are online (${able.map((mac) => mac.id).join(", ")}); set AGENTSKY_MAC to one of them in this plugin's environment.`);
}

function text(message: string, isError = true): DeviceToolResult {
  return { isError, content: [{ type: "text", text: message }] };
}

async function rpcAnswer<T = DeviceToolResult>(response: Response): Promise<{ result?: T; error?: { message?: string } }> {
  const body = await response.text();
  if ((response.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const data = body.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).filter(Boolean).pop();
    return data ? JSON.parse(data) : {};
  }
  return body ? JSON.parse(body) : {};
}

export class MacPluginServer {
  readonly plugin: PluginEntry;
  private reach: Promise<Reach> | null = null;

  constructor(readonly id: string, private readonly deps: PluginMcpDeps = { ...DEFAULT_DEPS, machine: process.env.AGENTSKY_MAC }) {
    const plugin = PLUGINS[id] ?? PLUGINS[RENAMED[id] ?? ""];
    if (!plugin) throw new Error(`plugin must be one of ${MAC_PLUGIN_IDS.join(", ")}`);
    this.plugin = plugin;
  }

  private ms(key: keyof Timeouts): number {
    return this.deps.timeouts?.[key] ?? TIMEOUTS[key];
  }

  private async open(): Promise<Reach> {
    const kind = this.plugin.reach;
    let macs: Mac[];
    const lookup = this.ms("relayLookup");
    try { macs = await this.deps.listMacs(AbortSignal.timeout(lookup)); } catch (error) { throw new Error(relayFailure(error, "listing your Macs", lookup)); }
    const mac = pickMac(macs, kind, this.deps.machine, this.deps.localMachine());
    const lent = mac.mounts?.find((mount) => mount.kind === kind);
    if (kind === "host" && lent) return { kind, mount: lent.id };
    let asked: Awaited<ReturnType<PluginMcpDeps["askMac"]>>;
    try { asked = await this.deps.askMac(mac.id, kind, `${this.plugin.name}, from a local agent on this Mac`, undefined, AbortSignal.timeout(lookup)); } catch (error) { throw new Error(relayFailure(error, "asking your Mac", lookup)); }
    const { reach_request: reachRequest, mcp_url: url } = asked;
    const answer = await this.deps.waitForAnswer(reachRequest.id, ANSWER_SECONDS);
    if (answer.status !== "granted" || !answer.mount) {
      const what = kind === "host" ? "its apps and files" : "its screen";
      if (answer.error?.code === "required_action") throw new Error(`The Mac did not lend ${what}: ${answer.error.message}`);
      const why = answer.error ? `${answer.error.code}: ${answer.error.message}` : answer.status === "pending" || answer.status === "asking" ? "nobody answered on the Mac yet" : answer.status;
      throw new Error(`The Mac did not lend ${what} (${why}). Answer AgentSky's question on the Mac, then call again.`);
    }
    return kind === "host" ? { kind, mount: answer.mount.id } : { kind, url };
  }

  private async screenRpc<T>(reach: Extract<Reach, { kind: "screen" }>, method: string, params?: Record<string, unknown>) {
    const response = await this.deps.fetch(reach.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method, ...(params ? { params } : {}) }),
    });
    if (response.status === 401 || response.status === 403 || response.status === 404) throw Object.assign(new Error("The screen reach ended."), { ended: true });
    return rpcAnswer<T>(response);
  }

  private async send(reach: Reach, name: string, args: Record<string, unknown>): Promise<DeviceToolResult> {
    if (reach.kind === "host") {
      const ms = this.ms(this.readOnly(name) ? "relayRead" : "relayChange");
      try {
        return await this.deps.callDeviceTool(reach.mount, name, args, `plugin-${randomUUID()}`, undefined, AbortSignal.timeout(ms));
      } catch (error) {
        // Anything but a timeout keeps today's handling: an ended reach is asked again, any other refusal is reported.
        if (!relayTimedOut(error)) throw error;
        const late = this.readOnly(name) ? "" : " The change may still happen on the Mac: read its current state before calling again.";
        return text(`${relayFailure(error, name, ms)}${late}`);
      }
    }
    // Older Macs silently ignore unknown input options. Ask this same live reach before a mutation,
    // rather than treating the CLI's bundled tool list as proof of the Mac's implementation.
    const explicitInput = (name === "type_text" || name === "press_key") &&
      (args.delivery === "direct" || name === "type_text" && args.strategy !== undefined && args.strategy !== "auto");
    if (explicitInput) {
      const listed = await this.screenRpc<{ tools?: DeviceTool[] }>(reach, "tools/list");
      const tool = listed.result?.tools?.find((tool) => tool.name === name);
      const properties = tool?.inputSchema?.properties as Record<string, { enum?: unknown[] }> | undefined;
      const supports = (option: string, value: unknown) => Array.isArray(properties?.[option]?.enum) && properties[option]!.enum!.includes(value);
      if (listed.error || args.delivery === "direct" && !supports("delivery", "direct") ||
          name === "type_text" && args.strategy !== undefined && args.strategy !== "auto" && !supports("strategy", args.strategy)) {
        return text("This Mac does not advertise the requested input mode. Update AgentSky on this Mac and retry; no input was sent.");
      }
    }
    let answer;
    try {
      answer = await this.screenRpc<DeviceToolResult & { structuredContent?: { input?: { delivery?: unknown; strategy?: unknown } } }>(reach, "tools/call", { name, arguments: args });
    } catch (error) {
      // A lost mutation acknowledgement is not permission to open another reach and send again.
      if (explicitInput) return text("The input call lost its acknowledgement. Input may already have occurred: inspect the app before retrying; this call was not sent again.");
      throw error;
    }
    if (answer.error) return text(answer.error.message ?? "The Mac refused the call.");
    if (explicitInput && answer.result && !answer.result.isError) {
      const receipt = answer.result.structuredContent?.input;
      if (receipt?.delivery !== (args.delivery ?? "background") ||
          name === "type_text" && args.strategy !== undefined && args.strategy !== "auto" && receipt?.strategy !== args.strategy) {
        return text("The Mac did not confirm the requested input mode. Input may already have occurred: inspect the app before retrying. Update AgentSky before using this mode again.");
      }
    }
    return answer.result ?? text("The Mac sent no answer.");
  }

  private readOnly(name: string): boolean {
    return this.plugin.tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint === true;
  }

  /**
   * Calls the Mac app on this Mac directly, through the loopback route it gave this turn. Answers null when nothing is
   * listening there (the app quit), so the call may go through the relay instead: nothing reached the Mac.
   */
  private async callLocal(url: string, name: string, args: Record<string, unknown>): Promise<DeviceToolResult | null> {
    const ms = this.ms(this.readOnly(name) ? "localRead" : "localChange");
    let response: Response;
    try {
      response = await this.deps.fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: randomUUID(), method: "tools/call", params: { name, arguments: args } }),
        signal: AbortSignal.timeout(ms),
      });
    } catch (error) {
      const kind = (error as { name?: string })?.name;
      if (kind === "TimeoutError" || kind === "AbortError") {
        const late = this.readOnly(name) ? "" : " If it asked you on the Mac, your answer there still decides it: read the current state before calling again.";
        return text(`AgentSky on this Mac did not answer ${name} within ${Math.round(ms / 1000)} seconds.${late}`);
      }
      const code = (error as { cause?: { code?: string } })?.cause?.code;
      if (code === "ECONNREFUSED" || code === "ECONNRESET") return null;
      return text(`AgentSky on this Mac could not be reached for ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (response.status === 404) return text("This chat's turn on this Mac has ended. Send the chat a new message to call this again.");
    if (!response.ok) return text(`AgentSky on this Mac refused ${name} (HTTP ${response.status}).`);
    const answer = await rpcAnswer(response);
    if (answer.error) return text(answer.error.message ?? "AgentSky on this Mac refused the call.");
    return answer.result ?? text("AgentSky on this Mac sent no answer.");
  }

  /** Calls one of this plugin's tools, asking the Mac once more when the lent reach has ended. */
  async call(name: string, args: Record<string, unknown>): Promise<DeviceToolResult> {
    if (!this.plugin.tools.some((tool) => tool.name === name)) return text(`${name} is not a ${this.plugin.name} tool.`);
    const local = this.plugin.reach === "host" ? localPluginUrl(this.deps.localUrl?.()) : undefined;
    if (local) {
      const answer = await this.callLocal(local, name, args);
      if (answer) return answer;
    }
    if (!this.deps.token()) return text("sky is not signed in on this Mac. Run `sky auth login` in a terminal, then call again.");
    for (let attempt = 0; ; attempt++) {
      try {
        this.reach ??= this.open();
        return await this.send(await this.reach, name, args);
      } catch (error) {
        this.reach = null;
        const ended = (error as { ended?: boolean; status?: number }).ended || (error as { status?: number }).status === 404;
        if (ended && attempt === 0) continue;
        return text(error instanceof Error ? error.message : String(error));
      }
    }
  }

  /** Answers one JSON-RPC message; null for a notification. */
  async handle(message: Rpc): Promise<Record<string, unknown> | null> {
    const reply = (result: unknown) => ({ jsonrpc: "2.0", id: message.id ?? null, result });
    if (message.id === undefined || message.id === null) return null;
    switch (message.method) {
      case "initialize":
        return reply({ protocolVersion: typeof message.params?.protocolVersion === "string" ? message.params.protocolVersion : PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: `agentsky-${this.id}`, version: "1" } });
      case "ping":
        return reply({});
      case "tools/list":
        return reply({ tools: this.plugin.tools });
      case "tools/call": {
        const name = typeof message.params?.name === "string" ? message.params.name : "";
        const args = message.params?.arguments && typeof message.params.arguments === "object" && !Array.isArray(message.params.arguments) ? message.params.arguments as Record<string, unknown> : {};
        return reply(await this.call(name, args));
      }
      default:
        return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } };
    }
  }
}

/** Serves newline-delimited MCP over stdio until the input closes. */
export async function serveMacPluginMcp(id: string, input: AsyncIterable<Buffer | string>, write: (line: string) => void, deps?: PluginMcpDeps): Promise<void> {
  const server = new MacPluginServer(id, deps);
  const pending = new Set<Promise<void>>();
  let buffer = "";
  const answer = (line: string) => {
    let message: Rpc;
    try { message = JSON.parse(line); } catch { write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`); return; }
    const task = server.handle(message).then((response) => { if (response) write(`${JSON.stringify(response)}\n`); }).finally(() => pending.delete(task));
    pending.add(task);
  };
  for await (const chunk of input) {
    buffer += chunk.toString();
    if (buffer.length > LINE_LIMIT) throw new Error("MCP message too large");
    for (let boundary = buffer.indexOf("\n"); boundary >= 0; boundary = buffer.indexOf("\n")) {
      const line = buffer.slice(0, boundary).trim();
      buffer = buffer.slice(boundary + 1);
      if (line) answer(line);
    }
  }
  if (buffer.trim()) answer(buffer.trim());
  await Promise.all(pending);
}
