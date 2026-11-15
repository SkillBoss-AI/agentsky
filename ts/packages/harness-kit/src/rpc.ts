// Newline-delimited JSON-RPC 2.0 over stdio — the ACP wire framing. The one
// implementation in TypeScript: harness-kit serves with the defaults below,
// and ts/apps/acp-adapter binds the options it has always run with.
import { createInterface } from "node:readline";

interface RpcFrame {
  jsonrpc: "2.0";
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

export type RpcHandler = (params: unknown) => Promise<unknown> | unknown;

/** Where the two endpoints that share this class differ on the wire or at shutdown. The defaults are harness-kit's. */
export type RpcEndpointOptions = {
  /** Outgoing request ids: `${idPrefix}${n}`, or a bare number when null. */
  idPrefix?: string | null;
  /** At end of input: reject what is waiting and let running handlers finish, or just return. */
  closing?: "drain" | "abandon";
  /** A response with no `result` resolves to `{}`, or to `undefined`. */
  emptyResult?: "object" | "undefined";
  /** A frame with a null id and no method: ignored, or answered as an unknown method. */
  nullIdFrame?: "ignore" | "answer";
  /** Where a failed notification handler is reported. */
  reportNotificationFailure?: (message: string) => void;
};

export class RpcEndpoint {
  private handlers = new Map<string, RpcHandler>();
  private pending = new Map<string | number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private nextId = 0;
  private inflight = new Set<Promise<void>>();
  private readonly options: Required<RpcEndpointOptions>;

  constructor(
    private readonly input: NodeJS.ReadableStream = process.stdin,
    private readonly output: NodeJS.WritableStream = process.stdout,
    options: RpcEndpointOptions = {},
  ) {
    this.options = {
      idPrefix: "kit-",
      closing: "drain",
      emptyResult: "object",
      nullIdFrame: "ignore",
      reportNotificationFailure: (message) => void process.stderr.write(`${message}\n`),
      ...options,
    };
  }

  on(method: string, handler: RpcHandler): void {
    this.handlers.set(method, handler);
  }

  notify(method: string, params: unknown): void {
    this.write({ jsonrpc: "2.0", method, params });
  }

  /** Send a request to the peer and resolve with its result. Rejects with {@link RpcError} on an error response or when the input ends first (with `closing: "drain"`). */
  request(method: string, params: unknown, timeoutMs?: number): Promise<unknown> {
    const n = ++this.nextId;
    const id = this.options.idPrefix === null ? n : `${this.options.idPrefix}${n}`;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ jsonrpc: "2.0", id, method, params });
      if (timeoutMs !== undefined) {
        setTimeout(() => {
          if (this.pending.delete(id)) reject(new Error(`request ${method} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }
    });
  }

  /** Consume the input stream until EOF, dispatching requests and notifications. */
  async run(): Promise<void> {
    const lines = createInterface({ input: this.input, crlfDelay: Infinity });
    for await (const line of lines) {
      if (!line.trim()) continue;
      let request: RpcFrame;
      try {
        request = JSON.parse(line) as RpcFrame;
      } catch {
        this.write({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "parse error" },
        });
        continue;
      }
      if (request.method === undefined && !(request.id === null && this.options.nullIdFrame === "answer")) {
        this.settle(request);
        continue;
      }
      const work = this.dispatch(request as RpcFrame & { method: string });
      this.inflight.add(work);
      void work.finally(() => this.inflight.delete(work));
    }
    if (this.options.closing === "abandon") return;
    for (const waiter of this.pending.values()) waiter.reject(new RpcError(-32000, "connection closed"));
    this.pending.clear();
    await Promise.allSettled([...this.inflight]);
  }

  private settle(response: RpcFrame): void {
    const id = response.id as string | number;
    const waiter = this.pending.get(id);
    if (!waiter) return;
    this.pending.delete(id);
    if (response.error) waiter.reject(new RpcError(response.error.code, response.error.message, response.error.data));
    else waiter.resolve(response.result ?? (this.options.emptyResult === "object" ? {} : undefined));
  }

  private async dispatch(request: RpcFrame & { method: string }): Promise<void> {
    const handler = this.handlers.get(request.method);
    if (!handler) {
      if (request.id !== undefined) {
        this.write({
          jsonrpc: "2.0",
          id: request.id,
          error: { code: -32601, message: `method not found: ${request.method}` },
        });
      }
      return;
    }
    try {
      const result = await handler(request.params);
      if (request.id !== undefined) {
        this.write({ jsonrpc: "2.0", id: request.id, result: result ?? {} });
      }
    } catch (error) {
      if (request.id === undefined) {
        this.options.reportNotificationFailure(`notification ${request.method} failed: ${String(error)}`);
        return;
      }
      const rpcError =
        error instanceof RpcError
          ? { code: error.code, message: error.message, data: error.data }
          : { code: -32603, message: error instanceof Error ? error.message : String(error) };
      this.write({ jsonrpc: "2.0", id: request.id, error: rpcError });
    }
  }

  private write(frame: unknown): void {
    this.output.write(`${JSON.stringify(frame)}\n`);
  }
}
