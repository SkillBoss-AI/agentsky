import { expect, it } from "vitest";
import { FAILURE_COPY, TRY_AGAIN, besideRetry, failureCopy, failureKind, keptWords, looksWorded, wordedFailure } from "./failure-copy";

const TOO_LONG = "This took too long. Try again.";
const OFFLINE = "Can't reach AgentSky. Check your connection and try again.";

const named = (name: string, message: string) => Object.assign(new Error(message), { name });

it.each([
  ["AbortSignal.timeout", named("TimeoutError", "The operation was aborted due to timeout")],
  ["the bare timeout message", "The operation was aborted due to timeout"],
  ["a DOMException-like abort", { name: "AbortError", message: "This operation was aborted" }],
  ["an aborted fetch", new Error("signal is aborted without reason")],
  ["an ETIMEDOUT code", Object.assign(new Error("connect ETIMEDOUT 1.2.3.4:443"), { code: "ETIMEDOUT" })],
  ["a timeout wrapped as a cause", new Error("Request failed", { cause: named("TimeoutError", "x") })],
  ["timed out", new Error("Model list timed out")],
])("words %s as too long", (_, error) => {
  expect(failureKind(error)).toBe("timeout");
  expect(failureCopy(error, "models")).toBe(TOO_LONG);
});

it.each([
  ["Chromium's fetch", new TypeError("Failed to fetch")],
  ["Safari's fetch", new TypeError("Load failed")],
  ["Node's fetch", new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) })],
  ["a DNS failure", Object.assign(new Error("getaddrinfo ENOTFOUND api.agentsky.dev"), { code: "ENOTFOUND" })],
  ["a Firefox network error", new TypeError("NetworkError when attempting to fetch resource.")],
])("words %s as offline", (_, error) => {
  expect(failureKind(error)).toBe("network");
  expect(failureCopy(error)).toBe(OFFLINE);
});

it.each([
  ["a raw exception", new Error("Cannot read properties of undefined (reading 'models')")],
  ["an API body", { message: "{\"error\":\"internal\",\"status\":500}", code: "internal" }],
  ["a bare string", "spawn claude ENOENT"],
  ["an unknown API code with developer words", { code: "validation_failed", message: "Body must match schema." }],
  ["a provider's words behind a TypeError", new TypeError("Rate limit exceeded for organization.")],
  ["a sentence naming an identifier", new Error("Expected sessionId to be set.")],
  ["nothing", undefined],
  ["null", null],
])("words %s as the context's own sentence, never its message", (_, error) => {
  expect(failureKind(error)).toBe("other");
  expect(failureCopy(error)).toBe(FAILURE_COPY.general);
  expect(failureCopy(error, "models")).toBe("Couldn't load models. Try again.");
  const raw = typeof error === "string" ? error : (error as { message?: string } | null | undefined)?.message;
  if (raw) for (const context of Object.keys(FAILURE_COPY) as (keyof typeof FAILURE_COPY)[]) expect(failureCopy(error, context)).not.toContain(raw);
});

it("ends every sentence with what to do next and names the one retry action", () => {
  for (const [context, words] of Object.entries(FAILURE_COPY)) {
    if (context === "lift") expect(words).toMatch(/It's still here on this Mac\.$/);
    else expect(words).toMatch(/Try again\.$/);
  }
  expect(TRY_AGAIN).toBe("Try again");
});

it("falls back to the general sentence when no context is given", () => {
  expect(failureCopy(new Error("x"))).toBe(FAILURE_COPY.general);
  expect(failureCopy(new Error("x"), "")).toBe(FAILURE_COPY.general);
});

it.each([
  ["a busy chat", { code: "session_busy", message: "409 session busy" }, "This chat is busy. Wait for it to finish, then try again."],
  ["a draft that was not saved", { code: "draft_not_saved", message: "write failed" }, "The draft could not be saved. Try again."],
  ["a permission refusal", { code: "forbidden", message: "Forbidden: missing scope chats:write" }, "You don't have access to do this."],
  ["a credit refusal", { code: "insufficient_credits", message: "You're out of credits. Add credits to keep going." }, "You're out of credits. Add credits to keep going."],
  ["an owner-only refusal", { code: "owner_only", message: "Only the owner can change this." }, "Only the owner can change this."],
  ["a refusal that mentions a timeout", { code: "needs_reconnect", message: "Your sign-in timed out. Reconnect to keep going." }, "Your sign-in timed out. Reconnect to keep going."],
  ["a sentence our code marked", wordedFailure("Choose a folder first."), "Choose a folder first."],
  ["a sentence our code threw", new Error("This chat could not use this Mac's apps and files. Try again."), "This chat could not use this Mac's apps and files. Try again."],
  ["a sentence held as a string", "The draft could not be saved. Try again.", "The draft could not be saved. Try again."],
])("a known refusal keeps its sentence: %s", (_, error, words) => {
  expect(keptWords(error)).toBe(words);
  expect(failureCopy(error, "models")).toBe(words);
});

it("tells a person's sentence from a developer's message", () => {
  for (const words of ["Couldn't load models. Try again.", "Choose one agent first.", "Is this the right folder?"]) expect(looksWorded(words)).toBe(true);
  for (const raw of ["The operation was aborted due to timeout", "fetch failed", "Request failed with status code 500.", "Unexpected token < in JSON at position 0.", "spawn codex ENOENT.", "Cannot read properties of undefined (reading 'x').", "Error: boom.", "TypeError: x is not a function.", "Request timed out.", "{\"error\":\"x\"}."]) expect(looksWorded(raw)).toBe(false);
});

it("takes the surface's own sentence as the line for anything without words", () => {
  expect(failureCopy(new TypeError("x is not a function"), "Couldn't save the rule. Try again.")).toBe("Couldn't save the rule. Try again.");
  expect(failureCopy(new Error("Failed to fetch"), "Couldn't save the rule. Try again.")).toBe("Can't reach AgentSky. Check your connection and try again.");
});

it("leaves the retry to the button beside it, so a line and its Try again never repeat each other", () => {
  expect(besideRetry(FAILURE_COPY.models)).toBe("Couldn't load models.");
  expect(besideRetry(OFFLINE)).toBe("Can't reach AgentSky. Check your connection.");
  expect(besideRetry(TOO_LONG)).toBe("This took too long.");
  expect(besideRetry(FAILURE_COPY.lift)).toBe(FAILURE_COPY.lift);
});
