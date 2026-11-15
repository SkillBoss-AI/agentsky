"use strict";

const path = require("node:path");
const appTools = require("./app-tools");
const deviceTools = require("./device-control-tools");
const { randomUUID, createHash } = require("node:crypto");
// Call-note queries are checked by the Meetings device plugin, which the app hands over once it has loaded it. Until
// then nothing is checked here: without the plugin the app's call-notes host itself refuses every call.
let noteQuery = () => {};
/** The Meetings plugin's call-note query check (meetings.notes@1 noteQuery). */
function setNoteQuery(check) { noteQuery = check; }
const { isProtectedRoot } = require("./protected-paths");

/** The root a mount carries when it is this Mac's apps and files (local chats, call notes, uploads, saves, local git). */
const HOST_ROOT = "host:";
const HOST_LABEL = "This Mac's apps and files";
const HOST_ENDED = "This Mac's apps and files are no longer lent to this task. Ask the person again.";

const MAX_RESULT_BYTES = 950_000;
const PREVIEW_CHARS = 600;
const MAX_PROMPT_CHARS = 100_000;
const DEFAULT_EVENTS = 50;
const { isLocalHarness, harnessName, LOCAL_HARNESS_IDS } = require("../../shared/local-run.cjs");
const SOURCES = ["file", "artifact", "session_file"];

class HostRefusal extends Error {}

class ToolContent {
  constructor(content) { this.content = content; }
}

function tool(description, properties = {}, required = [], change = null, prepare = null) {
  return { description, inputSchema: { type: "object", properties, required, additionalProperties: false }, change, prepare, plugin: null };
}

const of = (plugin, tools) => Object.fromEntries(Object.entries(tools).map(([name, entry]) => [name, { ...entry, plugin }]));

const text = (description) => ({ type: "string", description });
const ASKS = " Requires permission on this Mac; an existing Settings authorization runs it without another prompt.";

function str(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new HostRefusal(`${name} is required.`);
  return value.trim();
}

/** An absolute folder outside the protected roots; the person still sees it in the question. */
function folderArg(value, name = "folder") {
  const folder = str(value, name);
  if (!path.isAbsolute(folder) || path.normalize(folder) !== folder) throw new HostRefusal(`${name} must be a normalized absolute path on this Mac.`);
  if (isProtectedRoot(folder)) throw new HostRefusal("That protected folder is never available through This Mac.");
  return folder;
}

function agentArg(value) {
  if (value === undefined || value === null || value === "") return null;
  if (!isLocalHarness(value)) throw new HostRefusal("agent must be claude_code or codex.");
  return value;
}

function chatEntry(host, chatId) {
  const entry = host.listChats().find((candidate) => candidate.chatId === chatId);
  if (!entry) throw new HostRefusal(`No local chat ${chatId} on this Mac. Call list_local_chats.`);
  return entry;
}

function chatInScope(entry, options) {
  if (!options) return entry;
  const { authorization, pathAllowed } = options;
  const owned = !entry.ownerUserId || entry.ownerUserId === authorization?.ownerId;
  if (owned && (entry.workspace || null) === (authorization?.workspace || null) && typeof entry.folder === "string" && pathAllowed?.(entry.folder)) return entry;
  throw Object.assign(new Error("This chat is outside what Settings › This Mac allows."), { code: "required_action" });
}

function goalAction(args) {
  if (!["set", "pause", "resume", "clear"].includes(args.action)) throw new HostRefusal("action must be set, pause, resume or clear.");
  return args.action;
}

function cursorArg(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !/^\d{1,15}$/.test(value)) throw new HostRefusal("before must be the earlier value from the previous read_local_chat.");
  return Number(value);
}

function imageSource(args, host, options) {
  if ((args.chat_id === undefined) === (args.session_id === undefined)) throw new HostRefusal("Pass chat_id or session_id, not both.");
  if (args.chat_id !== undefined) return { chat: chatInScope(chatEntry(host, str(args.chat_id, "chat_id")), options) };
  const sessionId = str(args.session_id, "session_id");
  if (!options) return { sessionId };
  const chat = host.chatForSession(sessionId);
  if (!chat) throw Object.assign(new Error("This session is outside what Settings › This Mac allows."), { code: "required_action" });
  return { chat: chatInScope(chat, options) };
}

function publicChat(entry, host) {
  return {
    chat_id: entry.chatId, agent: entry.agent, folder: entry.folder ?? null, title: entry.title ?? null,
    updated_at: entry.updatedAt ? new Date(entry.updatedAt).toISOString() : null,
    resumable: Boolean(entry.cliSessionId), running: host.running(entry.chatId), permission_mode: entry.permissionMode ?? null,
    continues_in_cloud: entry.lifted ? { thread_id: entry.lifted.threadId, session_id: entry.lifted.sessionId } : null,
  };
}

function noteFile(host, value) {
  const file = str(value, "file");
  const note = host.callNotes.list().find((entry) => entry.file === file);
  if (!note) throw new HostRefusal("No call note with that file on this Mac. Call list_call_notes.");
  return note;
}

function noteSave(args, reader = "read_call_note") {
  if (typeof args.content !== "string" || args.content.length > 1_048_576) throw new HostRefusal("content must be the note's text, at most 1048576 characters.");
  if (typeof args.sha !== "string" || !/^[a-f0-9]{64}$/.test(args.sha)) throw new HostRefusal(`sha must be the SHA-256 returned by ${reader}. Read the note before saving.`);
  return { content: args.content, sha: args.sha };
}

function noteName(args) {
  const name = typeof args.name === "string" ? args.name.trim() : "";
  if (!name || name.length > 120) throw new HostRefusal("name must be a person's name of at most 120 characters.");
  return name;
}

function saveSource(args) {
  if (!SOURCES.includes(args.source)) throw new HostRefusal(`source must be one of ${SOURCES.join(", ")}.`);
  if (args.source === "session_file") {
    return { source: "session_file", sessionId: str(args.session_id, "session_id"), place: args.place === "shared" ? "shared" : "workspace", path: str(args.path, "path") };
  }
  return { source: args.source, id: str(args.id, "id"), name: typeof args.name === "string" ? args.name : null };
}

