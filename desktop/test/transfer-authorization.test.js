"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const os = require("node:os");
const path = require("node:path");
const { Api } = require("../src/main/api");
const { saveArtifactExport, saveWorkspaceFile } = require("../src/main/library");
const { Workspace } = require("../src/main/workspace");
const { DriveUploads } = require("../src/main/drive-uploads");
const { helperAvailable } = require("../src/main/helper-path");

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function scope(dir) {
  let current = true;
  return { options: { context: { workspace: "authorized", bearerToken: "original", generation: 1 }, authorization: { ownerId: "owner", machineId: "machine", workspaceId: "enrollment", workspace: "authorized" }, folderRoots: [dir], pathAllowed: (file) => file === dir || file.startsWith(`${dir}${path.sep}`), isCurrent: () => current }, revoke: () => { current = false; } };
}

test("workspace file references have no 50 GiB cap and require exact safe sizes", () => {
  const { fileSourceFields } = require("../src/main/transfer-authorization");
  const reference = { fileId: "file_large", sizeBytes: 50 * 1024 ** 3 + 1, sha256: "a".repeat(64) };
  assert.deepEqual(fileSourceFields(reference), reference);
  assert.equal(fileSourceFields({ ...reference, sizeBytes: Number.MAX_SAFE_INTEGER }).sizeBytes, Number.MAX_SAFE_INTEGER);
  for (const sizeBytes of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity]) {
    assert.throws(() => fileSourceFields({ ...reference, sizeBytes }), /exact sizeBytes/);
  }
});

for (const kind of ["artifact", "workspace", "session"]) {
  test(`${kind} download revocation after held body prevents any destination write and retains captured headers`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transfer-guard-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const target = path.join(dir, "result.bin");
    const held = deferred();
    const entered = deferred();
    const permit = scope(dir);
    let headers;
    const api = new Api({ apiBase: "https://example.test/v1", token: () => "later", universe: () => "sidebar", fetch: async (_url, init) => {
      headers = init.headers;
      return { ok: true, status: 200, body: new ReadableStream({ async pull(controller) {
        entered.resolve();
        const bytes = await held.promise;
        controller.enqueue(Buffer.from(bytes));
        controller.close();
      } }), arrayBuffer: () => { entered.resolve(); return held.promise; } };
    } });
    const pending = kind === "artifact" ? saveArtifactExport(api, "a", "a", async () => target, permit.options)
      : kind === "workspace" ? saveWorkspaceFile(api, "f", "f", async () => target, permit.options)
      : new Workspace({ api }).save({ sessionId: "s", path: "file" }, { choose: async () => target }, permit.options);
    await entered.promise;
    permit.revoke();
    held.resolve(Buffer.from("private"));
    await assert.rejects(pending, (error) => error.code === "required_action");
    assert.equal(fs.existsSync(target), false);
    assert.equal(headers.authorization, "Bearer original");
    assert.equal(headers["x-universe"], "authorized");
  });
}

test("secure download rejects a symlink parent inside the granted root", { skip: !helperAvailable() }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transfer-links-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "transfer-outside-"));
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  fs.symlinkSync(outside, path.join(dir, "link"));
  const api = new Api({ apiBase: "https://example.test", token: () => "t", fetch: async () => new Response("bytes") });
  await assert.rejects(saveArtifactExport(api, "a", "a", async () => path.join(dir, "link", "escaped.zip"), scope(dir).options));
  assert.equal(fs.existsSync(path.join(outside, "escaped.zip")), false);
});

test("host upload revoked after upload-session await sends no storage chunk or completion", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upload-guard-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, "file");
  fs.writeFileSync(source, "content");
  const held = deferred();
  const entered = deferred();
  const permit = scope(dir);
  let puts = 0;
  let completed = 0;
  const api = { request: async (_method, _path, _body, context) => { assert.equal(context.bearerToken, "original"); entered.resolve(); return held.promise; }, send: async () => { completed++; }, headers: () => ({}) };
  const drive = new DriveUploads({ api, file: path.join(dir, "queue.json"), put: async () => { puts++; }, mediaTypeOf: () => "text/plain" });
  drive.add([source], permit.options);
  await entered.promise;
  permit.revoke();
  held.resolve({ id: "u", upload_url: "https://storage.test", chunk_size: 4, expires_at: new Date(Date.now() + 86400000).toISOString() });
  await new Promise((done) => { const tick = () => drive.running.size ? setTimeout(tick, 1) : done(); tick(); });
  assert.equal(puts, 0);
  assert.equal(completed, 0);
  assert.equal(drive.list()[0].phase, "failed");
});

