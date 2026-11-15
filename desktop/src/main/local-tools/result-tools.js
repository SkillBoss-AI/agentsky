"use strict";

const BRAND = require("../../../brand");

const fs = require("node:fs");
const path = require("node:path");
const { isProtectedRoot } = require("./protected-paths");

const MAX_BYTES = 16 * 1024 * 1024;

const TOOLS = {
  save_result: {
    description: `Save a file you made for the person (an .html page or report, an image, a video, a PDF, a document, a spreadsheet) to their ${BRAND.productName} Library, so it opens in the app's own panel. Call it once the file is final, then put the returned \`markdown\` link in your reply; the person clicks it to open the result beside the chat. Up to 16 MiB per file; save a page's images as their own results or inline them.`,
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path of the file on this Mac." },
        title: { type: "string", description: "What the link says, in the person's language (\"Tycoon Data flows\"). Defaults to the file name." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
};

function toolList() {
  return Object.entries(TOOLS).map(([name, entry]) => ({ name, description: entry.description, inputSchema: entry.inputSchema }));
}

const ok = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const failure = (text) => ({ isError: true, content: [{ type: "text", text }] });

/**
 * Runs one result tool. `ctx.save({ name, bytes })` stores the file in the person's Library and answers its artifact
 * (`{ id }`); `ctx.appBase` is the app's web address, whose `/library/results/<id>` the app opens in its panel.
 */
async function callTool(name, args = {}, { save, appBase }) {
  if (name !== "save_result") return failure(`Unknown tool: ${name}.`);
  if (typeof save !== "function" || !appBase) return failure(`Results cannot be saved right now: sign in to ${BRAND.productName} first.`);
  const file = typeof args.path === "string" ? args.path : "";
  if (!path.isAbsolute(file)) return failure("Give the file's absolute path.");
  if (isProtectedRoot(file)) return failure("That file is in a protected location and cannot be saved to the Library.");
  let stat;
  try { stat = fs.statSync(file); } catch { return failure(`No file at ${file}.`); }
  if (!stat.isFile()) return failure("That is a folder; save each file on its own.");
  if (stat.size > MAX_BYTES) return failure("Files can be up to 16 MiB; make it smaller or split it.");
  try {
    const artifact = await save({ name: path.basename(file), bytes: fs.readFileSync(file) });
    if (!artifact?.id) return failure("The Library did not accept that file. Try again.");
    const url = `${appBase}/library/results/${encodeURIComponent(artifact.id)}`;
    const title = typeof args.title === "string" && args.title.trim() ? args.title.trim().slice(0, 120) : path.basename(file);
    return ok({ id: artifact.id, url, markdown: `[${title.replace(/[[\]]/g, "")}](${url})` });
  } catch (error) {
    return failure(String(error?.message ?? error));
  }
}

module.exports = { toolList, callTool, TOOLS, MAX_BYTES };