const TOOLS = {
  ...of("apps", appTools.TOOLS),
  ...deviceTools.TOOLS,
  ...of("meetings", {
  list_call_notes: tool("List the call notes kept on this Mac (including ones never uploaded), with their follow-up state and the people each call was with or discussed. Optional q searches note text and observed meeting metadata: participants, times, topics, screen shares and presented documents. Use with for \"my calls with a person\" and about for \"calls about a person\". People can be estimates: each row carries its confidence and evidence.", {
    q: { type: "string", maxLength: 512, description: "Case-insensitive text contained in the meeting note or its metadata; omit to list all notes." },
    with: { type: "string", maxLength: 512, description: "Part of a name or email of someone on the call, known or estimated." },
    about: { type: "string", maxLength: 512, description: "Part of a name or email of someone the call discussed, or any text said on it." },
  }),
  read_call_note: tool("Read one call note kept on this Mac, with its SHA-256 for save_call_note.", { file: text("The note's file from list_call_notes.") }, ["file"]),
  save_call_note: tool("Save a call note on this Mac only if its SHA-256 still matches the one read. A conflict keeps the newer text; read it again before retrying." + ASKS, {
    file: text("The note's file from list_call_notes."),
    content: text("The complete replacement note text, including an empty string to clear it."),
    sha: text("The SHA-256 returned by read_call_note."),
  }, ["file", "content", "sha"], async (args, host) => {
    const note = noteFile(host, args.file);
    const { content } = noteSave(args);
    return `Save changes to the call note “${note.title || path.basename(note.file)}” on this Mac.\n\n${content.slice(0, PREVIEW_CHARS)}${content.length > PREVIEW_CHARS ? "…" : ""}`;
  }),
  read_own_call_note: tool("Read only the person's own notes, the text under a call note's machine-written region, with their SHA-256 for save_own_call_note. Use it during a call: the region rewrites every few seconds, so read_call_note's SHA-256 goes stale. A note with no such region is refused; use read_call_note.", { file: text("The note's file from list_call_notes.") }, ["file"]),
  save_own_call_note: tool("Replace only the person's own notes under a call note's machine-written region, only if their SHA-256 still matches the one read. Reliable during a call: the region is left as the call wrote it and its rewrites never conflict. A conflict means the person's notes changed; read them again before retrying." + ASKS, {
    file: text("The note's file from list_call_notes."),
    content: text("The complete replacement for the person's own notes, including an empty string to clear them."),
    sha: text("The SHA-256 returned by read_own_call_note."),
  }, ["file", "content", "sha"], async (args, host) => {
    const note = noteFile(host, args.file);
    const { content } = noteSave(args, "read_own_call_note");
    return `Replace your own notes in the call note “${note.title || path.basename(note.file)}” on this Mac. The call's transcript above them stays as it is.\n\n${content.slice(0, PREVIEW_CHARS)}${content.length > PREVIEW_CHARS ? "…" : ""}`;
  }),
  name_call_note: tool("Record who a call was with, when nothing on this Mac could say or the name is wrong. Writes the name through the note, its facts and metadata, and replaces any name already there." + ASKS, {
    file: text("The note's file from list_call_notes."),
    name: text("The person's name, at most 120 characters."),
  }, ["file", "name"], async (args, host) => {
    const note = noteFile(host, args.file);
    return `Record that the call “${note.title || path.basename(note.file)}” was with ${noteName(args)}.`;
  }),
  publish_call_note: tool("Publish a call note as its existing shared Library artifact, or create that artifact if it has none. Uses the note's original account and workspace; refuses Only on this Mac. Returns artifactId and workspace." + ASKS, {
    file: text("The note's file from list_call_notes."),
  }, ["file"], async (args, host) => {
    const note = noteFile(host, args.file);
    return `Publish the call note “${note.title || path.basename(note.file)}” to its original account and workspace as a shared Library document.`;
  }),
  read_call_note_facts: tool("Read a call note's facts for programs: app, times, the calendar meeting and attendees, the contact a call with no calendar entry was with, the transcript by side, the summary, and which plugins received it.", { file: text("The note's file from list_call_notes.") }, ["file"]),
  run_call_follow_up: tool("Run the person's local agent follow-up on a call note (the agent chosen in Call notes settings), or resume it." + ASKS, {
    file: text("The note's file from list_call_notes."),
    resume: { type: "boolean", description: "Resume an earlier follow-up instead of starting one. If it continued in the cloud, read the same cloud result back into its original note without starting another agent." },
  }, ["file"], async (args, host) => {
    const note = noteFile(host, args.file);
    return `${args.resume === true ? "Resume" : "Run"} the agent follow-up on the call note “${note.title || path.basename(note.file)}”.`;
  }),
  delete_call_note: tool("Delete a call note and its recording from this Mac. The copy in the workspace's files stays." + ASKS, {
    file: text("The note's file from list_call_notes."),
  }, ["file"], async (args, host) => {
    const note = noteFile(host, args.file);
    return `Delete the call note “${note.title || path.basename(note.file)}” and its recording from this Mac. This cannot be undone.`;
  }),
  }),
  ...of("wechat", {
  wechat_status: tool("The WeChat reader on this Mac: whether it is on, signed in, and when it last sent messages to the workspace's CRM, when the workspace has one. contactsUnreadable means names show as WeChat ids until the keys are imported again."),
  wechat_chats: tool("The WeChat chats the reader on this Mac can open: account, chat, name, group or not, last message time."),
  wechat_messages: tool("Read one WeChat chat on this Mac: its messages since a time, oldest first (sender, direction, time, text). Only chats the reader reads; take the chat from wechat_chats." + ASKS, {
    chat: text("The chat's id, table or name from wechat_chats."),
    since: text("ISO time to read from; default a day ago."),
    limit: { type: "integer", description: "At most this many messages (default 100, max 500)." },
  }, ["chat"], async (args) => `Read the WeChat chat “${str(args.chat, "chat")}” on this Mac.`),
  wechat_sweep_now: tool("Have the WeChat reader send new messages to the workspace now instead of waiting for its next pass." + ASKS, {}, [], async () => "Send new WeChat messages from this Mac to the workspace now."),
  }),
  ...of("crm", {
  crm_status: tool("The CRM plugin on this Mac: its meeting destination, whether it is on and whether that destination installed a CRM. Chats and message sync keep their existing workspace."),
  crm_send_call_note: { ...tool("Send one call note to the workspace's CRM now, or again: the CRM decides who was on it and what to keep. Runs without a prompt for this Mac owner's own agents while Settings automation is on; anyone else needs permission on this Mac.", {
    file: text("The note's file from list_call_notes."),
  }, ["file"], async (args, host, prepared) => {
    const note = noteFile(host, args.file);
    return `Send the call note “${note.title || path.basename(note.file)}” to ${prepared.workspaceName || prepared.workspace || "your workspace"}’s CRM. Unknown participants stay pending until you confirm who they are.`;
  }, async (args, host, options) => host.crm().prepareCallNote(noteFile(host, args.file).file, ...(options ? [options] : []))), ownerKey: true },
  }),
  local_agents: tool("Which local agents this Mac has: Claude Code and Codex, whether each is installed and signed in, its subscriptionRoutes (model → provider and native signInAgent), and the engines whose instructions and MCP servers could be imported into a cloud agent."),
  local_agent_models: tool("The models and thinking levels a local agent on this Mac can run with, as start_local_chat takes them: [{ id, name, group?, signInAgent?, efforts }], with readable names, provider groups and the native login each cross-provider model uses, and native_default { model, name, effort }: what the agent runs when nothing is pinned, each null when unconfirmed. Subscription choices come from the native CLI; AgentSky credits choices come from the platform offer for this harness.", {
    agent: { type: "string", enum: [...LOCAL_HARNESS_IDS], description: "Which agent (default claude_code)." },
  }),
  list_local_chats: tool("List the person's local Claude Code and Codex chats in the AgentSky Mac app: id, agent, folder, title, whether it is running, and whether it already continues in the cloud."),
  search_local_chats: tool("Search visible local App chat messages, including Mac-only chats, through the current workspace/folder grant. Does not search private harness directories or upload transcripts. Follow nextCursor until null; partial names skipped sources.", {
    q: { type: "string", maxLength: 512, description: "At least 3 characters, or 2 CJK characters; double quotes match an exact phrase." },
    cursor: { type: "string", description: "The exact nextCursor from the previous page." },
    limit: { type: "integer", minimum: 1, maximum: 50 },
  }, ["q"]),
  read_local_chat: tool("Read a local chat's history, newest page first, oldest event first within a page. A page can hold fewer than `limit` events. To read further back, pass the returned `earlier` as `before` until it is null. Under a Settings authorization, only chats in the granted workspace and folders.", {
    chat_id: text("The chat_id from list_local_chats."),
    limit: { type: "integer", description: `Return at most this many events (default ${DEFAULT_EVENTS}, max 500).` },
    before: text("The exact `earlier` from the previous read; omit for the latest events."),
  }, ["chat_id"]),
  local_chat_goal: tool("A local chat's goal: { objective, status (active, paused, completed), iteration, max_iterations }, or null when it has none. Under a Settings authorization, only chats in the granted workspace and folders.", {
    chat_id: text("The chat_id from list_local_chats."),
  }, ["chat_id"]),
  read_local_chat_thread: tool("The cloud thread a local chat syncs to: thread_id, session_id and workspace, all null until it has synced, and while it is left out of sync, Only on this Mac is on or the Mac is signed out. Under a Settings authorization, only chats in the granted workspace and folders.", {
    chat_id: text("The chat_id from list_local_chats."),
  }, ["chat_id"]),
  read_local_chat_tool_images: tool("Read a picture one tool call returned, from the transcript on this Mac: one image per call, with image_count for the rest, and image_count 0 when the call has none or its transcript is not here. Takes a local chat_id, or the session_id of a synced conversation. Under a Settings authorization, only chats in the granted workspace and folders.", {
    chat_id: text("The chat_id from list_local_chats."),
    session_id: text("Instead of chat_id: the cloud session of a conversation synced from this Mac."),
    call_id: text("The tool call's id, from the event in read_local_chat or the session's transcript."),
    index: { type: "integer", minimum: 0, description: "Which of the call's pictures (default 0, the first)." },
  }, ["call_id"]),
  start_local_chat: tool("Start a new local chat, or send the next message to an existing one, with the person's own Claude Code or Codex in a folder on this Mac. Returns at once; read_local_chat shows the answer." + ASKS, {
    prompt: text("What the local agent should do."),
    chat_id: text("Continue this existing local chat (its agent and folder are kept)."),
    agent: { type: "string", enum: [...LOCAL_HARNESS_IDS], description: "For a new chat: which agent (default claude_code)." },
    folder: text("For a new chat: the absolute folder it works in."),
    model: text("A model id from local_agent_models, kept for the chat's next messages; empty string restores the current funding source's default."),
    effort: text("One of the selected model's efforts from local_agent_models; empty string restores the default."),
  }, ["prompt"], async (args, host) => {
    if (args.chat_id) {
      const entry = chatEntry(host, str(args.chat_id, "chat_id"));
      return `${harnessName(entry.agent)} continues “${entry.title ?? "Local chat"}” in ${entry.folder} with:\n\n${String(args.prompt).slice(0, PREVIEW_CHARS)}`;
    }
    return `${harnessName(agentArg(args.agent) ?? "claude_code")} starts a new local chat in ${folderArg(args.folder)} with:\n\n${String(args.prompt).slice(0, PREVIEW_CHARS)}`;
  }),
  stop_local_chat: tool("Stop a local chat's running turn or pending start without deleting its conversation." + ASKS, {
    chat_id: text("The chat_id from list_local_chats."),
  }, ["chat_id"], async (args, host) => {
    const entry = chatEntry(host, str(args.chat_id, "chat_id"));
    return `Stop the local chat “${entry.title ?? "Local chat"}” (${entry.folder}). Its conversation stays on this Mac.`;
  }),
  set_local_chat_engine: tool("Save a local chat's model and thinking level without sending a message or starting a turn. Use local_agent_models for the choices; empty strings restore the current funding source's defaults. AgentSky credits selections are validated against the current platform offer." + ASKS, {
    chat_id: text("The chat_id from list_local_chats."),
    model: text("The model id from local_agent_models, or an empty string for the default."),
    effort: text("The model's thinking level from local_agent_models, or an empty string for the default."),
  }, ["chat_id", "model", "effort"], async (args, host) => {
    const entry = chatEntry(host, str(args.chat_id, "chat_id"));
    const picked = chatEngineArgs(args);
    return `Set the model to “${picked.model ?? "Default"}” and thinking level to “${picked.effort ?? "Default"}” for the local chat “${entry.title ?? "Local chat"}”. No message is sent.`;
  }),
  set_local_chat_goal: tool("Give a local chat a goal it keeps working toward on its own, turn after turn, until the agent says it is done or blocked (at most 20 turns), or pause, resume or clear that goal. Setting or resuming starts a turn when none is running. Read it with local_chat_goal." + ASKS, {
    chat_id: text("The chat_id from list_local_chats."),
    action: { type: "string", enum: ["set", "pause", "resume", "clear"], description: "set replaces any goal with objective; pause stops after the running turn; resume continues a paused goal; clear removes it." },
    objective: text("What done looks like. Required for set."),
  }, ["chat_id", "action"], async (args, host) => {
    const entry = chatEntry(host, str(args.chat_id, "chat_id"));
    const title = entry.title ?? "Local chat";
    switch (goalAction(args)) {
      case "set": return `Give the local chat “${title}” the goal:\n\n${str(args.objective, "objective").slice(0, PREVIEW_CHARS)}\n\nIt keeps working on its own until the goal is met, for at most 20 turns.`;
      case "pause": return `Pause the goal of the local chat “${title}”.`;
      case "resume": return `Resume the goal of the local chat “${title}”; it keeps working on its own.`;
      default: return `Clear the goal of the local chat “${title}”.`;
    }
  }),
  rename_local_chat: tool("Rename a local chat in the AgentSky Mac app." + ASKS, {
    chat_id: text("The chat_id from list_local_chats."),
    title: text("The new title."),
  }, ["chat_id", "title"], async (args, host) => {
    const entry = chatEntry(host, str(args.chat_id, "chat_id"));
    return `Rename the local chat “${entry.title ?? "Local chat"}” to “${str(args.title, "title").slice(0, 200)}”.`;
  }),
  change_local_chat_folder: tool("Point a local chat at another folder on this Mac; its next message runs there." + ASKS, {
    chat_id: text("The chat_id from list_local_chats."),
    folder: text("The absolute folder it should work in."),
  }, ["chat_id", "folder"], async (args, host) => {
    const entry = chatEntry(host, str(args.chat_id, "chat_id"));
    return `Move the local chat “${entry.title ?? "Local chat"}” from ${entry.folder} to ${folderArg(args.folder)}.`;
  }),
  delete_local_chat: tool("Delete a local chat from the AgentSky Mac app, stopping it if it is running. The local agent's own session files stay." + ASKS, {
    chat_id: text("The chat_id from list_local_chats."),
  }, ["chat_id"], async (args, host) => {
    const entry = chatEntry(host, str(args.chat_id, "chat_id"));
    return `Delete the local chat “${entry.title ?? "Local chat"}” (${entry.folder})${host.running(entry.chatId) ? ", stopping it first" : ""}. This cannot be undone.`;
  }),
  continue_local_chat_in_cloud: tool("Continue a local chat in a new cloud thread: the same agent picks up the exact conversation (its session files are sent), the other agent starts from its transcript. Optionally copies the chat's folder too. The app checks files before stopping a running turn and resumes it on a definitive transfer failure. Returns the new thread and session." + ASKS, {
    chat_id: text("The chat_id from list_local_chats."),
    agent_type: { type: "string", enum: [...LOCAL_HARNESS_IDS], description: "Which agent continues it (default: the chat's own agent). A different agent uses its cloud default model and thinking level." },
    copy_folder: { type: "boolean", description: "Also copy the chat's folder into the cloud workspace (default false)." },
  }, ["chat_id"], async (args, host, _prepared, options) => {
    const plan = await liftPlan(args, host, options);
    const files = plan.native ? plan.preview.sessionFiles.map((file) => file.path).join("\n") : plan.preview.transcript.path;
    const folder = args.copy_folder === true && plan.preview.folder && !plan.preview.folder.error ? `\n\nThe folder ${plan.preview.folder.path} is copied too (${plan.preview.folder.files} files).` : "";
    const running = plan.running ? "\n\nIts running turn stops only after the app checks its files. A definitive transfer failure resumes it on this Mac." : "";
    return `“${plan.entry.title ?? "Local chat"}” continues in the cloud with ${harnessName(plan.agentType)}${plan.native ? "" : ", using its cloud default model and thinking level"}. Sent from this Mac:\n${files}${folder}${running}`;
  }),
  upload_to_workspace_files: tool("Upload files or folders from this Mac to the workspace's files (any size or type). Uploads continue in the background; upload_status shows them." + ASKS, {
    paths: { type: "array", items: { type: "string" }, description: "Absolute paths of files or folders on this Mac (at most 50)." },
  }, ["paths"], async (args) => `Upload to the workspace's files:\n${uploadPaths(args).join("\n")}`),
  upload_status: tool("The uploads from this Mac to the workspace's files: queued, sending, done or failed."),
  save_to_mac: tool("Save a workspace file (source file, id), a published artifact as its export (source artifact, id) or a file from a session's workspace (source session_file, session_id, path) into the Downloads folder on this Mac. Never overwrites: a taken name gets a number." + ASKS, {
    source: { type: "string", enum: SOURCES, description: "What to save." },
    id: text("The file id (file_…) or artifact id."),
    name: text("The name to save it under (default: its own name)."),
    session_id: text("For session_file: the session."),
    path: text("For session_file: the file's path in that session's workspace."),
    place: { type: "string", enum: ["workspace", "shared"], description: "For session_file: the session's workspace (default) or its shared files." },
  }, ["source"], async (args) => {
    const what = saveSource(args);
    return what.source === "session_file"
      ? `Save ${what.path} from session ${what.sessionId} into Downloads on this Mac.`
      : `Save the ${what.source} ${what.id}${what.name ? ` (“${what.name}”)` : ""} into Downloads on this Mac.`;
  }),
  inspect_local_repo: tool("Inspect a git folder on this Mac: its GitHub repository, branch, unpushed commits and whether it has uncommitted changes.", {
    folder: text("The folder's absolute path."),
  }, ["folder"]),
  apply_changes_to_folder: tool("Apply a cloud session's changes to a git folder on this Mac (git apply; nothing changes when any of it does not fit)." + ASKS, {
    folder: text("The folder's absolute path."),
    session_id: text("The session whose changes to apply."),
    repo: text("The repository's name in that session's workspace, when it has several."),
  }, ["folder", "session_id"], async (args) => `Apply the changes from session ${str(args.session_id, "session_id")} to ${folderArg(args.folder)}.`),
  open_pull_request: tool("Open a GitHub pull request from a cloud session's work through this Mac's git and GitHub sign-in: pushes a branch from the folder and opens the pull request (or GitHub's compare page when gh is not signed in)." + ASKS, {
    folder: text("The local clone's absolute path."),
    repo_full_name: text("owner/name of the GitHub repository the folder is."),
    session_id: text("The session whose work becomes the pull request."),
    repo: text("The repository's name in that session's workspace, when it has several."),
    title: text("The pull request's title."),
    body: text("The pull request's description."),
  }, ["folder", "repo_full_name", "session_id", "title"], async (args) => `Push the work of session ${str(args.session_id, "session_id")} from ${folderArg(args.folder)} and open a pull request on ${str(args.repo_full_name, "repo_full_name")}: “${str(args.title, "title")}”.`),
  local_sync_status: tool("Whether this Mac syncs its local agent sessions to the workspace, and how far it has got."),
  local_sync_now: tool("Sync local sessions as configured. Optional chat_id syncs one registered app chat once without discovering other transcripts or enabling background sync; requires workspace/folder device authorization, and respects Mac-only mode and explicit exclusions. Export local services only with include_local_services and separate local_services_export authority." + ASKS, { chat_id: text("An existing chat_id from list_local_chats; sync only this chat's main native session once, without changing background settings."), include_local_services: { type: "boolean" } }, [], async () => "Sync this Mac's local agent sessions to the workspace now."),
  scan_importable: tool("Scan this Mac for what can be brought to AgentSky: local agents, their skills, instructions, MCP servers and tool keys (names only; nothing is sent)."),
};