test("persisted host queue cannot resume or retry as a UI upload without renewed authorization", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upload-renew-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, "file");
  fs.writeFileSync(source, "content");
  const file = path.join(dir, "queue.json");
  const stat = fs.statSync(source);
  const key = crypto.createHash("sha256").update(`${source}\0${stat.size}\0${stat.mtimeMs}`).digest("hex").slice(0, 32);
  fs.writeFileSync(file, JSON.stringify([{ key, path: source, name: "file", size: 7, authorizationRequired: true, expiresAt: new Date(Date.now() + 86400000).toISOString() }]));
  let sends = 0;
  const drive = new DriveUploads({ api: {}, file, put: async () => { sends++; }, mediaTypeOf: () => "text/plain" });
  drive.resume();
  assert.throws(() => drive.retryAll(), (error) => error.code === "required_action");
  assert.throws(() => drive.retry(key), (error) => error.code === "required_action");
  assert.equal(drive.list()[0].phase, "failed");
  assert.equal(sends, 0);
  assert.throws(() => drive.add([source]), (error) => error.code === "required_action");
});

test("revocation while the final chunk is in flight blocks completion while preserving its resume record", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upload-complete-guard-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, "file");
  fs.writeFileSync(source, "data");
  const held = deferred();
  const entered = deferred();
  const permit = scope(dir);
  let puts = 0;
  let completes = 0;
  const api = { request: async () => ({ id: "u", upload_url: "https://storage.test", chunk_size: 4, expires_at: new Date(Date.now() + 86400000).toISOString() }), send: async () => { completes++; return new Response(JSON.stringify({ id: "stored" })); }, headers: () => ({}) };
  const file = path.join(dir, "queue.json");
  const drive = new DriveUploads({ api, file, mediaTypeOf: () => "text/plain", put: async () => {
    if (++puts === 1) return { status: 308, range: null };
    entered.resolve();
    return held.promise;
  } });
  drive.add([source], permit.options);
  await entered.promise;
  permit.revoke();
  held.resolve({ status: 200 });
  await new Promise((done) => { const tick = () => drive.running.size ? setTimeout(tick, 1) : done(); tick(); });
  assert.equal(puts, 2);
  assert.equal(completes, 0);
  assert.equal(drive.list()[0].phase, "failed");
  const records = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(records[0].authorizationRequired, true);
  assert.equal(records[0].authorization.ownerId, "owner");
  assert.equal(JSON.stringify(records).includes("original"), false);
  const relaunched = new DriveUploads({ api, file, mediaTypeOf: () => "text/plain", put: async () => { throw new Error("must not run"); } });
  relaunched.resume();
  assert.equal(relaunched.list()[0].phase, "failed");
  assert.equal(relaunched.list()[0].needsAuthorization, true);
  relaunched.put = async () => ({ status: 200 });
  const other = scope(dir).options;
  other.authorization.ownerId = "different-owner";
  assert.throws(() => relaunched.retry(records[0].key, other), (error) => error.code === "required_action");
  assert.equal(completes, 0);
  const fresh = scope(dir).options;
  assert.deepEqual(relaunched.retry(records[0].key, fresh), { queued: 1, committed: true, receipt: { status: "queued", count: 1 } });
  await new Promise((done) => { const tick = () => relaunched.running.size ? setTimeout(tick, 1) : done(); tick(); });
  assert.equal(completes, 1);
  assert.deepEqual(relaunched.list(), []);
});

test("folder uploads validate each real child before admitting any queue work", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upload-child-guard-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "allowed"), "a");
  fs.writeFileSync(path.join(dir, "denied"), "b");
  const permit = scope(dir);
  permit.options.pathAllowed = (file) => file === dir || file === path.join(dir, "allowed");
  const drive = new DriveUploads({ api: {}, file: path.join(dir, "queue.json"), put: async () => {}, mediaTypeOf: () => "text/plain" });
  assert.throws(() => drive.add([dir], permit.options), (error) => error.code === "required_action");
  assert.deepEqual(drive.list(), []);
});

