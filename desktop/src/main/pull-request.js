"use strict";

const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isAgentConfigPath } = require("./local-tools/agent-config-paths");
const { requireExternalOpen } = require("./external-browser");
const { guardedGit } = require("./guarded-git");
const BRAND = require("../../brand");

const SESSION_ID = /^[A-Za-z0-9_-]{1,80}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function refuse(code, message) {
  return Object.assign(new Error(message), { code });
}

function assertTransfer(context) {
  context.signal?.throwIfAborted();
  if (context.isCurrent && context.isCurrent() !== true) throw refuse("required_action", "Mac authorization changed before the next upload step. Read its current result before retrying.");
}

const WORK_REFUSALS = {
  not_found: "This chat's cloud computer and its copy of the folder are gone, so its changes cannot be brought back. Start a new chat with the folder to keep going.",
  no_base: "The agent's copy has nothing to compare against, so its changes cannot be worked out.",
  workspace_unsupported: "This agent can't send its changes back to your folder.",
  patch_too_large: "The agent's changes are over 5 MB, too large to bring back in one go.",
  workspace_unavailable: "The chat's cloud computer is still waking up. Try again in a moment.",
  workspace_timeout: "The chat's cloud computer took too long to answer. Try again in a moment.",
};

/** The agent's work in one repository of a session's workspace, with the platform's refusals said in plain words. */
async function readWork(api, sessionId, repo, context) {
  try {
    return await api.request("POST", `/sessions/${encodeURIComponent(sessionId)}/workspace/patch`, { repo: String(repo), ...(context ? { record_provenance: true } : {}) }, context);
  } catch (error) {
    const plain = WORK_REFUSALS[error?.code];
    if (plain) throw refuse(error.code, plain);
    throw error;
  }
}

/** "owner/name" for a GitHub remote URL in any of git's forms; null for anything else. */
function githubRepoOf(url) {
  const match = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(String(url ?? "").trim());
  return match ? `${match[1]}/${match[2]}` : null;
}

