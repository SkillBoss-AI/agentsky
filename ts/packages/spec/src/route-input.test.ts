import { describe, expect, it } from "vitest";
import { ENTRY_CANNOT_ASK, ENTRY_CAN_ASK, mirrorContinuesInCloud, routeInput, type RouteDecision, type RouteInputContent, type RouteInputEntry, type RouteInputSender, type RouteInputSession } from "./route-input";

/** Every entry, with the only fact about it the decision may read. */
const ENTRIES: Record<string, RouteInputEntry> = {
  web: ENTRY_CAN_ASK,
  phone: ENTRY_CAN_ASK,
  "chat app": ENTRY_CAN_ASK,
  "Mac app": ENTRY_CAN_ASK,
  api: ENTRY_CANNOT_ASK,
  sky: ENTRY_CANNOT_ASK,
  mcp: ENTRY_CANNOT_ASK,
  "Mac remote control": ENTRY_CANNOT_ASK,
};

const COMPUTE: Record<string, RouteInputSession> = {
  cloud: { executor: "cloud", mac: { available: false, reason: "no_mac_online" }, continuable: false },
  "Mac online": { executor: "mac", mac: { available: true }, continuable: true },
  "Mac offline": { executor: "mac", mac: { available: false, reason: "no_mac_online" }, continuable: true },
  "Mac busy": { executor: "mac", mac: { available: false, reason: "running" }, continuable: true },
  "Mac offline, cloud cannot continue it": { executor: "mac", mac: { available: false, reason: "no_mac_online" }, continuable: false },
  "moved to the cloud": { executor: "moved", mac: { available: true }, continuable: false },
  imported: { executor: "imported", mac: { available: true }, continuable: false },
};

const SENDERS: Record<string, RouteInputSender> = {
  owner: { kind: "owner" },
  teammate: { kind: "teammate" },
  guest: { kind: "guest" },
  "owner who said yes": { kind: "owner", continueInCloud: true },
  "teammate who said yes": { kind: "teammate", continueInCloud: true },
};

const CONTENT: Record<string, RouteInputContent> = {
  text: { hasText: true, hasFiles: false },
  files: { hasText: false, hasFiles: true },
  "text and files": { hasText: true, hasFiles: true },
};

function expected(session: RouteInputSession, input: RouteInputContent, sender: RouteInputSender, canAsk: boolean): RouteDecision {
  if (session.executor === "cloud") return { kind: "delivered", executor: "cloud" };
  if (session.executor !== "mac") return { kind: "refused", reason: session.executor };
  if (sender.kind === "guest") return { kind: "refused", reason: "guest" };
  const blockedBy = sender.kind !== "owner" ? "not_owner" : input.hasFiles ? "has_files" : session.mac.available ? null : session.mac.reason;
  if (blockedBy === null) return { kind: "delivered", executor: "mac" };
  if (!session.continuable) return { kind: "refused", reason: blockedBy };
  if (sender.continueInCloud) return { kind: "moved", from: "mac", to: "cloud", reason: blockedBy };
  return canAsk ? { kind: "waiting", reason: blockedBy } : { kind: "refused", reason: blockedBy };
}

describe("routeInput: entry × Compute × sender × content", () => {
  for (const [computeName, session] of Object.entries(COMPUTE)) {
    for (const [senderName, sender] of Object.entries(SENDERS)) {
      for (const [contentName, input] of Object.entries(CONTENT)) {
        describe(`${computeName} / ${senderName} / ${contentName}`, () => {
          for (const [entryName, entry] of Object.entries(ENTRIES)) {
            it(`${entryName} gets the decision the facts make`, () => {
              expect(routeInput(session, input, sender, entry)).toEqual(expected(session, input, sender, entry.canAsk));
            });
          }
          it("no two entries that can ask, or two that cannot, ever differ", () => {
            const answers = Object.values(ENTRIES).map((entry) => ({ canAsk: entry.canAsk, decision: JSON.stringify(routeInput(session, input, sender, entry)) }));
            for (const canAsk of [true, false]) expect(new Set(answers.filter((answer) => answer.canAsk === canAsk).map((answer) => answer.decision)).size).toBe(1);
          });
        });
      }
    }
  }
});