/** Which plan the lift would follow: the chat, its preview, and whether it continues natively. */
async function liftPlan(args, host, options) {
  if (options && !options.isCurrent()) throw Object.assign(new Error("Mac authorization changed."), { code: "required_action" });
  const chatId = str(args.chat_id, "chat_id");
  const entry = chatEntry(host, chatId);
  if (entry.lifted) throw new HostRefusal("This chat already continues in the cloud.");
  const running = host.running(chatId);
  const available = await host.liftAvailability(chatId, ...(options ? [options] : []));
  if (options && !options.isCurrent()) throw Object.assign(new Error("Mac authorization changed."), { code: "required_action" });
  if (!available) throw new HostRefusal("Continuing in the cloud is not available for this account.");
  const agentType = agentArg(args.agent_type) ?? entry.agent;
  const selection = agentType !== entry.agent ? { model: null, effort: null } : undefined;
  const preview = await host.cloudLift.preview(chatId, available, selection, ...(options ? [options] : []));
  if (options && !options.isCurrent()) throw Object.assign(new Error("Mac authorization changed."), { code: "required_action" });
  const native = agentType === preview.agent;
  if (native && !preview.fitsNatively) throw new HostRefusal(`The ${preview.label} session is too large to send; continue with ${preview.otherLabel} from its transcript instead.`);
  return { entry, preview, agentType, native, running };
}

