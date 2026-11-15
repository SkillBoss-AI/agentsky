"use strict";

const { EventEmitter } = require("node:events");

const MIN_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30000;
const RESPONSE_RETRY_MS = 1000;
const MAX_CONCURRENT_REQUESTS = 4;
const ACKNOWLEDGED_ACTIONS = new Set(["sign_out", "relaunch", "restart_to_update"]);
const REFUSED = "refused";

function relayAuthorization(value, machineId, request = false) {
  if (!value || typeof value !== "object" || value.machineId !== machineId) return null;
  if (!["ownerId", "machineId", "machineWorkspaceId", "workspaceId"].every((key) => typeof value[key] === "string" && /^[a-zA-Z0-9_-]{1,200}$/.test(value[key]))) return null;
  if (!request && value.workspaceId !== value.machineWorkspaceId) return null;
  if (!request && value.actor !== undefined) return null;
  if (value.workspace !== null && (typeof value.workspace !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(value.workspace))) return null;
  if (value.observationOnly !== undefined && (value.observationOnly !== true || !request || value.personalOwner !== undefined || value.ownerKey !== undefined || value.actor !== undefined || typeof value.sessionId !== "string" || !/^sess[_-][A-Za-z0-9_-]+$/.test(value.sessionId))) return null;
  if (value.authority !== undefined && !["delegated", "owner-administration"].includes(value.authority)) return null;
  if (value.sessionId !== undefined && (!request || (value.personalOwner !== true && value.observationOnly !== true) || value.actor !== undefined || typeof value.sessionId !== "string" || !/^sess[_-][A-Za-z0-9_-]+$/.test(value.sessionId))) return null;
  let administrationWorkspaces;
  if (request && value.authority === "owner-administration" && value.administrationWorkspaces !== undefined) {
    if (!Array.isArray(value.administrationWorkspaces) || value.administrationWorkspaces.length > 300 || !value.administrationWorkspaces.every((workspace) => workspace === null || typeof workspace === "string" && /^[a-zA-Z0-9_-]{1,200}$/.test(workspace))) return null;
    administrationWorkspaces = Object.freeze([...new Set(value.administrationWorkspaces)]);
  }
  return Object.freeze({ ...(administrationWorkspaces ? { administrationWorkspaces } : {}), ...Object.fromEntries(["ownerId", "machineId", "machineWorkspaceId", "workspaceId", "workspace"].map((key) => [key, value[key]])), ...(request ? { authority: value.authority ?? "delegated" } : {}), ...(value.personalOwner === true ? { personalOwner: true } : {}), ...(request && value.ownerKey === true ? { ownerKey: true } : {}), ...(value.sessionId ? { sessionId: value.sessionId } : {}), ...(value.observationOnly === true ? { observationOnly: true } : {}) });
}

function callerAuthorization(value, machineId) {
  const authorization = relayAuthorization(value, machineId, true);
  if (!authorization || value.actor === undefined) return authorization;
  const { userId, name, email } = value.actor ?? {};
  if (authorization.authority !== "delegated" || value.personalOwner !== undefined || value.ownerKey !== undefined || typeof userId !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(userId) || userId === value.ownerId
    || typeof name !== "string" || !name.trim() || name.length > 120 || typeof email !== "string" || !email.includes("@") || email.length > 254) return null;
  return Object.freeze({ ...authorization, actor: Object.freeze({ userId, name, email }) });
}

/**
 * The Mac's long poll on the relay. `handle(request, mount, meta)` answers one
 * relayed MCP call; a response's `whenRefused()` runs when the relay turns that
 * answer down because the caller stopped waiting for it. `reach()`, when given, says what this Mac can lend now
 * (`{ kinds, screen }`, sent with every poll), and `handleReach(request)` is
 * handed each reach request a caller made (`{ id, kind, reason, deadline_at }`);
 * it answers the relay itself, after asking the person.
 */
