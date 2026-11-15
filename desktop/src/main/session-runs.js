"use strict";

// The run controls a cloud chat offers on the Mac (RFC-0184 F08/F20/F29), as the web offers them
// (agent-use src/lib/run-actions.ts): what runs in the Session and who is reading, and Stop, Stop all, Retry and
// Withdraw. Every control goes to the platform, which enforces the one policy; a refusal comes back in its words.

const crypto = require("node:crypto");

const FRESH = Object.freeze({ "cache-control": "no-cache" });
const sessionPath = (id) => `/sessions/${encodeURIComponent(String(id))}`;

/** The platform's words for a refused control, else the fallback. */
function refusal(error, fallback) {
  const message = typeof error?.message === "string" ? error.message.trim() : "";
  return { ok: false, error: message || fallback, ...(typeof error?.code === "string" ? { code: error.code } : {}) };
}

function createSessionRuns(api) {
  return {
    /** Who is reading, what runs and who everyone is. Each part degrades on its own. */
    async read(sessionId) {
      const [session, whoami, people] = await Promise.all([
        api.request("GET", `${sessionPath(sessionId)}?include=execution`, undefined, { headers: FRESH }),
        api.request("GET", "/whoami", undefined, { headers: FRESH }).catch(() => null),
        api.request("GET", `${sessionPath(sessionId)}/people`, undefined, { headers: FRESH }).catch(() => null),
      ]);
      const slug = whoami?.universe?.slug;
      const members = slug ? await api.request("GET", `/universes/${encodeURIComponent(slug)}/members`, undefined, { headers: FRESH }).catch(() => null) : null;
      const names = {};
      for (const person of Array.isArray(people?.people) ? people.people : []) {
        if (typeof person?.user_id === "string") names[person.user_id] = person.name?.trim() || person.email?.split("@")[0] || "Someone";
      }
      const active = session?.session?.execution?.active_runs;
      return {
        viewer: { userId: whoami?.user?.id ?? null, sessionOwnerId: session?.session?.ownerId ?? null, workspaceRole: members?.role ?? null },
        activeRuns: Array.isArray(active) ? active : [],
        status: typeof session?.session?.status === "string" ? session.session.status : null,
        names,
      };
    },
    /** Stop one run (`runId`) or every run (`all`); with neither, the caller's own run, else the Session's turn. */
    async stop(sessionId, { runId = null, all = false } = {}) {
      const body = all ? { all: true } : runId ? { run_id: String(runId) } : {};
      try {
        const answer = await api.request("POST", `${sessionPath(sessionId)}/interrupt`, body, { idempotencyKey: `stop:${crypto.randomUUID()}` });
        return { ok: true, runId: answer?.run_id ?? runId ?? null };
      } catch (error) {
        return refusal(error, "Couldn't stop the run. Try again.");
      }
    },
    /** Run a failed or stopped run again under its original person and payer; only its initiator may. */
    async retry(runId) {
      try {
        const run = await api.request("POST", `/runs/${encodeURIComponent(String(runId))}/retry`, {}, { idempotencyKey: `retry:${runId}:${crypto.randomUUID()}` });
        return { ok: true, runId: run?.id ?? null };
      } catch (error) {
        return refusal(error, "Couldn't retry the run. Try again.");
      }
    },
    /** Withdraw an open question; the run that asked is told. */
    async withdraw(sessionId, requestId) {
      try {
        const answer = await api.request("POST", `${sessionPath(sessionId)}/questions/${encodeURIComponent(String(requestId))}/withdraw`, {});
        return { ok: true, runId: answer?.question?.run_id ?? null, ...(answer?.question?.withdrawn_at ? { withdrawnAt: answer.question.withdrawn_at } : {}) };
      } catch (error) {
        return refusal(error, "Couldn't withdraw the question. Try again.");
      }
    },
  };
}

module.exports = { createSessionRuns };
