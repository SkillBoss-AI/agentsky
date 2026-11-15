import { describe, expect, it } from "vitest";
import fixture from "./code-changes-fixture.json";
import { changedFiles, editFiles, editHunks, lineDiff, looksLikeEdit, shownLines, type ChangedFile, type CodeChangeCall } from "./code-changes";

const calls = fixture.calls as CodeChangeCall[];
const expected = fixture.files as ChangedFile[];

describe("the code changes of a turn", () => {
  it("lists the fixture turn's changed files, their +N −M and their hunks, in the order first touched", () => {
    expect(changedFiles(calls)).toEqual(expected);
    expect(expected.map((file) => [file.path, file.added, file.removed])).toEqual([
      ["src/app.ts", 5, 1],
      ["README.md", 1, 2],
      ["src/lib.py", 1, 1],
      ["docs/notes.md", 2, 0],
      ["old.txt", 0, 0],
    ]);
  });

  it("names the call behind each hunk, and whether it wrote the whole file", () => {
    expect(expected[0]!.sources).toEqual([{ callId: "call-write", wholeWrite: true }, { callId: "call-edit", wholeWrite: false }]);
  });

  it("reads the argument spellings either app's engines send", () => {
    const spelled = editFiles("str_replace", { filePath: "a.txt", old_str: "x", new_str: "y" });
    expect(spelled).toEqual([{ path: "a.txt", hunks: [[{ kind: "del", text: "x" }, { kind: "add", text: "y" }]] }]);
    expect(editFiles("edit", { old_string: "x", new_string: "y" })).toEqual([]);
    expect(editFiles("bash", { command: "ls" })).toEqual([]);
  });

  it("shows a patch's hunks in the transcript only where they change something", () => {
    const patch = calls.find((call) => call.callId === "call-patch")!;
    expect(editHunks(patch.name, patch.args)).toEqual(expected.slice(2).map((file) => file.hunks[0]));
    expect(looksLikeEdit(patch.name, patch.args)).toBe(true);
    expect(looksLikeEdit("bash", { command: "ls" })).toBe(false);
  });

  it("will not compare texts too large to diff honestly", () => {
    const big = Array.from({ length: 1000 }, (_, index) => `line ${index}`);
    expect(lineDiff(big, [...big, "more"])).toBeNull();
  });

  it("folds long unchanged runs around a change and numbers lines in the new file", () => {
    const lines = [...Array.from({ length: 10 }, (_, index) => ({ kind: "ctx" as const, text: `${index}` })), { kind: "add" as const, text: "new" }];
    const shown = shownLines(lines, true);
    expect(shown[0]).toEqual({ line: { kind: "note", text: "… 7 unchanged lines" }, index: -1, num: null });
    expect(shown.at(-1)).toEqual({ line: { kind: "add", text: "new" }, index: 10, num: 11 });
  });
});