class MachineLink extends EventEmitter {
  constructor({ handle, reach = null, handleReach = null, afterAcknowledgedAction = null }) {
    super();
    this._handle = handle;
    this._afterAcknowledgedAction = afterAcknowledgedAction;
    this._acknowledgedActions = new Set();
    this._reach = reach;
    this._handleReach = handleReach;
    this._connectParams = null;
    this._disconnectRequested = false;
    this._abortController = null;
    this._responseControllers = new Set();
    this._backoff = MIN_BACKOFF_MS;
    this._generation = 0;
    this._activeHandlers = 0;
    this._slotWaiters = [];

    this.status = "offline";
    this.mounts = new Map();
    this.machineId = null;
    this.authorization = null;
    this.teammateAccess = false;
    this._teammateAccessAnnounced = false;
  }

  connect(params) {
    this._generation += 1;
    this.authorization = null;
    this._teammateAccessAnnounced = false;
    this._abortController?.abort();
    for (const controller of this._responseControllers) controller.abort();
    this._responseControllers.clear();
    this._connectParams = params;
    this._disconnectRequested = false;
    const generation = this._generation;
    this._run(generation).catch((err) => {
      if (generation === this._generation) this.emit("error", err);
    });
  }

  isConnectedTo(baseUrl, token) {
    return this.status !== "offline" && !this._disconnectRequested
      && this._connectParams?.baseUrl === baseUrl && this._connectParams?.token === token;
  }

  disconnect() {
    this._generation += 1;
    this._disconnectRequested = true;
    this.authorization = null;
    if (this._abortController) {
      this._abortController.abort();
      this._abortController = null;
    }
    for (const controller of this._responseControllers) controller.abort();
    this._responseControllers.clear();
    this._setStatus("offline");
    this.emit("close");
  }

  _setStatus(s) {
    if (this.status !== s) this.status = s;
  }

  _setMounts(list) {
    this.mounts.clear();
    for (const mount of list) this.mounts.set(mount.id, mount);
    this.emit("mounts", new Map(this.mounts));
  }

  _unauthorized(generation) {
    if (generation !== this._generation) return;
    this._generation += 1;
    this.authorization = null;
    this._abortController?.abort();
    this._abortController = null;
    for (const controller of this._responseControllers) controller.abort();
    this._responseControllers.clear();
    this._setStatus("offline");
    this.emit("error", Object.assign(new Error("unauthorized"), { code: "unauthorized" }));
  }

  _headers(version, os) {
    const { token } = this._connectParams;
    return {
      Authorization: `Bearer ${token}`,
      "User-Agent": `AgentSky-Mac/${version} (${os})`,
      "Content-Type": "application/json",
    };
  }

  async _run(generation) {
    const { baseUrl, app } = this._connectParams;

    while (!this._disconnectRequested && generation === this._generation) {
      try {
        this._setStatus("connecting");
        const ac = new AbortController();
        this._abortController = ac;

        const meRes = await fetch(`${baseUrl}/me`, {
          headers: { ...this._headers(app.version, app.os), "x-agentsky-teammates": "1" },
          signal: ac.signal,
        });
        if (generation !== this._generation) return;

        if (meRes.status === 401) {
          this._unauthorized(generation);
          return;
        }

        if (!meRes.ok) {
          throw new Error(`/me returned ${meRes.status}`);
        }

        const meBody = await meRes.json();
        if (generation !== this._generation) return;
        this.machineId = meBody.machine_id;
        this.authorization = relayAuthorization(meBody.authorization, this.machineId);
        this.teammateAccess = meBody.teammate_access === true;
        this._setMounts(meBody.mounts || []);
        this._setStatus("online");
        this._backoff = MIN_BACKOFF_MS;
        this.emit("open");

        while (!this._disconnectRequested && generation === this._generation) {
          const pollAc = new AbortController();
          this._abortController = pollAc;

          const pollRes = await fetch(`${baseUrl}/requests?${await this._pollQuery()}`, {
            headers: this._headers(app.version, app.os),
            signal: pollAc.signal,
          });
          if (generation !== this._generation) return;

          if (pollRes.status === 401) {
            this._unauthorized(generation);
            return;
          }

          if (pollRes.status === 204) {
            continue;
          }

          if (!pollRes.ok) {
            throw new Error(`poll returned ${pollRes.status}`);
          }

          const pollBody = await pollRes.json();
          if (generation !== this._generation) return;
          this.handleBatch(pollBody, generation).catch((err) => {
            if (generation === this._generation) this.emit("error", err);
          });
          await this._freeSlot();
        }
      } catch (err) {
        if (this._disconnectRequested || generation !== this._generation) break;
        if (err.name === "AbortError") break;
        this._setStatus("connecting");
        this.emit("error", err);
        await this._sleep(this._backoff);
        this._backoff = Math.min(this._backoff * 2, MAX_BACKOFF_MS);
      }
    }
  }

