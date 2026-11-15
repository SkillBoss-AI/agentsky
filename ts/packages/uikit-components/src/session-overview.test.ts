import { describe, expect, it } from "vitest";
import fixture from "./session-overview-fixture.json";
import { OVERVIEW_ROW_CAP, OVERVIEW_SECTIONS, artifactsSection, elapsedText, outputDisplayKind, overviewPanelView, overviewPeople, overviewSpend, overviewView, readOrder, usdText, withArtifactsSection, type SessionOverview } from "./session-overview";

const overview = fixture as unknown as SessionOverview;
const NOW = Date.parse("2026-11-09T10:00:00.000Z");

describe("the Session overview", () => {
  it("has five sections, in Claude Code's order: needs you, environment, outputs, changes, runs", () => {
    expect([...OVERVIEW_SECTIONS]).toEqual(["needs_you", "environments", "outputs", "changes", "runs"]);
    expect(overviewView(overview, { now: NOW }).map((section) => section.title)).toEqual(["Needs you", "Environment", "Outputs", "Changes", "Runs"]);
  });

  it("draws no goal, progress, members or spend section, even from an answer that still sends them", () => {
    const old = { sections: [{ id: "goal", rows: [{ id: "goal", goal: "x", status_line: null, state: "done" }] }, { id: "progress", rows: [{ id: "p", kind: "message", text: "y", actor: null }] }, ...overview.sections] } as unknown as SessionOverview;
    expect(overviewView(old, { now: NOW }).map((section) => section.id)).toEqual([...OVERVIEW_SECTIONS]);
  });

  it("says the spend in one quiet line that opens the receipts, and shows people only when there is more than one", () => {
    expect(overviewSpend(overview)).toEqual({ label: "This session: $2.05", open: { to: "receipts" } });
    expect(overviewSpend({ sections: [] })).toBeNull();
    expect(overviewPeople(overview).map((person) => person.name)).toEqual(["Ada", "Fu Yu"]);
    const alone = overview.sections.map((section) => (section.id === "members_plugins" ? { ...section, rows: section.rows.filter((row) => row.id !== "person:fu") } : section)) as SessionOverview["sections"];
    expect(overviewPeople({ sections: alone })).toEqual([]);
  });

  it("draws the sections in the one fixed order, whatever order they arrive in", () => {
    const shuffled = { sections: [...overview.sections].reverse() };
    expect(overviewView(shuffled, { now: NOW }).map((section) => section.id)).toEqual([...OVERVIEW_SECTIONS]);
  });

  it("leaves out a section with nothing in it", () => {
    const sections = overview.sections.map((section) => (section.id === "outputs" || section.id === "changes" ? { ...section, rows: [] } : section)) as SessionOverview["sections"];
    expect(overviewView({ sections }, { now: NOW }).map((section) => section.id)).toEqual(OVERVIEW_SECTIONS.filter((id) => id !== "outputs" && id !== "changes"));
    expect(overviewView(null)).toEqual([]);
  });

  it("shows at most five rows a section and counts the rest behind more", () => {
    const view = overviewView(overview, { now: NOW });
    for (const section of view) expect(section.rows.length).toBeLessThanOrEqual(OVERVIEW_ROW_CAP[section.id]);
    expect(Math.max(...Object.values(OVERVIEW_ROW_CAP))).toBe(5);
    const outputs = view.find((section) => section.id === "outputs")!;
    expect([outputs.rows.length, outputs.more]).toEqual([5, 2]);
    const all = overviewView(overview, { now: NOW, expanded: ["outputs"] }).find((section) => section.id === "outputs")!;
    expect([all.rows.length, all.more]).toEqual([7, 0]);
  });

  it("folds finished runs into one count and keeps a section that holds only finished runs", () => {
    const runs = overviewView(overview, { now: NOW }).find((section) => section.id === "runs")!;
    expect(runs.collapsed).toBe("4 finished");
    expect([runs.rows.length, runs.more]).toEqual([5, 2]);
    const onlyFinished = overviewView({ sections: [{ id: "runs", rows: [], finished: 2 }] });
    expect(onlyFinished).toEqual([expect.objectContaining({ id: "runs", rows: [], collapsed: "2 finished" })]);
  });

  it("lists the finished runs themselves when the answer carries them: N more opens exactly those N", () => {
    const run = (id: string, state: "done" | "failed" | "stopped") => ({ id, session_id: "sess_1", agent: null, engine: "codex", model: "gpt-5", model_source: "wallet", model_source_name: null, machine: null, environments: [], state, started_at: "2026-11-09T09:00:00.000Z" });
    const live = { id: "run_live", session_id: "sess_1", agent: null, engine: "codex", model: "gpt-5", model_source: "wallet", model_source_name: null, machine: null, environments: [], state: "running", started_at: "2026-11-09T09:59:00.000Z" };
    const sections = [{ id: "runs", rows: [live], finished: 3, finished_rows: [run("a", "done"), run("b", "failed"), run("c", "stopped")] }] as unknown as SessionOverview["sections"];
    const closed = overviewView({ sections }, { now: NOW })[0];
    expect([closed.rows.length, closed.more, closed.collapsed, closed.open]).toEqual([1, 3, null, null]);
    const opened = overviewView({ sections }, { now: NOW, expanded: ["runs"] })[0];
    expect(opened.rows.map((row) => row.id)).toEqual(["run_live", "a", "b", "c"]);
    expect(opened.rows.slice(1).map((row) => row.detail?.split(" · ").pop())).toEqual(["Done", "Failed", "Stopped"]);
    expect(opened.rows.slice(1).every((row) => row.mark === null)).toBe(true);
    const cut = [{ ...sections[0], finished: 9 }] as unknown as SessionOverview["sections"];
    expect(overviewView({ sections: cut }, { now: NOW, expanded: ["runs"] })[0].collapsed).toBe("Older runs are in the story");
  });

  it("gives every row at most one mark, and the mark its section names", () => {
    const view = overviewView(overview, { now: NOW, engine: (id) => ({ claude_code: "Claude Code", codex: "Codex" })[id] ?? id });
    const marks = Object.fromEntries(view.map((section) => [section.id, section.rows.map((row) => row.mark?.kind ?? null)]));
    expect(new Set(marks.needs_you)).toEqual(new Set(["go"]));
    expect(new Set(marks.runs)).toEqual(new Set(["stop"]));
    expect(marks.environments).toEqual(["open", "open", "take_over"]);
    expect(new Set(marks.outputs)).toEqual(new Set(["type"]));
    expect(marks.changes).toEqual(["checks"]);
  });

  it("words a run by its agent, engine, whose model and how long it has run; only a running row carries a duration", () => {
    const runs = overviewView(overview, { now: NOW, engine: (id) => ({ claude_code: "Claude Code", codex: "Codex" })[id] ?? id }).find((section) => section.id === "runs")!;
    expect(runs.rows[0]).toMatchObject({ title: "Frontend builder", detail: "Claude Code · claude-sonnet-4-6 on your Claude plan · 2m 10s", stop: { run_id: "run_a", session_id: "sess_root" } });
    expect(runs.rows[1]).toMatchObject({ title: "Codex", detail: "gpt-5.2-codex · Ada's MacBook · 45s" });
    expect(runs.rows[2].detail).toBe("hermes · gpt-5.2 · Queued");
    const other = overviewView(overview, { now: NOW }).filter((section) => section.id !== "runs").flatMap((section) => section.rows);
    for (const row of other) expect(`${row.title} ${row.detail ?? ""}`).not.toMatch(/\b\d+[smh]\b|ago\b/);
  });

  it("opens the detail each section names", () => {
    const view = overviewView(overview, { now: NOW });
    const first = (id: string) => view.find((section) => section.id === id)!.rows[0].open;
    expect(first("needs_you")).toEqual({ to: "conversation", session_id: "sess_root", message_id: "m-6#0" });
    expect(view.find((section) => section.id === "needs_you")!.rows[3].open).toEqual({ to: "settings", tab: "billing" });
    expect(first("runs")).toEqual({ to: "background_tasks" });
    expect(view.find((section) => section.id === "environments")!.rows[2].open).toEqual({ to: "browser", session_id: "sess_root" });
    expect(view.find((section) => section.id === "outputs")!.rows[1].open).toEqual({ to: "files", path: "reports/login-audit.xlsx", artifact_id: null, version: null });
    expect(first("changes")).toEqual({ to: "code", url: "https://github.com/acme/web/pull/412" });
    expect(first("environments")).toEqual({ to: "code" });
    expect(view.find((section) => section.id === "environments")!.rows[1].open).toEqual({ to: "files" });
    expect([overviewPanelView({ to: "story" }), overviewPanelView({ to: "background_tasks" }), overviewPanelView({ to: "files" }), overviewPanelView({ to: "code" }), overviewPanelView({ to: "receipts" })])
      .toEqual(["task-story", "subagents", "task-files", "diffstat", null]);
  });

  it("names each environment with its machine under it, and reads the checks, the amounts and the file types", () => {
    const view = overviewView(overview, { now: NOW });
    expect(view.find((section) => section.id === "environments")!.rows.map((row) => [row.title, row.detail, row.mark!.label])).toEqual([
      ["acme/web · login-redesign", "Cloud · Web app", "Open"],
      ["site", "Ada's MacBook", "Open"],
      ["Browser", "Cloud", "Take over"],
    ]);
    expect(view.find((section) => section.id === "changes")!.rows[0]).toMatchObject({ detail: "acme/web · +318 −96", mark: { label: "Checks 5/6", tone: "warning" } });
    expect(usdText("0.004")).toBe("$0.004");
    expect(elapsedText("2026-11-09T08:55:00.000Z", NOW)).toBe("1h 05m");
    expect([outputDisplayKind("q4.xlsx"), outputDisplayKind("README"), outputDisplayKind("a.tsx")]).toEqual(["file.sheet", "file.document", "file.code"]);
  });

  it("ends every Needs-you row with the one button, View", () => {
    const needs = overviewView(overview, { now: NOW }).find((section) => section.id === "needs_you")!;
    expect(needs.rows.map((row) => row.mark!.label)).toEqual(["View", "View", "View", "View"]);
  });

  it("words the fixed text through the translator it is given", () => {
    const zh: Record<string, string> = { "Needs you": "需要你处理", "View": "查看", "{count} finished": "{count} 个已结束" };
    const view = overviewView(overview, { now: NOW, t: (text) => zh[text] ?? text });
    expect(view.find((section) => section.id === "needs_you")).toMatchObject({ title: "需要你处理", rows: expect.arrayContaining([expect.objectContaining({ mark: expect.objectContaining({ label: "查看" }) })]) });
    expect(view.find((section) => section.id === "runs")!.collapsed).toBe("4 个已结束");
  });
});

