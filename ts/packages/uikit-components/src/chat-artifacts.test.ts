import { describe, expect, it } from "vitest";
import { artifactChip, artifactForPath, artifactsNewestFirst, fileLinkPath, formatResultBytes, linkFilePaths, linkedResults, resultCardMeta, resultKindLabel, resultLinkId, stripItems, turnArtifactStrips, type ChatArtifact } from "./chat-artifacts";

describe("a Result card's second line", () => {
  const brief: ChatArtifact = { artifactId: "a1", name: "Competitor pricing brief.md", version: 1, format: "file", mediaType: "text/markdown", publishedAt: "2026-11-10T10:00:00Z", sizeBytes: 12_000 };

  it("names the kind, then the size when the list carries it", () => {
    expect(resultCardMeta(stripItems([brief])[0]!)).toBe("Markdown · 12 KB");
    expect(resultCardMeta(stripItems([{ ...brief, name: "deck.pptx", mediaType: "", sizeBytes: undefined }])[0]!)).toBe("Presentation");
    expect(resultCardMeta(stripItems([], [{ resultId: "r1", name: "Plan" }])[0]!, (english) => `zh:${english}`)).toBe("zh:Result");
  });

  it("reads kinds and sizes as both apps word them", () => {
    expect(resultKindLabel({ format: "site", mediaType: "", name: "x" })).toBe("Site");
    expect(resultKindLabel({ format: "file", mediaType: "text/csv", name: "x.csv" })).toBe("Spreadsheet");
    expect(formatResultBytes(900)).toBe("900 B");
    expect(formatResultBytes(3.4 * 1024 * 1024)).toBe("3.4 MB");
    expect(formatResultBytes(undefined)).toBe("");
  });
});

const saved = (artifactId: string, name: string, publishedAt: string, mediaType = "application/octet-stream", format: "site" | "file" = "file"): ChatArtifact =>
  ({ artifactId, name, version: 1, format, mediaType, publishedAt });

const chart = saved("a1", "chart.png", "2026-11-10T10:02:00Z", "image/png");
const report = saved("a2", "report.html", "2026-11-10T10:03:00Z", "text/html");
const later = saved("a3", "notes.md", "2026-11-10T11:01:00Z", "text/markdown");

describe("a turn's strip of results", () => {
  it("puts each result under the last turn that began before it was saved, oldest first", () => {
    const strips = turnArtifactStrips(["2026-11-10T10:00:00Z", "2026-11-10T11:00:00Z", "2026-11-10T12:00:00Z"], [later, report, chart]);
    expect(strips.map((strip) => strip.map((artifact) => artifact.name))).toEqual([["chart.png", "report.html"], ["notes.md"], []]);
  });

  it("leaves out a result saved before any turn or with no time, and shows a result once", () => {
    const early = saved("a0", "old.pdf", "2026-11-09T10:00:00Z");
    const undated = saved("a4", "x.pdf", "not a time");
    const strips = turnArtifactStrips([null, "2026-11-10T10:00:00Z"], [early, undated, chart, { ...chart, version: 2, publishedAt: "2026-11-10T10:05:00Z" }]);
    expect(strips).toEqual([[], [{ ...chart, version: 2, publishedAt: "2026-11-10T10:05:00Z" }]]);
  });

  it("draws an image as a thumbnail and every other result as the glyph of its kind", () => {
    expect(artifactChip(chart)).toEqual({ artifactId: "a1", version: 1, name: "chart.png", kind: "image", icon: "lucide-image", thumbnail: true });
    expect(artifactChip(report)).toMatchObject({ kind: "page", icon: "lucide-globe", thumbnail: false });
    expect(artifactChip(saved("s", "site", "2026-11-10T10:00:00Z", "application/gzip", "site")).kind).toBe("page");
    expect(artifactChip(saved("d", "deck.pptx", "2026-11-10T10:00:00Z")).kind).toBe("slides");
    expect(artifactChip(saved("u", "blob.bin", "2026-11-10T10:00:00Z")).icon).toBe("lucide-file");
  });

  it("lists a chat's results newest first, each once", () => {
    expect(artifactsNewestFirst([chart, later, report, { ...chart }]).map((artifact) => artifact.artifactId)).toEqual(["a3", "a2", "a1"]);
  });
});

