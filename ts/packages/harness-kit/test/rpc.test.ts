import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { RpcEndpoint, RpcError, type RpcEndpointOptions } from "../src/rpc.js";

function endpoint(options?: RpcEndpointOptions) {
  const input = new PassThrough();
  const output = new PassThrough();
  const frames: Record<string, unknown>[] = [];
  let buffer = "";
  output.on("data", (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) frames.push(JSON.parse(line));
  });
  const rpc = new RpcEndpoint(input, output, options);
  const running = rpc.run();
  const send = (frame: unknown) => input.write(`${JSON.stringify(frame)}\n`);
  const close = async () => { input.end(); await running; };
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  return { rpc, frames, send, close, settled };
}

describe("RpcEndpoint defaults (harness-kit)", () => {
  it("numbers outgoing requests with the kit prefix and resolves an empty result to an object", async () => {
    const { rpc, frames, send, close } = endpoint();
    const reply = rpc.request("ping", {});
    expect(frames[0]).toMatchObject({ id: "kit-1", method: "ping" });
    send({ jsonrpc: "2.0", id: "kit-1" });
    await expect(reply).resolves.toEqual({});
    await close();
  });

  it("rejects what is waiting when the input ends, and lets running handlers finish", async () => {
    const { rpc, frames, send, close, settled } = endpoint();
    let finish: () => void = () => {};
    rpc.on("work", () => new Promise<void>((resolve) => { finish = resolve; }));
    const pending = rpc.request("ping", {});
    send({ jsonrpc: "2.0", id: 1, method: "work" });
    await settled();
    const closing = close();
    await expect(pending).rejects.toBeInstanceOf(RpcError);
    finish();
    await closing;
    expect(frames.some((frame) => frame.id === 1)).toBe(true);
  });

  it("ignores a frame with a null id and no method", async () => {
    const { frames, send, close, settled } = endpoint();
    send({ jsonrpc: "2.0", id: null });
    await settled();
    expect(frames).toEqual([]);
    await close();
  });
});

describe("RpcEndpoint with the adapter's options", () => {
  const options: RpcEndpointOptions = { idPrefix: null, closing: "abandon", emptyResult: "undefined", nullIdFrame: "answer" };

  it("uses numeric ids from 1 and leaves an empty result undefined", async () => {
    const { rpc, frames, send, close } = endpoint(options);
    const reply = rpc.request("ping", {});
    expect(frames[0]).toMatchObject({ id: 1, method: "ping" });
    send({ jsonrpc: "2.0", id: 1 });
    await expect(reply).resolves.toBeUndefined();
    await close();
  });

  it("returns at end of input without waiting for handlers or settling requests", async () => {
    const { rpc, send, close, settled } = endpoint(options);
    rpc.on("work", () => new Promise(() => {}));
    let settledRequest = false;
    rpc.request("ping", {}).finally(() => { settledRequest = true; }).catch(() => {});
    send({ jsonrpc: "2.0", id: 9, method: "work" });
    await settled();
    await close();
    await settled();
    expect(settledRequest).toBe(false);
  });

  it("answers a frame with a null id and no method as an unknown method", async () => {
    const { frames, send, close, settled } = endpoint(options);
    send({ jsonrpc: "2.0", id: null });
    await settled();
    expect(frames).toEqual([{ jsonrpc: "2.0", id: null, error: { code: -32601, message: "method not found: undefined" } }]);
    await close();
  });

  it("times a request out", async () => {
    const { rpc, close } = endpoint(options);
    await expect(rpc.request("ping", {}, 5)).rejects.toThrow("request ping timed out after 5ms");
    await close();
  });
});
