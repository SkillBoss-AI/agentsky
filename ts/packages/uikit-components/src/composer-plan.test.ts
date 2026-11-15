import { describe, expect, it } from "vitest";
import { COMPOSER_HOSTS, composerSendVerbs, composerVerbsIn } from "./composer-plan";

describe("a host's sends", () => {
  it("gives a chat the one Send, and every other host its own verbs in order", () => {
    expect(composerSendVerbs("chat")).toBeNull();
    expect(composerSendVerbs("review")?.map((verb) => verb.id)).toEqual(["COMMENT", "APPROVE", "REQUEST_CHANGES"]);
    expect(composerSendVerbs("review")?.find((verb) => verb.id === "APPROVE")?.empty).toBe(true);
    expect(composerSendVerbs("discussion", { replying: true })?.[0].label).toBe("Send reply");
    expect(composerSendVerbs("discussion", { busy: true, replying: true })?.[0].label).toBe("Saving…");
    expect(composerSendVerbs("diff_comment")).toEqual(composerSendVerbs("page_comment"));
  });

  it("orders an annotation's sends by its default, saves a reopened one, and lets content go without words", () => {
    expect(composerSendVerbs("annotation")?.map((verb) => verb.id)).toEqual(["add", "send"]);
    expect(composerSendVerbs("annotation", { sendFirst: true })?.map((verb) => verb.id)).toEqual(["send", "add"]);
    expect(composerSendVerbs("annotation", { editing: true, content: true })).toEqual([{ id: "save", label: "Save", empty: true }]);
  });

  it("translates labels, and names which hosts write about a target", () => {
    expect(composerVerbsIn("side_chat", (word) => `«${word}»`)).toEqual([{ id: "ask", label: "«Ask»" }]);
    expect(composerVerbsIn("chat", (word) => word)).toEqual([]);
    expect(Object.entries(COMPOSER_HOSTS).filter(([, host]) => !host.target).map(([name]) => name)).toEqual(["chat", "side_chat"]);
  });
});
