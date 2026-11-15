"use strict";

/**
 * One Claude Code process for a local chat, fed its turns on stdin (`--input-format stream-json`), so the chat's
 * next turn starts in the process that already holds the session, its MCP servers and its approval hook instead of
 * paying for all of them again. Claude's desktop app keeps one process per chat the same way.
 *
 * `send(turn, text)` writes the message to stdin at once, under its own `uuid`; it never waits for, or interrupts,
 * what Claude Code is doing. Claude Code queues the message and says when it starts it (`command_lifecycle` `started`
 * and, with `--replay-user-messages`, the message echoed back with its `uuid`). From then on `turn` receives every
 * stdout line until its result arrives and `turnEnded(turn)` is called. A message Claude Code takes into the turn
 * already running ends that turn there (`turn._claudeHandedOff()`), and the newer one carries on with the same answer.
 * `interrupt()` asks Claude Code to stop the running turn (only the person's Stop does) and keeps the process; one that
 * does not answer within `INTERRUPT_GRACE_MS` is killed. A pooled process waits `IDLE_MS` for the next turn, then
 * exits; one not pooled ends after its only turn.
 *
 * Claude Code can keep work running after a turn's result: background shells and subagents. While any runs, a pooled
 * process stays (for at most `MAX_BACKGROUND_MS` after its last turn) and the pool does not evict it. Turns Claude Code
 * starts on its own (to report finished work, or on a scheduled wakeup) go to the process's `owner`, the run of the
 * last turn, through `owner._followOn()`. What a background subagent does (lines under its call's
 * `parent_tool_use_id`) belongs to no turn of the chat and is not passed on. When background work ends without
 * finishing, or the process ends while some still runs, the owner is told through `owner._backgroundEnded(report)`.
 */

const { EventEmitter } = require("node:events");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");

const IDLE_MS = 10 * 60_000;
const MAX_AGE_MS = 60 * 60_000;
const INTERRUPT_GRACE_MS = 5_000;
const MAX_WARM = 6;
const MAX_BACKGROUND_MS = 2 * 60 * 60_000;
const ENDED_TASK = new Set(["completed", "failed", "killed", "stopped"]);
const UNFINISHED_TASK = new Set(["failed", "killed", "stopped"]);
const TURN_LINES = new Set(["assistant", "user", "result"]);

class ClaudeProcess extends EventEmitter {
  /**
   * @param {{ bin: string, args: string[], env: NodeJS.ProcessEnv, cwd: string, signature?: string, isCurrent?: () => boolean, pooled?: boolean, resources?: { permServer?: any, screenServer?: any, browserServer?: any, subscription?: any }, spawnProcess?: typeof spawn, idleMs?: number }} options
   */
  constructor({ bin, args, env, cwd, signature = "", isCurrent = () => true, pooled = false, resources = {}, spawnProcess = spawn, idleMs = IDLE_MS }) {
    super();
    Object.assign(this, { bin, args, env, cwd, signature, isCurrent, pooled, resources, spawnProcess, idleMs });
    this.turn = null;
    this.owner = null;
    this.followingOn = false;
    this.backgroundTasks = new Set();
    this.sessionId = null;
    this.startedAt = Date.now();
    this.closed = false;
    this.proc = null;
    this.stderr = "";
    this._queued = new Map();
    this._dropped = new Set();
    this._swallowing = false;
    this._lifecycle = false;
    this._interrupting = false;
    this._backgroundCalls = new Set();
    this._tasks = new Map();
    this._idleTimer = null;
    this._killTimer = null;
    this._waiters = [];
  }

  start() {
    const proc = this.spawnProcess(this.bin, this.args, { cwd: this.cwd, stdio: ["pipe", "pipe", "pipe"], detached: true, env: this.env });
    this.proc = proc;
    let pending = [];
    proc.stdout.on("data", (chunk) => {
      let text = chunk.toString("utf8");
      let end = text.indexOf("\n");
      while (end !== -1) {
        pending.push(text.slice(0, end));
        this._line(pending.join(""));
        pending = [];
        text = text.slice(end + 1);
        end = text.indexOf("\n");
      }
      if (text) pending.push(text);
    });
    proc.stderr.on("data", (chunk) => { this.stderr = (this.stderr + chunk.toString("utf8")).slice(-8_000); });
    proc.stdin.on("error", () => {});
    proc.on("error", (error) => this._exit({ error }));
    proc.on("close", (code, signal) => {
      const rest = pending.join("");
      pending = [];
      if (rest.trim()) this._line(rest);
      this._exit({ code, signal });
    });
    return proc;
  }

