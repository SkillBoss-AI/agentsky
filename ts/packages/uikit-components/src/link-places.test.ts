import { describe, expect, it } from "vitest";
import { isDisplayPlace } from "../../spec/src/display-places";
import { LINK_PLACES, linkFor, linkPlace, linkUnavailable } from "./link-places";

describe("the places shared links land", () => {
  it("lands every kind of link in one of the interface's places, with words for a reader who cannot see it", () => {
    for (const entry of LINK_PLACES) {
      expect(isDisplayPlace(entry.place), entry.kind).toBe(true);
      expect(entry.unavailable.title, entry.kind).not.toBe("");
      expect(entry.unavailable.body, entry.kind).not.toBe("");
    }
    expect(LINK_PLACES.map((entry) => entry.kind)).toEqual(["chat", "shared-chat", "file", "invite"]);
  });

  it("builds and reads back a chat link with its workspace", () => {
    const url = linkFor("chat", { id: "ses_1", universe: "acme" }, "https://agentsky.dev/");
    expect(url).toBe("https://agentsky.dev/playground/session/ses_1?universe=acme");
    expect(linkPlace(url)).toEqual({ kind: "chat", place: "conversation", ids: { id: "ses_1", universe: "acme" } });
  });

  it("builds and reads back a shared chat, a file and an invite", () => {
    expect(linkFor("shared-chat", { id: "ses_2" })).toBe("/shared/ses_2");
    expect(linkPlace("https://agentsky.dev/shared/ses_2")).toEqual({ kind: "shared-chat", place: "conversation", ids: { id: "ses_2" } });
    expect(linkPlace(linkFor("file", { token: "6f1c-77" }, "https://agentsky.dev"))).toEqual({ kind: "file", place: "library", ids: { token: "6f1c-77" } });
    expect(linkPlace(linkFor("invite", { token: "abc_DEF-1" }, "https://agentsky.dev"))).toEqual({ kind: "invite", place: "settings", ids: { token: "abc_DEF-1" } });
  });

  it("reads nothing from other addresses, other hosts or ids it cannot trust", () => {
    expect(linkPlace("https://agentsky.dev/library")).toBeNull();
    expect(linkPlace("https://agentsky.dev/shared/a/b")).toBeNull();
    expect(linkPlace("https://agentsky.dev/shared/a%2Fb")).toBeNull();
    expect(linkPlace("javascript:alert(1)")).toBeNull();
    expect(linkPlace("https://user:pw@agentsky.dev/shared/ses_2")).toBeNull();
    expect(linkPlace("https://example.com/shared/ses_2", "https://agentsky.dev")).toBeNull();
    expect(linkPlace("https://agentsky.dev/shared/ses_2", "https://agentsky.dev")?.kind).toBe("shared-chat");
  });

  it("refuses to build a link without its id", () => {
    expect(() => linkFor("invite", {})).toThrow(/token/);
  });

  it("tells a reader of a chat and of a shared chat the same thing", () => {
    expect(linkUnavailable("shared-chat")).toEqual(linkUnavailable("chat"));
  });
});
