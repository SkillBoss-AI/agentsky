"use strict";

const { LOCAL_HARNESS_IDS } = require("../../shared/local-run.cjs");

/** The root of the mount through which the person's own other devices send the next message of a chat on this Mac. */
const CHATS_ROOT = "chats:";
const CHATS_LABEL = "Chats on this Mac";
const MAX_TEXT_CHARS = 100_000;

const TOOLS = {
  continue_chat: {
    description: "Run the person's next message in one of this Mac's chats, here on this Mac, as if typed in the app. Answers { accepted: true, chat_id } when it started, or { accepted: false, reason } when this Mac does not run it (the caller then continues the chat in the cloud).",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string", description: "The synced copy of the chat on the web (sess_…)." },
        text: { type: "string", description: "The message." },
        request_id: { type: "string", description: "The sender's id for this message, the same on every retry." },
        surface: { type: "string", description: "Where the person sent it from: web or phone." },
        actor_id: { type: "string", description: "The person who sent it." },
      },
      required: ["session_id", "text", "request_id"],
      additionalProperties: false,
    },
  },
  start_chat: {
    description: "Start a new chat here on this Mac with the person's own Claude Code or Codex, for a task they typed on the web or their phone. Answers { accepted: true, chat_id, session_id?, playground_id? } once it started (the ids of its synced copy when it opened within the wait), or { accepted: false, reason } when this Mac does not take it (the caller then starts it in the cloud).",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "The task." },
        request_id: { type: "string", description: "The sender's id for this chat, the same on every retry." },
        agent: { type: "string", enum: [...LOCAL_HARNESS_IDS], description: "The agent the person picked." },
        repository: { type: "string", description: "The GitHub owner/name the person picked, used to find the folder." },
        surface: { type: "string", description: "Where the person sent it from: web or phone." },
        actor_id: { type: "string", description: "The person who sent it." },
        controller_id: { type: "string", description: "The paired device it came from." },
        controller: { type: "string", description: "What this Mac shows for that device." },
      },
      required: ["text", "request_id", "agent", "controller_id"],
      additionalProperties: false,
    },
  },
  pair_controller: {
    description: "A device asks to control the agents on this Mac. The person answers here, with the code the device shows. Answers { accepted } or { accepted: false, reason: \"denied\" }.",
    inputSchema: {
      type: "object",
      properties: {
        controller_id: { type: "string" }, label: { type: "string" }, code: { type: "string" }, kind: { type: "string", enum: ["session", "channel", "api_key", "sky"] },
      },
      required: ["controller_id", "label", "code"],
      additionalProperties: false,
    },
  },
  forget_controller: {
    description: "A device was removed elsewhere: this Mac stops taking its controls.",
    inputSchema: { type: "object", properties: { controller_id: { type: "string" } }, required: ["controller_id"], additionalProperties: false },
  },
  stop_chat: {
    description: "A paired device stops the run of one of this Mac's chats, as its Stop button does.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string" }, controller_id: { type: "string" }, controller: { type: "string" }, request_id: { type: "string" }, surface: { type: "string" },
      },
      required: ["session_id", "controller_id", "request_id"],
      additionalProperties: false,
    },
  },
  answer_prompt: {
    description: "A paired device allows or denies a command a chat on this Mac is waiting on. The first answer wins.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string" }, prompt_id: { type: "string" }, decision: { type: "string", enum: ["allow", "deny"] },
        controller_id: { type: "string" }, controller: { type: "string" }, request_id: { type: "string" }, surface: { type: "string" },
      },
      required: ["session_id", "prompt_id", "decision", "controller_id", "request_id"],
      additionalProperties: false,
    },
  },
};

function toolList() {
  return Object.entries(TOOLS).map(([name, entry]) => ({ name, description: entry.description, inputSchema: entry.inputSchema }));
}

const shortWord = (value) => (typeof value === "string" && /^[a-z][a-z0-9_-]{0,39}$/.test(value.trim()) ? value.trim() : null);
const shortText = (value) => (typeof value === "string" && value.trim() ? value.trim().slice(0, 80) : null);

const failure = (message) => ({ isError: true, content: [{ type: "text", text: message }] });

const answered = (answer) => ({ content: [{ type: "text", text: JSON.stringify(answer) }] });

/**
 * Runs one tool of the chats mount. `continue_chat` goes to `chats.continueChat({ sessionId, text, requestId, surface,
 * actorId })`, the app's own way to send a message in a local chat, and its result carries `whenRefused`, which calls
 * `chats.takeBack({ sessionId, requestId })` when the sender stopped waiting before this Mac's answer arrived; only the chat's owner reaches this mount (the relay
 * admits nobody else), so nothing is asked on the Mac. The device tools go to `control` (`RemoteControl`): pairing asks
 * the person; stopping (`chats.stopChat({ sessionId })`) and answering a prompt of that chat (`chats.chatIdFor(sessionId)`)
 * act only for a device this Mac allowed.
 */