  /** Whether a turn is running here or waiting in Claude Code's queue. */
  get busy() {
    return this.turn !== null || this._queued.size > 0;
  }

  /** Whether Claude Code reported work that keeps running after its turn's result (background shells, subagents). */
  get hasBackgroundTasks() {
    return this.backgroundTasks.size > 0;
  }

  /** Whether the running turn was asked to stop and has not ended yet. */
  get interrupting() {
    return this._interrupting && this.turn !== null;
  }

  /** Whether a turn whose launch reads as `signature` can run here now. */
  fits(signature, now = Date.now()) {
    if (this.closed || this._stopping || signature !== this.signature) return false;
    if (now - this.startedAt > MAX_AGE_MS && !this.hasBackgroundTasks) return false;
    try { return this.isCurrent() === true; } catch { return false; }
  }

  send(turn, text) {
    if (this.closed) throw new Error("Claude Code is no longer running.");
    clearTimeout(this._idleTimer);
    this._idleTimer = null;
    const uuid = randomUUID();
    if (this.turn || this._queued.size > 0 || this._lifecycle) this._queued.set(uuid, turn);
    else this._begin(turn);
    this.proc.stdin.write(`${JSON.stringify({ type: "user", uuid, message: { role: "user", content: text } })}\n`);
  }

  /** Take back a turn Claude Code has not started yet; true when it was still waiting. */
  cancel(turn) {
    for (const [uuid, queued] of this._queued) {
      if (queued !== turn) continue;
      this._queued.delete(uuid);
      this._dropped.add(uuid);
      return true;
    }
    return false;
  }

  /** Ask Claude Code to stop the running turn; answers what the turn's computer use did. */
  interrupt() {
    if (this.closed || !this.turn) return null;
    const summary = this.release("stopped");
    this._sendInterrupt();
    return summary;
  }

  _sendInterrupt() {
    this._interrupting = true;
    try { this.proc.stdin.write(`${JSON.stringify({ type: "control_request", request_id: `stop_${randomUUID()}`, request: { subtype: "interrupt" } })}\n`); } catch {}
    clearTimeout(this._killTimer);
    this._killTimer = setTimeout(() => this.kill(), INTERRUPT_GRACE_MS);
  }

  /** End the computer use the turn started and answer what it did; the server stays for the next turn. */
  release(reason = "closed") {
    const screen = this.resources.screenServer;
    if (!screen) return null;
    return typeof screen.release === "function" ? screen.release(reason) : screen.summary?.() ?? null;
  }

  turnEnded(turn, reason = "closed") {
    if (this.turn !== turn) return null;
    const summary = this._end(reason);
    if (!this._lifecycle && this._queued.size > 0) {
      const [uuid, next] = this._queued.entries().next().value;
      this._queued.delete(uuid);
      this._begin(next);
    } else if (this._queued.size === 0) this._settle();
    return summary;
  }

  _end(reason) {
    this.turn = null;
    this.followingOn = false;
    this._interrupting = false;
    this._lastTurnAt = Date.now();
    clearTimeout(this._killTimer);
    this._killTimer = null;
    return this.release(reason);
  }

  _settle() {
    for (const resolve of this._waiters.splice(0)) resolve(true);
    if (!this.pooled) this.close();
    else this._armIdle();
  }

  _begin(turn) {
    clearTimeout(this._idleTimer);
    this._idleTimer = null;
    this.turn = turn;
    this.owner = turn;
    this.followingOn = false;
    if (typeof turn._claudeBegan === "function") turn._claudeBegan();
  }

  _started(uuid) {
    if (this._dropped.delete(uuid)) {
      if (this.turn) return;
      this._swallowing = true;
      this._sendInterrupt();
      return;
    }
    const turn = this._queued.get(uuid);
    if (!turn) return;
    this._queued.delete(uuid);
    if (this.turn === turn) return;
    const previous = this.turn;
    if (previous) {
      const summary = this._end("closed");
      if (typeof previous._claudeHandedOff === "function") previous._claudeHandedOff({ computerUse: summary });
    }
    this._begin(turn);
  }

