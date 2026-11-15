'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const id = '33333333-3333-4333-8333-333333333333';

function helperAt(executable) {
  if (process.platform !== 'darwin') return;
  const Module = require('node:module'), load = Module._load;
  Module._load = function (name) {
    if (name === '../helper-path' && arguments[1]?.filename.endsWith('/local-tools/secure-files.js')) return { helperAvailable: () => true, helperPath: () => executable };
    return load.apply(this, arguments);
  };
  try { require('../../src/main/local-tools/secure-files'); }
  finally { Module._load = load; }
}

async function history(base, bytes, random = false, agent = 'codex') {
  const root = path.join(base, 'native');
  const relative = agent === 'codex' ? `sessions/rollout-${id}.jsonl` : `projects/-synthetic/${id}.jsonl`;
  await fs.promises.mkdir(path.dirname(path.join(root, relative)), { recursive: true });
  const file = path.join(root, relative), out = await fs.promises.open(file, 'wx', 0o600);
  const digest = crypto.createHash('sha256');
  let size = 0;
  const write = async value => { const body = Buffer.from(value); await out.writeFile(body); digest.update(body); size += body.length; };
  try {
    await write(JSON.stringify(agent === 'codex' ? { type: 'session_meta', payload: { id, cli_version: '0.160.1' } } : { type: 'user', sessionId: id, version: '2.1.310', message: { content: 'synthetic' } }) + '\n');
    while (size < bytes) await write(JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', text: random ? crypto.randomBytes(192 * 1024).toString('base64') : 'x'.repeat(256 * 1024) } }) + '\n');
  } finally { await out.close(); }
  await fs.promises.writeFile(path.join(root, 'auth.json'), 'SYNTHETIC MUST NOT EXPORT');
  return { id, root, relative, file, size, hash: digest.digest('hex'), selection: { env: agent === 'codex' ? { CODEX_HOME: root } : { CLAUDE_CONFIG_DIR: root }, rolloutPath: relative } };
}

async function scale(helper, megabytes, random, agent = 'codex') {
  helperAt(helper);
  const { buildCheckpointFile } = require('../../src/main/continue-in-cloud');
  const base = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'checkpoint-scale-'));
  let packed;
  try {
    const source = await history(base, megabytes * 1024 ** 2, random, agent);
    global.gc?.();
    const startRss = process.memoryUsage().rss;
    const threadCpuMs = () => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
    let peakHeap = 0, peakExternal = 0, peakRss = startRss, last = performance.now(), lastCpu = threadCpuMs(), gap = 0, busy = 0, ticks = 0;
    const timer = setInterval(() => { const now = performance.now(), cpu = threadCpuMs(); gap = Math.max(gap, now - last); busy = Math.max(busy, cpu - lastCpu); last = now; ticks++; const memory = process.memoryUsage(); peakRss = Math.max(peakRss, memory.rss); peakHeap = Math.max(peakHeap, memory.heapUsed); peakExternal = Math.max(peakExternal, memory.external); lastCpu = threadCpuMs(); }, 10);
    try {
      packed = await buildCheckpointFile({ agent, nativeId: id, createdAt: 0, selection: source.selection, tmpdir: base });
      const file = packed.manifest.files.find(file => file.path === source.relative);
      if (file?.size !== source.size || file.sha256 !== source.hash) throw new Error('streamed history content mismatch');
      return { agent, inputBytes: source.size, archiveBytes: packed.size, historyHashMatches: true, startRss, peakRss, rssDelta: peakRss - startRss, peakHeap, peakExternal, maxGapMs: gap, maxBusyMs: busy, ticks };
    } finally { clearInterval(timer); }
  } finally { packed?.dispose(); await fs.promises.rm(base, { recursive: true, force: true }); }
}

module.exports = { helperAt, history, id };
if (require.main === module) scale(process.argv[2], Number(process.argv[3]), process.argv[4] === 'random', process.argv[5]).then(result => process.stdout.write(JSON.stringify(result) + '\n'), error => { console.error(error); process.exitCode = 1; });