function engineArgs(args) {
  const picked = {};
  for (const key of ["model", "effort"]) {
    if (args[key] === undefined) continue;
    if (typeof args[key] !== "string" || args[key].length > 100) throw new HostRefusal(`${key} must be a short string.`);
    picked[key] = args[key];
  }
  return picked;
}

function chatEngineArgs(args) {
  const picked = engineArgs(args);
  if (!("model" in picked) || !("effort" in picked)) throw new HostRefusal("model and effort are required; use empty strings for the defaults.");
  return { model: picked.model || null, effort: picked.effort || null };
}

function uploadPaths(args) {
  if (!Array.isArray(args.paths) || args.paths.length === 0) throw new HostRefusal("paths must list at least one absolute path.");
  if (args.paths.length > 50) throw new HostRefusal("paths may list at most 50 entries.");
  return args.paths.map((entry) => folderArg(entry, "each path"));
}

function withReceipt(value, ownerResult) {
  return ownerResult?.committed === true && ownerResult.receipt && typeof ownerResult.receipt === "object" ? { ...value, committed: true, receipt: ownerResult.receipt } : value;
}

async function run(name, args, host, appAuthorization, prepared, isCurrent = () => true, permit = null) {
  const options = permit ? { isCurrent, authorization: permit.authorization, pathAllowed: permit.pathAllowed, destinationAllowed: permit.destinationAllowed, folderRoots: permit.folderRoots, hasAuthority: permit.hasAuthority, ...(name === "upload_to_workspace_files" && typeof permit.lifetimeCurrent === "function" ? { lifetimeCurrent: permit.lifetimeCurrent } : {}), includeLocalServices: name === "local_sync_now" && args.include_local_services === true, ...(name === "local_sync_now" && args.chat_id !== undefined ? { chatId: str(args.chat_id, "chat_id") } : {}) } : undefined;
  if (deviceTools.TOOLS[name]) return deviceTools.run(name, args, host, { isCurrent, lifetimeCurrent: permit?.lifetimeCurrent, authorization: permit?.authorization, pathAllowed: permit?.pathAllowed, destinationAllowed: permit?.destinationAllowed, folderRoots: permit?.folderRoots });
  if (appTools.TOOLS[name]) return appTools.run(name, args, host, appAuthorization, { isCurrent, ownerDefault: permit?.personalDefault === true, change: Boolean(TOOLS[name].change) });
  switch (name) {
    case "local_agents": return { engines: await host.detectEngines(), importable: host.importableAgents() };
    case "local_agent_models": return { agent: agentArg(args.agent) ?? "claude_code", models: await host.localModels(agentArg(args.agent) ?? "claude_code"), native_default: await host.localNativeDefault?.(agentArg(args.agent) ?? "claude_code") ?? null };
    case "search_local_chats": return host.searchChats(args, options);
    case "list_local_chats": return { chats: host.listChats().map((entry) => publicChat(entry, host)) };
    case "read_local_chat": {
      const entry = chatInScope(chatEntry(host, str(args.chat_id, "chat_id")), options);
      const limit = Math.min(Math.max(Number.isInteger(args.limit) ? args.limit : DEFAULT_EVENTS, 1), 500);
      const { events, earlier } = await host.readChat(entry.chatId, cursorArg(args.before));
      const kept = events.slice(-limit);
      return { chat: publicChat(entry, host), events: kept, earlier: kept.length < events.length ? String(kept[0].rowId - 1) : earlier ?? null };
    }
    case "read_local_chat_thread": {
      const entry = chatInScope(chatEntry(host, str(args.chat_id, "chat_id")), options);
      const mirror = host.localThread(entry, ...(options ? [options] : []));
      return { chat_id: entry.chatId, thread_id: mirror?.playgroundId ?? null, session_id: mirror?.sessionId ?? null, workspace: mirror?.workspace || null };
    }
    case "read_local_chat_tool_images": {
      const callId = str(args.call_id, "call_id");
      const index = args.index ?? 0;
      if (!Number.isInteger(index) || index < 0) throw new HostRefusal("index must be a whole number from 0.");
      const images = await host.toolImages({ ...imageSource(args, host, options), callId });
      if (!images.length) return { call_id: callId, image_count: 0 };
      const image = images[index];
      if (!image) throw new HostRefusal(`This call has ${images.length} picture${images.length === 1 ? "" : "s"}; index starts at 0.`);
      if (image.data.length > MAX_RESULT_BYTES - 1_000) throw new HostRefusal("That picture is too large to send from this Mac.");
      return new ToolContent([{ type: "image", data: image.data, mimeType: image.mediaType }, { type: "text", text: JSON.stringify({ call_id: callId, index, image_count: images.length, media_type: image.mediaType }) }]);
    }
    case "start_local_chat": {
      const prompt = str(args.prompt, "prompt");
      if (prompt.length > MAX_PROMPT_CHARS) throw new HostRefusal(`prompt is longer than ${MAX_PROMPT_CHARS} characters.`);
      if (args.chat_id) {
        const entry = chatEntry(host, str(args.chat_id, "chat_id"));
        const started = await host.startLocalChat({ chatId: entry.chatId, agent: entry.agent, folder: entry.folder, picked: true, text: prompt, cliSessionId: entry.cliSessionId ?? null, ...engineArgs(args) }, ...(options ? [options] : []));
        return withReceipt({ chat_id: entry.chatId, folder: started?.folder ?? entry.folder, started: started?.started !== false, ...(started?.stopped === true ? { stopped: true } : {}) }, started);
      }
      const chatId = randomUUID();
      const started = await host.startLocalChat({ chatId, agent: agentArg(args.agent) ?? "claude_code", folder: folderArg(args.folder), picked: true, text: prompt, cliSessionId: null, ...engineArgs(args) }, ...(options ? [options] : []));
      return withReceipt({ chat_id: chatId, folder: started?.folder ?? args.folder, started: started?.started !== false, ...(started?.stopped === true ? { stopped: true } : {}) }, started);
    }
    case "continue_local_chat_in_cloud": {
      const plan = await liftPlan(args, host, options);
      if (!isCurrent()) throw new HostRefusal(HOST_ENDED);
      const lifted = await host.cloudLift.lift(plan.entry.chatId, { agentType: plan.agentType, copyFolder: args.copy_folder === true, ...(options ?? {}) });
      return withReceipt({ thread_id: lifted.threadId, session_id: lifted.sessionId, mode: lifted.mode, agent_type: lifted.agentType, folder_copied_as: lifted.folderName ?? null }, lifted);
    }
    case "list_call_notes": {
      noteQuery(args);
      return { notes: host.callNotes.list(args) };
    }
    case "read_call_note": {
      const note = noteFile(host, args.file);
      const content = host.callNotes.read(note.file);
      return { file: note.file, content, sha: content === null ? null : createHash("sha256").update(content, "utf8").digest("hex") };
    }
    case "save_call_note": return host.callNotes.save(noteFile(host, args.file).file, noteSave(args));
    case "read_own_call_note": {
      const note = noteFile(host, args.file);
      return { file: note.file, ...host.callNotes.readOwn(note.file) };
    }
    case "save_own_call_note": return host.callNotes.saveOwn(noteFile(host, args.file).file, noteSave(args, "read_own_call_note"));
    case "name_call_note": return host.callNotes.name(noteFile(host, args.file).file, noteName(args), ...(options ? [options] : []));
    case "publish_call_note": return host.callNotes.publish(noteFile(host, args.file).file, ...(options ? [options] : []));
    case "read_call_note_facts": {
      const note = noteFile(host, args.file);
      return { file: note.file, facts: host.callNotes.facts(note.file) };
    }
    case "run_call_follow_up": {
      const result = await host.callNotes.followUp(noteFile(host, args.file).file, args.resume === true, ...(options ? [options] : []));
      return withReceipt({ follow_up: result }, result);
    }
    case "stop_local_chat": return host.stopChat(chatEntry(host, str(args.chat_id, "chat_id")).chatId);
    case "set_local_chat_engine": return host.setChatEngine(chatEntry(host, str(args.chat_id, "chat_id")).chatId, chatEngineArgs(args));
    case "local_chat_goal": return { goal: host.chatGoal.read(chatInScope(chatEntry(host, str(args.chat_id, "chat_id")), options).chatId) ?? null };
    case "set_local_chat_goal": {
      const chatId = chatInScope(chatEntry(host, str(args.chat_id, "chat_id")), options).chatId;
      const action = goalAction(args);
      if (action === "set") return { goal: await host.chatGoal.set(chatId, str(args.objective, "objective")) };
      if (action === "pause") return { goal: host.chatGoal.pause(chatId) };
      if (action === "resume") return { goal: await host.chatGoal.resume(chatId) };
      return { goal: host.chatGoal.clear(chatId) };
    }
    case "rename_local_chat": return host.renameChat(chatEntry(host, str(args.chat_id, "chat_id")).chatId, str(args.title, "title").slice(0, 200));
    case "change_local_chat_folder": return host.moveChat(chatEntry(host, str(args.chat_id, "chat_id")).chatId, folderArg(args.folder));
    case "delete_local_chat": return host.deleteChat(chatEntry(host, str(args.chat_id, "chat_id")).chatId);
    case "delete_call_note": return host.callNotes.remove(noteFile(host, args.file).file);
    case "upload_to_workspace_files": {
      const result = await host.drive.add(uploadPaths(args), ...(options ? [options] : []));
      return withReceipt({ queued: result }, result);
    }
    case "upload_status": return { uploads: await host.drive.list(...(options ? [options] : [])) };
    case "save_to_mac": {
      const what = saveSource(args);
      if (what.source === "session_file") return host.saveSessionFile({ sessionId: what.sessionId, source: what.place, path: what.path }, ...(options ? [options] : []));
      return what.source === "file" ? host.saveFile(what.id, what.name, ...(options ? [options] : [])) : host.saveArtifact(what.id, what.name, ...(options ? [options] : []));
    }
    case "inspect_local_repo": return host.repos.inspect(folderArg(args.folder));
    case "apply_changes_to_folder": return host.repos.applyToFolder({ folder: folderArg(args.folder), sessionId: str(args.session_id, "session_id"), name: args.repo }, ...(options ? [options] : []));
    case "open_pull_request": return host.repos.createPullRequest({
      folder: folderArg(args.folder), repoFullName: str(args.repo_full_name, "repo_full_name"), sessionId: str(args.session_id, "session_id"),
      repo: args.repo, title: str(args.title, "title"), body: typeof args.body === "string" ? args.body : "",
    }, ...(options ? [options] : []));
    case "wechat_status": return host.wechat()?.status() ?? { enabled: false };
    case "wechat_chats": return (await host.wechat()?.chats()) ?? { chats: [] };
    case "wechat_messages": return (await host.wechat()?.messages({ chat: str(args.chat, "chat"), since: typeof args.since === "string" ? args.since : null, limit: args.limit })) ?? { messages: [], error: "off" };
    case "wechat_sweep_now": return (await host.wechatSweepNow?.(...(options ? [options] : []))) ?? { enabled: false };
    case "local_sync_status": return host.localSync(...(options ? [options] : []))?.status() ?? null;
    case "local_sync_now": {
      if (args.chat_id !== undefined && !options) throw Object.assign(new Error("Selecting one chat requires scoped device authorization."), { code: "required_action" });
      const sync = host.localSync(...(options ? [options] : []));
      if (!sync) throw new HostRefusal("Local session sync is not running on this Mac.");
      if (typeof sync.syncNow === "function") return sync.syncNow();
      if (options) throw Object.assign(new Error("Scoped sync is unavailable. Update the Mac app before retrying."), { code: "required_action" });
      sync.queueAll();
      return sync.status();
    }
    case "scan_importable": return host.scanImportable();
    case "crm_status": return host.crm()?.status() ?? { enabled: false };
    case "crm_send_call_note": {
      const crm = host.crm();
      if (!crm) throw new HostRefusal("The CRM plugin is not on this Mac.");
      const result = await crm.sendCallNote(noteFile(host, args.file).file, prepared, ...(options ? [options] : []));
      return withReceipt({ handoff: result }, result);
    }
    default: return null;
  }
}