test("authorized native download saves beneath its granted folder and preserves an existing destination", { skip: !helperAvailable() }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transfer-save-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, "result.zip");
  const api = new Api({ apiBase: "https://example.test", token: () => "t", fetch: async () => new Response("downloaded") });
  assert.deepEqual(await saveArtifactExport(api, "a", "a", async () => target, scope(dir).options), { saved: target, committed: true, receipt: { status: "saved" } });
  assert.equal(fs.readFileSync(target, "utf8"), "downloaded");
  await assert.rejects(saveArtifactExport(api, "a", "a", async () => target, scope(dir).options), /already exists/);
  assert.equal(fs.readFileSync(target, "utf8"), "downloaded");
});

test("authorized workspace download streams through the granted root and returns a truthful saved receipt", { skip: !helperAvailable() }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transfer-stream-save-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, "result.bin");
  const api = new Api({ apiBase: "https://example.test", token: () => "t", fetch: async () => new Response("streamed") });
  assert.deepEqual(await saveWorkspaceFile(api, "f", "f", async () => target, scope(dir).options), { saved: target, committed: true, receipt: { status: "saved" } });
  assert.equal(fs.readFileSync(target, "utf8"), "streamed");
});

test("the exported root callback holds a real authorized directory descriptor through its await", async (t) => {
  const { withTransferRoot } = require("../src/main/transfer-authorization");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transfer-root-contract-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "nested", "target.bin");
  fs.mkdirSync(path.dirname(file));
  let heldFd;
  assert.equal(await withTransferRoot(file, scope(dir).options, async (rootFd, relative, rootPath) => {
    heldFd = rootFd;
    assert.equal(rootPath, dir);
    assert.equal(relative, path.join("nested", "target.bin"));
    await Promise.resolve();
    assert.equal(fs.fstatSync(rootFd).ino, fs.statSync(dir).ino);
    assert.equal(fs.fstatSync(rootFd).isDirectory(), true);
  }), file);
  assert.throws(() => fs.fstatSync(heldFd), { code: "EBADF" });
});

test("persisted queue status and cancellation remain scoped to the exact owner even in the same workspace", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upload-owner-scope-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const first = scope(dir).options;
  const second = scope(dir).options;
  second.authorization.ownerId = "second-owner";
  let admitting = first.authorization;
  const file = path.join(dir, "queue.json");
  const api = { universe: () => "authorized", request: async () => ({ id: "u", upload_url: "https://storage.test", chunk_size: 4, expires_at: new Date(Date.now() + 86400000).toISOString() }) };
  const drive = new DriveUploads({ api, file, put: async () => {}, mediaTypeOf: () => "text/plain", macOnly: () => true, captureAuthorization: () => admitting });
  for (const [name, authorization] of [["first-private-name", first.authorization], ["second-private-name", second.authorization]]) {
    admitting = authorization;
    const source = path.join(dir, name);
    fs.writeFileSync(source, "bytes");
    drive.add([source]);
    await drive.open(drive.items.at(-1));
  }
  const relaunched = new DriveUploads({ api, file, put: async () => {}, mediaTypeOf: () => "text/plain", macOnly: () => true });
  const before = fs.readFileSync(file, "utf8");
  assert.deepEqual(relaunched.list(first).map((item) => item.name), ["first-private-name"]);
  assert.deepEqual(relaunched.list(second).map((item) => item.name), ["second-private-name"]);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  const firstKey = relaunched.list(first)[0].key;
  assert.throws(() => relaunched.cancel(firstKey, second), (error) => error.code === "required_action");
  assert.deepEqual(relaunched.cancelAll(second), { cancelled: 1, committed: true, receipt: { status: "cancelled", count: 1 } });
  assert.deepEqual(relaunched.list().map((item) => item.name), ["first-private-name"]);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8"))[0].authorization.ownerId, "owner");
});

