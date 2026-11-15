// The session runtime on /v1: what a session's own process (`actl`, the pod's CLI, and the skills that tell an agent to
// call the platform) reaches with the session's pod token. These were private pod-plane routes; the open `actl`
// now calls them here, and each /v1 route runs the handler the private route runs (`sessionRoute`), so the pod plane
// keeps one implementation and one authentication. An agent on the platform MCP server reaches the same actions through
// its own tools (named in each `teach`), so none of these adds a tool.
import { z } from "zod";
import { noInput, operation, operationGroup, type AnyOperation } from "./define";

const RESPONSES = {
  "200": { description: "OK", content: { "application/json": { schema: { type: "object" } } } },
  "400": { description: "Error — { error }" },
  "401": { description: "Not the session's current pod token" },
  "403": { description: "Error — { error }" },
};

const readMessages = operation({
  id: "session.runtime.readMessages",
  host: "asteroids",
  http: { method: "GET", path: "/agent/message" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Read a channel thread's messages", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeReadMessages", responses: RESPONSES } },
  agent: true,
  teach: "Read a channel thread's messages (`GET /agent/message`), with the session's own token; `actl` calls it.",
  clients: [],
});

const sendMessage = operation({
  id: "session.runtime.sendMessage",
  host: "asteroids",
  http: { method: "POST", path: "/agent/message", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Send a message on a channel thread", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeSendMessage", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Send a message on a channel thread (`POST /agent/message`), with the session's own token; `actl` calls it. An agent with the platform MCP server uses send_message.",
  clients: [],
});

const readMessageFiles = operation({
  id: "session.runtime.readMessageFiles",
  host: "asteroids",
  http: { method: "POST", path: "/agent/message/history/files", body: "ignored" },
  scope: "read",
  effect: "read",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Read the files attached to a thread message", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeReadMessageFiles", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Read the files attached to a thread message (`POST /agent/message/history/files`), with the session's own token; `actl` calls it.",
  clients: [],
});

const grepContext = operation({
  id: "session.runtime.grepContext",
  host: "asteroids",
  http: { method: "GET", path: "/agent/grep" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Search the session's personal context", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeGrepContext", responses: RESPONSES } },
  agent: true,
  teach: "Search the session's personal context (`GET /agent/grep`), with the session's own token; `actl` calls it. An agent with the platform MCP server uses search_context.",
  clients: [],
});

const readAsset = operation({
  id: "session.runtime.readAsset",
  host: "asteroids",
  http: { method: "GET", path: "/agent/asset" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Read an asset the session saved", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeReadAsset", responses: RESPONSES } },
  agent: true,
  teach: "Read an asset the session saved (`GET /agent/asset`), with the session's own token; `actl` calls it.",
  clients: [],
});

const saveAsset = operation({
  id: "session.runtime.saveAsset",
  host: "asteroids",
  http: { method: "POST", path: "/agent/asset", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Save an asset from the session", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeSaveAsset", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Save an asset from the session (`POST /agent/asset`), with the session's own token; `actl` calls it.",
  clients: [],
});

const readResource = operation({
  id: "session.runtime.readResource",
  host: "asteroids",
  http: { method: "GET", path: "/agent/resource" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Read a platform resource the session may open", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeReadResource", responses: RESPONSES } },
  agent: true,
  teach: "Read a platform resource the session may open (`GET /agent/resource`), with the session's own token; `actl` calls it.",
  clients: [],
});

const readMemoryStore = operation({
  id: "session.runtime.readMemoryStore",
  host: "asteroids",
  http: { method: "GET", path: "/agent/memory-store" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "List or read the session's memory stores", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeReadMemoryStore", responses: RESPONSES } },
  agent: true,
  teach: "List or read the session's memory stores (`GET /agent/memory-store`), with the session's own token; `actl` calls it. An agent with the platform MCP server uses list_memory_notes.",
  clients: [],
});

const writeMemoryStore = operation({
  id: "session.runtime.writeMemoryStore",
  host: "asteroids",
  http: { method: "POST", path: "/agent/memory-store", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Write to one of the session's memory stores", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeWriteMemoryStore", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Write to one of the session's memory stores (`POST /agent/memory-store`), with the session's own token; `actl` calls it. An agent with the platform MCP server uses save_memory_note.",
  clients: [],
});

const listCapabilities = operation({
  id: "session.runtime.listCapabilities",
  host: "asteroids",
  http: { method: "GET", path: "/agent/capability" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "List the capabilities the session holds", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeListCapabilities", responses: RESPONSES } },
  agent: true,
  teach: "List the capabilities the session holds (`GET /agent/capability`), with the session's own token; `actl` calls it.",
  clients: [],
});

const runCapability = operation({
  id: "session.runtime.runCapability",
  host: "asteroids",
  http: { method: "POST", path: "/agent/capability", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Run a capability the session holds", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeRunCapability", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Run a capability the session holds (`POST /agent/capability`), with the session's own token; `actl` calls it.",
  clients: [],
});

const publishArtifact = operation({
  id: "session.runtime.publishArtifact",
  host: "asteroids",
  http: { method: "POST", path: "/agent/artifact", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Publish an artifact from the session", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimePublishArtifact", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Publish an artifact from the session (`POST /agent/artifact`), with the session's own token; `actl` calls it. An agent with the platform MCP server uses publish_artifact.",
  clients: [],
});

const listChannelThreads = operation({
  id: "session.runtime.listChannelThreads",
  host: "asteroids",
  http: { method: "GET", path: "/agent/channel" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "List the channel threads the session can post to", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeListChannelThreads", responses: RESPONSES } },
  agent: true,
  teach: "List the channel threads the session can post to (`GET /agent/channel`), with the session's own token; `actl` calls it.",
  clients: [],
});

const postToChannel = operation({
  id: "session.runtime.postToChannel",
  host: "asteroids",
  http: { method: "POST", path: "/agent/channel", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Post to a channel thread", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimePostToChannel", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Post to a channel thread (`POST /agent/channel`), with the session's own token; `actl` calls it.",
  clients: [],
});

const readConnector = operation({
  id: "session.runtime.readConnector",
  host: "asteroids",
  http: { method: "GET", path: "/agent/connector" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Call a connected app's read API through the platform", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeReadConnector", responses: RESPONSES } },
  agent: true,
  teach: "Call a connected app's read API through the platform (`GET /agent/connector`), with the session's own token; `actl` calls it.",
  clients: [],
});

const callConnector = operation({
  id: "session.runtime.callConnector",
  host: "asteroids",
  http: { method: "POST", path: "/agent/connector", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Call a connected app's API through the platform", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeCallConnector", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Call a connected app's API through the platform (`POST /agent/connector`), with the session's own token; `actl` calls it.",
  clients: [],
});

const sendEmail = operation({
  id: "session.runtime.sendEmail",
  host: "asteroids",
  http: { method: "POST", path: "/agent/email", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Send an email from the session", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeSendEmail", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Send an email from the session (`POST /agent/email`), with the session's own token; `actl` calls it. An agent with the platform MCP server uses send_email.",
  clients: [],
});

const readPersonalContext = operation({
  id: "session.runtime.readPersonalContext",
  host: "asteroids",
  http: { method: "GET", path: "/agent/context" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Check the session's personal-context grant", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeReadPersonalContext", responses: RESPONSES } },
  agent: true,
  teach: "Check the session's personal-context grant (`GET /agent/context`), with the session's own token; `actl` calls it.",
  clients: [],
});

const hireAgent = operation({
  id: "session.runtime.hireAgent",
  host: "asteroids",
  http: { method: "POST", path: "/agent/hire", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Hire an agent from the catalog into this workspace", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeHireAgent", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Hire an agent from the catalog into this workspace (`POST /agent/hire`), with the session's own token; `actl` calls it.",
  clients: [],
});

const notifyPerson = operation({
  id: "session.runtime.notifyPerson",
  host: "asteroids",
  http: { method: "POST", path: "/agent/notify", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Tell the person this session acts for about it", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeNotifyPerson", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Tell the person this session acts for about it (`POST /agent/notify`), with the session's own token; `actl` calls it. An agent with the platform MCP server uses notify_person.",
  clients: [],
});

const requestPlugin = operation({
  id: "session.runtime.requestPlugin",
  host: "asteroids",
  http: { method: "POST", path: "/agent/plugin-request", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Ask the person to turn on a plugin", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeRequestPlugin", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Ask the person to turn on a plugin (`POST /agent/plugin-request`), with the session's own token; `actl` calls it.",
  clients: [],
});

const draftPlugin = operation({
  id: "session.runtime.draftPlugin",
  host: "asteroids",
  http: { method: "POST", path: "/agent/plugin-draft", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Draft a plugin from a folder in this task's files, or read a draft", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl`. `{ path }` drafts the folder of this session's task as POST /plugins/drafts does; `{ id }` reads a draft as GET /plugins/drafts/{id} does; `{ id, revision }` tests that revision as POST /plugins/drafts/{id}/test does; `{ id, revision, propose: true }` proposes it as POST /plugins/drafts/{id}/propose does, with the card in this chat; `{ id, run }` reads a test run.", tags: ["session-runtime"], operationId: "sessionRuntimeDraftPlugin", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Draft a plugin from plugins/<name> in this task's files, read a draft, or test a revision (`POST /agent/plugin-draft`), with the session's own token; `actl plugin draft`, `actl plugin test` and `actl plugin propose` call it.",
  clients: [],
});

const proposeRoutine = operation({
  id: "session.runtime.proposeRoutine",
  host: "asteroids",
  http: { method: "POST", path: "/agent/routine", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Propose or confirm a routine", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeProposeRoutine", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Propose or confirm a routine (`POST /agent/routine`), with the session's own token; `actl` calls it. An agent with the platform MCP server uses create_routine.",
  clients: [],
});

const showInPanel = operation({
  id: "session.runtime.showInPanel",
  host: "asteroids",
  http: { method: "POST", path: "/agent/show", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Show something in the person's panel", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeShowInPanel", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Show something in the person's panel (`POST /agent/show`), with the session's own token; `actl` calls it. An agent with the platform MCP server uses show_in_panel.",
  clients: [],
});

const readSkills = operation({
  id: "session.runtime.readSkills",
  host: "asteroids",
  http: { method: "GET", path: "/agent/skill" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Search or read skills", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeReadSkills", responses: RESPONSES } },
  agent: true,
  teach: "Search or read skills (`GET /agent/skill`), with the session's own token; `actl` calls it.",
  clients: [],
});

const installSkill = operation({
  id: "session.runtime.installSkill",
  host: "asteroids",
  http: { method: "POST", path: "/agent/skill", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Install a skill into the session", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeInstallSkill", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Install a skill into the session (`POST /agent/skill`), with the session's own token; `actl` calls it.",
  clients: [],
});

const askSky = operation({
  id: "session.runtime.askSky",
  host: "asteroids",
  http: { method: "POST", path: "/agent/sky", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Hand a request to Sky", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeAskSky", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Hand a request to Sky (`POST /agent/sky`), with the session's own token; `actl` calls it.",
  clients: [],
});

const trackWork = operation({
  id: "session.runtime.trackWork",
  host: "asteroids",
  http: { method: "POST", path: "/agent/tracking", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Start or stop a tracking board", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeTrackWork", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Start or stop a tracking board (`POST /agent/tracking`), with the session's own token; `actl` calls it.",
  clients: [],
});

const readTaskFile = operation({
  id: "session.runtime.readTaskFile",
  host: "asteroids",
  http: { method: "GET", path: "/agent/task-files" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Download one of the task's files", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeReadTaskFile", responses: RESPONSES } },
  agent: true,
  teach: "Download one of the task's files (`GET /agent/task-files`), with the session's own token; `actl` calls it. An agent with the platform MCP server uses read_task_file.",
  clients: [],
});

const listTaskFiles = operation({
  id: "session.runtime.listTaskFiles",
  host: "asteroids",
  http: { method: "POST", path: "/agent/task-files", body: "ignored" },
  scope: "read",
  effect: "read",
  input: z.unknown(),
  surfaces: { openapi: { summary: "List or describe the task's files", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeListTaskFiles", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "List or describe the task's files (`POST /agent/task-files`), with the session's own token; `actl` calls it. An agent with the platform MCP server uses list_task_files.",
  clients: [],
});

const writeTaskFile = operation({
  id: "session.runtime.writeTaskFile",
  host: "asteroids",
  http: { method: "PUT", path: "/agent/task-files", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Write one of the task's files", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeWriteTaskFile", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Write one of the task's files (`PUT /agent/task-files`), with the session's own token; `actl` calls it. An agent with the platform MCP server uses write_task_file.",
  clients: [],
});

const readSessionPeople = operation({
  id: "session.runtime.readSessionPeople",
  host: "asteroids",
  http: { method: "GET", path: "/agent/people" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "List the people who may send this session turns", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills. The people `GET /v1/sessions/{id}/people` lists for this session, by name and user_id; email addresses are never shown to the session.", tags: ["session-runtime"], operationId: "sessionRuntimeReadSessionPeople", responses: RESPONSES } },
  agent: true,
  teach: "List the people who may send this session turns (`GET /agent/people`), with the session's own token; `actl people` calls it. A person's user_id is what an ask_user question's requiredUserId takes.",
  clients: [],
});

const listOwnPorts = operation({
  id: "session.runtime.listOwnPorts",
  host: "asteroids",
  http: { method: "GET", path: "/agent/ports" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "List the ports this sandbox shares", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills. Answers as `GET /v1/sessions/{id}/ports` answers the person the turn acts for.", tags: ["session-runtime"], operationId: "sessionRuntimeListOwnPorts", responses: RESPONSES } },
  agent: true,
  teach: "List the ports this sandbox shares (`GET /agent/ports`), with the session's own token; `actl port list` calls it.",
  clients: [],
});

const exposeOwnPort = operation({
  id: "session.runtime.exposeOwnPort",
  host: "asteroids",
  http: { method: "PUT", path: "/agent/ports", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Share a port of this sandbox privately", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills. Body `{port}`; exposed privately as the person the turn acts for, who may manage the session. Only a person makes a port public (403 public_needs_person).", tags: ["session-runtime"], operationId: "sessionRuntimeExposeOwnPort", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Share a port of this sandbox at its own private address (`PUT /agent/ports` {port}), with the session's own token; `actl port expose` calls it. Only a person makes it public.",
  clients: [],
});

const unexposeOwnPort = operation({
  id: "session.runtime.unexposeOwnPort",
  host: "asteroids",
  http: { method: "DELETE", path: "/agent/ports" },
  scope: "write",
  effect: "change",
  input: noInput,
  surfaces: { openapi: { summary: "Stop sharing a port of this sandbox", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills. The port is the `port` query parameter; its address stops answering.", tags: ["session-runtime"], operationId: "sessionRuntimeUnexposeOwnPort", responses: { ...RESPONSES, "204": { description: "No longer shared" } } } },
  agent: true,
  teach: "Stop sharing a port of this sandbox (`DELETE /agent/ports?port=`), with the session's own token; `actl port unexpose` calls it.",
  clients: [],
});

const reviewCode = operation({
  id: "session.runtime.reviewCode",
  host: "asteroids",
  http: { method: "POST", path: "/agent/code-review", body: "ignored" },
  scope: "read",
  effect: "read",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Read or open a pull request for review", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeReviewCode", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Read or open a pull request for review (`POST /agent/code-review`), with the session's own token; `actl` calls it.",
  clients: [],
});

const driveBrowser = operation({
  id: "session.runtime.driveBrowser",
  host: "asteroids",
  http: { method: "POST", path: "/agent/browser", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Drive the session's browser", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeDriveBrowser", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Drive the session's browser (`POST /agent/browser`), with the session's own token; `actl` calls it.",
  clients: [],
});

const handOffBrowser = operation({
  id: "session.runtime.handOffBrowser",
  host: "asteroids",
  http: { method: "POST", path: "/agent/browser-handoff", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Hand the session's browser to the person", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeHandOffBrowser", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Hand the session's browser to the person (`POST /agent/browser-handoff`), with the session's own token; `actl` calls it.",
  clients: [],
});

const askBrowserTakeover = operation({
  id: "session.runtime.askBrowserTakeover",
  host: "asteroids",
  http: { method: "POST", path: "/agent/browser-takeover", body: "ignored" },
  scope: "write",
  effect: "create",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Ask the person to sign in in the session's browser", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeAskBrowserTakeover", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Ask the person to sign in in the session's browser (`POST /agent/browser-takeover`), with the session's own token; `actl` calls it.",
  clients: [],
});

const finishBrowserTakeover = operation({
  id: "session.runtime.finishBrowserTakeover",
  host: "asteroids",
  http: { method: "POST", path: "/agent/browser-takeover/finish", body: "ignored" },
  scope: "write",
  effect: "change",
  input: z.unknown(),
  surfaces: { openapi: { summary: "Finish a sign-in hand-over", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeFinishBrowserTakeover", bodyRequired: null, responses: RESPONSES } },
  agent: true,
  teach: "Finish a sign-in hand-over (`POST /agent/browser-takeover/finish`), with the session's own token; `actl` calls it.",
  clients: [],
});

const readWorkspaceFeedback = operation({
  id: "session.runtime.readWorkspaceFeedback",
  host: "asteroids",
  http: { method: "GET", path: "/agent/workspace-feedback" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: { openapi: { summary: "Read members' recent feedback on the workspace", description: "Authenticated with the session's own pod token (`ACTL_AUTH_TOKEN`), not an API key: only the session itself calls it, through `actl` or its skills.", tags: ["session-runtime"], operationId: "sessionRuntimeReadWorkspaceFeedback", responses: RESPONSES } },
  agent: true,
  teach: "Read members' recent feedback on the workspace (`GET /agent/workspace-feedback`), with the session's own token; `actl` calls it.",
  clients: [],
});

export const sessionRuntime = { readMessages, sendMessage, readMessageFiles, grepContext, readAsset, saveAsset, readResource, readMemoryStore, writeMemoryStore, listCapabilities, runCapability, publishArtifact, listChannelThreads, postToChannel, readConnector, callConnector, sendEmail, readPersonalContext, hireAgent, notifyPerson, requestPlugin, draftPlugin, proposeRoutine, showInPanel, readSkills, installSkill, askSky, trackWork, readTaskFile, listTaskFiles, writeTaskFile, reviewCode, driveBrowser, handOffBrowser, askBrowserTakeover, finishBrowserTakeover, readWorkspaceFeedback, readSessionPeople, listOwnPorts, exposeOwnPort, unexposeOwnPort };

export const SESSION_RUNTIME_OPERATIONS: AnyOperation[] = [readMessages, sendMessage, readMessageFiles, grepContext, readAsset, saveAsset, readResource, readMemoryStore, writeMemoryStore, listCapabilities, runCapability, publishArtifact, listChannelThreads, postToChannel, readConnector, callConnector, sendEmail, readPersonalContext, hireAgent, notifyPerson, requestPlugin, draftPlugin, proposeRoutine, showInPanel, readSkills, installSkill, askSky, trackWork, readTaskFile, listTaskFiles, writeTaskFile, reviewCode, driveBrowser, handOffBrowser, askBrowserTakeover, finishBrowserTakeover, readWorkspaceFeedback, readSessionPeople, listOwnPorts, exposeOwnPort, unexposeOwnPort];

export const SESSION_RUNTIME_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/agent",
  operations: SESSION_RUNTIME_OPERATIONS,
  exceptions: [],
});

const readActlManifest = operation({
  id: "actl.manifest.read",
  host: "asteroids",
  http: { method: "GET", path: "/actl/manifest", credential: "none" },
  scope: "read",
  effect: "read",
  input: noInput,
  surfaces: {
    openapi: {
      summary: "Read the latest actl release",
      description: "`{version, url, sha256}` of the published `actl` build, which `actl` checks to update itself; the client verifies the download by its SHA-256, so the manifest carries no authority of its own. Public: no key. 404 when nothing is published.",
      tags: ["session-runtime"],
      operationId: "readActlManifest",
      security: null,
      responses: { "200": { description: "The latest release", content: { "application/json": { schema: { type: "object", properties: { version: { type: "string" }, url: { type: "string" }, sha256: { type: "string" } } } } } }, "404": { description: "Nothing published" } },
    },
  },
  agent: false,
  teach: "Read the latest actl release (GET /actl/manifest), with no key.",
  clients: [],
});

export const actlManifest = { readActlManifest };

export const ACTL_MANIFEST_GROUP = operationGroup({
  host: "asteroids",
  prefix: "/actl",
  operations: [readActlManifest] as AnyOperation[],
  exceptions: [],
});