describe("routeInput: the rules D8 fixes", () => {
  const macOnline = COMPUTE["Mac online"]!;
  const macOffline = COMPUTE["Mac offline"]!;
  const text = CONTENT.text!;
  const files = CONTENT.files!;

  it("runs the owner's words on their online Mac", () => {
    expect(routeInput(macOnline, text, { kind: "owner" }, ENTRY_CAN_ASK)).toEqual({ kind: "delivered", executor: "mac" });
  });

  it("asks the owner, with why, before moving: never silently, even with a yes the Mac still gets first refusal", () => {
    expect(routeInput(macOffline, text, { kind: "owner" }, ENTRY_CAN_ASK)).toEqual({ kind: "waiting", reason: "no_mac_online" });
    expect(routeInput(macOnline, files, { kind: "owner" }, ENTRY_CAN_ASK)).toEqual({ kind: "waiting", reason: "has_files" });
    expect(routeInput(macOffline, text, { kind: "owner", continueInCloud: true }, ENTRY_CAN_ASK)).toEqual({ kind: "moved", from: "mac", to: "cloud", reason: "no_mac_online" });
    expect(routeInput(macOnline, text, { kind: "owner", continueInCloud: true }, ENTRY_CAN_ASK)).toEqual({ kind: "delivered", executor: "mac" });
  });

  it("an entry that cannot ask gets a refusal with the reason, the same reason the API answers", () => {
    expect(routeInput(macOffline, text, { kind: "owner" }, ENTRY_CANNOT_ASK)).toEqual({ kind: "refused", reason: "no_mac_online" });
    expect(routeInput(macOnline, files, { kind: "owner" }, ENTRY_CANNOT_ASK)).toEqual({ kind: "refused", reason: "has_files" });
    expect(routeInput(macOnline, text, { kind: "teammate" }, ENTRY_CANNOT_ASK)).toEqual({ kind: "refused", reason: "not_owner" });
  });

  it("a guest and a teammate never enter a Mac, whatever else is true", () => {
    for (const session of [macOnline, macOffline]) {
      for (const input of Object.values(CONTENT)) {
        for (const entry of Object.values(ENTRIES)) {
          for (const continueInCloud of [true, false]) {
            expect(routeInput(session, input, { kind: "guest", continueInCloud }, entry)).toEqual({ kind: "refused", reason: "guest" });
            expect(routeInput(session, input, { kind: "teammate", continueInCloud }, entry).kind).not.toBe("delivered");
          }
        }
      }
    }
  });

  it("a routine follows its preset: moved when the preset allows it, otherwise refused with the reason", () => {
    expect(routeInput(macOffline, text, { kind: "owner", continueInCloud: true }, ENTRY_CANNOT_ASK)).toEqual({ kind: "moved", from: "mac", to: "cloud", reason: "no_mac_online" });
    expect(routeInput(macOffline, text, { kind: "owner" }, ENTRY_CANNOT_ASK)).toEqual({ kind: "refused", reason: "no_mac_online" });
  });

  it("a Mac the cloud cannot carry on stays refused: nothing to offer", () => {
    const session = { ...macOffline, continuable: false };
    expect(routeInput(session, text, { kind: "owner" }, ENTRY_CAN_ASK)).toEqual({ kind: "refused", reason: "no_mac_online" });
    expect(routeInput(session, text, { kind: "owner", continueInCloud: true }, ENTRY_CAN_ASK)).toEqual({ kind: "refused", reason: "no_mac_online" });
  });

  it("the cloud delivers everything", () => {
    for (const sender of Object.values(SENDERS)) for (const input of Object.values(CONTENT)) {
      expect(routeInput(COMPUTE.cloud!, input, sender, ENTRY_CANNOT_ASK)).toEqual({ kind: "delivered", executor: "cloud" });
    }
  });
});

describe("mirrorContinuesInCloud", () => {
  it("accepts a chat the Mac app runs with an agent the cloud can carry on", () => {
    expect(mirrorContinuesInCloud({ harness: "claude_code", origin: "app" })).toBe(true);
    expect(mirrorContinuesInCloud({ harness: "codex", origin: "app" })).toBe(true);
  });
  it("refuses an imported transcript and another agent", () => {
    expect(mirrorContinuesInCloud({ harness: "claude_code", origin: "import" })).toBe(false);
    expect(mirrorContinuesInCloud({ harness: "hermes", origin: "app" })).toBe(false);
  });
});
