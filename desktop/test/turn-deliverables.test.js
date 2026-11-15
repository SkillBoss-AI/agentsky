"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TurnDeliverables, turnDeliverables, pageWithImages, requestIdFor } = require("../src/main/turn-deliverables");

function scene() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "deliverables-home-"));
  const folder = path.join(home, "project");
  fs.mkdirSync(path.join(home, "Desktop"), { recursive: true });
  fs.mkdirSync(path.join(folder, "node_modules", "pkg"), { recursive: true });
  const write = (relative, bytes = "x") => {
    const file = path.join(home, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
    return file;
  };
  return { home, folder, write };
}

const asked = "2026-11-10T04:01:57.731Z";
const before = Date.parse(asked) - 60_000;

function history(home) {
  return [
    { event: { type: "user.message", content: [{ type: "text", text: "make a video" }] }, at: asked },
    { event: { type: "agent.tool_use", part: { tool_name: "Write", args: { file_path: "/tmp/vid/make_video.py", content: "print(1)" } } }, at: asked },
    { event: { type: "agent.tool_use", part: { tool_name: "Bash", args: { command: "python make_video.py ~/Desktop/timeline.mp4 && ffmpeg -i ~/Desktop/timeline.mp4 -frames:v 1 /tmp/vid/preview.png" } } }, at: asked },
    { event: { type: "agent.tool_use", part: { tool_name: "Write", args: { file_path: `${home}/project/notes.md`, content: "# notes" } } }, at: asked },
    { event: { type: "agent.tool_use", part: { tool_name: "Bash", args: { command: "cp logo.png node_modules/pkg/logo.png && touch .env.png" } } }, at: asked },
    { event: { type: "agent.message", text: "I saved it to your Desktop as `timeline.mp4`, checked `preview.png`, and left `notes.md`, `logo.png` and `old.png`." }, at: asked },
  ];
}

test("a turn delivers the result files it made and told the person about, not its scratch, sources or old files", () => {
  const { home, folder, write } = scene();
  const video = write("Desktop/timeline.mp4", "mp4-bytes");
  write("project/notes.md");
  write("project/node_modules/pkg/logo.png");
  for (const old of [write("project/logo.png"), write("project/old.png")]) fs.utimesSync(old, before / 1000, before / 1000);
  const records = [...history(home), { event: { type: "agent.tool_use", part: { args: { command: "ls old.png" } } }, at: asked }];
  const found = turnDeliverables(records, { folder, home });
  assert.deepEqual(found.map((file) => [file.path, file.name, file.mediaType]), [[video, "timeline.mp4", "video/mp4"]]);
  assert.equal(found[0].size, "mp4-bytes".length);
});

test("only the last turn counts, and a turn with no reply delivers nothing yet", () => {
  const { home, folder, write } = scene();
  write("Desktop/timeline.mp4");
  const records = history(home);
  assert.deepEqual(turnDeliverables([...records, { event: { type: "user.message", content: [] }, at: new Date().toISOString() }], { folder, home }), []);
  assert.deepEqual(turnDeliverables(records.slice(0, 3), { folder, home }), []);
  assert.deepEqual(turnDeliverables([], { folder, home }), []);
});

test("a file over the upload limit is left on this Mac", () => {
  const { home, folder } = scene();
  const large = { isFile: () => true, size: 15 * 1024 * 1024 + 1, mtimeMs: Date.now() };
  assert.deepEqual(turnDeliverables(history(home), { folder, home, stat: () => large }), []);
});

function deliverables({ home, chat, thread, macOnly = false, upload }) {
  const saved = [];
  const flow = new TurnDeliverables({
    chats: () => [chat],
    history: () => history(home),
    sharedThread: () => thread,
    upload,
    macOnly: () => macOnly,
    onSaved: (event) => saved.push(event),
    home,
    log: () => {},
  });
  return { flow, saved };
}

test("a synced chat's delivered file is saved to its synced copy once, under a request id for that version", async () => {
  const { home, folder, write } = scene();
  const video = write("Desktop/timeline.mp4", "mp4-bytes");
  const chat = { chatId: "chat-1", cliSessionId: "native-1", folder };
  const sent = [];
  const { flow, saved } = deliverables({ home, chat, thread: { sessionId: "ses_1", playgroundId: "pg_1" }, upload: async (file, options) => { sent.push({ file, options }); return { id: "file-1", name: file.name, currentVersion: 1, sessionId: file.sessionId }; } });
  assert.deepEqual(await flow.turnSynced({ sessionId: "ses_1", nativeId: "native-1" }), [{ id: "file-1", name: "timeline.mp4", currentVersion: 1, sessionId: "ses_1" }]);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].file.name, sent[0].file.mediaType, sent[0].file.sessionId, sent[0].file.bytes.toString()], ["timeline.mp4", "video/mp4", "ses_1", "mp4-bytes"]);
  const { size, mtimeMs } = fs.statSync(video);
  assert.equal(sent[0].options.requestId, requestIdFor("chat-1", video, size, Math.floor(mtimeMs)));
  assert.match(sent[0].options.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(saved, [{ chatId: "chat-1", artifacts: [{ id: "file-1", name: "timeline.mp4", currentVersion: 1, sessionId: "ses_1" }] }]);
  assert.deepEqual(await flow.turnSynced({ sessionId: "ses_1", nativeId: "native-1" }), []);
  assert.equal(sent.length, 1);
});

