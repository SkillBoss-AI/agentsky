import type { Command } from "commander";
import { request } from "node:http";
import { createReadStream, lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";

/** Resolves the native profile socket without requiring an installed app for CLI help. */
export function macAuthSocketPath(userData: string): string {
  let profile = resolve(userData);
  try { profile = realpathSync(profile); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const ordinary = join(profile, "auth-control", "auth.sock");
  if (Buffer.byteLength(ordinary) <= 103) return ordinary;
  const hash = createHash("sha256").update(profile).digest("hex").slice(0, 16);
  return join(realpathSync("/tmp"), `agentsky-auth-${process.getuid?.()}-${hash}`, "s");
}
export const defaultMacAuthSocket = () => macAuthSocketPath(join(homedir(), "Library", "Application Support", "AgentSky"));
const LIMIT = 16 * 1024;

/** Sends a bounded local bootstrap request without cloud credentials or credential logging. */
export async function localMacAuthRequest(socketPath: string, path: string, body?: string): Promise<string> {
  const socket = lstatSync(socketPath);
  const directory = lstatSync(dirname(socketPath));
  if (!socket.isSocket() || socket.uid !== process.getuid?.() || (socket.mode & 0o077)
    || !directory.isDirectory() || directory.uid !== process.getuid?.() || (directory.mode & 0o077)) throw new Error("Unsafe local Mac authentication socket");
  if (body !== undefined && Buffer.byteLength(body) > LIMIT) throw new Error("Local authentication request too large");
  return new Promise((done, reject) => {
    const req = request({ socketPath, path, method: body === undefined ? "GET" : "POST", headers: body === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => { size += chunk.length; if (size > LIMIT) { req.destroy(); reject(new Error("Local authentication response too large")); } else chunks.push(chunk); });
      res.on("end", () => {
        const result = Buffer.concat(chunks).toString("utf8");
        if ((res.statusCode ?? 500) >= 400) { reject(new Error(`Local Mac authentication failed (${res.statusCode}); verify the key and current sign-in state`)); return; }
        done(result);
      });
      res.on("error", () => reject(new Error("Local Mac authentication response interrupted")));
    });
    req.on("error", () => reject(new Error("Cannot reach the local AgentSky app; start it and check --socket")));
    req.setTimeout(15_000, () => req.destroy(new Error("Local Mac authentication timed out")));
    req.end(body);
  });
}

/** Reads an API key from a bounded pipe, never from argv, an environment value or a file path. */
export async function readMacSignInKey(input: AsyncIterable<Buffer | string>, isTTY = false): Promise<string> {
  if (isTTY) throw new Error("Pipe a key from your credential loader; interactive key input is not accepted");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 4098) throw new Error("Key input too large");
    chunks.push(buffer);
  }
  const key = Buffer.concat(chunks).toString("utf8").trim();
  if (!/^ast_[A-Za-z0-9_-]{10,}$/.test(key) || key.length > 4096) throw new Error("Expected an AgentSky API key from the credential loader");
  return key;
}

/** Relays bounded newline-delimited MCP messages unchanged to the native shared MCP handler. */
export async function relayMacAuthMcp(socket: string, input: AsyncIterable<Buffer | string>, write: (value: string) => void): Promise<void> {
  let pending: Buffer = Buffer.alloc(0);
  for await (const chunk of input) {
    pending = Buffer.concat([pending, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    for (;;) {
      const boundary = pending.indexOf(0x0a);
      if (boundary < 0) break;
      const frame = pending.subarray(0, boundary > 0 && pending[boundary - 1] === 0x0d ? boundary - 1 : boundary);
      pending = pending.subarray(boundary + 1);
      if (frame.length > LIMIT) throw new Error("MCP request too large");
      const line = frame.toString("utf8");
      if (line.trim()) { const response = await localMacAuthRequest(socket, "/mcp", line); if (response) write(`${response}\n`); }
    }
    if (pending.length > LIMIT) throw new Error("MCP request too large");
  }
  if (pending.toString("utf8").trim()) throw new Error("MCP messages must end in a newline");
}

/** Registers local-only sign-in and its credential-free MCP transport. */
export function registerMacSignInCommands(mac: Command): void {
  for (const [name, route, description] of [
    ["sign-in", "/v1/auth/sign-in-key", "sign this local Mac in from a key pipe; uses the native sign-in owner"],
    ["prepare-sign-in", "/v1/auth/prepare-sign-in", "prepare a one-use 30-second secret_ref for local MCP sign_in_mac"],
  ]) {
    mac.command(name).description(description)
      .option("--socket <path>", "this Mac app profile's private auth socket")
      .option("--key-stdin", "read the key from piped stdin")
      .option("--key-fd <number>", "read the key from an inherited pipe descriptor (3 or greater)")
      .action(async (options: { socket?: string; keyStdin?: boolean; keyFd?: string }) => {
        if (Boolean(options.keyStdin) === (options.keyFd !== undefined)) throw new Error("Use exactly one of --key-stdin or --key-fd");
        let input: NodeJS.ReadableStream & AsyncIterable<Buffer | string> = process.stdin;
        if (options.keyFd !== undefined) {
          const fd = Number(options.keyFd);
          if (!/^[0-9]+$/.test(options.keyFd) || !Number.isSafeInteger(fd) || fd < 3) throw new Error("--key-fd must name an inherited pipe descriptor of 3 or greater");
          const { fstatSync } = await import("node:fs");
          if (!fstatSync(fd).isFIFO() && !fstatSync(fd).isSocket()) throw new Error("--key-fd must be a pipe or socket, not a regular file");
          input = createReadStream("", { fd, autoClose: false });
        }
        const key = await readMacSignInKey(input, options.keyStdin && Boolean(process.stdin.isTTY));
        console.log(await localMacAuthRequest(options.socket ?? defaultMacAuthSocket(), route, JSON.stringify({ key })));
      });
  }
  mac.command("auth-mcp").description("serve local Mac sign-in MCP over stdio; tools accept a one-use secret_ref, never an API key")
    .option("--socket <path>", "this Mac app profile's private auth socket")
    .action(async (options: { socket?: string }) => { await relayMacAuthMcp(options.socket ?? defaultMacAuthSocket(), process.stdin, (value) => process.stdout.write(value)); });
}
