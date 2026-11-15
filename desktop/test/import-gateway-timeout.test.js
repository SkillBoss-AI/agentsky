"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LocalRepos } = require("../src/main/pull-request");

test("a folder copied to the cloud is still imported when its complete call first hits a gateway timeout", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "import-"));
  fs.writeFileSync(path.join(folder, "a.txt"), "hello");
  const seen = [];
  let completes = 0;
  let upload = null;
  const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => { if (body === undefined) throw new Error("not json"); return body; } });
  const api = {
    apiBase: "https://api.test/v1",
    headers: (headers) => headers,
    fetch: async (url, { method }) => {
      const route = url.replace("https://api.test/v1", "");
      seen.push(`${method} ${route.replace(/\/imports\/[^/]+/, "/imports/:id")}`);
      if (method === "POST" && route.endsWith("/workspace/imports")) { upload = { id: "up1", name: "site", size: 5, sha256: "x".repeat(64), parts: 1, part_size: 8 * 1024 ** 2, received: [], state: "uploading" }; return reply(201, upload); }
      if (method === "PUT") return reply(200, {});
      if (method === "POST" && route.endsWith("/complete")) { completes += 1; return completes === 1 ? reply(524, undefined) : reply(202, { ...upload, state: "importing" }); }
      if (method === "GET") return reply(200, { ...upload, received: [0], state: completes >= 2 ? "imported" : "uploading", path: "/workspace/site" });
      return reply(404, {});
    },
  };
  const repos = new LocalRepos({ api, run: async () => ({ code: 0, stdout: "", stderr: "" }), openExternal: () => {}, retryMs: 1 });
  repos.pack = async () => ({ name: "site", files: 1, size: 5, sha256: "x".repeat(64), archive: path.join(folder, "a.txt"), dispose() {} });
  const done = await repos.importFolder({ folder, sessionId: "sess_abc123" });
  assert.equal(done.path, "/workspace/site");
  assert.equal(completes, 2, "the complete call is made again after the gateway timeout");
  assert.ok(seen.some((line) => line.startsWith("GET")));
});