test("nothing leaves a Mac in Only on this Mac mode, a chat that does not sync, or another conversation's turn", async () => {
  const { home, folder, write } = scene();
  write("Desktop/timeline.mp4");
  const chat = { chatId: "chat-1", cliSessionId: "native-1", folder };
  const upload = async () => { throw new Error("must not upload"); };
  const turn = { sessionId: "ses_1", nativeId: "native-1" };
  assert.deepEqual(await deliverables({ home, chat, thread: { sessionId: "ses_1" }, macOnly: true, upload }).flow.turnSynced(turn), []);
  assert.deepEqual(await deliverables({ home, chat, thread: null, upload }).flow.turnSynced(turn), []);
  assert.deepEqual(await deliverables({ home, chat, thread: { sessionId: "ses_other" }, upload }).flow.turnSynced(turn), []);
  assert.deepEqual(await deliverables({ home, chat, thread: { sessionId: "ses_1" }, upload }).flow.turnSynced({ sessionId: "ses_1", nativeId: "terminal-run" }), []);
});

test("a failed save is tried again on the next synced turn", async () => {
  const { home, folder, write } = scene();
  write("Desktop/timeline.mp4");
  const chat = { chatId: "chat-1", cliSessionId: "native-1", folder };
  let attempts = 0;
  const { flow, saved } = deliverables({ home, chat, thread: { sessionId: "ses_1" }, upload: async (file) => { attempts += 1; if (attempts === 1) throw new Error("offline"); return { id: "file-1", name: file.name, currentVersion: 1, sessionId: file.sessionId }; } });
  assert.deepEqual(await flow.turnSynced({ sessionId: "ses_1", nativeId: "native-1" }), []);
  assert.deepEqual(saved, []);
  assert.equal((await flow.turnSynced({ sessionId: "ses_1", nativeId: "native-1" })).length, 1);
  assert.equal(attempts, 2);
});

test("a platform that ignores the conversation stops further saves instead of filling the Library", async () => {
  const { home, folder, write } = scene();
  write("Desktop/timeline.mp4");
  const chat = { chatId: "chat-1", cliSessionId: "native-1", folder };
  let uploads = 0;
  const { flow, saved } = deliverables({ home, chat, thread: { sessionId: "ses_1" }, upload: async (file) => { uploads += 1; return { id: "file-1", name: file.name, currentVersion: 1 }; } });
  assert.deepEqual(await flow.turnSynced({ sessionId: "ses_1", nativeId: "native-1" }), []);
  write("Desktop/timeline.mp4", "newer");
  assert.deepEqual(await flow.turnSynced({ sessionId: "ses_1", nativeId: "native-1" }), []);
  assert.equal(uploads, 1);
  assert.deepEqual(saved, []);
});

test("an HTML report is a result, saved with the local images it shows written in", async () => {
  const { home, folder, write } = scene();
  const chart = write("project/reports/chart.png", "png-bytes");
  write("project/reports/report.html", '<html><body><img src="chart.png"><img src="https://example.com/a.png"><a href="./chart.png?x=1">c</a><img src="missing.png"></body></html>');
  const records = [
    { event: { type: "user.message", content: [{ type: "text", text: "make a report" }] }, at: asked },
    { event: { type: "agent.tool_use", part: { tool_name: "Bash", args: { command: "python plot.py reports/chart.png && python report.py reports/report.html" } } }, at: asked },
    { event: { type: "agent.message", text: "Done: `reports/report.html` with `chart.png`." }, at: asked },
  ];
  const found = turnDeliverables(records, { folder, home });
  assert.deepEqual(found.map((file) => [file.name, file.mediaType]), [["chart.png", "image/png"], ["report.html", "text/html"]]);
  const chat = { chatId: "chat-1", cliSessionId: "native-1", folder };
  const sent = [];
  const flow = new TurnDeliverables({ chats: () => [chat], history: () => records, sharedThread: () => ({ sessionId: "ses_1" }), upload: async (file) => { sent.push(file); return { id: file.name, sessionId: file.sessionId }; }, home, log: () => {} });
  await flow.turnSynced({ sessionId: "ses_1", nativeId: "native-1" });
  const page = sent.find((file) => file.name === "report.html").bytes.toString();
  const uri = `data:image/png;base64,${fs.readFileSync(chart).toString("base64")}`;
  assert.equal(page, `<html><body><img src="${uri}"><img src="https://example.com/a.png"><a href="${uri}">c</a><img src="missing.png"></body></html>`);
});

test("a page whose images would take it over the upload limit is saved as it is", async () => {
  const bytes = Buffer.from('<img src="big.png">');
  const page = await pageWithImages(bytes, "/Users/me/report.html", { home: "/Users/me", readFile: async () => Buffer.alloc(12 * 1024 * 1024) });
  assert.equal(page, bytes);
});

test("an HTML page inside a web project is source, not a report", () => {
  const { home, folder, write } = scene();
  write("project/package.json", "{}");
  write("project/public/index.html", "<html><body>app</body></html>");
  const records = [
    { event: { type: "user.message", content: [{ type: "text", text: "fix the title" }] }, at: asked },
    { event: { type: "agent.tool_use", part: { tool_name: "Edit", args: { file_path: `${folder}/public/index.html` } } }, at: asked },
    { event: { type: "agent.message", text: "Updated `public/index.html`." }, at: asked },
  ];
  assert.deepEqual(turnDeliverables(records, { folder, home }), []);
});
