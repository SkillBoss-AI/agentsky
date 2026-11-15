import { describe, expect, it } from "vitest";
import type { ActionItem } from "./action-items";
import { ASK_ANSWERED_BY, askCompactActions, askOf, isAsk, type AskReading } from "./ask";

const read: AskReading = { chat: (title) => title?.trim() || null, need: (line) => line?.split(/[.?!](\s|$)/)[0]?.trim() || null };
const item = (over: Partial<ActionItem> = {}): ActionItem => ({
  id: "ai_1", kind: "question", title: "Which file? It is long.", detail: "Deal desk", source: { type: "session", id: "sess_1", url: "/c/1" },
  state: "needs_you", created_at: "2026-11-09T10:00:00.000Z", updated_at: "2026-11-09T10:00:00.000Z",
  primary_action: { type: "answer", label: "Answer", requires_person: false, input: { options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], allow_free_text: false }, url: "/c/1" },
  ...over,
});

describe("an Ask's four parts", () => {
  it("names the chat that waits, and what it needs in one sentence, keeping the whole question", () => {
    expect(askOf(item(), read)).toMatchObject({ who: { name: "Deal desk", agent: null }, need: "Which file?", detail: "Which file? It is long.", notice: { title: "Deal desk", line: "Which file?" } });
  });

  it("says a stopped turn stopped, with its reason as the why, and answers it with Open", () => {
    const ask = askOf(item({ kind: "failure", title: "Nightly import", detail: "The agent's machine stopped.", primary_action: { type: "see", label: "Open", requires_person: false, url: "/c/2" } }), read);
    expect(ask).toMatchObject({ who: { name: "Nightly import" }, need: "It stopped before it finished", why: "The agent's machine stopped", answer: { type: "see", answered_by: "anyone" } });
  });

  it("names the workspace for billing, with the reason as the why", () => {
    const ask = askOf(item({ kind: "credits", title: "Add credits", detail: "Agents cannot run until you add credits.", primary_action: { type: "open", label: "Add credits", requires_person: true, url: "/settings?tab=billing" } }), read);
    expect(ask).toMatchObject({ who: { name: "Your workspace" }, need: "Add credits", why: "Agents cannot run until you add credits.", answer: { answered_by: "person", url: "/settings?tab=billing" } });
  });

  it("keeps a question's mark when it shortens it to its first sentence", () => {
    const real: AskReading = { chat: read.chat, need: (line) => line?.split(/[.?!](\s|$)/)[0]?.trim() || null };
    expect(askOf(item({ title: "Which draft should go to Divij? The second keeps the annual discount." }), real)?.need).toBe("Which draft should go to Divij?");
  });

  it("names a signature request, not its version, as who waits", () => {
    const ask = askOf(item({ kind: "signature", title: "Sign the NDA", detail: "Version 2", primary_action: { type: "open", label: "Review and sign", requires_person: true, url: "/sign/1" } }), read);
    expect(ask).toMatchObject({ who: { name: "A signature request" }, need: "Sign the NDA", why: "Version 2" });
  });

  it("is no Ask for running or finished work", () => {
    expect(askOf(item({ state: "working", primary_action: null }), read)).toBeNull();
    expect(askOf(item({ state: "done", primary_action: { type: "see", label: "Open", requires_person: false } }), read)).toBeNull();
    expect(isAsk({ state: "proposed", primary_action: { type: "start", label: "Start", requires_person: false } })).toBe(true);
  });
});

describe("who may answer", () => {
  it.each(["spend", "signature", "approval", "connect", "browser_handoff", "reconnect", "credits"] as const)("only the person answers %s", (kind) => {
    expect(ASK_ANSWERED_BY[kind]).toBe("person");
  });

  it("follows the item when it says the person must answer, whatever its kind", () => {
    const ask = askOf(item({ primary_action: { type: "answer", label: "Answer", requires_person: true, input: { options: [], allow_free_text: true } } }), read);
    expect(ask?.answer.answered_by).toBe("person");
  });
});

describe("the compact card's buttons", () => {
  it("answers a choice of two on the card", () => {
    expect(askCompactActions(askOf(item(), read)!, { person: false })).toEqual([{ kind: "option", id: "a", label: "A" }, { kind: "option", id: "b", label: "B" }]);
  });

  it("opens the chat for a typed answer, a file or more than two choices", () => {
    expect(askCompactActions(askOf(item({ primary_action: { type: "answer", label: "Answer", requires_person: false, input: { options: [], allow_free_text: true } } }), read)!, { person: true })).toEqual([{ kind: "open", label: "Open chat" }]);
  });

  it("gives a person-only answer to the person and the chat to anyone else", () => {
    const spend = askOf(item({ kind: "spend", primary_action: { type: "answer", label: "Review", requires_person: true, input: { options: [{ id: "confirm", label: "Approve" }, { id: "decline", label: "Not now" }], allow_free_text: false } } }), read)!;
    expect(askCompactActions(spend, { person: true }).map((action) => action.kind)).toEqual(["option", "option"]);
    expect(askCompactActions(spend, { person: false })).toEqual([{ kind: "open", label: "Open chat" }]);
  });
});
