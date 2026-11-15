'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const http = require('node:http');
const { helperAt, history, id } = require('./fixtures/checkpoint-streaming.cjs');
const { nativeSource, SKIP_WITHOUT } = require('./support/closed-features');
// On a Mac these run through the native file helper, built here from its sources; a checkout without them has none.
if (process.platform === 'darwin' && !nativeSource('secure-files.swift')) { test('checkpoint streaming through the native file helper', { skip: SKIP_WITHOUT }, () => {}); return; }
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'checkpoint-streaming-test-'));
const helper = path.join(base, 'helper');
let buildCheckpointFile, buildCheckpoint, buildTranscriptFile, sessionFiles;

test.before(() => {
  if (process.platform === 'darwin') {
    fs.writeFileSync(path.join(base, 'main.swift'), 'import Foundation\nfunc result(_ value:[String:Any]) { let data = try! JSONSerialization.data(withJSONObject:value); print(String(data:data,encoding:.utf8)!) }\nrunSecureFiles(emitResult:result)\n');
    const built = spawnSync('swiftc', [nativeSource('secure-files.swift'), nativeSource('brand.swift'), path.join(base, 'main.swift'), '-o', helper], { encoding: 'utf8' });
    assert.equal(built.status, 0, built.stderr);
  }
  helperAt(helper);
  ({ buildCheckpointFile, buildCheckpoint, buildTranscriptFile, sessionFiles } = require('../src/main/continue-in-cloud'));
});
test.after(() => fs.rmSync(base, { recursive: true, force: true }));
const owned = () => fs.mkdtempSync(path.join(base, 'case-'));
const scratches = dir => fs.readdirSync(dir).filter(name => name.startsWith('agentsky-checkpoint-'));

test('file-backed Codex and Claude archives exactly equal legacy v1 bytes at a fixed clock', async () => {
  for (const agent of ['codex', 'claude_code']) {
    const dir = owned(), source = await history(dir, 300_000, true);
    if (agent === 'claude_code') {
      fs.mkdirSync(path.join(source.root, 'projects', '-fixture', id, 'subagents'), { recursive: true });
      fs.writeFileSync(path.join(source.root, 'projects', '-fixture', `${id}.jsonl`), JSON.stringify({ type: 'user', version: '2.1.310', message: { content: 'synthetic' } }) + '\n');
      fs.writeFileSync(path.join(source.root, 'projects', '-fixture', id, 'subagents', 'agent-child.jsonl'), '{}\n');
      source.selection = { env: { CLAUDE_CONFIG_DIR: source.root } };
    }
    const found = sessionFiles(agent, id, source.selection);
    const version = agent === 'codex' ? '0.160.1' : '2.1.310';
    const expected = buildCheckpoint({ agent, nativeId: id, version, createdAt: 0, ...found });
    const packed = await buildCheckpointFile({ agent, nativeId: id, createdAt: 0, selection: source.selection, tmpdir: dir });
    try {
      assert.deepEqual(packed.manifest, expected.manifest);
      assert.deepEqual(fs.readFileSync(packed.archive), expected.archive);
      assert.equal(packed.sha256, crypto.createHash('sha256').update(expected.archive).digest('hex'));
      assert.equal(fs.statSync(packed.archive).mode & 0o777, 0o600);
      assert.equal(spawnSync('unzip', ['-t', packed.archive]).status, 0);
    } finally { packed.dispose(); }
    assert.deepEqual(scratches(dir), []);
  }
});

