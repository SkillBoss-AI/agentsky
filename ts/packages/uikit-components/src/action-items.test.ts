import { describe, expect, it } from "vitest";
import { NOTICES, type NoticeId } from "@agent/spec/notifications";
import { ACTION_ITEM_KINDS } from "./action-items";

const ids = Object.keys(NOTICES) as NoticeId[];
const reported = new Set<string>(ids.flatMap((id) => NOTICES[id].item ?? []));

const LISTED_ONLY: Record<string, string> = {
  todo: "a person's to-do is listed in Files and the Needs you list, and never pops up",
  document_proposal: "a proposal waits for Start in its document and never pops up",
  signature: "a document waiting for a signature is listed and opened from its link, and never pops up",
  recording: "a recording is under way on this Mac and asks nothing",
  computer_use: "AI using this Mac is under way and asks nothing",
  update: "an update ready is listed on this Mac and never pops up",
};

describe("the one list of kinds", () => {
  it("every notice names an action-item kind, or null for news that is no item", () => {
    for (const id of ids) {
      const item = NOTICES[id].item;
      if (item !== null) expect(ACTION_ITEM_KINDS, `${id} reports ${item}`).toContain(item);
    }
  });

  it("every kind is told by at least one notice, except those only listed", () => {
    const silent = ACTION_ITEM_KINDS.filter((kind) => !reported.has(kind));
    expect(silent.sort()).toEqual(Object.keys(LISTED_ONLY).sort());
  });
});
