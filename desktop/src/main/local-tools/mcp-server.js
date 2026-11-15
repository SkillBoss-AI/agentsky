"use strict";

const folderTools = require("./tools");

const PROTOCOL_VERSION = "2024-11-05";
const ACCEPTED_VERSIONS = new Set([PROTOCOL_VERSION, "2024-10-07"]);

const SERVER_INFO = { name: "agentsky-mac", version: "1.0.0" };

function jsonResponse(status, body) {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function rpcOk(id, result) {
  return { jsonrpc: "2.0", id, result };
}

async function handleOne(request, ctx) {
  const { id, method, params } = request;
  const { toolList, callTool } = ctx.tools ?? folderTools;

  switch (method) {
    case "initialize": {
      const clientVersion = params?.protocolVersion;
      const useVersion = ACCEPTED_VERSIONS.has(clientVersion) ? clientVersion : PROTOCOL_VERSION;
      return rpcOk(id, {
        protocolVersion: useVersion,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
    }

    case "notifications/initialized":
      return null;

    case "ping":
      return rpcOk(id, {});

    case "tools/list":
      return rpcOk(id, { tools: await toolList(ctx) });

    case "tools/call": {
      const toolName = params?.name;
      const toolArgs = params?.arguments ?? {};
      const result = await callTool(toolName, toolArgs, ctx);
      if (typeof result?.whenRefused === "function") ctx.whenRefused?.(result.whenRefused);
      return rpcOk(id, result);
    }

    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

async function handleMcpRequest(req, ctx) {
  const { method, path: reqPath, body } = req;

  if (reqPath !== "/mcp") {
    return jsonResponse(404, { error: "Not found" });
  }

  if (method === "GET") {
    return jsonResponse(405, { error: "Method not allowed. Use POST /mcp." });
  }

  if (method !== "POST") {
    return jsonResponse(405, { error: "Method not allowed." });
  }

  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return jsonResponse(400, { error: "Bad request: body is not valid JSON." });
  }

  const isBatch = Array.isArray(parsed);
  const requests = isBatch ? parsed : [parsed];

  const responses = [];
  const undo = [];
  ctx = { ...ctx, whenRefused: (run) => undo.push(run) };
  for (const request of requests) {
    if (
      typeof request !== "object" ||
      request === null ||
      request.jsonrpc !== "2.0" ||
      typeof request.method !== "string"
    ) {
      responses.push(rpcError(request?.id ?? null, -32600, "Invalid Request"));
      continue;
    }

    const result = await handleOne(request, ctx);
    if (result !== null) {
      responses.push(result);
    }
  }

  if (responses.length === 0) {
    return { status: 202, headers: { "content-type": "application/json" }, body: "" };
  }

  const responseBody = isBatch ? responses : responses[0];
  return { ...jsonResponse(200, responseBody), ...(undo.length ? { whenRefused: async () => { for (const run of undo) await run(); } } : {}) };
}

module.exports = { handleMcpRequest };