describe("the overview's repeated reads", () => {
  it("drops an answer that lands after a newer one was accepted, and a failure older than it", () => {
    const order = readOrder();
    const first = order.issue();
    const second = order.issue();
    expect(order.accept(second)).toBe(true);
    expect(order.accept(first)).toBe(false);
    const third = order.issue();
    expect(order.accept(third)).toBe(true);
    expect(order.accept(third)).toBe(false);
  });
});

describe("the Artifacts section", () => {
  const saved = Array.from({ length: 7 }, (_, index) => ({ artifactId: `a${index}`, name: index === 6 ? "report.html" : `chart-${index}.png`, version: 1, publishedAt: `2026-11-10T10:0${index}:00Z` }));

  it("lists every saved result newest first, each opening in the panel, cut to the cap until opened", () => {
    const section = artifactsSection(saved)!;
    expect(section.title).toBe("Files");
    expect(section.rows.map((row) => row.title)).toEqual(["report.html", "chart-5.png", "chart-4.png", "chart-3.png", "chart-2.png"]);
    expect(section.more).toBe(2);
    expect(section.rows[0]).toMatchObject({ icon: "lucide-globe", mark: { kind: "type", label: "Page" }, open: { to: "artifact", artifact_id: "a6", version: 1 } });
    expect(section.rows[1]).toMatchObject({ icon: "lucide-image", mark: { label: "Image" } });
    expect(artifactsSection(saved, { expanded: ["artifacts"] })!.rows).toHaveLength(7);
    expect(artifactsSection([])).toBeNull();
    expect(overviewPanelView({ to: "artifact", artifact_id: "a1", version: 1 })).toBeNull();
  });

  it("sits after what the Session produced and before what it changed and runs", () => {
    const sections = withArtifactsSection(overviewView(overview, { now: NOW }), artifactsSection(saved));
    expect(sections.map((section) => section.id)).toEqual(["needs_you", "environments", "outputs", "artifacts", "changes", "runs"]);
    expect(withArtifactsSection([], artifactsSection(saved)).map((section) => section.id)).toEqual(["artifacts"]);
    expect(withArtifactsSection([], null)).toEqual([]);
  });
});