async function callTool(name, args, { chats, control = null }) {
  if (!Object.hasOwn(TOOLS, name)) return failure(`Unknown tool: ${name}.`);
  const input = args ?? {};
  if (name === "start_chat") return startChat(input, chats, control);
  if (name !== "continue_chat") {
    if (!control) return answered({ accepted: false, reason: "phone_control_off" });
    try {
      if (name === "pair_controller") return answered(await control.pair({ controllerId: input.controller_id, label: input.label, code: input.code, kind: input.kind }));
      if (name === "forget_controller") return answered({ accepted: control.forget(input.controller_id) });
      if (!control.allows(input.controller_id)) return answered({ accepted: false, reason: control.state().enabled ? "controller_not_paired" : "phone_control_off" });
      if (name === "answer_prompt") {
        const chatId = typeof input.session_id === "string" && chats?.chatIdFor ? chats.chatIdFor(input.session_id.trim()) : null;
        return answered(control.answerPrompt({ promptId: input.prompt_id, decision: input.decision, controllerId: input.controller_id, chatId }));
      }
      if (!chats?.stopChat || typeof input.session_id !== "string" || !input.session_id.trim()) return answered({ accepted: false, reason: "not_here" });
      const answer = await chats.stopChat({ sessionId: input.session_id.trim(), controller: shortText(input.controller) });
      if (answer?.accepted) control.touch(input.controller_id);
      return answered(answer);
    } catch (error) {
      return failure(error?.message ?? "This Mac could not do that.");
    }
  }
  if (!chats) return failure("This Mac does not take messages from other devices right now.");
  for (const key of ["session_id", "text", "request_id"]) {
    if (typeof input[key] !== "string" || !input[key].trim()) return failure(`${key} is required.`);
  }
  if (input.text.length > MAX_TEXT_CHARS) return failure(`text is longer than ${MAX_TEXT_CHARS} characters.`);
  try {
    const sent = { sessionId: input.session_id.trim(), requestId: input.request_id.trim() };
    const answer = await chats.continueChat({ ...sent, text: input.text, surface: shortWord(input.surface), actorId: shortText(input.actor_id) });
    return answer?.accepted && !answer.duplicate && chats.takeBack ? { ...answered(answer), whenRefused: () => chats.takeBack(sent) } : answered(answer);
  } catch (error) {
    return failure(error?.message ?? "This Mac could not start the message.");
  }
}

const AGENTS = new Set(LOCAL_HARNESS_IDS);
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;

/**
 * `start_chat`: a new chat from a device this Mac allowed (RFC-0171's pairing, as for stopping and answering). The
 * folder is never the caller's: the app finds it from the task and the repository named, as for a chat typed here.
 */
async function startChat(input, chats, control) {
  if (!control) return answered({ accepted: false, reason: "phone_control_off" });
  if (!control.allows(input.controller_id)) return answered({ accepted: false, reason: control.state().enabled ? "controller_not_paired" : "phone_control_off" });
  if (!chats?.startChat) return answered({ accepted: false, reason: "older_mac_app" });
  for (const key of ["text", "request_id"]) {
    if (typeof input[key] !== "string" || !input[key].trim()) return failure(`${key} is required.`);
  }
  if (input.text.length > MAX_TEXT_CHARS) return failure(`text is longer than ${MAX_TEXT_CHARS} characters.`);
  if (!AGENTS.has(input.agent)) return answered({ accepted: false, reason: "agent_not_local" });
  const repository = typeof input.repository === "string" && REPOSITORY.test(input.repository.trim()) ? input.repository.trim() : null;
  try {
    const answer = await chats.startChat({ text: input.text, requestId: input.request_id.trim(), agent: input.agent, repository, surface: shortWord(input.surface), actorId: shortText(input.actor_id) });
    if (answer?.accepted) control.touch(input.controller_id);
    return answered(answer);
  } catch (error) {
    return failure(error?.message ?? "This Mac could not start the chat.");
  }
}

/**
 * Why this Mac does not start a new chat sent from another device, or null when it does: the agent must be installed
 * and signed in here, the person must not have kept this Mac to its own chats, and the disk must not be full while the
 * cloud takes over (`cloudWhenNeeded`).
 */
function startDeclineReason({ engine, diskFull, signedIn = true }) {
  if (!signedIn) return "signed_out";
  if (!engine?.installed) return "agent_not_installed";
  if (engine.signedIn === false) return "agent_signed_out";
  if (diskFull) return "mac_busy";
  return null;
}

/**
 * Why this Mac does not stop the run of the conversation `synced` from another device, or null when it does: only an
 * app chat this Mac still syncs and runs now.
 */
function stopDeclineReason({ synced, chat, running }) {
  if (!synced) return "not_synced_here";
  if (synced.origin !== "app") return "terminal";
  if (!chat) return "not_here";
  if (!running) return "not_running";
  return null;
}

/**
 * Why this Mac does not run a message sent from another device to the conversation `synced` (`LocalSync.syncedAs`),
 * or null when it does: only an app chat this Mac still syncs, that has not continued in the cloud and is not running.
 */
function declineReason({ synced, chat, running }) {
  if (!synced) return "not_synced_here";
  if (synced.origin !== "app") return "terminal";
  if (!chat) return "not_here";
  if (chat.lifted) return "continues_in_cloud";
  if (running) return "running";
  return null;
}

module.exports = { CHATS_ROOT, CHATS_LABEL, TOOLS, toolList, callTool, declineReason, stopDeclineReason, startDeclineReason };
