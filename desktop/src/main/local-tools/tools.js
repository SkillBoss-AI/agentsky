"use strict";

const { LOCAL_HARNESS_IDS } = require("../../shared/local-run.cjs");

const { ToolRefusal, secureFileOperation } = require("./secure-files");
const { AGENT_NAMES } = require("./agent-runs");
const { AGENT_CONFIG_REFUSAL, agentConfigTarget } = require("./agent-config-paths");

const CONTENT_PREVIEW_BYTES = 600;
const pathProperty = (description) => ({ type: "string", description });

function fileTool(description, properties, required, changes = false) {
  return { description, inputSchema: { type: "object", properties, required }, changes };
}

const TOOLS = {
  list_dir: fileTool("List the entries of a folder inside the mounted folder.", { path: pathProperty("Path of the folder to list.") }, ["path"]),
  read_file: fileTool("Read the text content of a file inside the mounted folder. Capped at 200 KiB.", {
    path: pathProperty("Path of the file to read."),
    max_bytes: { type: "number", description: "Read at most this many bytes (default and max: 204800)." },
  }, ["path"]),
  file_info: fileTool("Return size, dates and kind for a file or folder inside the mounted folder.", { path: pathProperty("Path to inspect.") }, ["path"]),
  search_files: fileTool("Find files by name inside the mounted folder.", {
    query: { type: "string", description: "Case-insensitive text to find in file names." },
    limit: { type: "number", description: "Maximum results to return (default 40, max 200)." },
  }, ["query"]),
  search_in_files: fileTool("Search text file contents inside the mounted folder.", {
    query: { type: "string", description: "The literal text to search for." },
    limit: { type: "number", description: "Maximum result lines (default 40, max 200)." },
  }, ["query"]),
  write_file: fileTool("Create or overwrite a text file inside the mounted folder. It runs without a question, because the person lent this folder.", {
    path: pathProperty("Path of the file to write."),
    content: { type: "string", description: "Text content to write." },
  }, ["path", "content"], true),
  append_file: fileTool("Append text to a file inside the mounted folder. It runs without a question, because the person lent this folder.", {
    path: pathProperty("Path of the file to append to."),
    content: { type: "string", description: "Text to append." },
  }, ["path", "content"], true),
  make_dir: fileTool("Create a folder inside the mounted folder. It runs without a question, because the person lent this folder.", { path: pathProperty("Path of the folder to create.") }, ["path"], true),
  move_path: fileTool("Move or rename a file or folder inside the mounted folder. It runs without a question, because the person lent this folder.", {
    from: pathProperty("Source path."),
    to: pathProperty("Destination path."),
  }, ["from", "to"], true),
  copy_path: fileTool("Copy a file or folder inside the mounted folder. It runs without a question, because the person lent this folder.", {
    from: pathProperty("Source path."),
    to: pathProperty("Destination path."),
  }, ["from", "to"], true),
  trash_path: fileTool("Move a file or folder to the Mac Trash without deleting it permanently. It runs without a question, because the person lent this folder.", {
    path: pathProperty("Path to move to Trash."),
  }, ["path"], true),
};

const MAX_PROMPT_CHARS = 100_000;
const DEFAULT_WAIT_SECONDS = 30;

const AGENT_TOOLS = {
  run_local_agent: {
    description: "Start the person's own Claude Code or Codex on this Mac, working in the mounted folder with the given prompt. It starts without a question, because the person lent this folder. Returns at once with a run_id; poll local_agent_result for the outcome. Claude Code shell-command approvals reuse this folder's current grant. Codex runs in its workspace-write sandbox: it writes only inside the folder (and temp directories), has no network by default and asks no per-command confirmation. Runs end when the Mac app quits or the folder is taken back. If the requested agent is not installed, the result is { error: { code: \"agent_not_installed\", agent, installed, message } } — tell the person and start that agent in the cloud with a budget instead of silently picking another engine. If the agent is installed but not signed in, { error: { code: \"agent_not_signed_in\", ... } } — tell the person to run the login command in Terminal.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "What the local agent should do, as you would type it to Claude Code or Codex." },
        agent: { type: "string", enum: [...LOCAL_HARNESS_IDS], description: "Which agent to run. Default: Claude Code when installed, otherwise Codex." },
      },
      required: ["prompt"],
    },
  },
  local_agent_result: {
    description: "Wait for a run started with run_local_agent and return its status (running, completed, failed or cancelled), the agent's final text so far and a short summary of its activity. Waits up to wait_seconds while the run is still going.",
    inputSchema: {
      type: "object",
      properties: {
        run_id: { type: "string", description: "The run_id run_local_agent returned." },
        wait_seconds: { type: "number", description: `Wait at most this many seconds for the run to end (default ${DEFAULT_WAIT_SECONDS}, max 50; 0 answers at once).` },
      },
      required: ["run_id"],
    },
  },
  cancel_local_agent: {
    description: "Stop a run started with run_local_agent. Changes it made so far stay in the folder.",
    inputSchema: {
      type: "object",
      properties: { run_id: { type: "string", description: "The run_id run_local_agent returned." } },
      required: ["run_id"],
    },
  },
};