/** A branch name the PR can use: the title's words, then a short stamp so a second PR never collides. */
function branchName(title, now = Date.now()) {
  const words = String(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  return `agentsky/${words || "changes"}-${now.toString(36)}`;
}

/** GitHub's page for opening a PR from `branch`, with the title and body filled in. */
function compareUrl(repo, base, branch, title, body) {
  const query = new URLSearchParams({ expand: "1", title, body });
  return `https://github.com/${repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?${query}`;
}

/** Runs a command with the person's login-shell PATH (`searchPath()` is asked once, on first use); resolves with its exit code and output, never rejects on a non-zero exit. */
function commandRunner(searchPath) {
  let env = null;
  return (command, args, { cwd, env: extra } = {}) => new Promise((resolve) => {
    env ??= { ...process.env, PATH: [searchPath(), process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].filter(Boolean).join(":"), GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1" };
    execFile(command, args, { cwd, env: extra ? { ...env, ...extra } : env, maxBuffer: 16 * 1024 * 1024, timeout: 120_000 }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === "number" ? error.code : 127) : 0;
      resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

const lastLine = (text) => String(text).trim().split("\n").filter(Boolean).pop() ?? "";

/**
 * A git repository on this Mac and the pull requests opened from it. The
 * agent's work comes from its cloud session as one patch; it is applied in a
 * temporary worktree on a new branch, so the person's own checkout and
 * uncommitted work are never touched, then pushed and opened as a PR with the
 * person's own git and GitHub sign-in.
 */
function exportExpiry(receipt) {
  if (typeof receipt !== "string" || receipt.length > 4000) return null;
  try {
    const value = JSON.parse(Buffer.from(receipt.split(".")[0], "base64url").toString("utf8")).expiresAt;
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch { return null; }
}

function validRecordDelivery(value) {
  const result = value?.body?.payload?.github_pr;
  return value && typeof value.actorId === "string" && SESSION_ID.test(value.actorId) && typeof value.sessionId === "string" && SESSION_ID.test(value.sessionId) && typeof value.key === "string" && value.key.length <= 300
    && (value.workspace === null || (typeof value.workspace === "string" && value.workspace.length <= 300))
    && ["pending", "needs_connection", "failed", "recorded", "unknown"].includes(value.status) && Number.isFinite(value.expiresAt) && value.expiresAt > 0
    && [null, "expired", "unavailable", "github_connection", "changed_result", "storage", "unconfirmed"].includes(value.reason)
    && value.body?.type === "human.decision" && value.body?.payload?.kind === "adopt"
    && typeof result?.url === "string" && /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]*$/.test(result.url)
    && typeof result.head_sha === "string" && /^[a-f0-9]{40,64}$/.test(result.head_sha)
    && (["failed", "recorded", "unknown"].includes(value.status) || exportExpiry(result.export_receipt) === value.expiresAt);
}

function recordingState(pending) {
  return { sessionId: pending.sessionId, url: pending.body.payload.github_pr.url, headSha: pending.body.payload.github_pr.head_sha, status: pending.status, reason: pending.reason };
}

class LocalRepos {
  constructor({ api, run, openExternal, tmpdir = os.tmpdir(), now = Date.now, retryMs = 3000, partBytes = PART_BYTES, recordQueueFile = null, recordTimeoutMs = 10_000, onRecordStatus = () => {}, onUnauthorized = () => {}, credential = () => ({ bearerToken: api.token?.() ?? null, generation: 0 }) }) {
    this.api = api;
    this.run = run;
    this.openExternal = openExternal;
    this.tmpdir = tmpdir;
    this.now = now;
    this.retryMs = retryMs;
    this.partBytes = partBytes;
    this.recordQueueFile = recordQueueFile;
    this.recordTimeoutMs = recordTimeoutMs;
    this.onRecordStatus = onRecordStatus;
    this.onUnauthorized = onUnauthorized;
    this.credential = credential;
    this.identity = null;
    this.pendingRecords = [];
    try {
      const saved = JSON.parse(fs.readFileSync(recordQueueFile, "utf8"));
      if (!Array.isArray(saved)) throw new Error("Invalid recording queue");
      this.pendingRecords = saved.filter(validRecordDelivery);
      if (this.pendingRecords.length !== saved.length) this.preserveInvalidRecords();
    } catch { this.preserveInvalidRecords(); }
    this.recordTimer = recordQueueFile ? setInterval(() => { this.startRecordDelivery(); }, 30_000) : null;
    this.recordTimer?.unref?.();
  }

  preserveInvalidRecords() {
    if (!this.recordQueueFile || !fs.existsSync(this.recordQueueFile)) return;
    try {
      const backup = `${this.recordQueueFile}.invalid-${crypto.randomUUID()}`;
      fs.copyFileSync(this.recordQueueFile, backup);
      fs.chmodSync(backup, 0o600);
    } catch {}
  }

  sameCredential(context) {
    const current = this.credential();
    return Boolean(context?.bearerToken && current.bearerToken === context.bearerToken && current.generation === context.generation);
  }

  operation(options) {
    if (options === undefined) return null;
    const context = { ...options?.context };
    const guard = () => {
      if (typeof options?.isCurrent !== "function" || options.isCurrent() !== true
        || typeof options.pathAllowed !== "function" || !context.bearerToken
        || !Object.hasOwn(context, "workspace") || context.workspace !== options.authorization?.workspace
        || !this.sameCredential(context)) throw refuse("required_action", "Mac authorization changed. Read the current result before retrying.");
    };
    const folder = (value) => {
      guard();
      if (options.pathAllowed(fs.realpathSync(value)) !== true) throw refuse("required_action", "Authorize this folder in Settings › This Mac before retrying.");
    };
    guard();
    return { context, guard, folder };
  }

  async currentIdentity(snapshot = this.credential()) {
    const context = { ...snapshot };
    if (!context.bearerToken) return null;
    if (!this.sameCredential(context)) throw refuse("account_changed", "Sign-in changed.");
    if (this.identity && this.sameCredential(this.identity)) return this.identity;
    let answer;
    // A slow answer (one came during a release) gets one more try, and says what it was: confirming the account.
    const whoami = () => this.boundedRequest("GET", "/whoami", undefined, { ...context, workspace: null });
    try {
      try { answer = await whoami(); }
      catch (error) { if (error?.code !== "record_timeout") throw error; answer = await whoami(); }
    }
    catch (error) {
      if (error?.code === "record_timeout") throw refuse("identity_timeout", `${BRAND.productName} did not answer in time to confirm your account. Try again.`);
      if (!this.sameCredential(context)) throw refuse("account_changed", "Sign-in changed.");
      if (error?.status === 401) {
        this.identity = null; this.onUnauthorized();
        throw refuse("signed_out", "Your sign-in expired. Sign in again.");
      }
      throw error;
    }
    if (!this.sameCredential(context)) throw refuse("account_changed", "Sign-in changed. Try again from your account.");
    if (typeof answer?.user?.id !== "string" || !SESSION_ID.test(answer.user.id)) throw refuse("identity_unconfirmed", "Your account could not be confirmed.");
    this.identity = { ...context, actorId: answer.user.id };
    for (const pending of [...this.pendingRecords].reverse()) if (pending.actorId === this.identity.actorId) this.publishRecording(pending);
    return this.identity;
  }

  async recordingStates() {
    if (!this.pendingRecords.length) return [];
    const identity = await this.currentIdentity();
    if (!identity || !this.sameCredential(identity)) return [];
    return this.pendingRecords.filter(pending => pending.actorId === identity.actorId).reverse().map(recordingState);
  }

  publishRecording(pending) {
    if (!this.identity || pending.actorId !== this.identity.actorId || !this.sameCredential(this.identity)) return;
    try { this.onRecordStatus(recordingState(pending)); } catch {}
  }

  saveRecords() {
    if (!this.recordQueueFile) return;
    fs.mkdirSync(path.dirname(this.recordQueueFile), { recursive: true });
    const temporary = `${this.recordQueueFile}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(this.pendingRecords), { mode: 0o600 });
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, this.recordQueueFile);
  }

  startRecordDelivery() {
    if (this.recordBusy) return this.recordJob;
    this.recordJob = this.retryRecords().catch(() => {});
    return this.recordJob;
  }

  async boundedRequest(method, route, body, context) {
    const controller = new AbortController();
    let timer;
    try {
      return await Promise.race([
        this.api.request(method, route, body, { ...context, signal: controller.signal }),
        new Promise((_, reject) => { timer = setTimeout(() => { reject(refuse("record_timeout", "Result recording will retry.")); controller.abort(); }, this.recordTimeoutMs); }),
      ]);
    } finally { clearTimeout(timer); }
  }

  async deliverRecord(pending, identity) {
    if (pending.actorId !== identity.actorId || !this.sameCredential(identity)) throw refuse("account_changed", "Sign-in changed.");
    return this.boundedRequest("POST", `/sessions/${encodeURIComponent(pending.sessionId)}/record`, pending.body, { ...identity, workspace: pending.workspace, idempotencyKey: pending.key });
  }

  async retryRecords() {
    if (this.recordBusy) return;
    this.recordBusy = true;
    try {
      if (!this.pendingRecords.length) return;
      const identity = await this.currentIdentity();
      if (!identity) return;
      for (const pending of [...this.pendingRecords]) {
        if (!this.sameCredential(identity)) break;
        if (!validRecordDelivery(pending) || pending.actorId !== identity.actorId || ["failed", "recorded", "unknown"].includes(pending.status)) continue;
        const expired = pending.expiresAt <= this.now();
        let delivery = pending;
        if (expired) {
          delivery = { ...pending, body: JSON.parse(JSON.stringify(pending.body)) };
          pending.status = "unknown";
          pending.reason = "unconfirmed";
          delete pending.body.payload.github_pr.export_receipt;
          try { this.saveRecords(); } catch { this.publishRecording(pending); continue; }
          this.publishRecording(pending);
        }
        try {
          const answer = await this.deliverRecord(delivery, identity);
          const result = answer?.event;
          if (result?.type !== "human.decision" || result.kind !== "adopt" || result.sessionId !== pending.sessionId || result.actor?.userId !== pending.actorId
            || result.github_pr?.url !== pending.body.payload.github_pr.url || result.github_pr?.head_sha !== pending.body.payload.github_pr.head_sha) {
            throw refuse("record_unconfirmed", "The result acknowledgement was incomplete.");
          }
          delete pending.body.payload.github_pr.export_receipt;
          pending.status = "recorded";
          pending.reason = null;
          try { this.saveRecords(); } catch {}
          this.publishRecording(pending);
        } catch (error) {
          if (error?.status === 401 && this.sameCredential(identity)) { this.identity = null; this.onUnauthorized(); }
          let status = pending.status, reason = pending.reason;
          if (expired) {
            if (error?.code === "result_receipt_invalid") { status = "failed"; reason = "expired"; }
          } else if (["github_not_connected", "github_reconnect_required"].includes(error?.code)) {
            status = "needs_connection"; reason = "github_connection";
          } else if (["github_result_mismatch", "invalid_request", "result_receipt_invalid"].includes(error?.code)) {
            status = "failed"; reason = "changed_result";
            delete pending.body.payload.github_pr.export_receipt;
          }
          const changed = pending.status !== status || pending.reason !== reason;
          pending.status = status; pending.reason = reason;
          try { this.saveRecords(); } catch {}
          if (changed) this.publishRecording(pending);
        }
      }
    } finally { this.recordBusy = false; }
  }

  recordPullRequest(sessionId, url, headSha, receipt, context) {
    const key = `mac-pr:${context.actorId}:${sessionId}:${headSha}:${url.split("/").pop()}`;
    const existing = this.pendingRecords.find((item) => item.key === key);
    if (existing) return { status: existing.status, reason: existing.reason };
    const expiresAt = exportExpiry(receipt);
    if (!context.actorId) return { status: "failed", reason: "unavailable" };
    const pending = { actorId: context.actorId, sessionId, workspace: context.workspace, key, expiresAt: expiresAt ?? this.now(), status: expiresAt ? "pending" : "failed", reason: expiresAt ? null : "unavailable", body: { type: "human.decision", payload: { kind: "adopt", surface: "mac", github_pr: { url, head_sha: headSha, ...(expiresAt ? { export_receipt: receipt } : {}) } } } };
    if (!this.pendingRecords.some((item) => item.key === key)) this.pendingRecords.push(pending);
    try { this.saveRecords(); } catch { pending.status = "failed"; pending.reason = "storage"; this.publishRecording(pending); return { status: "failed", reason: "storage" }; }
    if (pending.status === "pending") this.startRecordDelivery();
    else this.publishRecording(pending);
    return { status: pending.status, reason: pending.reason };
  }

  async git(cwd, ...args) {
    const result = await this.run("git", await guardedGit(args), { cwd });
    if (result.code === 127) throw refuse("git_missing", "Git was not found on this Mac. Install the Xcode command line tools, then try again.");
    return result;
  }

  /**
   * What a folder holds. A git repository with a GitHub `origin` answers its
   * root, GitHub repository, current branch, the branch it tracks on GitHub
   * and work not yet there; any other folder answers `repoFullName: null`
   * with the folder's name, for an agent to work on a copy of it.
   */
  async inspect(folder) {
    if (typeof folder !== "string" || !path.isAbsolute(folder)) throw refuse("invalid_folder", "Choose a folder on this Mac.");
    if (!fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw refuse("invalid_folder", "That is not a folder.");
    const root = await this.git(folder, "rev-parse", "--show-toplevel");
    const top = root.code === 0 ? root.stdout.trim() : folder;
    const remote = root.code === 0 ? await this.git(top, "config", "--get", "remote.origin.url") : null;
    const repoFullName = remote?.code === 0 ? githubRepoOf(remote.stdout) : null;
    if (!repoFullName) return { folder: top, repoFullName: null, name: localName(top), git: root.code === 0 };
    const branch = (await this.git(top, "rev-parse", "--abbrev-ref", "HEAD")).stdout.trim();
    const upstream = await this.git(top, "rev-parse", "--abbrev-ref", "@{u}");
    const fallback = upstream.code === 0 ? null : await this.git(top, "rev-parse", "--abbrev-ref", "origin/HEAD");
    const tracked = (upstream.code === 0 ? upstream : fallback?.code === 0 ? fallback : null)?.stdout.trim().replace(/^origin\//, "") || null;
    const ahead = upstream.code === 0 ? await this.git(top, "rev-list", "--count", "@{u}..HEAD") : null;
    const dirty = (await this.git(top, "status", "--porcelain")).stdout.trim().length > 0;
    return {
      folder: top,
      repoFullName,
      branch: branch && branch !== "HEAD" ? branch : null,
      baseBranch: tracked,
      unpushed: ahead?.code === 0 ? Number(ahead.stdout.trim()) || 0 : null,
      dirty,
    };
  }

  /**
   * Opens a pull request on GitHub with the agent's work from one session
   * repository. Uses `gh` when it is installed and signed in; otherwise the
   * branch is pushed and GitHub's compare page opens in the browser to finish.
   */
  async createPullRequest({ folder, repoFullName, sessionId, repo, title, body = "" }, options) {
    const operation = this.operation(options);
    operation?.folder(folder);
    if (!SESSION_ID.test(String(sessionId))) throw refuse("invalid_session", "That chat has no work to send.");
    if (!REPO.test(String(repoFullName))) throw refuse("invalid_repository", "That repository cannot be used.");
    const heading = String(title ?? "").trim();
    if (!heading) throw refuse("missing_title", "Give the pull request a title.");
    const captured = operation?.context ?? { ...this.credential(), workspace: this.api.universe?.(`/sessions/${sessionId}`) ?? null };
    const identity = await this.currentIdentity(captured);
    if (!identity) throw refuse("signed_out", "Sign in before opening a pull request.");
    const context = { ...identity, workspace: captured.workspace };
    operation?.guard();
    const local = await this.inspect(folder);
    operation?.folder(local.folder);
    if (!this.sameCredential(context)) throw refuse("account_changed", "Sign-in changed. Your PR has not been opened.");
    if (!local.repoFullName) throw refuse("not_github", "That folder has no GitHub repository to open a pull request on.");
    if (local.repoFullName.toLowerCase() !== String(repoFullName).toLowerCase()) {
      throw refuse("wrong_repository", `That folder is ${local.repoFullName}, not ${repoFullName}.`);
    }

    let work;
    try { work = await readWork(this.api, sessionId, repo, context); }
    catch (error) {
      if (!this.sameCredential(context)) throw refuse("account_changed", "Sign-in changed. Your PR has not been opened.");
      if (error?.status === 401) {
        this.identity = null; this.onUnauthorized();
        throw refuse("signed_out", "Your sign-in expired. Sign in again.");
      }
      throw error;
    }
    operation?.guard();
    if (!this.sameCredential(context)) throw refuse("account_changed", "Sign-in changed. Your PR has not been opened.");
    const patch = Buffer.from(String(work.patch ?? ""), "base64");
    if (patch.length === 0) throw refuse("no_changes", "The agent has not changed anything in this repository yet.");
    const base = String(work.base_branch);

    const git = (...args) => {
      operation?.folder(local.folder);
      if (!this.sameCredential(context)) throw refuse("account_changed", "Sign-in changed. Your PR has not been opened.");
      return this.git(...args);
    };
    const fetched = await git(local.folder, "fetch", "--quiet", "origin", base);
    if (fetched.code !== 0) throw refuse("fetch_failed", `Could not fetch ${base} from GitHub: ${lastLine(fetched.stderr)}`);
    const known = await git(local.folder, "cat-file", "-e", `${work.base_commit}^{commit}`);
    const start = known.code === 0 ? work.base_commit : `origin/${base}`;

    operation?.guard();
    const branch = branchName(heading, this.now());
    const scratch = fs.mkdtempSync(path.join(this.tmpdir, "agentsky-pr-"));
    const tree = path.join(scratch, "tree");
    const patchFile = path.join(scratch, "work.patch");
    fs.writeFileSync(patchFile, patch);
    let headSha = null;
    try {
      const added = await git(local.folder, "worktree", "add", "--quiet", "-b", branch, tree, start);
      if (added.code !== 0) throw refuse("branch_failed", `Could not start a branch for the pull request: ${lastLine(added.stderr)}`);
      const applied = await git(tree, "apply", "--index", "--binary", "--whitespace=nowarn", patchFile);
      if (applied.code !== 0) throw refuse("apply_failed", `The agent's changes do not apply to ${base}: ${lastLine(applied.stderr)}`);
      const committed = await git(tree, "commit", "--quiet", "--no-verify", "-m", heading, ...(String(body).trim() ? ["-m", String(body).trim()] : []));
      if (committed.code !== 0) throw refuse("commit_failed", `Could not commit the changes: ${lastLine(committed.stderr || committed.stdout)}`);
      const committedHead = await git(tree, "rev-parse", "HEAD");
      if (committedHead.code !== 0 || !/^[a-f0-9]{40,64}$/.test(committedHead.stdout.trim())) throw refuse("commit_failed", "The committed result could not be read.");
      headSha = committedHead.stdout.trim();
      const pushed = await git(tree, "push", "--quiet", "-u", "origin", `${branch}:${branch}`);
      if (pushed.code !== 0) throw refuse("push_failed", `Could not push to ${local.repoFullName}: ${lastLine(pushed.stderr)}`);
    } finally {
      await this.git(local.folder, "worktree", "remove", "--force", tree).catch(() => {});
      fs.rmSync(scratch, { recursive: true, force: true });
    }

    let created = false;
    try {
      if (!this.sameCredential(context)) throw refuse("account_changed", "Sign-in changed. Your PR has not been opened.");
      operation?.guard();
      const signedIn = await this.run("gh", ["auth", "status", "--hostname", "github.com"], { cwd: local.folder });
      if (!this.sameCredential(context)) throw refuse("account_changed", "Sign-in changed. Your PR has not been opened.");
      operation?.guard();
      if (signedIn.code === 0) {
        created = null;
        const opened = await this.run("gh", ["pr", "create", "--repo", local.repoFullName, "--base", base, "--head", branch, "--title", heading, "--body", String(body)], { cwd: local.folder });
        const url = /https:\/\/github\.com\/\S+\/pull\/\d+/.exec(opened.stdout)?.[0];
        if (opened.code === 0 && url) {
          created = true;
          if (operation) {
            try { operation.guard(); }
            catch (error) {
              if (!this.sameCredential(context)) throw Object.assign(refuse("account_changed", "Your PR was created for the previous sign-in. Sign back in to view it."), { committed: true, receipt: { created: true, pushed: true, detailsAvailableAfterSignIn: true } });
              return { url, branch, base, headSha, via: "gh", created: true, pushed: true, recorded: false, authorization: "revoked", recording: { status: "not_recorded", reason: "authorization_revoked" }, committed: true, receipt: { url, branch, base, headSha, created: true, pushed: true, recorded: false, authorization: "revoked" } };
            }
          }
          const recording = this.recordPullRequest(sessionId, url, headSha, work.export_receipt, context);
          if (!this.sameCredential(context)) throw refuse("account_changed", "Your PR was created for the previous sign-in. Sign back in to view it.");
          return { url, branch, base, via: "gh", recorded: recording.status === "recorded", recording, ...(operation ? { committed: true, receipt: { url, branch, base, headSha, created: true, pushed: true, recording } } : {}) };
        }
      }
      const url = compareUrl(local.repoFullName, base, branch, heading, String(body));
      if (!this.sameCredential(context)) throw refuse("account_changed", "Sign-in changed. Your PR has not been opened.");
      operation?.guard();
      await requireExternalOpen(this.openExternal, url);
      operation?.guard();
      if (!this.sameCredential(context)) throw refuse("account_changed", "Sign-in changed. Sign back in to finish opening the PR.");
      return { url, branch, base, via: "browser", ...(operation ? { committed: true, receipt: { url, branch, base, headSha, created, pushed: true, via: "browser" } } : {}) };
    } catch (error) {
      if (operation) error.committed = true;
      if (operation && !error.receipt) {
        error.receipt = this.sameCredential(context)
          ? { pushed: true, created, branch, base, headSha }
          : { pushed: true, created, detailsAvailableAfterSignIn: true };
      }
      throw error;
    }
  }

  /**
   * The folder's files as a gzipped tar in a temporary file: a repository's
   * tracked and unignored new files, or a plain folder without its build and
   * dependency output. Answers the archive's path, size and sha256, never its
   * bytes; `dispose()` removes it.
   */
  async pack(folder, { maxFiles = MAX_CHUNKED_FILES, maxBytes = MAX_CHUNKED_BYTES, isCurrent = () => true, pathAllowed, relativeFiles = null, expectedHashes = null, portableContext = null, name = null } = {}) {
    const guard = () => {
      if (!isCurrent()) throw refuse("required_action", "Mac authorization changed before the folder was copied.");
    };
    guard();
    if (typeof folder !== "string" || !path.isAbsolute(folder) || !fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw refuse("invalid_folder", "Choose a folder on this Mac.");
    const selected = fs.realpathSync(folder);
    const expected = fs.statSync(selected);
    if (pathAllowed && pathAllowed(selected) !== true) throw refuse("required_action", "Authorize this folder in Settings › This Mac before retrying.");
    const rootFd = fs.openSync(selected, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    let scratch;
    try {
      const held = fs.fstatSync(rootFd);
      if (held.dev !== expected.dev || held.ino !== expected.ino) throw refuse("folder_changed", "The folder changed before it could be copied. Try again.");
      const insideGit = await this.git(selected, "rev-parse", "--is-inside-work-tree");
      guard();
      const local = { folder: selected, name: localName(selected), git: insideGit.code === 0 && insideGit.stdout.trim() === "true" };
      const listed = local.git ? await this.git(selected, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ".") : null;
      guard();
      if (listed && listed.code !== 0) throw refuse("pack_failed", "Could not list this folder's files.");
      let files = relativeFiles ?? (listed
        ? listed.stdout.split("\0").filter((file) => file && fs.lstatSync(path.join(selected, file), { throwIfNoEntry: false }))
        : walk(selected, maxFiles));
      if (!Array.isArray(files)) throw refuse("invalid_files", "Choose the files to transfer.");
      const leftOut = [];
      if (portableContext) {
        const { importPathAllowed } = require("./import-files");
        files = files.filter((file) => {
          const full = path.join(selected, file);
          const allowed = importPathAllowed(full) && fs.lstatSync(full, { throwIfNoEntry: false })?.isFile();
          if (!allowed) leftOut.push({ path: file, reason: "credential, build or non-regular file" });
          return allowed;
        });
      }
      if (files.length === 0 && !portableContext) throw refuse("empty_folder", "That folder has no files to work on.");
      if (files.length > maxFiles) throw tooManyFiles(maxFiles);
      if (pathAllowed) for (const file of files) {
        guard();
        if (pathAllowed(path.join(selected, file)) !== true) throw refuse("required_action", "Authorize this folder's files in Settings › This Mac before retrying.");
      }
      scratch = fs.mkdtempSync(path.join(this.tmpdir, "agentsky-pack-"));
      const dispose = () => fs.rmSync(scratch, { recursive: true, force: true });
      const snapshot = path.join(scratch, "snapshot");
      fs.mkdirSync(snapshot, { mode: 0o700 });
      const { secureFileSnapshot } = require("./local-tools/secure-files");
      await secureFileSnapshot(rootFd, selected, files, snapshot, { isCurrent, maxFiles, ...(relativeFiles || portableContext ? { regularFilesOnly: true } : {}) });
      for (const file of files) {
        if (expectedHashes?.[file] && await sha256File(path.join(snapshot, file)) !== expectedHashes[file]) throw refuse("file_changed", "The selected file changed before it could be copied.");
      }
      if (portableContext) {
        const { preparePortableSnapshot } = require("./portable-workspace");
        files = await preparePortableSnapshot(snapshot, selected, files, { ...portableContext, leftOut }, { isCurrent, pathAllowed });
      }
      guard();
      const list = path.join(scratch, "files");
      const archive = path.join(scratch, "folder.tgz");
      fs.writeFileSync(list, `${files.join("\0")}\0`);
      const packed = portableContext
        ? await require("./portable-workspace").packPortableArchive(snapshot, files, archive, isCurrent).then(() => ({ code: 0 }))
        : await this.run("tar", ["-czf", archive, "-C", snapshot, "--null", "-T", list], { env: { COPYFILE_DISABLE: "1" } });
      guard();
      if (packed.code !== 0) throw refuse("pack_failed", `Could not pack the folder: ${lastLine(packed.stderr)}`);
      const size = fs.statSync(archive).size;
      if (size > maxBytes) throw tooLarge(size, maxBytes);
      const sha256 = await sha256File(archive);
      guard();
      return { name: name ?? local.name, files: files.length, archive, size, sha256, dispose };
    } catch (error) {
      if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
      throw error;
    } finally {
      fs.closeSync(rootFd);
    }
  }

  /**
   * Copies a folder into a chat's cloud workspace at its name, where the agent
   * works on it. The archive goes up in resumable parts, with `onProgress`
   * told how far it got; a server without resumable imports gets the whole
   * archive in one request, within that route's smaller limits.
   */
  async importFolder({ folder, sessionId, onProgress = () => {}, context = {} }, options = {}) {
    if (!SESSION_ID.test(String(sessionId))) throw refuse("invalid_session", "That chat has no workspace.");
    const captured = context;
    context = { ...captured, reportCommitted: Boolean(captured.isCurrent || options.isCurrent), isCurrent: () => !captured.signal?.aborted && (captured.isCurrent?.() ?? true) && (options.isCurrent?.() ?? true) };
    assertTransfer(context);
    onProgress({ phase: "packing" });
    const packed = await this.pack(folder, { ...options, isCurrent: context.isCurrent });
    try {
      const chunked = await this.uploadInParts(String(sessionId), packed, onProgress, context, options.resume);
      if (chunked) return chunked;
      if (packed.files > MAX_PACKED_FILES) throw tooManyFiles(MAX_PACKED_FILES);
      if (packed.size > MAX_PACKED_BYTES) throw tooLarge(packed.size, MAX_PACKED_BYTES);
      onProgress({ phase: "uploading", sent: 0, total: packed.size });
      return await this.postWhole(String(sessionId), packed, context);
    } finally {
      packed.dispose();
    }
  }

  async postWhole(sessionId, { name, files, archive }, context = {}) {
    const bytes = fs.readFileSync(archive);
    for (let attempt = 0; ; attempt += 1) {
      assertTransfer(context);
      const response = await this.api.fetch(`${this.api.apiBase}/sessions/${encodeURIComponent(sessionId)}/workspace/import?name=${encodeURIComponent(name)}`, {
        method: "POST",
        headers: this.api.headers({ "content-type": "application/gzip" }, "", context.workspace, context.bearerToken),
        body: bytes, signal: context.signal,
      });
      const payload = await response.json().catch(() => null);
      if (response.ok) return { name, files, path: payload.path, ...(context.reportCommitted ? { committed: true, receipt: { imported: true, sessionId, name, files, path: payload.path } } : {}) };
      const code = payload?.error?.code ?? "import_failed";
      if (!BOOTING.has(code) || attempt >= IMPORT_ATTEMPTS) throw refuse(code, payload?.error?.message ?? `The folder could not be copied to the chat (${response.status}).`);
      await this.pause();
    }
  }

  pause(factor = 1) {
    return new Promise((resolve) => setTimeout(resolve, this.retryMs * factor));
  }

  async call(method, url, { body, headers = {} } = {}, context = {}) {
    assertTransfer(context);
    try {
      const response = await this.api.fetch(url, { method, headers: this.api.headers(headers, "", context.workspace, context.bearerToken), signal: context.signal, ...(body === undefined ? {} : { body }) });
      const payload = await response.json().catch(() => null);
      return { status: response.status, ok: response.ok, payload, code: payload?.error?.code ?? null };
    } catch (error) {
      assertTransfer(context);
      return { status: 0, ok: false, payload: null, code: "network_error", message: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Uploads in resumable parts; answers null when the server has no resumable imports, or the session's runtime cannot take one and the folder fits the single request. */
  async uploadInParts(sessionId, packed, onProgress, context = {}, resume = null) {
    const base = `${this.api.apiBase}/sessions/${encodeURIComponent(sessionId)}/workspace/imports`;
    const json = { "content-type": "application/json" };
    const saved = resume?.read();
    if (saved && (saved.sha256 !== packed.sha256 || saved.name !== packed.name || saved.size !== packed.size)) throw refuse("transfer_folder_changed", "A working folder changed after its cloud upload started. Continue from the existing cloud copy or retry with the updated local conversation.");
    const created = saved
      ? await this.call("GET", `${base}/${encodeURIComponent(saved.id)}`, undefined, context)
      : await this.call("POST", base, { headers: json, body: JSON.stringify({ name: packed.name, size: packed.size, sha256: packed.sha256, part_size: this.partBytes }) }, context);
    if (saved && (created.status === 404 || created.status === 405)) throw refuse("upload_not_found", "The saved cloud upload is no longer available. Its folder cannot be safely treated as copied.");
    if (created.status === 404 || created.status === 405) return null;
    if (!created.ok) throw failed(created);
    const upload = created.payload;
    if (resume) {
      if (typeof upload.id !== "string" || upload.name !== packed.name || upload.sha256 !== packed.sha256 || upload.size !== packed.size) throw refuse("import_identity_changed", "The saved folder upload no longer matches this continuation.");
      resume.save({ id: upload.id, name: packed.name, sha256: packed.sha256, size: packed.size });
    }
    const url = `${base}/${encodeURIComponent(upload.id)}`;
    const imported = (status) => ({ name: packed.name, files: packed.files, path: status.path, ...(context.reportCommitted ? { committed: true, receipt: { imported: true, sessionId, name: packed.name, files: packed.files, path: status.path } } : {}) });
    if (upload.state === "imported") return imported(upload);
    let received = new Set(upload.received);
    for (let round = 0; received.size < upload.parts; round += 1) {
      if (round >= PART_ROUNDS) throw refuse("upload_failed", "The folder could not be uploaded. Check the connection and try again.");
      await this.sendParts(url, packed, upload, received, onProgress, context);
      const status = await this.call("GET", url, undefined, context);
      if (!status.ok && status.code !== "network_error") throw failed(status);
      if (status.ok) received = new Set(status.payload.received);
    }
    onProgress({ phase: "importing", sent: packed.size, total: packed.size });
    let submitted = false;
    try {
      for (let attempt = 0; ; attempt += 1) {
        const done = await this.call("POST", `${url}/complete`, undefined, context);
        if (done.ok) { submitted = true; break; }
        if (done.code === "import_unsupported") {
          if (packed.files <= MAX_PACKED_FILES && packed.size <= MAX_PACKED_BYTES) return null;
          throw refuse("import_unsupported", `This chat's cloud computer can only take folders up to ${MAX_PACKED_BYTES / 1e6} MB. Start a new chat to copy this one.`);
        }
        if (!(BOOTING.has(done.code) || done.code === "network_error" || GATEWAY_TIMEOUTS.has(done.status)) || attempt >= IMPORT_ATTEMPTS) throw failed(done);
        await this.pause();
      }
      for (let polls = 0; polls < IMPORT_POLLS; polls += 1) {
        const status = await this.call("GET", url, undefined, context);
        if (status.ok && status.payload.state === "imported") return imported(status.payload);
        if (status.ok && status.payload.state === "failed") throw refuse(status.payload.error?.code ?? "import_failed", status.payload.error?.message ?? "The folder could not be unpacked in the chat.");
        if (!status.ok && status.code !== "network_error" && !GATEWAY_TIMEOUTS.has(status.status)) throw failed(status);
        await this.pause();
      }
      throw refuse("import_timeout", "The folder is still being unpacked in the chat. Try again in a minute.");
    } catch (error) {
      if (submitted && context.reportCommitted) Object.assign(error, { committed: true, receipt: { importSubmitted: true, sessionId, uploadId: upload.id } });
      throw error;
    }
  }

  async sendParts(url, packed, upload, received, onProgress, context = {}) {
    const pending = Array.from({ length: upload.parts }, (_, index) => index).filter((index) => !received.has(index));
    const partBytes = (index) => Math.min(upload.part_size, upload.size - index * upload.part_size);
    let sent = [...received].reduce((total, index) => total + partBytes(index), 0);
    onProgress({ phase: "uploading", sent, total: upload.size });
    const handle = await fs.promises.open(packed.archive, "r");
    try {
      const worker = async () => {
        for (let index = pending.shift(); index !== undefined; index = pending.shift()) {
          const bytes = Buffer.alloc(partBytes(index));
          await handle.read(bytes, 0, bytes.length, index * upload.part_size);
          if (await this.sendPart(`${url}/parts/${index}`, bytes, context)) {
            sent += bytes.length;
            onProgress({ phase: "uploading", sent, total: upload.size });
          }
        }
      };
      await Promise.all(Array.from({ length: PART_PARALLEL }, worker));
    } finally {
      await handle.close();
    }
  }

  async sendPart(url, bytes, context = {}) {
    const digest = crypto.createHash("sha256").update(bytes).digest("hex");
    for (let attempt = 0; attempt < PART_ATTEMPTS; attempt += 1) {
      assertTransfer(context);
      if (attempt > 0) await this.pause(attempt);
      const put = await this.call("PUT", url, { headers: { "content-type": "application/octet-stream", "x-part-sha256": digest }, body: bytes }, context);
      if (put.ok) return true;
      if (put.status > 0 && put.status < 500 && put.code !== "part_checksum_mismatch") throw failed(put);
    }
    return false;
  }

  /** Applies the agent's work on a copied folder back to that folder on this Mac; nothing changes when any of it does not apply. */
  async applyToFolder({ folder, sessionId, name }, options) {
    const operation = this.operation(options);
    operation?.folder(folder);
    if (!SESSION_ID.test(String(sessionId))) throw refuse("invalid_session", "That chat has no work to apply.");
    const local = await this.inspect(folder);
    operation?.folder(local.folder);
    const work = await readWork(this.api, sessionId, name, operation?.context);
    operation?.guard();
    const patch = Buffer.from(String(work.patch ?? ""), "base64");
    if (patch.length === 0) throw refuse("no_changes", "The agent has not changed anything in this folder yet.");
    const scratch = fs.mkdtempSync(path.join(this.tmpdir, "agentsky-apply-"));
    const patchFile = path.join(scratch, "work.patch");
    fs.writeFileSync(patchFile, patch);
    try {
      const listed = await this.git(local.folder, "apply", "--numstat", "-z", patchFile);
      if (listed.code !== 0) throw refuse("apply_failed", `The agent's changes could not be read, so nothing was changed: ${lastLine(listed.stderr)}`);
      const reversed = await this.git(local.folder, "apply", "--reverse", "--numstat", "-z", patchFile);
      if (reversed.code !== 0) throw refuse("apply_failed", `The agent's original paths could not be read, so nothing was changed: ${lastLine(reversed.stderr)}`);
      const skipped = agentSettingsInPatch(listed.stdout, reversed.stdout);
      const args = ["apply", "--binary", "--whitespace=nowarn", ...skipped.map((file) => `--exclude=${file.replace(/[\\*?[]/g, "\\$&")}`), patchFile];
      const checked = await this.git(local.folder, "apply", "--check", ...args.slice(1));
      if (checked.code !== 0) throw refuse("apply_failed", `The agent's changes no longer fit this folder, so nothing was changed: ${lastLine(checked.stderr)}`);
      operation?.folder(local.folder);
      const applied = await this.git(local.folder, ...args);
      if (applied.code !== 0) throw refuse("apply_failed", `Could not apply the agent's changes: ${lastLine(applied.stderr)}`);
      try {
        const changed = (await this.git(local.folder, "apply", "--numstat", ...args.slice(1))).stdout.trim().split("\n").filter(Boolean).length;
        const left = skipped.length ? { skipped } : {};
        return { files: changed, commits: work.commits ?? [], ...left, ...(operation ? { committed: true, receipt: { applied: true, folder: local.folder, files: changed, ...left } } : {}) };
      } catch (error) {
        if (operation) Object.assign(error, { committed: true, receipt: this.sameCredential(operation.context) ? { applied: true, folder: local.folder } : { applied: true, detailsAvailableAfterSignIn: true } });
        throw error;
      }
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }
}

const BOOTING = new Set(["not_found", "session_parked", "workspace_unavailable"]);
const IMPORT_ATTEMPTS = 40;
const GATEWAY_TIMEOUTS = new Set([502, 503, 504, 520, 522, 524]);
const SKIPPED = new Set([".git", "node_modules", ".venv", "venv", "__pycache__", ".next", "dist", "build", "target", ".DS_Store", ".cache", ".turbo"]);
const MAX_PACKED_FILES = 20_000;
const MAX_PACKED_BYTES = 25_000_000;
const MAX_CHUNKED_FILES = 200_000;
const MAX_CHUNKED_BYTES = 2 * 1024 ** 3;
const PART_BYTES = 8 * 1024 ** 2;
const PART_PARALLEL = 3;
const PART_ATTEMPTS = 5;
const PART_ROUNDS = 3;
const IMPORT_POLLS = 600;

function tooManyFiles(max) {
  return refuse("folder_too_large", `That folder has more than ${max} files. Choose a smaller folder.`);
}

function tooLarge(size, max) {
  return refuse("folder_too_large", `That folder is ${Math.ceil(size / 1e6)} MB packed; the most is ${Math.floor(max / 1e6)} MB. Choose a smaller folder.`);
}

function failed({ status, code, payload, message }) {
  return refuse(code ?? "import_failed", payload?.error?.message ?? message ?? `The folder could not be copied to the chat (${status}).`);
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    fs.createReadStream(file).on("error", reject).on("data", (chunk) => hash.update(chunk)).on("end", () => resolve(hash.digest("hex")));
  });
}

/** The folder's name as a workspace directory: what the person sees, kept to the characters the platform allows. */
function localName(folder) {
  const name = path.basename(folder).replace(/[^A-Za-z0-9._ -]/g, "-").replace(/^[.\- ]+/, "").slice(0, 80);
  return name || "project";
}

/** The destinations to exclude when either side changes agent settings; Git reports reverse statistics in reverse patch order. */
function agentSettingsInPatch(listing, reverseListing) {
  const paths = (value) => {
    if (typeof value !== "string" || (value && !value.endsWith("\0"))) throw refuse("apply_failed", "The agent's changed paths could not be read, so nothing was changed.");
    return value.split("\0").slice(0, -1).map((row) => {
      const match = /^(?:\d+|-)\t(?:\d+|-)\t([\s\S]+)$/.exec(row);
      if (!match) throw refuse("apply_failed", "The agent's changed paths could not be read, so nothing was changed.");
      return match[1];
    });
  };
  const forward = paths(listing), reverse = paths(reverseListing).reverse();
  if (forward.length !== reverse.length) throw refuse("apply_failed", "The agent's changed paths could not be matched, so nothing was changed.");
  return forward.filter((name, index) => isAgentConfigPath(name) || isAgentConfigPath(reverse[index]));
}

function walk(root, limit, relative = "", found = []) {
  for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
    if (SKIPPED.has(entry.name)) continue;
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(root, limit, child, found);
    else if (entry.isFile() || entry.isSymbolicLink()) found.push(child);
    if (found.length > limit) break;
  }
  return found;
}

/** Registers the local repository and pull request handlers. `chooseFolder()` asks the person for a folder and answers a path or null. */
function register({ handle, api, authorized, openOutside, chooseFolder, run, recordQueueFile, onRecordStatus, credential, onUnauthorized }) {
  const repos = new LocalRepos({ api, run, openExternal: openOutside, recordQueueFile, onRecordStatus, credential, onUnauthorized });
  handle("repos:choose", async () => {
    const folder = await chooseFolder();
    return folder ? repos.inspect(folder) : null;
  });
  handle("repos:recordings", () => repos.recordingStates());
  handle("repos:apply", (payload) => authorized(() => repos.applyToFolder(payload)));
  return repos;
}

/** The line a chat's first message carries when its project is a folder copied from this Mac. */
function localProjectNote(name) {
  return `(Project: my folder "${name}", copied from my Mac to /workspace/${name}. Work and commit there; I'll apply your changes back to my Mac.)`;
}

module.exports = { LocalRepos, register, githubRepoOf, branchName, compareUrl, commandRunner, localProjectNote, agentSettingsInPatch };