async function pluginOn(entry, host) {
  if (!entry.plugin) return true;
  try {
    return (await host?.pluginOn?.(entry.plugin)) === true;
  } catch {
    return false;
  }
}

/** Lists ordinary host tools, omitting acknowledgement-bound owner operations and tools whose plugin is off. */
async function toolList({ host } = {}) {
  const entries = Object.entries(TOOLS).filter(([name]) => !deviceTools.ADMINISTRATION_TOOLS[name]?.afterAcknowledgement);
  const on = await Promise.all(entries.map(([, entry]) => pluginOn(entry, host)));
  return entries.filter((_, index) => on[index]).map(([name, entry]) => ({ name, description: entry.description, inputSchema: entry.inputSchema }));
}

function failure(message) {
  return { isError: true, content: [{ type: "text", text: message }] };
}

function authorityScope(name, args, host) {
  const folders = [];
  if (name === "local_sync_now" && args.chat_id !== undefined) folders.push(folderArg(chatEntry(host, str(args.chat_id, "chat_id")).folder));
  if (name === "device_save_office_draft" && typeof args.filePath === "string") folders.push(path.dirname(args.filePath));
  if (typeof args.folder === "string") folders.push(args.folder);
  if (name === "upload_to_workspace_files" && Array.isArray(args.paths)) folders.push(...args.paths);
  if (name === "device_import_wechat_keys" && typeof args.file === "string") folders.push(args.file);
  // A goal runs turns in the chat's folder without asking again, so it is scoped like continuing that chat.
  if ((name === "start_local_chat" && args.chat_id) || name === "set_local_chat_goal" || (name === "continue_local_chat_in_cloud" && args.copy_folder === true)) {
    const entry = chatEntry(host, str(args.chat_id, "chat_id"));
    if (entry.folder) folders.push(entry.folder);
  }
  const destinations = [];
  if (deviceTools.TOOLS[name]?.authority === "data_sharing_administration") {
    for (const key of ["workspace", "terminalWorkspace", "meetingWorkspace"]) if (Object.hasOwn(args, key)) destinations.push(args[key]);
  }
  return { folders, destinations, authorities: [...(deviceTools.requiredAuthorities?.(name, args) ?? []), ...(name === "local_sync_now" && args.include_local_services === true ? ["local_services_export"] : [])] };
}