test("a UI upload never completes with another account's credential after a held final chunk; explicit original-owner retry captures a fresh token", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upload-ui-account-fence-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, "source");
  fs.writeFileSync(source, "data");
  const first = scope(dir).options.authorization;
  const second = { ...first, ownerId: "second-owner" };
  let owner = first;
  let token = "account-a-old";
  let generation = 1;
  const captureContext = () => ({ workspace: "authorized", bearerToken: token, generation });
  const currentAuth = (context, authorization) => context.bearerToken === token && context.generation === generation && authorization?.ownerId === owner.ownerId;
  const requests = [];
  const completes = [];
  const api = {
    universe: () => "authorized",
    request: async (_method, _path, _body, context) => { requests.push(context); return { id: "u", upload_url: "https://storage.test", chunk_size: 4, expires_at: new Date(Date.now() + 86400000).toISOString() }; },
    headers: (extra, _path, workspace, bearerToken) => ({ ...extra, "x-universe": workspace, authorization: `Bearer ${bearerToken}` }),
    send: async (_url, init) => { completes.push(init.headers); return new Response(JSON.stringify({ id: "stored" })); },
  };
  const held = deferred();
  const entered = deferred();
  let puts = 0;
  const file = path.join(dir, "queue.json");
  const common = { api, file, mediaTypeOf: () => "text/plain", captureAuthorization: () => owner, captureContext, currentAuth };
  const drive = new DriveUploads({ ...common, put: async () => {
    if (++puts === 1) return { status: 308 };
    entered.resolve();
    return held.promise;
  } });
  const idle = (queue) => new Promise((done) => { const tick = () => queue.running.size ? setTimeout(tick, 1) : done(); tick(); });
  drive.add([source]);
  await entered.promise;
  owner = second; token = "account-b"; generation++;
  held.resolve({ status: 200 });
  await idle(drive);
  assert.equal(puts, 2);
  assert.deepEqual(completes, []);
  assert.equal(requests[0].bearerToken, "account-a-old");
  assert.equal(drive.list()[0].needsOwner, true);
  assert.equal(drive.list()[0].needsAuthorization, undefined);
  const restarted = new DriveUploads({ ...common, put: async () => ({ status: 200 }) });
  restarted.resume();
  await idle(restarted);
  assert.deepEqual(completes, []);
  const key = restarted.list()[0].key;
  assert.throws(() => restarted.retry(key), (error) => error.code === "required_owner");
  owner = first; token = "account-a-refreshed"; generation++;
  restarted.retry(key);
  await idle(restarted);
  assert.deepEqual(completes, [{ "x-universe": "authorized", authorization: "Bearer account-a-refreshed" }]);
  assert.equal(requests.length, 1);
  assert.deepEqual(restarted.list(), []);
  assert.equal(fs.readFileSync(file, "utf8").includes("account-a"), false);
});

test("authorized upload reads preserve arbitrary binary bytes and reject symlink ancestors", { skip: !helperAvailable() }, async (t) => {
  const { readTransfer } = require("../src/main/transfer-authorization");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "transfer-binary-read-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "transfer-binary-outside-"));
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  const bytes = Buffer.from([0, 255, 128, 13, 10, 42]);
  const source = path.join(dir, "source.bin");
  fs.writeFileSync(source, bytes);
  assert.deepEqual(await readTransfer(source, scope(dir).options), bytes);
  const large = path.join(dir, "large.bin");
  const largeBytes = crypto.randomBytes(4 * 1024 * 1024);
  fs.writeFileSync(large, largeBytes);
  assert.deepEqual(await readTransfer(large, scope(dir).options), largeBytes);
  const empty = path.join(dir, "empty.bin");
  fs.writeFileSync(empty, "");
  assert.deepEqual(await readTransfer(empty, scope(dir).options), Buffer.alloc(0));
  fs.writeFileSync(path.join(outside, "private.bin"), "private");
  fs.symlinkSync(outside, path.join(dir, "link"));
  await assert.rejects(readTransfer(path.join(dir, "link", "private.bin"), scope(dir).options));
});