  _armIdle() {
    clearTimeout(this._idleTimer);
    this._idleTimer = setTimeout(() => {
      if (this.busy) return;
      if (this.hasBackgroundTasks && Date.now() - this._lastTurnAt < MAX_BACKGROUND_MS) this._armIdle();
      else this.close();
    }, this.idleMs);
  }

  /** Resolves true once no turn is running or waiting here, false when the process ends or `timeoutMs` passes first. */
  whenIdle(timeoutMs = INTERRUPT_GRACE_MS + 1_000) {
    if (this.closed) return Promise.resolve(false);
    if (!this.busy) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this._waiters = this._waiters.filter((entry) => entry !== done); resolve(false); }, timeoutMs);
      const done = (value) => { clearTimeout(timer); resolve(value); };
      this._waiters.push(done);
    });
  }

  /** Close stdin so Claude Code exits on its own; one still running a moment later is killed. */
  close() {
    if (this.closed || this._stopping) return;
    this._stopping = true;
    clearTimeout(this._idleTimer);
    try { this.proc?.stdin.end(); } catch {}
    clearTimeout(this._killTimer);
    this._killTimer = setTimeout(() => this.kill(), 3_000);
    if (!this.proc) this._exit({ code: null, signal: null });
  }

  kill() {
    if (this.closed || !this.proc) return;
    try { process.kill(-this.proc.pid, "SIGTERM"); }
    catch { try { this.proc.kill("SIGTERM"); } catch {} }
  }

  _line(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let raw = null;
    try { raw = JSON.parse(trimmed); } catch {}
    if (raw?.type === "command_lifecycle") {
      this._lifecycle = true;
      if (raw.state === "started" && raw.command_uuid) this._lifecycleStarted(raw.command_uuid);
      else if (raw.state === "cancelled" && raw.command_uuid) this._lifecycleCancelled(raw.command_uuid);
      return;
    }
    if (raw?.type === "user" && raw.isReplay === true) {
      if (raw.uuid && (this._queued.has(raw.uuid) || this._dropped.has(raw.uuid))) this._lifecycleStarted(raw.uuid);
      else if (!this.turn && !this._swallowing) this._followOn(raw);
      return;
    }
    if (raw?.type === "system") this._trackTask(raw);
    if (raw?.parent_tool_use_id && (!this.turn || this._backgroundCalls.has(raw.parent_tool_use_id))) return;
    if (this._swallowing) {
      if (raw?.type === "result") { this._swallowing = false; this._interrupting = false; clearTimeout(this._killTimer); if (!this.busy) this._settle(); }
      return;
    }
    if (!this.turn && !this._followOn(raw)) return;
    this.turn._claudeLine(trimmed);
  }

  _lifecycleStarted(uuid) {
    if (this._queued.has(uuid) || this._dropped.has(uuid)) { this._started(uuid); return; }
    if (!this.turn && !this._swallowing) this._followOn({ type: "system", subtype: "init" });
  }

  _lifecycleCancelled(uuid) {
    this._dropped.delete(uuid);
    const turn = this._queued.get(uuid);
    if (!turn) return;
    this._queued.delete(uuid);
    if (typeof turn._claudeCancelled === "function") turn._claudeCancelled();
    if (!this.busy) this._settle();
  }

  _followOn(raw) {
    const startsTurn = TURN_LINES.has(raw?.type) || (raw?.type === "system" && raw.subtype === "init");
    if (!startsTurn || !this.pooled || !this.owner || this.closed || this._stopping || typeof this.owner._followOn !== "function") return false;
    let current = false;
    try { current = this.isCurrent() === true; } catch {}
    if (!current) { this.close(); return false; }
    clearTimeout(this._idleTimer);
    this._idleTimer = null;
    this.turn = this.owner;
    this.followingOn = true;
    this.owner._followOn();
    return true;
  }

  _trackTask(raw) {
    const id = raw.task_id;
    if (raw.subtype === "task_started" && id) this._tasks.set(id, { call: raw.tool_use_id ?? null, description: typeof raw.description === "string" ? raw.description : "", type: raw.task_type ?? null });
    if (raw.subtype === "background_tasks_changed" && Array.isArray(raw.tasks)) {
      this.backgroundTasks = new Set(raw.tasks.map((task) => task?.task_id).filter(Boolean));
      for (const task of raw.tasks) {
        if (!task?.task_id) continue;
        const known = this._tasks.get(task.task_id);
        if (!known) this._tasks.set(task.task_id, { call: task.tool_use_id ?? null, description: typeof task.description === "string" ? task.description : "", type: task.task_type ?? null });
        this._background(task.task_id);
      }
    } else if (raw.subtype === "task_started" && id && raw.is_backgrounded === true) {
      this._background(id);
    } else if (raw.subtype === "task_updated" && id) {
      if (ENDED_TASK.has(raw.patch?.status)) this.backgroundTasks.delete(id);
      else if (raw.patch?.is_backgrounded === true) this._background(id);
    } else if (raw.subtype === "task_notification" && id) {
      const task = this._tasks.get(id);
      this.backgroundTasks.delete(id);
      if (task?.background && UNFINISHED_TASK.has(raw.status)) {
        this._report({ ended: "task", tasks: [{ id, status: raw.status, description: task.description, summary: typeof raw.summary === "string" ? raw.summary : "", outputFile: typeof raw.output_file === "string" && raw.output_file ? raw.output_file : null }] });
      }
    }
  }

  _background(id) {
    this.backgroundTasks.add(id);
    const task = this._tasks.get(id) ?? { call: null, description: "", type: null };
    task.background = true;
    this._tasks.set(id, task);
    if (task.call) this._backgroundCalls.add(task.call);
  }

  _report(report) {
    const owner = this.owner;
    if (!owner || typeof owner._backgroundEnded !== "function") return;
    try { owner._backgroundEnded(report); } catch {}
  }

  _exit({ code = null, signal = null, error = null }) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this._idleTimer);
    clearTimeout(this._killTimer);
    const turn = this.turn;
    this.turn = null;
    const summary = turn ? this.release("closed") : null;
    const { permServer, screenServer, browserServer, subscription } = this.resources;
    try { permServer?.close(); } catch {}
    try { screenServer?.close("closed"); } catch {}
    try { browserServer?.close(); } catch {}
    if (subscription) void Promise.resolve(subscription.close()).catch(() => {});
    for (const resolve of this._waiters.splice(0)) resolve(false);
    if (this.hasBackgroundTasks) {
      const tasks = [...this.backgroundTasks].map((id) => ({ id, status: "running", description: this._tasks.get(id)?.description ?? "", summary: "", outputFile: null }));
      this.backgroundTasks = new Set();
      this._report({ ended: "process", tasks });
    }
    if (turn) turn._claudeExited({ code, signal, error, stderr: this.stderr, computerUse: summary });
    const queued = [...this._queued.values()];
    this._queued.clear();
    for (const waiting of queued) waiting._claudeExited({ code, signal, error, stderr: this.stderr, computerUse: null });
    this.emit("close", { code, signal });
  }
}

