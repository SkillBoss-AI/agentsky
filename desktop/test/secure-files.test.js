"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-secure-files-test-"));
const executable = path.join(scratch, "secure-files-test");
const main = path.join(scratch, "main.swift");

test.before(() => {
  fs.writeFileSync(main, "import Foundation\nfunc result(_ value: [String: Any]) {\n  let data = try! JSONSerialization.data(withJSONObject: value)\n  print(String(data: data, encoding: .utf8)!)\n}\nif CommandLine.arguments.contains(\"--stream\") { runSecureFileStream(emitResult: result) } else { runSecureFiles(emitResult: result) }\n");
  const built = spawnSync("swiftc", [path.join(__dirname, "..", "native", "secure-files.swift"), path.join(__dirname, "..", "native", "brand.swift"), main, "-o", executable], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr || built.stdout);
});

test.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

function operation(rootFd, name, args, trashFd = null, blocked = []) {
  const result = spawnSync(executable, [], {
    input: JSON.stringify({ operation: name, arguments: args, blocked }),
    encoding: "utf8",
    stdio: trashFd === null ? ["pipe", "pipe", "pipe", rootFd] : ["pipe", "pipe", "pipe", rootFd, trashFd],
  });
  const message = JSON.parse(result.stdout.trim().split("\n").filter(Boolean).at(-1));
  return { status: result.status, message };
}

test("the Swift file helper reads and changes files through the held root descriptor", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-secure-root-"));
  const trash = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-secure-trash-"));
  const rootFd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  const trashFd = fs.openSync(trash, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try {
    assert.equal(operation(rootFd, "write_file", { path: "reports/today.txt", content: "ready" }).status, 0);
    assert.equal(operation(rootFd, "read_file", { path: "reports/today.txt" }).message.result.content, "ready");
    assert.equal(fs.readFileSync(path.join(root, "reports", "today.txt"), "utf8"), "ready");
    assert.equal(operation(rootFd, "copy_path", { from: "reports", to: "archive" }).status, 0);
    assert.equal(fs.readFileSync(path.join(root, "archive", "today.txt"), "utf8"), "ready");
    assert.equal(operation(rootFd, "trash_path", { path: "archive" }, trashFd).status, 0);
    assert.equal(fs.existsSync(path.join(root, "archive")), false);
    assert.equal(fs.readFileSync(path.join(trash, "archive", "today.txt"), "utf8"), "ready");
    fs.mkdirSync(path.join(root, ".ssh"));
    fs.writeFileSync(path.join(root, ".ssh", "secret-key"), "secret");
    assert.equal(operation(rootFd, "list_dir", { path: ".ssh" }, null, [".ssh"]).status, 2);
    assert.deepEqual(operation(rootFd, "search_files", { query: "secret" }, null, [".ssh"]).message.result.results, []);
    fs.mkdirSync(path.join(root, "Library", "Keychains"), { recursive: true });
    assert.equal(operation(rootFd, "copy_path", { from: "Library", to: "Library copy" }, null, [path.join("Library", "Keychains")]).status, 2);
    fs.rmSync(path.join(root, ".ssh"), { recursive: true });
    fs.mkdirSync(path.join(root, ".SSH"));
    assert.equal(operation(rootFd, "list_dir", { path: ".SSH" }, null, [".ssh"]).status, 2);
  } finally {
    fs.closeSync(rootFd);
    fs.closeSync(trashFd);
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(trash, { recursive: true, force: true });
  }
});