test("large referenced Office and PNG bytes retain their exact hash through native streaming, replacement and failures", { skip: !helperAvailable() }, async (t) => {
  const { verifiedWorkspaceFile, saveTransferStream } = require("../src/main/transfer-authorization");
  const { saveDraftFile } = require("../src/main/artifact-edits");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "large-file-source-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const permit = scope(dir);
  const data = crypto.randomBytes(3 * 1024 * 1024 + 17);
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  png.copy(data);
  const sha256 = crypto.createHash("sha256").update(data).digest("hex");
  const source = { fileId: "file_fixture", sizeBytes: data.length, sha256 };
  const headers = [];
  const api = new Api({ apiBase: "https://platform.test/v1", token: () => "wrong-current-account", universe: () => "wrong-sidebar", fetch: async (_url, init) => {
    headers.push(init.headers);
    let offset = 0;
    return new Response(new ReadableStream({ pull(controller) {
      if (offset === data.length) { controller.close(); return; }
      const end = Math.min(offset + 64 * 1024, data.length);
      controller.enqueue(data.subarray(offset, end)); offset = end;
    } }));
  } });
  const rootFd = fs.openSync(dir, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  t.after(() => fs.closeSync(rootFd));
  const target = path.join(dir, "large.xlsx");
  const options = { rootFd, rootPath: dir, api, transferOptions: permit.options, isCurrent: permit.options.isCurrent };
  const saved = await saveDraftFile({ ...source, kind: "sheet", filePath: target }, options);
  assert.equal(saved.receipt.bytes, data.length);
  assert.equal(saved.receipt.sha256, sha256);
  assert.deepEqual(fs.readFileSync(target), data);
  assert.equal(headers[0].authorization, "Bearer original");
  assert.equal(headers[0]["x-universe"], "authorized");
  await assert.rejects(saveDraftFile({ ...source, kind: "sheet", filePath: target }, options), /already exists/);
  await saveDraftFile({ ...source, kind: "sheet", filePath: target }, { ...options, replace: true });
  assert.deepEqual(fs.readFileSync(target), data);
  for (const wrong of [{ sha256: "0".repeat(64) }, { sizeBytes: data.length - 1 }, { sizeBytes: data.length + 1 }]) {
    const stream = await verifiedWorkspaceFile(api, { ...source, ...wrong }, permit.options);
    await assert.rejects(saveTransferStream(target, stream, permit.options, { replace: true }), /expected|SHA-256/);
    assert.deepEqual(fs.readFileSync(target), data);
    assert.deepEqual(fs.readdirSync(dir), ["large.xlsx"]);
  }
  const invalidPng = await verifiedWorkspaceFile(api, source, permit.options, Buffer.alloc(8));
  await assert.rejects(saveTransferStream(path.join(dir, "bad.png"), invalidPng, permit.options), /requested format/);
  const validPng = await verifiedWorkspaceFile(api, source, permit.options, png);
  await saveTransferStream(path.join(dir, "chart.png"), validPng, permit.options);
  assert.deepEqual(fs.readFileSync(path.join(dir, "chart.png")), data);
  fs.symlinkSync(target, path.join(dir, "symlink.xlsx"));
  await assert.rejects(saveDraftFile({ ...source, kind: "sheet", filePath: path.join(dir, "symlink.xlsx") }, { ...options, replace: true }), /regular file/);
  assert.deepEqual(fs.readFileSync(target), data);
  permit.revoke();
  await assert.rejects(verifiedWorkspaceFile(api, source, permit.options), { code: "required_action" });
});

test("workspace file sources refuse credential-bearing and arbitrary redirects and abort waiting fetches on revoke", async () => {
  const { workspaceFileStream } = require("../src/main/library");
  for (const redirect of ["https://attacker.test/private", "https://name:password@storage.googleapis.com/bucket/object", "http://storage.googleapis.com/bucket/object", "https://storage.googleapis.com:444/bucket/object"]) {
    let calls = 0;
    const api = new Api({ apiBase: "https://platform.test/v1", token: () => "fixture", fetch: async () => { calls++; return new Response(null, { status: 302, headers: { location: redirect } }); } });
    await assert.rejects(workspaceFileStream(api, "file_fixture", scope("/tmp").options), { code: "invalid_redirect" });
    assert.equal(calls, 1);
  }
  const permit = scope("/tmp");
  const started = deferred();
  const api = new Api({ apiBase: "https://platform.test/v1", token: () => "fixture", fetch: async (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }); started.resolve();
  }) });
  const pending = workspaceFileStream(api, "file_fixture", permit.options);
  await started.promise; permit.revoke();
  await assert.rejects(pending, /aborted/);
});