function requiredFailure(message = "Authorize this operation in Settings › This Mac before retrying.") {
  return failure(JSON.stringify({ error: { code: "required_action", message, requiredAction: { kind: "mac_authorization", message } } }));
}

function committedResult(value, permit) {
  const hidden = { committed: true, requiredAction: { kind: "mac_authorization", message: "The operation committed. Inspect its receipt with the original account before retrying." } };
  const committed = permit?.sameOwner?.() ? { committed: true, receipt: value.receipt } : hidden;
  try {
    const result = { content: [{ type: "text", text: JSON.stringify(committed) }] };
    if (Buffer.byteLength(JSON.stringify(result), "utf8") <= MAX_RESULT_BYTES) return result;
  } catch {}
  return { content: [{ type: "text", text: JSON.stringify(hidden) }] };
}

/** Runs bounded native host tools using existing app grants and an optional revocable automation permit. Manual changes retain the native confirmation. */
async function callTool(name, args, { host, confirm, authorize = null, isActive = () => true }) {
  const entry = TOOLS[name];
  if (!entry) return failure(`Unknown tool: ${name}.`);
  if (!host || !isActive()) return failure(HOST_ENDED);
  const input = args ?? {};
  let permit = null;
  let manual = false;
  const active = () => isActive() && (!authorize || manual || Boolean(permit?.current()));
  const ended = (message) => authorize && !manual ? requiredFailure(message) : failure(HOST_ENDED);
  try {
    if (deviceTools.TOOLS[name]) deviceTools.validate(name, input);
    if (appTools.TOOLS[name]) appTools.validate(name, input);
    if (authorize) {
      permit = await authorize({ tool: name, args: input, ...authorityScope(name, input, host) });
      if (permit?.manual === true) { manual = true; permit = null; }
      if ((!permit && !manual) || !active()) return requiredFailure();
    }
    if (deviceTools.TOOLS[name] && !permit) return requiredFailure("Authorize device administration in Settings › This Mac before retrying.");
    if (!(await pluginOn(entry, host))) return failure(`${name} belongs to the ${entry.plugin} plugin, which is off on this Mac or in this workspace.`);
    if (!active()) return ended("Mac authorization changed before the operation started.");
    let appAuthorization;
    if (appTools.TOOLS[name]) {
      if (!host.apps) throw new Error("App access is unavailable.");
      if (permit && !permit.personalDefault && !host.apps.list?.().some((app) => app.id === entry.app && app.allowed && !app.blocked)) return requiredFailure(`Authorize ${entry.app} access in Settings › This Mac before retrying.`);
      appAuthorization = await host.apps.authorize(entry.app, { ownerDefault: permit?.personalDefault === true, isCurrent: active });
    }
    if (!active()) return ended("Mac authorization changed before the operation started.");
    const options = permit ? { isCurrent: active, authorization: permit.authorization, pathAllowed: permit.pathAllowed, destinationAllowed: permit.destinationAllowed, folderRoots: permit.folderRoots, hasAuthority: permit.hasAuthority, includeLocalServices: name === "local_sync_now" && input.include_local_services === true } : undefined;
    const prepared = entry.prepare ? await entry.prepare(input, host, options) : undefined;
    if (!active()) return ended("Mac authorization changed while preparing the operation.");
    if (entry.change) {
      const preview = await entry.change(input, host, prepared, options);
      if (!active()) return ended("Mac authorization changed while preparing the operation.");
      if (!permit) {
        const allowed = await Promise.resolve(confirm({ tool: name, args: input, preview })).catch(() => false);
        if (!allowed) return failure(`The person declined this ${name} on their Mac. Ask if they want to proceed differently.`);
      }
    }
    if (!active()) return ended("Mac authorization changed before the operation started.");
    const answer = await run(name, input, host, appAuthorization, prepared, active, permit);
    if (!active()) {
      if (answer?.committed === true && answer.receipt && typeof answer.receipt === "object") return committedResult(answer, permit);
      return ended("Mac authorization changed while the operation was running. Read its current state before retrying.");
    }
    const result = { content: answer instanceof ToolContent ? answer.content : [{ type: "text", text: JSON.stringify(answer ?? null) }] };
    if (Buffer.byteLength(JSON.stringify(result), "utf8") > MAX_RESULT_BYTES) return failure("That answer is too large to send; ask for less (a smaller limit).");
    return result;
  } catch (error) {
    if (error?.committed === true && error.receipt && typeof error.receipt === "object") return committedResult(error, permit);
    if (error?.code === "required_action") return requiredFailure(error.message);
    if (error instanceof HostRefusal) return failure(error.message);
    return failure(`This Mac could not do that: ${error?.message ?? error}`);
  }
}

/** The tools that change something on the Mac or the workspace, which the relay must never run twice for one retried call. */
const CHANGE_TOOLS = Object.entries(TOOLS).filter(([, entry]) => entry.change).map(([name]) => name);

module.exports = { setNoteQuery, HOST_ROOT, HOST_LABEL, HOST_ENDED, TOOLS, CHANGE_TOOLS, toolList, callTool, MAX_RESULT_BYTES };
