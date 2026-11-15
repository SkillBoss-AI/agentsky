"use strict";

function text(value) {
  return typeof value === "string" && value.trim() && value.length <= 500 && !/[\x00-\x1f\x7f]/.test(value) ? value.trim() : null;
}

function repository(value) {
  const raw = text(value);
  if (!raw) return null;
  try {
    const url = new URL(raw.replace(/^[^@/:]+@([^/:]+):(.+)$/, "ssh://$1/$2"));
    if (!["https:", "http:", "ssh:", "git:"].includes(url.protocol) || !url.hostname || !url.pathname || url.pathname === "/") return null;
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return null;
  }
}

/** The initial environment actually recorded by a local harness, without reading today's checkout or instruction contents. */
function recordedEnvironment(harness, record) {
  if (!record || typeof record !== "object") return null;
  let cwd, branch, commit, repo;
  if (harness === "codex" && record.type === "session_meta") {
    const payload = record.payload;
    if (!payload || typeof payload !== "object") return null;
    cwd = text(payload.cwd);
    branch = text(payload.git?.branch);
    const hash = text(payload.git?.commit_hash);
    commit = hash && /^[a-f0-9]{40,64}$/i.test(hash) ? hash : null;
    repo = repository(payload.git?.repository_url);
  } else if (harness === "claude_code" && ["user", "assistant"].includes(record.type) && record.isSidechain !== true && record.isMeta !== true) {
    cwd = text(record.cwd);
    branch = text(record.gitBranch);
  } else {
    return null;
  }
  const environment = {};
  if (cwd) environment.cwd = cwd;
  if (branch && branch !== "HEAD") environment.branch = branch;
  if (commit) environment.commit = commit;
  if (repo) environment.repo = repo;
  return Object.keys(environment).length ? environment : null;
}

module.exports = { recordedEnvironment };