test('an admitted host upload outlives its RPC deadline but stops on lifetime revocation and requires fresh retry admission', async t => {
  const hostTools = require('../src/main/local-tools/host-tools');
  for (const revoked of [false, true]) {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'upload-rpc-lifetime-')));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'owned.bin'); fs.writeFileSync(file, Buffer.alloc(5 * 1024 * 1024, 0xa5));
    const held = deferred(), entered = deferred(), uploaded = deferred();
    let rpcActive = true, lifetimeActive = true; const calls = [];
    const context = { bearerToken: 'fixture-original', workspace: 'approved', generation: 1 };
    const authorization = { ownerId: 'fixture-owner', machineId: 'fixture-machine', workspaceId: 'workspace-id', workspace: 'approved' };
    const pathAllowed = value => value === dir || value.startsWith(dir + path.sep);
    const permit = { current: () => rpcActive && lifetimeActive, lifetimeCurrent: () => lifetimeActive, authorization, pathAllowed, destinationAllowed: value => value === 'approved', folderRoots: [dir], hasAuthority: () => true };
    const queue = new DriveUploads({ file: path.join(dir, 'queue.json'), mediaTypeOf: () => 'application/octet-stream',
      api: { request: async (method, route, body, captured) => { calls.push({ route, captured }); entered.resolve(); await held.promise; return { id: 'upload_owned', upload_url: 'https://storage.invalid/owned', chunk_size: 8 * 1024 * 1024, expires_at: new Date(Date.now()+60000).toISOString() }; },
        headers: () => ({}), apiBase: 'https://api.invalid', send: async () => { calls.push({ route: 'complete' }); return new Response(JSON.stringify({ id: 'file_owned' })); } },
      put: async (_url, { body }) => body ? { status: 200 } : { status: 308, range: null },
      onChange: () => {}, onUploaded: file => uploaded.resolve(file),
    });
    const host = { pluginOn: async () => true, drive: { add: (paths, options) => queue.add(paths, { ...options, context }) } };
    const queued = await hostTools.callTool('upload_to_workspace_files', { paths: [file] }, { host, confirm: () => assert.fail('trusted queued upload must not prompt'), authorize: async () => permit });
    assert.equal(queued.isError, undefined); await entered.promise;
    rpcActive = false; if (revoked) lifetimeActive = false; held.resolve();
    for (let count=0; count<100 && queue.running.size; count++) await new Promise(resolve => setTimeout(resolve, 2));
    assert.equal(queue.running.size, 0);
    if (revoked) { assert.equal(queue.items[0].phase, 'failed'); assert.equal(calls.some(call => call.route === 'complete'), false); }
    else { assert.equal(queue.items.length, 0, 'admitted background upload must finish after the original RPC expires'); assert.equal(calls.some(call => call.route === 'complete'), true); assert.equal((await uploaded.promise).id, 'file_owned'); }
    const expired = await hostTools.callTool('upload_to_workspace_files', { paths: [file] }, { host, confirm: () => assert.fail('expired admission cannot prompt'), authorize: async () => permit });
    assert.equal(expired.isError, true);
    if (revoked) {
      lifetimeActive = true;
      const options = { isCurrent: () => rpcActive, lifetimeCurrent: () => lifetimeActive, authorization, context, pathAllowed, destinationAllowed: permit.destinationAllowed, folderRoots: [dir] };
      assert.throws(() => queue.retry(queue.items[0].key, options), { code: 'required_action' });
      const retryKey = queue.items[0].key;
      rpcActive = true;
      queue.retry(retryKey, { ...options, lifetimeCurrent: () => true });
      rpcActive = false;
      for (let count=0; count<100 && queue.running.size; count++) await new Promise(resolve => setTimeout(resolve, 2));
      assert.equal(queue.items.length, 0, 'a separately admitted fresh retry may resume under its renewed lifetime');
    }
  }
});