/**
 * The Claude Code processes kept for local chats, at most `limit`, the longest idle closed first. A process running a
 * turn or background work is never closed to make room.
 */
class ClaudeProcessPool {
  constructor({ limit = MAX_WARM } = {}) {
    this.limit = limit;
    this.entries = new Map();
  }

  get(key) {
    const entry = this.entries.get(key);
    if (entry?.closed) { this.entries.delete(key); return null; }
    return entry ?? null;
  }

  put(key, proc) {
    const previous = this.entries.get(key);
    if (previous && previous !== proc) previous.close();
    this.entries.delete(key);
    this.entries.set(key, proc);
    proc.once("close", () => { if (this.entries.get(key) === proc) this.entries.delete(key); });
    for (const [other, entry] of this.entries) {
      if (this.entries.size <= this.limit) break;
      if (other === key || entry.busy || entry.hasBackgroundTasks) continue;
      this.entries.delete(other);
      entry.close();
    }
  }

  retire(key) {
    const entry = this.entries.get(key);
    this.entries.delete(key);
    entry?.close();
  }

  closeAll() {
    for (const entry of this.entries.values()) entry.close();
    this.entries.clear();
  }
}

const warmClaude = new ClaudeProcessPool();

module.exports = { ClaudeProcess, ClaudeProcessPool, warmClaude, IDLE_MS, MAX_AGE_MS, MAX_BACKGROUND_MS, INTERRUPT_GRACE_MS };