  async _pollQuery() {
    const query = new URLSearchParams({ wait: "25" });
    if (!this._reach || !this._handleReach) return query.toString();
    try {
      const reach = await this._reach();
      if (reach && Array.isArray(reach.kinds)) {
        query.set("reach", reach.kinds.join(","));
        query.set("screen", String(reach.screen ?? "unavailable"));
        if (reach.teammates === true) query.set("teammates", "1");
      }
    } catch {}
    return query.toString();
  }

  async handleBatch(payload, generation = this._generation) {
    if (generation !== this._generation || this._disconnectRequested) return;
    const { baseUrl, app } = this._connectParams;

    if (Array.isArray(payload.mounts)) this._setMounts(payload.mounts);
    if (Object.hasOwn(payload, "authorization")) this.authorization = relayAuthorization(payload.authorization, this.machineId);
    this.teammateAccess = payload.teammate_access === true;
    if (this.teammateAccess && !this._teammateAccessAnnounced) {
      this._teammateAccessAnnounced = true;
      this.emit("teammate-access");
    }
    if (Array.isArray(payload.teammates_ended) && payload.teammates_ended.length) this.emit("teammates-ended", payload.teammates_ended);
    const requestAuthorization = (value) => {
      const authorization = callerAuthorization(value, this.machineId);
      return authorization && this.authorization && ["ownerId", "machineId", "machineWorkspaceId"].every((key) => authorization[key] === this.authorization[key]) ? authorization : null;
    };

    if (this._handleReach) {
      for (const request of payload.reach_requests || []) {
        Promise.resolve()
          .then(() => generation === this._generation && !this._disconnectRequested ? this._handleReach(request, requestAuthorization(request.authorization)) : undefined)
          .catch((err) => { if (generation === this._generation) this.emit("error", err); });
      }
    }

    const requests = payload.requests || [];

    const answer = async (req) => {
      await this._acquireSlot();
      try {
        if (generation !== this._generation || this._disconnectRequested) return;
        const { id, mount_id } = req;
        const mount = this.mounts.get(mount_id);
        const parsedDeadline = typeof req.deadline_at === "string" ? Date.parse(req.deadline_at) : NaN;
        const deadlineAt = Number.isFinite(parsedDeadline) ? parsedDeadline : null;

        const authorization = requestAuthorization(req.authorization);
        let response;
        if (!mount) {
          response = {
            status: 404,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ error: { code: "unknown_mount" } }),
          };
        } else {
          try {
            response = await this._handle(
              {
                method: req.method,
                path: req.path,
                headers: req.headers || {},
                body: req.body || "",
              },
              mount,
              { deadlineAt, authorization, requestActive: () => this._requestActive(id, baseUrl, app, generation) },
            );
          } catch (err) {
            response = {
              status: 500,
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ error: { code: "internal_error", message: err.message } }),
            };
          }
        }

        const body = JSON.stringify({
          status: response.status,
          headers: response.headers || {},
          body: response.body ?? null,
        });
        const acknowledged = await this._acknowledge(id, body, baseUrl, app, generation);
        if (acknowledged === REFUSED && typeof response.whenRefused === "function") await Promise.resolve(response.whenRefused()).catch(() => {});
        const action = response.afterAcknowledgedAction;
        if (acknowledged === true && ACKNOWLEDGED_ACTIONS.has(action) && response.status === 202
          && authorization?.authority === "owner-administration" && typeof this._afterAcknowledgedAction === "function"
          && generation === this._generation && !this._disconnectRequested && this.authorization
          && ["ownerId", "machineId", "machineWorkspaceId"].every((key) => authorization[key] === this.authorization[key])
          && !this._acknowledgedActions.has(id)) {
          this._acknowledgedActions.add(id);
          await this._afterAcknowledgedAction(action, authorization);
        }
      } finally {
        this._releaseSlot();
      }
    };
    await Promise.all(requests.map(answer));
  }

  /**
   * Tells the relay which commands wait on the person here now (`[{ prompt_id, session_id, command, deadline_at,
   * answerable_remotely }]`), so each synced chat reads Needs you everywhere and a prompt that ended is closed.
   * `local` (`{ phone_control, chats: [{ session_id, run }] }`) adds this Mac's synced chats and whether each runs,
   * which the relay keeps as this Mac's live state. Resolves true when the relay took the report.
   */
  /**
   * One call on the executor plane (`/executor/...`): lending this Mac for runs and holding a run's lease. Answers
   * `{ status, body }`; a network failure answers status 0 so a lease holder can tell "unreachable" from "refused".
   */
  async executorCall(method, path, body) {
    if (!this._connectParams || this._disconnectRequested) return { status: 0, body: null };
    if (!/^\/executor\/[A-Za-z0-9_/-]{1,400}$/.test(path)) throw new Error("not an executor path");
    const { baseUrl, app } = this._connectParams;
    try {
      const res = await fetch(`${baseUrl}${path}`, { method, headers: this._headers(app.version, app.os), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: res.status, body: await res.json().catch(() => null) };
    } catch {
      return { status: 0, body: null };
    }
  }

  async reportPrompts(prompts, local = {}) {
    if (!this._connectParams || this._disconnectRequested || this.status !== "online") return false;
    const { baseUrl, app } = this._connectParams;
    try {
      const res = await fetch(`${baseUrl}/prompts`, { method: "PUT", headers: this._headers(app.version, app.os), body: JSON.stringify({ prompts, ...local }) });
      return res.ok;
    } catch {
      return false;
    }
  }

  _acquireSlot() {
    if (this._activeHandlers < MAX_CONCURRENT_REQUESTS) {
      this._activeHandlers += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => this._slotWaiters.push(resolve));
  }

  _releaseSlot() {
    const next = this._slotWaiters.shift();
    if (next) next();
    else this._activeHandlers -= 1;
  }

  async _freeSlot() {
    await this._acquireSlot();
    this._releaseSlot();
  }

  async _requestActive(id, baseUrl, app, generation) {
    if (this._disconnectRequested || generation !== this._generation) return false;
    const controller = new AbortController();
    this._responseControllers.add(controller);
    try {
      const res = await fetch(`${baseUrl}/requests/${id}`, {
        headers: this._headers(app.version, app.os),
        signal: controller.signal,
      });
      if (res.status === 401) {
        this._unauthorized(generation);
        return false;
      }
      return res.status === 204 && generation === this._generation && !this._disconnectRequested;
    } catch {
      return false;
    } finally {
      this._responseControllers.delete(controller);
    }
  }

  async _acknowledge(id, body, baseUrl, app, generation) {
    while (!this._disconnectRequested && generation === this._generation) {
      const controller = new AbortController();
      this._responseControllers.add(controller);
      try {
        const res = await fetch(`${baseUrl}/requests/${id}/response`, {
          method: "POST",
          headers: this._headers(app.version, app.os),
          body,
          signal: controller.signal,
        });
        if (res.ok) return true;
        if (res.status === 404 || res.status === 410) return REFUSED;
        if (res.status === 401) {
          this._unauthorized(generation);
          return false;
        }
        if (res.status >= 400 && res.status < 500 && ![408, 429].includes(res.status)) return false;
      } catch (error) {
        if (error.name === "AbortError") return false;
      } finally {
        this._responseControllers.delete(controller);
      }
      await this._sleep(RESPONSE_RETRY_MS);
    }
    return false;
  }

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

module.exports = { MachineLink };