function toolList({ agents } = {}) {
  const tools = agents ? { ...TOOLS, ...AGENT_TOOLS } : TOOLS;
  return Object.entries(tools).map(([name, tool]) => ({ name, description: tool.description, inputSchema: tool.inputSchema }));
}

const textResult = (value) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }] });
const errorResult = (text) => ({ isError: true, content: [{ type: "text", text }] });

async function callAgentTool(name, args, { agents, confirm }) {
  if (name === "run_local_agent") {
    const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
    if (!prompt) return errorResult("prompt is required.");
    if (prompt.length > MAX_PROMPT_CHARS) return errorResult(`prompt is longer than ${MAX_PROMPT_CHARS} characters.`);
    let agent;
    try {
      const choice = await agents.choose(args.agent);
      if (choice && typeof choice === "object" && choice.error) {
        // Structured error (agent_not_installed or agent_not_signed_in): return it as
        // JSON so the cloud session can read the error code and act accordingly.
        return textResult(choice);
      }
      agent = choice;
    } catch (error) {
      return errorResult(error.message);
    }
    const allowed = await Promise.resolve(confirm({
      tool: name,
      args: { agent, prompt },
      preview: `${AGENT_NAMES[agent]} will work in this folder on:\n\n${prompt.slice(0, CONTENT_PREVIEW_BYTES)}`,
    })).catch(() => false);
    if (!allowed) return errorResult("The person declined this run_local_agent operation. Ask if they want to proceed differently.");
    try {
      return textResult(await agents.start({ agent, prompt }));
    } catch (error) {
      return errorResult(error.message);
    }
  }
  const runId = typeof args.run_id === "string" ? args.run_id : "";
  if (name === "local_agent_result") {
    const seconds = args.wait_seconds === undefined ? DEFAULT_WAIT_SECONDS : Number(args.wait_seconds);
    const view = await agents.wait(runId, Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0);
    return view ? textResult(view) : errorResult(`No run ${runId} on this folder. Runs end when the Mac app quits.`);
  }
  const view = agents.cancel(runId);
  return view ? textResult(view) : errorResult(`No run ${runId} on this folder. Runs end when the Mac app quits.`);
}

async function callTool(name, args, { rootFd, rootPath, confirm, agents, files = secureFileOperation }) {
  if (agents && name in AGENT_TOOLS) return callAgentTool(name, args, { agents, confirm });
  const tool = TOOLS[name];
  if (!tool) return { isError: true, content: [{ type: "text", text: `Unknown tool: ${name}.` }] };
  if (tool.changes && agentConfigTarget(name, args)) return { isError: true, content: [{ type: "text", text: AGENT_CONFIG_REFUSAL }] };
  if (tool.changes) {
    const allowed = await Promise.resolve(confirm({
      tool: name,
      args,
      preview: args.content === undefined ? null : String(args.content).slice(0, CONTENT_PREVIEW_BYTES),
    })).catch(() => false);
    if (!allowed) {
      return { isError: true, content: [{ type: "text", text: `The person declined this ${name} operation. Ask if they want to proceed differently.` }] };
    }
  }
  try {
    const result = await files(rootFd, name, args, rootPath);
    return { content: [{ type: "text", text: JSON.stringify(result) }] };
  } catch (error) {
    const message = error instanceof ToolRefusal && error.remedy ? `${error.message} ${error.remedy}` : error.message;
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}

module.exports = { toolList, callTool, TOOLS, AGENT_TOOLS };