test("special files are refused without blocking the helper", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-secure-root-"));
  const fifo = path.join(root, "named-pipe");
  assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
  const rootFd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try {
    const read = operation(rootFd, "read_file", { path: "named-pipe" });
    assert.equal(read.status, 2);
    assert.equal(read.message.code, "refused");
    const search = operation(rootFd, "search_in_files", { query: "anything" });
    assert.equal(search.status, 0);
    assert.deepEqual(search.message.result.results, []);
  } finally {
    fs.closeSync(rootFd);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("an outward child symlink cannot redirect a write", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-secure-root-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-secure-outside-"));
  fs.symlinkSync(outside, path.join(root, "link"), "dir");
  const rootFd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try {
    const result = operation(rootFd, "write_file", { path: "link/escaped.txt", content: "no" });
    assert.equal(result.status, 2);
    assert.equal(result.message.code, "refused");
    assert.equal(fs.existsSync(path.join(outside, "escaped.txt")), false);
  } finally {
    fs.closeSync(rootFd);
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("replacing the selected pathname cannot retarget its held descriptor", () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-secure-parent-"));
  const selected = path.join(parent, "selected");
  const held = path.join(parent, "held");
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-secure-outside-"));
  fs.mkdirSync(selected);
  const rootFd = fs.openSync(selected, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  fs.renameSync(selected, held);
  fs.symlinkSync(outside, selected, "dir");
  try {
    assert.equal(operation(rootFd, "write_file", { path: "stays.txt", content: "inside" }).status, 0);
    assert.equal(fs.readFileSync(path.join(held, "stays.txt"), "utf8"), "inside");
    assert.equal(fs.existsSync(path.join(outside, "stays.txt")), false);
  } finally {
    fs.closeSync(rootFd);
    fs.rmSync(parent, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("a folder cannot be copied or moved into itself whatever the letter case", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-secure-root-"));
  fs.mkdirSync(path.join(root, "Reports", "sub"), { recursive: true });
  fs.writeFileSync(path.join(root, "Reports", "sub", "a.txt"), "a");
  const rootFd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try {
    for (const [from, to] of [["Reports", "reports/inner"], ["Reports", "REPORTS/sub/deeper"], ["Reports/sub", "reports/SUB/x"]]) {
      const copied = operation(rootFd, "copy_path", { from, to });
      assert.equal(copied.status, 2, `copy ${from} -> ${to}`);
      assert.match(copied.message.message, /inside itself/);
      const moved = operation(rootFd, "move_path", { from, to });
      assert.equal(moved.status, 2, `move ${from} -> ${to}`);
      assert.match(moved.message.message, /inside itself/);
    }
    assert.deepEqual(fs.readdirSync(path.join(root, "Reports")).sort(), ["sub"]);
    assert.equal(operation(rootFd, "copy_path", { from: "Reports", to: "Reports copy" }).status, 0);
    assert.equal(fs.readFileSync(path.join(root, "Reports copy", "sub", "a.txt"), "utf8"), "a");
  } finally {
    fs.closeSync(rootFd);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a failed copy removes its staged tree and never exposes a partial destination", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-secure-root-"));
  fs.mkdirSync(path.join(root, "source"));
  fs.writeFileSync(path.join(root, "source", "a.txt"), "copied first");
  assert.equal(spawnSync("mkfifo", [path.join(root, "source", "z-pipe")]).status, 0);
  const rootFd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try {
    const copied = operation(rootFd, "copy_path", { from: "source", to: "destination" });
    assert.equal(copied.status, 2);
    assert.equal(fs.existsSync(path.join(root, "destination")), false);
    assert.deepEqual(fs.readdirSync(root).filter((name) => name.startsWith(".agentsky-copy-")), []);
  } finally {
    fs.closeSync(rootFd);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("an exact staging file can be cleaned after a helper crash or timeout", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-secure-root-"));
  const token = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  fs.mkdirSync(path.join(root, "reports"));
  const staged = path.join(root, "reports", `.agentsky-write-${token}.tmp`);
  fs.writeFileSync(staged, "partial stage");
  const rootFd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try {
    assert.equal(operation(rootFd, "cleanup_stage", { parent: "reports", purpose: "write", token }).status, 0);
    assert.equal(fs.existsSync(staged), false);
  } finally {
    fs.closeSync(rootFd);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("internal binary creation preserves exact bytes and refuses overwrite, symlinks and invalid input", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-office-root-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-office-outside-"));
  const rootFd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  const bytes = Buffer.from([0x50, 0x4b, 0, 0xff, 0x80, 0x0a]);
  try {
    fs.mkdirSync(path.join(root, "drafts"));
    const args = { path: "drafts/report.docx", base64: bytes.toString("base64") };
    assert.equal(operation(rootFd, "create_binary_file", args).status, 0);
    assert.deepEqual(fs.readFileSync(path.join(root, "drafts/report.docx")), bytes);
    assert.equal(operation(rootFd, "create_binary_file", { ...args, base64: Buffer.from("replacement").toString("base64") }).status, 2);
    assert.deepEqual(fs.readFileSync(path.join(root, "drafts/report.docx")), bytes);
    fs.symlinkSync(outside, path.join(root, "escape"));
    assert.equal(operation(rootFd, "create_binary_file", { path: "escape/secret.docx", base64: args.base64 }).status, 2);
    assert.equal(fs.existsSync(path.join(outside, "secret.docx")), false);
    assert.equal(operation(rootFd, "create_binary_file", { path: "drafts/bad.docx", base64: "not base64!" }).status, 2);
    assert.deepEqual(fs.readdirSync(path.join(root, "drafts")), ["report.docx"]);
    fs.symlinkSync(path.join(outside, "other.docx"), path.join(root, "drafts", "linked.docx"));
    assert.equal(operation(rootFd, "create_binary_file", { path: "drafts/linked.docx", base64: args.base64 }).status, 2);
    assert.equal(fs.existsSync(path.join(outside, "other.docx")), false);
  } finally {
    fs.closeSync(rootFd);
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("framed binary streaming commits only complete streams and removes truncated staged transfers", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-binary-stream-root-"));
  const rootFd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  const stream = (name, chunks, commit = true) => {
    const header = Buffer.from(JSON.stringify({ path: name, blocked: [], staging_token: "437ad5a9-a2b1-4410-9d27-f407d86667b2" }) + "\n");
    const frames = chunks.flatMap((chunk) => { const length = Buffer.alloc(4); length.writeUInt32BE(chunk.length); return [length, chunk]; });
    const input = Buffer.concat([header, ...frames, ...(commit ? [Buffer.alloc(4)] : [])]);
    const result = spawnSync(executable, ["--stream"], { input, stdio: ["pipe", "pipe", "pipe", rootFd], maxBuffer: 1024 * 1024 });
    return { status: result.status, message: JSON.parse(result.stdout.toString().trim()) };
  };
  try {
    const chunks = [Buffer.alloc(1024 * 1024, 0xa5), Buffer.from([0, 0xff, 0x80, 0x0a]), Buffer.alloc(1024 * 1024, 0x5a)];
    assert.equal(stream("download.docx", chunks).status, 0);
    assert.deepEqual(fs.readFileSync(path.join(root, "download.docx")), Buffer.concat(chunks));
    assert.equal(stream("download.docx", [Buffer.from("overwrite")]).status, 2);
    assert.equal(stream("truncated.docx", chunks, false).status, 2);
    assert.deepEqual(fs.readdirSync(root), ["download.docx"]);
    const empty = stream("empty.bin", []);
    assert.equal(empty.status, 0);
    assert.equal(empty.message.result.bytes, 0);
  } finally {
    fs.closeSync(rootFd);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the real streaming caller removes staged bytes on network loss or mid-stream revocation", { skip: process.platform !== "darwin" }, async () => {
  const { Readable } = require("node:stream");
  const { secureFileStream } = require("../src/main/local-tools/secure-files");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-stream-caller-"));
  const rootFd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try {
    await assert.rejects(secureFileStream(rootFd, "broken.bin", root, Readable.from((async function* () {
      yield Buffer.alloc(256 * 1024, 0xa5);
      throw new Error("network lost");
    })())), /network lost/);
    assert.deepEqual(fs.readdirSync(root), []);
    let current = true;
    await assert.rejects(secureFileStream(rootFd, "revoked.bin", root, Readable.from((async function* () {
      yield Buffer.alloc(256 * 1024, 0x5a);
      current = false;
      yield Buffer.from("must not commit");
    })()), { isCurrent: () => current }), { code: "required_action" });
    assert.deepEqual(fs.readdirSync(root), []);
    const receipt = await secureFileStream(rootFd, "saved.bin", root, Readable.from([Buffer.from([0, 255, 128])]));
    assert.equal(receipt.committed, true);
    assert.deepEqual(fs.readFileSync(path.join(root, "saved.bin")), Buffer.from([0, 255, 128]));
    await assert.rejects(secureFileStream(rootFd, "saved.bin", root, Readable.from([Buffer.from("replacement")])), /already exists/);
    assert.deepEqual(fs.readFileSync(path.join(root, "saved.bin")), Buffer.from([0, 255, 128]));
  } finally {
    fs.closeSync(rootFd);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("internal binary reads preserve empty and non-UTF8 bytes and refuse oversized or symlinked files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-read-binary-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-read-binary-outside-"));
  const rootFd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try {
    const bytes = Buffer.from([0, 0xff, 0x80, 0x50, 0x4b]);
    fs.writeFileSync(path.join(root, "file.bin"), bytes);
    fs.writeFileSync(path.join(root, "empty.bin"), Buffer.alloc(0));
    const loaded = operation(rootFd, "read_binary_file", { path: "file.bin", max_bytes: 32 * 1024 * 1024 });
    assert.equal(loaded.status, 0);
    assert.deepEqual(Buffer.from(loaded.message.result.base64, "base64"), bytes);
    assert.equal(loaded.message.result.truncated, false);
    assert.equal(operation(rootFd, "read_binary_file", { path: "empty.bin" }).message.result.bytes, 0);
    assert.equal(operation(rootFd, "read_binary_file", { path: "file.bin", max_bytes: 2 }).message.code, "too_large");
    const large = fs.openSync(path.join(root, "large.bin"), "w");
    fs.ftruncateSync(large, 33 * 1024 * 1024); fs.closeSync(large);
    assert.equal(operation(rootFd, "read_binary_file", { path: "large.bin" }).message.code, "too_large");
    fs.writeFileSync(path.join(outside, "secret.bin"), bytes);
    fs.symlinkSync(outside, path.join(root, "escape"));
    assert.equal(operation(rootFd, "read_binary_file", { path: "escape/secret.bin" }).status, 2);
    fs.symlinkSync(path.join(outside, "secret.bin"), path.join(root, "link.bin"));
    assert.equal(operation(rootFd, "read_binary_file", { path: "link.bin" }).status, 2);
  } finally {
    fs.closeSync(rootFd);
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("fd snapshots preserve large bytes, executable mode, mtime and literal links after the source pathname is replaced", () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-snapshot-"));
  const source = path.join(parent, "source"); const retired = path.join(parent, "retired"); const outside = path.join(parent, "outside"); const destination = path.join(parent, "snapshot");
  for (const directory of [source, outside, destination]) fs.mkdirSync(directory);
  fs.mkdirSync(path.join(source, "src"));
  fs.writeFileSync(path.join(source, "src", "run.sh"), "#!/bin/sh\necho original\n", { mode: 0o750 });
  fs.utimesSync(path.join(source, "src", "run.sh"), 1600000000, 1600000000);
  fs.symlinkSync("../../outside/secret.txt", path.join(source, "src", "link"));
  fs.writeFileSync(path.join(outside, "secret.txt"), "must not be read");
  const large = fs.openSync(path.join(source, "src", "large.bin"), "w"); fs.ftruncateSync(large, 33 * 1024 * 1024); fs.writeSync(large, Buffer.from([0xa5]), 0, 1, 33 * 1024 * 1024 - 1); fs.closeSync(large);
  const rootFd = fs.openSync(source, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  const targetFd = fs.openSync(destination, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try {
    fs.renameSync(source, retired); fs.symlinkSync(outside, source);
    const result = operation(rootFd, "snapshot_paths", { paths: ["src"], max_files: 20 }, targetFd);
    assert.equal(result.status, 0, result.message.message);
    assert.equal(result.message.result.files, 3);
    assert.match(fs.readFileSync(path.join(destination, "src", "run.sh"), "utf8"), /original/);
    assert.equal(fs.statSync(path.join(destination, "src", "run.sh")).mode & 0o777, 0o750);
    assert.equal(fs.statSync(path.join(destination, "src", "run.sh")).mtimeMs, 1600000000000);
    assert.equal(fs.readlinkSync(path.join(destination, "src", "link")), "../../outside/secret.txt");
    const saved = fs.openSync(path.join(destination, "src", "large.bin"), "r"); const last = Buffer.alloc(1); fs.readSync(saved, last, 0, 1, 33 * 1024 * 1024 - 1); fs.closeSync(saved);
    assert.equal(last[0], 0xa5);
    assert.equal(fs.statSync(path.join(destination, "src", "large.bin")).size, 33 * 1024 * 1024);
  } finally { fs.closeSync(rootFd); fs.closeSync(targetFd); fs.rmSync(parent, { recursive: true, force: true }); }
});

test("fd snapshots refuse traversal, outward ancestors, protected descendants and excessive recursive entries", () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-snapshot-refuse-"));
  const source = path.join(parent, "source"); const outside = path.join(parent, "outside");
  fs.mkdirSync(source); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, "secret"), "secret");
  fs.mkdirSync(path.join(source, "blocked")); fs.writeFileSync(path.join(source, "blocked", "secret"), "blocked");
  fs.mkdirSync(path.join(source, "many")); fs.writeFileSync(path.join(source, "many", "a"), "a"); fs.writeFileSync(path.join(source, "many", "b"), "b");
  fs.symlinkSync(outside, path.join(source, "escape"));
  const rootFd = fs.openSync(source, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try {
    for (const [selected, maxFiles, blocked] of [["../outside/secret", 20, []], ["escape/secret", 20, []], ["blocked", 20, ["blocked"]], ["many", 1, []]]) {
      const destination = fs.mkdtempSync(path.join(parent, "snapshot-")); const targetFd = fs.openSync(destination, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
      try { assert.equal(operation(rootFd, "snapshot_paths", { paths: [selected], max_files: maxFiles }, targetFd, blocked).status, 2, selected); }
      finally { fs.closeSync(targetFd); }
    }
  } finally { fs.closeSync(rootFd); fs.rmSync(parent, { recursive: true, force: true }); }
});

test('streaming helper startup failure rejects without an unhandled source-stream error', () => {
  const modulePath = path.join(__dirname, '../src/main/local-tools/secure-files.js');
  const script = `
    const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
    const { Readable } = require('node:stream'); const Module = require('node:module');
    const original = Module._load;
    Module._load = function (name) { if (name === '../helper-path') return { helperAvailable: () => true, helperPath: () => '/intentionally-missing-native-file-helper' }; return original.apply(this, arguments); };
    const { secureFileStream } = require(${JSON.stringify(modulePath)}); Module._load = original;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stream-missing-helper-')); const fd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
    (async () => {
      let rejected;
      try { await secureFileStream(fd, 'must-not-exist.bin', root, Readable.from([Buffer.from('synthetic')])) } catch (error) { rejected = error.code; }
      setImmediate(() => { const entries = fs.readdirSync(root); fs.closeSync(fd); fs.rmSync(root, { recursive: true, force: true }); console.log(JSON.stringify({ rejected, entries })); });
    })();
  `;
  const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { rejected: 'ENOENT', entries: [] });
});


test("bounded regular-file snapshots reject excess bytes and links without changing archive defaults", () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "snapshot-upload-limits-"));
  const root = path.join(parent, "source"); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, "file"), "synthetic"); fs.symlinkSync("file", path.join(root, "link"));
  fs.mkdirSync(path.join(root, "directory"));
  const fd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try {
    for (const [selected, cap, expected] of [["file", 9, 0], ["file", 8, 2], ["link", 9, 2], ["directory", 9, 2]]) {
      const target = fs.mkdtempSync(path.join(parent, "target-")); const output = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
      try {
        assert.equal(operation(fd, "snapshot_paths", { paths: [selected], max_files: 1, max_bytes: cap, regular_files_only: true }, output).status, expected);
        if (expected === 0) assert.equal(fs.readFileSync(path.join(target, selected), "utf8"), "synthetic");
      } finally { fs.closeSync(output); }
    }
  } finally { fs.closeSync(fd); fs.rmSync(parent, { recursive: true, force: true }); }
});

test("binary saves and streamed downloads carry the quarantine record Gatekeeper checks", { skip: process.platform !== "darwin" }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentsky-quarantine-root-"));
  const rootFd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  const record = (name) => spawnSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", path.join(root, name)], { encoding: "utf8" }).stdout.trim();
  try {
    assert.equal(operation(rootFd, "create_binary_file", { path: "draft.docx", base64: Buffer.from("PK").toString("base64") }).status, 0);
    assert.equal(operation(rootFd, "replace_binary_file", { path: "draft.docx", base64: Buffer.from("PK2").toString("base64") }).status, 0);
    const header = Buffer.from(JSON.stringify({ path: "download.zip", blocked: [], staging_token: "437ad5a9-a2b1-4410-9d27-f407d86667b2" }) + "\n");
    const length = Buffer.alloc(4); length.writeUInt32BE(2);
    assert.equal(spawnSync(executable, ["--stream"], { input: Buffer.concat([header, length, Buffer.from("PK"), Buffer.alloc(4)]), stdio: ["pipe", "pipe", "pipe", rootFd] }).status, 0);
    for (const name of ["draft.docx", "download.zip"]) assert.match(record(name), /^0081;[0-9a-f]{8};AgentSky;$/, name);
    assert.equal(operation(rootFd, "write_file", { path: "notes.txt", content: "text" }).status, 0);
    assert.equal(record("notes.txt"), "");
  } finally {
    fs.closeSync(rootFd);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('native prefix snapshots copy only exact bytes, preserve the source and reject invalid limits', () => {
  const parent = fs.mkdtempSync(path.join(scratch, 'prefix-'));
  const root = path.join(parent, 'source'); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'file'), 'HEAD\nEXCLUDED TAIL\n');
  const fd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try {
    for (const limit of [5, 0, -1, 1.5, true, 99, '5']) {
      const target = fs.mkdtempSync(path.join(parent, 'target-'));
      const output = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
      try {
        const result = spawnSync(executable, ['--snapshot-prefix-v1'], {
          input: JSON.stringify({ operation: 'snapshot_paths', arguments: { paths: ['file'], byte_limits: { file: limit }, max_bytes: 5, regular_files_only: true }, blocked: [] }),
          encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe', fd, output],
        });
        const messages = result.stdout.trim().split('\n').map(line => JSON.parse(line));
        assert.deepEqual(messages[0], { type: 'files-capabilities', snapshot_prefix: 1 });
        assert.equal(result.status, limit === 5 ? 0 : 2);
        if (limit === 5) assert.equal(fs.readFileSync(path.join(target, 'file'), 'utf8'), 'HEAD\n');
        else assert.equal(fs.existsSync(path.join(target, 'file')), false);
        assert.equal(fs.readFileSync(path.join(root, 'file'), 'utf8'), 'HEAD\nEXCLUDED TAIL\n');
      } finally { fs.closeSync(output); }
    }
  } finally { fs.closeSync(fd); }
});

function snapshotCaller(helper) {
  const Module = require('node:module');
  const location = require.resolve('../src/main/local-tools/secure-files');
  const saved = require.cache[location], load = Module._load;
  delete require.cache[location];
  Module._load = function (name) {
    if (name === '../helper-path') return { helperAvailable: () => true, helperPath: () => helper };
    return load.apply(this, arguments);
  };
  try { return require(location); }
  finally { Module._load = load; delete require.cache[location]; if (saved) require.cache[location] = saved; }
}

test('prefix caller withholds all paths until the same helper acknowledges support', { skip: process.platform !== 'darwin' }, async () => {
  const root = fs.mkdtempSync(path.join(scratch, 'handshake-'));
  fs.writeFileSync(path.join(root, 'history'), 'allowed\nEXCLUDED\n');
  const fd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
  try {
    for (const mode of ['old', 'malformed', 'wrong-version', 'oversized', 'eof']) {
      const received = path.join(root, `${mode}-received`), helper = path.join(root, `${mode}-helper`);
      fs.writeFileSync(helper, `#!${process.execPath}\nconst fs=require('node:fs');process.stdin.on('data',b=>fs.appendFileSync(${JSON.stringify(received)},b));${mode === 'old' ? '' : mode === 'eof' ? 'process.exit(0);' : `process.stdout.write(${JSON.stringify(mode === 'malformed' ? 'no\n' : mode === 'oversized' ? ' '.repeat(4097) + '{"type":"files-capabilities","snapshot_prefix":1}\n' : '{"type":"files-capabilities","snapshot_prefix":2}\n')});`}\n`, { mode: 0o700 });
      const target = fs.mkdtempSync(path.join(root, 'out-'));
      await assert.rejects(snapshotCaller(helper).secureFileSnapshot(fd, root, ['history'], target, { regularFilesOnly: true, byteLimits: { history: 8 } }), { code: 'required_action' });
      assert.equal(fs.existsSync(received), false, `${mode} received a path before capability acknowledgement`);
      assert.deepEqual(fs.readdirSync(target), []);
    }
    const target = fs.mkdtempSync(path.join(root, 'valid-'));
    assert.deepEqual(await snapshotCaller(executable).secureFileSnapshot(fd, root, ['history'], target, { regularFilesOnly: true, byteLimits: { history: 8 } }), { files: 1, bytes: 8 });
    assert.equal(fs.readFileSync(path.join(target, 'history'), 'utf8'), 'allowed\n');
  } finally { fs.closeSync(fd); }
});

test('native collector snapshots only selected lineage prefixes while generic folder protection stays closed', { skip: process.platform !== 'darwin' }, async () => {
  const home = fs.mkdtempSync(path.join(scratch, 'native-home-'));
  const root = path.join(home, '.codex'); fs.mkdirSync(path.join(root, 'sessions'), { recursive: true });
  const ancestor = '11111111-1111-1111-1111-111111111111', selected = '22222222-2222-2222-2222-222222222222';
  const parentFile = `sessions/rollout-${ancestor}.jsonl`, file = `sessions/rollout-${selected}.jsonl`;
  const header = (id, extra = {}) => JSON.stringify({ type: 'session_meta', payload: { id, ...extra } }) + '\n';
  const prefix = header(ancestor);
  fs.writeFileSync(path.join(root, parentFile), prefix + JSON.stringify({ type: 'event_msg', payload: { text: 'excluded tail' } }) + '\n');
  fs.writeFileSync(path.join(root, file), header(selected, { history_mode: 'paginated', history_base: { thread_id: ancestor, end_byte_offset: Buffer.byteLength(prefix), end_ordinal_exclusive: 1 } }));
  fs.writeFileSync(path.join(root, 'auth.json'), 'SYNTHETIC CREDENTIAL');
  fs.writeFileSync(path.join(root, 'config.toml'), 'SYNTHETIC CONFIG');
  const { secureFileSnapshot, secureNativeCheckpointSnapshot } = snapshotCaller(executable);
  const target = fs.mkdtempSync(path.join(home, 'native-'));
  const result = await secureNativeCheckpointSnapshot('codex', selected, { env: { CODEX_HOME: root }, rolloutPath: file }, target);
  assert.deepEqual(result.files, [file, parentFile]);
  assert.equal(fs.readFileSync(path.join(target, parentFile), 'utf8'), prefix);
  assert.deepEqual(fs.readdirSync(target), ['sessions']);
  assert.equal(fs.readFileSync(path.join(root, 'auth.json'), 'utf8'), 'SYNTHETIC CREDENTIAL');
  const fd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY), originalHome = os.homedir;
  try {
    os.homedir = () => home;
    for (const name of ['auth.json', 'config.toml', file]) {
      await assert.rejects(secureFileSnapshot(fd, root, [name], fs.mkdtempSync(path.join(home, 'denied-'))), /not an authorized open folder/);
    }
    const claude = path.join(home, '.claude'); fs.mkdirSync(claude);
    const claudeFd = fs.openSync(claude, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY);
    try {
      for (const name of ['.credentials.json', '.claude.json']) await assert.rejects(secureFileSnapshot(claudeFd, claude, [name], fs.mkdtempSync(path.join(home, 'denied-'))), /not an authorized open folder/);
    } finally { fs.closeSync(claudeFd); }
  } finally { os.homedir = originalHome; fs.closeSync(fd); }
  fs.unlinkSync(path.join(root, file)); fs.symlinkSync(path.join(root, parentFile), path.join(root, file));
  await assert.rejects(secureNativeCheckpointSnapshot('codex', selected, { env: { CODEX_HOME: root }, rolloutPath: file }, fs.mkdtempSync(path.join(home, 'linked-'))));
});

test('generic Linux snapshots treat prototype-named files as ordinary paths, with optional own prefix limits', async () => {
  const { createRequire } = require('node:module');
  const vm = require('node:vm');
  const location = require.resolve('../src/main/local-tools/secure-files');
  const localRequire = createRequire(location), descriptors = new Map();
  const translate = value => process.platform !== 'linux' && typeof value === 'string'
    ? value.replace(/^\/proc\/self\/fd\/(\d+)(.*)$/, (_, fd, suffix) => descriptors.get(Number(fd)) + suffix) : value;
  const mapped = { ...fs };
  for (const name of ['readdirSync', 'lstatSync', 'mkdirSync', 'readlinkSync']) mapped[name] = (file, ...args) => fs[name](translate(file), ...args);
  mapped.openSync = (file, ...args) => { const resolved = translate(file), fd = fs.openSync(resolved, ...args); descriptors.set(fd, resolved); return fd; };
  mapped.closeSync = fd => { fs.closeSync(fd); descriptors.delete(fd); };
  const loaded = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports,process){${fs.readFileSync(location, 'utf8')}\n})`, { filename: location })(
    name => name === 'node:fs' ? mapped : localRequire(name), loaded, loaded.exports, { ...process, platform: 'linux' });
  const root = fs.mkdtempSync(path.join(scratch, 'linux-names-')), source = path.join(root, 'source');
  fs.mkdirSync(source);
  const names = ['ordinary', 'constructor', 'toString', '__proto__'], body = Buffer.from('synthetic full file\n');
  for (const name of names) fs.writeFileSync(path.join(source, name), body);
  const fd = mapped.openSync(source, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try {
    for (const options of [{}, { byteLimits: Object.create({ constructor: 5, toString: 5 }) }, { regularFilesOnly: true, byteLimits: { ordinary: 5 } }, { regularFilesOnly: true, byteLimits: Object.fromEntries(names.map(name => [name, 5])) }]) {
      const target = fs.mkdtempSync(path.join(root, 'out-'));
      const result = await loaded.exports.secureFileSnapshot(fd, source, names, target, options);
      let expectedBytes = 0;
      for (const name of names) {
        const limit = Object.hasOwn(options.byteLimits ?? {}, name) ? options.byteLimits[name] : body.length;
        assert.deepEqual(fs.readFileSync(path.join(target, name)), body.subarray(0, limit));
        assert.deepEqual(fs.readFileSync(path.join(source, name)), body);
        expectedBytes += limit;
      }
      assert.deepEqual(result, { files: names.length, bytes: expectedBytes });
    }
  } finally { mapped.closeSync(fd); fs.rmSync(root, { recursive: true, force: true }); }
  assert.equal(descriptors.size, 0);
});