describe("file paths in a reply", () => {
  const artifacts = [chart, report];
  const known = (filePath: string) => artifactForPath(filePath, artifacts) !== null;
  const link = (filePath: string, label = filePath) => `[${label}](#agentsky-file=${encodeURIComponent(filePath)})`;

  it("links absolute, home and workspace-relative paths of known files, and reads the path back", () => {
    const text = "Saved /Users/me/out/report.html and ~/Desktop/chart.png, see out/chart.png.";
    expect(linkFilePaths(text, known)).toBe(`Saved ${link("/Users/me/out/report.html")} and ${link("~/Desktop/chart.png")}, see ${link("out/chart.png")}.`);
    expect(fileLinkPath(`#agentsky-file=${encodeURIComponent("/Users/me/out/report.html")}`)).toBe("/Users/me/out/report.html");
    expect(fileLinkPath("https://example.com/#agentsky-file=x")).toBeNull();
  });

  it("links an inline code span only when it is nothing but a path", () => {
    expect(linkFilePaths("Open `report.html` or run `open report.html`.", known)).toBe(`Open ${link("report.html", "`report.html`")} or run \`open report.html\`.`);
  });

  it("leaves fenced code, links, web addresses and unknown files alone", () => {
    const text = [
      "```bash",
      "open /Users/me/out/report.html",
      "```",
      "[the report](https://example.com/report.html) https://example.com/chart.png <https://x.dev/chart.png>",
      "main.py and v1.2 stay text",
      "    /indented/report.html",
    ].join("\n");
    expect(linkFilePaths(text, known)).toBe(text);
  });

  it("matches a path to the newest result saved under its file name", () => {
    const newer = { ...chart, artifactId: "a9", publishedAt: "2026-11-10T12:00:00Z" };
    expect(artifactForPath("/tmp/x/Chart.PNG", [chart, newer])?.artifactId).toBe("a9");
    expect(artifactForPath("/tmp/x/other.png", [chart])).toBeNull();
  });
});

describe("Library results a turn linked", () => {
  const appBase = "https://agentsky.dev";

  it("finds each results address in replies and tool results once, named by its link's words", () => {
    const reply = "Saved [Q4 report.html](https://agentsky.dev/library/results/res_1) — also https://agentsky.dev/library/results/res_2.";
    const tool = { content: [{ type: "text", text: "saved: https://agentsky.dev/library/results/res_1" }], other: "https://evil.example/library/results/res_3" };
    expect(linkedResults([reply, tool], appBase)).toEqual([{ resultId: "res_1", name: "Q4 report.html" }, { resultId: "res_2", name: null }]);
    expect(linkedResults([reply], null)).toEqual([]);
    expect(resultLinkId("https://agentsky.dev/library/results/res_9/", appBase)).toBe("res_9");
    expect(resultLinkId("https://agentsky.dev/library/res_9", appBase)).toBeNull();
  });

  it("joins the turn's strip after its saved results, leaving out one saved under the same name", () => {
    const items = stripItems([chart], [{ resultId: "res_1", name: "chart.png" }, { resultId: "res_2", name: "deck.pptx" }, { resultId: "res_3", name: null }]);
    expect(items.map((item) => item.source === "saved" ? item.artifactId : item.resultId)).toEqual(["a1", "res_2", "res_3"]);
    expect(items[1]).toEqual({ source: "linked", resultId: "res_2", name: "deck.pptx", kind: "slides", icon: "lucide-presentation", thumbnail: false });
    expect(items[2]).toMatchObject({ kind: "file", name: null });
  });
});