test('90 MiB incompressible native history reaches actual stageCheckpoint within the paired file-backed platform bound', async () => {
  for (const agent of ['codex', 'claude_code']) {
  const dir = owned(), source = await history(dir, 90 * 1024 ** 2, true, agent);
  const { EnvironmentMirror } = require('../src/main/environment-mirror');
  const received = path.join(dir, 'received.zip');
  let opens = 0, complete = 0, stored = 0, offset = 0, expectedHash, address;
  const server = http.createServer(async (request, response) => {
    try {
      if (request.method === 'PUT') {
        const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(request.headers['content-range']);
        assert.equal(Number(match[1]), offset);
        const output = fs.createWriteStream(received, { flags: offset ? 'a' : 'wx', mode: 0o600 });
        for await (const chunk of request) { output.write(chunk); offset += chunk.length; }
        output.end(); await once(output, 'close');
        assert.equal(offset, Number(match[2]) + 1);
        response.writeHead(offset === Number(match[3]) ? 200 : 308, { Range: `bytes=0-${offset - 1}` }); response.end(); return;
      }
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
      let result;
      if (request.url === '/files/uploads') {
        opens++;
        const scratch = scratches(dir); assert.equal(scratch.length, 1);
        const file = path.join(dir, scratch[0], 'checkpoint.zip');
        expectedHash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
        assert.ok(body.size_bytes > 16 * 1024 ** 2 && body.size_bytes <= 256 * 1024 ** 2);
        result = { id: 'owned', upload_url: `${address}/parts`, chunk_size: 1024 * 1024 };
      } else if (request.url.endsWith('/complete')) { complete++; result = { id: 'owned-file' }; }
      else if (request.url.endsWith('/mirror/checkpoint')) { stored++; result = { stored: true }; }
      else throw new Error('Unexpected fixture route');
      response.setHeader('content-type', 'application/json'); response.end(JSON.stringify(result));
    } catch (error) { response.writeHead(500); response.end(JSON.stringify({ error: error.message })); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); address = `http://127.0.0.1:${server.address().port}`;
  const api = { async request(method, route, body) { const response = await fetch(address + route, { method, body: JSON.stringify(body) }); const result = await response.json(); if (!response.ok) throw new Error(result.error); return result; } };
  try {
    const mirror = new EnvironmentMirror({ api, dataDir: path.join(dir, 'data'), env: source.selection.env, tmpdir: dir });
    assert.deepEqual(await mirror.stageCheckpoint({ sessionId: 'owned', harness: agent, nativeId: id }), { stored: true });
    assert.deepEqual([opens, complete, stored], [1, 1, 1]);
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(received)).digest('hex'), expectedHash);
    const manifest = JSON.parse(spawnSync('unzip', ['-p', received, 'manifest.json'], { encoding: 'utf8' }).stdout);
    const entry = manifest.files.find(entry => entry.path === source.relative);
    assert.deepEqual([entry.size, entry.sha256], [source.size, source.hash]);
    assert.deepEqual(scratches(dir), []);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('the native expanded bound refuses a source above 256 MiB before Files admission', async () => {
  const dir = owned(), source = await history(dir, 270 * 1024 ** 2, true);
  const { EnvironmentMirror } = require('../src/main/environment-mirror');
  let requests = 0;
  const mirror = new EnvironmentMirror({ api: { async request() { requests++; throw new Error('must not upload'); } }, dataDir: path.join(dir, 'data'), env: source.selection.env, tmpdir: dir });
  try {
    await assert.rejects(mirror.stageCheckpoint({ sessionId: 'owned', harness: 'codex', nativeId: id }), error => error.code === 'too_large' || (error.name === 'ToolRefusal' && error.message === 'The snapshot exceeds its byte limit.'));
    assert.equal(requests, 0); assert.deepEqual(scratches(dir), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('native source failures, revocation and write failures dispose all staged checkpoint files', async () => {
  for (const mode of ['revoke', 'packing-revoke', 'changed', 'short-read', 'symlink', 'oversize-record', 'write-error', 'staged-change']) {
    const dir = owned(), source = await history(dir, 300_000);
    const writeFile = fs.promises.open, read = fs.read;
    let checks = 0, injected = false;
    const handles = new Set();
    if (mode === 'symlink') { fs.renameSync(source.file, `${source.file}.outside`); fs.symlinkSync(`${source.file}.outside`, source.file); }
    if (mode === 'oversize-record') fs.appendFileSync(source.file, JSON.stringify({ type: 'event_msg', payload: { text: 'x'.repeat(8 * 1024 ** 2) } }) + '\n');
    if (mode === 'short-read') fs.read = function (fd, buffer, start, length, position, callback) { if (position > 0) { injected = true; callback(null, 0, buffer); } else return read.apply(this, arguments); };
    fs.promises.open = async function (file) {
      if (String(file).endsWith('checkpoint.zip')) {
        if (mode === 'write-error') throw Object.assign(new Error('synthetic disk full'), { code: 'ENOSPC' });
        if (mode === 'staged-change') fs.appendFileSync(path.join(path.dirname(file), 'history', source.relative), '{}\n');
      }
      const handle = await writeFile.apply(this, arguments), close = handle.close.bind(handle);
      handles.add(handle); handle.close = async () => { try { return await close(); } finally { handles.delete(handle); } };
      return handle;
    };
    try {
      await assert.rejects(buildCheckpointFile({ agent: 'codex', nativeId: id, createdAt: 0, selection: source.selection, tmpdir: dir, isCurrent: () => {
        checks++;
        if (mode === 'changed' && !injected && scratches(dir).some(name => fs.existsSync(path.join(dir, name, 'history', source.relative)))) { injected = true; fs.appendFileSync(source.file, '{}\n'); }
        if (mode === 'packing-revoke' && scratches(dir).some(name => fs.existsSync(path.join(dir, name, 'checkpoint.zip')))) return false;
        return mode !== 'revoke' || checks < 8;
      } }));
      if (mode === 'changed' || mode === 'short-read') assert.equal(injected, true);
      assert.equal(handles.size, 0, mode);
      assert.deepEqual(scratches(dir), []);
    } finally { fs.promises.open = writeFile; fs.read = read; fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('selected-history streaming has bounded memory and lets the event loop run as input grows', async () => {
  const results = [];
  for (const agent of ['codex', 'claude_code']) for (const megabytes of [8, 90]) {
    const child = spawn(process.execPath, ['--expose-gc', path.join(__dirname, 'fixtures/checkpoint-streaming.cjs'), helper, String(megabytes), 'compressible', agent], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = ''; child.stdout.on('data', bytes => { stdout += bytes; }); child.stderr.on('data', bytes => { stderr += bytes; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    try { const [status] = await once(child, 'close'); assert.equal(status, 0, stderr); results.push(JSON.parse(stdout)); }
    finally { clearTimeout(timer); }
  }
  assert.ok(results[3].inputBytes > 90 * 1024 ** 2, JSON.stringify(results));
  assert.ok(results.every(result => result.historyHashMatches && result.ticks > 1 && result.maxBusyMs < 100), JSON.stringify(results));
  assert.ok(results.every(result => result.rssDelta < 80 * 1024 ** 2), JSON.stringify(results));
  for (const index of [1, 3]) assert.ok(results[index].rssDelta - results[index - 1].rssDelta < 48 * 1024 ** 2, JSON.stringify(results));
  process.stdout.write(`checkpoint-streaming-scaling ${JSON.stringify(results)}\n`);
});

test('private fork snapshots preserve immutable ancestor prefixes and ordinary terminal selection stays separate', async () => {
  const dir = owned(), terminal = await history(dir, 300);
  const dataDir = path.join(dir, 'profile');
  const privateRoot = require('../src/main/local-native-state').nativeEnvironment(dataDir, {}).CODEX_HOME;
  fs.mkdirSync(path.join(privateRoot, 'archived_sessions'), { recursive: true }); fs.mkdirSync(path.join(privateRoot, 'sessions'));
  const ancestorId = '44444444-4444-4444-8444-444444444444';
  const parent = `archived_sessions/rollout-${ancestorId}.jsonl`, child = `sessions/rollout-${id}.jsonl`;
  const prefix = JSON.stringify({ ordinal: 0, type: 'session_meta', payload: { id: ancestorId, history_mode: 'paginated' } }) + '\n';
  fs.writeFileSync(path.join(privateRoot, parent), prefix + JSON.stringify({ ordinal: 1, type: 'event_msg', payload: { text: 'EXCLUDED FORK TAIL' } }) + '\n');
  fs.writeFileSync(path.join(privateRoot, child), JSON.stringify({ ordinal: 1, type: 'session_meta', payload: { id, history_mode: 'paginated', cli_version: '0.160.1', history_base: { thread_id: ancestorId, end_byte_offset: Buffer.byteLength(prefix), end_ordinal_exclusive: 1 } } }) + '\n');
  fs.writeFileSync(path.join(privateRoot, 'auth.json'), 'PRIVATE CREDENTIAL');
  const selection = { dataDir, isolated: true, env: terminal.selection.env, rolloutPath: child, rolloutPaths: { [id]: child } };
  const found = sessionFiles('codex', id, selection);
  const legacy = buildCheckpoint({ agent: 'codex', nativeId: id, version: '0.160.1', createdAt: 0, ...found });
  const packed = await buildCheckpointFile({ agent: 'codex', nativeId: id, createdAt: 0, selection, tmpdir: dir });
  try {
    assert.deepEqual(fs.readFileSync(packed.archive), legacy.archive);
    assert.equal(spawnSync('unzip', ['-p', packed.archive, `files/${parent.replace('archived_sessions/', 'sessions/')}`], { encoding: 'utf8' }).stdout, prefix);
    const transcript = await buildTranscriptFile({ agent: 'codex', nativeId: id, selection, tmpdir: dir });
    try {
      const text = fs.readFileSync(transcript.archive, 'utf8');
      assert.doesNotMatch(text, /EXCLUDED FORK TAIL|SYNTHETIC MUST NOT EXPORT/);
      assert.equal(text.trim().split('\n').length, 2);
      assert.equal(transcript.source.files, 2);
      assert.equal(transcript.source.bytes, Buffer.byteLength(prefix) + fs.statSync(path.join(privateRoot, child)).size);
    } finally { transcript.dispose(); }

    assert.ok(packed.manifest.files.every(entry => !entry.path.includes('auth')));
    assert.equal(sessionFiles('codex', id, terminal.selection).root, terminal.root);
    const originalPrivate = `${privateRoot}-moved`;
    fs.renameSync(privateRoot, originalPrivate); fs.symlinkSync(originalPrivate, privateRoot);
    await assert.rejects(buildCheckpointFile({ agent: 'codex', nativeId: id, createdAt: 0, selection, tmpdir: dir }), { code: 'file_changed' });
  } finally { packed.dispose(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('signing out during the actual async stage refuses before any Files request and disposes its owned scratch', async () => {
  const dir = owned(), source = await history(dir, 4 * 1024 ** 2);
  const { EnvironmentMirror } = require('../src/main/environment-mirror');
  let requests = 0;
  const mirror = new EnvironmentMirror({ api: { async request() { requests++; } }, dataDir: path.join(dir, 'data'), env: source.selection.env, tmpdir: dir });
  const running = mirror.stageCheckpoint({ sessionId: 'owned', harness: 'codex', nativeId: id });
  setImmediate(() => mirror.signedOut());
  try {
    await assert.rejects(running, { name: 'AbortError' });
    assert.equal(requests, 0); assert.equal(mirror.controllers.size, 0); assert.deepEqual(scratches(dir), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('compressed native input uses the same streamed archive bytes without rewriting the original source', async () => {
  const dir = owned(), source = await history(dir, 300_000, true);
  const expected = buildCheckpoint({ agent: 'codex', nativeId: id, version: '0.160.1', createdAt: 0, ...sessionFiles('codex', id, source.selection) });
  const compressed = require('node:zlib').zstdCompressSync(fs.readFileSync(source.file));
  fs.writeFileSync(`${source.file}.zst`, compressed); fs.unlinkSync(source.file);
  const packed = await buildCheckpointFile({ agent: 'codex', nativeId: id, createdAt: 0, selection: source.selection, tmpdir: dir });
  try {
    assert.deepEqual(fs.readFileSync(packed.archive), expected.archive);
    assert.deepEqual(fs.readFileSync(`${source.file}.zst`), compressed);
    assert.equal(fs.existsSync(source.file), false);
  } finally { packed.dispose(); fs.rmSync(dir, { recursive: true, force: true }); }
});


test('complete transcript packing refuses private snapshot mutation, symlinks, short reads and Stop and cleans every handle', async () => {
  for (const mode of ['staged-change', 'staged-symlink', 'short-read', 'stop']) {
    const dir = owned(), source = await history(dir, 300_000);
    const original = fs.promises.open, handles = new Set();
    let revoked = false;
    fs.promises.open = async function (file) {
      if (String(file).endsWith('transcript.jsonl')) {
        const staged = path.join(path.dirname(file), 'history', source.relative);
        if (mode === 'staged-change') fs.appendFileSync(staged, '{}\n');
        if (mode === 'staged-symlink') { fs.unlinkSync(staged); fs.symlinkSync(path.join(source.root, 'auth.json'), staged); }
        if (mode === 'stop') revoked = true;
      }
      const handle = await original.apply(this, arguments), close = handle.close.bind(handle), read = handle.read.bind(handle);
      handles.add(handle); handle.close = async () => { try { return await close(); } finally { handles.delete(handle); } };
      if (mode === 'short-read' && String(file).includes('/history/')) handle.read = async (buffer, offset, length, position) => position > 0 ? { bytesRead: 0, buffer } : read(buffer, offset, length, position);
      return handle;
    };
    try {
      await assert.rejects(buildTranscriptFile({ agent: 'codex', nativeId: id, selection: source.selection, tmpdir: dir, isCurrent: () => !revoked }));
      assert.equal(handles.size, 0);
      assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith('agentsky-transcript-')), []);
      assert.equal(fs.readFileSync(path.join(source.root, 'auth.json'), 'utf8'), 'SYNTHETIC MUST NOT EXPORT');
    } finally { fs.promises.open = original; fs.rmSync(dir, { recursive: true, force: true }); }
  }
});
