// @vitest-environment happy-dom
// @vitest-environment-options {"happyDOM":{"url":"http://127.0.0.1:5173/"}}
//
// The whole journey a person takes in the starter, in a DOM, against a loopback mock of the public API whose bodies
// are typed by the SDK: sign in (API key, then a registered app with PKCE), pick a workspace, create a Session,
// send and watch the streamed transcript, stop and retry by run, answer a question card, see files and artifacts,
// see usage and balance, and sign out.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { API_KEY, CLIENT_ID, startMockApi, type MockApi } from "./mock-api";
import { byText, choose, click, MemoryStore, mount, region, submit, text, type, waitFor, type Mounted } from "./dom";

let api: MockApi;
let app: Mounted | null = null;

beforeEach(async () => { api = await startMockApi(); });
afterEach(async () => {
  app?.unmount();
  app = null;
  // Let the requests the unmount aborted (the open stream among them) settle before the server goes away.
  await new Promise((resolve) => setTimeout(resolve, 50));
  await api.close();
});

const composer = () => document.querySelector<HTMLTextAreaElement>("#message")!;
async function send(message: string) {
  await waitFor(() => composer(), "the composer");
  type(composer(), message);
  submit(composer().form);
}
const transcript = () => text(region("Transcript") ?? document.createElement("div"));

async function signInWithKey(store: MemoryStore) {
  app = mount(api, store);
  await waitFor(() => document.querySelector("#api-key"), "the sign-in screen");
  type(document.querySelector<HTMLInputElement>("#api-key")!, API_KEY);
  submit(document.querySelector<HTMLInputElement>("#api-key")!.form);
  return waitFor(() => document.querySelector<HTMLSelectElement>('select[aria-label="Workspace"]'), "the workspace picker");
}

async function newSession() {
  const button = await waitFor(() => byText<HTMLButtonElement>("button", "New session"), "New session");
  await waitFor(() => !button.disabled, "an agent to choose");
  click(button);
  await waitFor(() => text().includes("Send a message to start."), "the empty Session");
}

describe("the starter journey with an API key", () => {
  it("signs in, picks a workspace, chats, answers, stops and retries, shows files and usage, and signs out", async () => {
    const store = new MemoryStore();
    const workspace = await signInWithKey(store);

    // Workspace: the default one is chosen, and the balance shows from GET /billing.
    expect(workspace.value).toBe("personal-ada");
    expect([...workspace.options].map((o) => o.textContent)).toEqual(["Ada's workspace", "Research"]);
    await waitFor(() => text(region("Balance")!).includes("$42.50"), "the balance");

    // Switch workspace: every workspace call from here names it.
    choose(workspace, "research");
    await waitFor(() => api.calls.some((c) => c.path === "/v1/sessions" && c.workspace === "research"), "a call in research");

    // Create a Session and send a message: the person's turn shows from the send echo, the agent's from the stream.
    await newSession();
    await send("hello there");
    await waitFor(() => transcript().includes("hello there"), "the person's turn");
    await waitFor(() => transcript().includes("You said: hello there"), "the streamed agent answer");
    await waitFor(() => /Turns\s*1/.test(text(region("Usage")!)), "usage after one turn");
    expect(text(region("Usage")!)).toMatch(/This session\s*\$0\.01/);
    expect(text(region("Usage")!)).toContain("$42.50");

    // A question card: the agent asks; answering it continues the turn.
    await send("please ask me something");
    const card = await waitFor(() => region("Question"), "the question card");
    expect(text(card)).toContain("Which colour should the logo be?");
    click(byText("button", "Green", card), "Green");
    await waitFor(() => transcript().includes("Making the logo Green."), "the answered turn");
    await waitFor(() => !region("Question"), "the card to close");
    const answered = api.calls.find((c) => c.method === "POST" && /\/v1\/tasks\/sess_[^/]+\/requests\/call_[^/]+\/answer$/.test(c.path));
    expect(answered).toBeTruthy();

    // Files and artifacts the agent produced.
    await send("write a file");
    await waitFor(() => text(region("Files and artifacts")!).includes("report.md"), "the session file");
    await waitFor(() => text(region("Files and artifacts")!).includes("Quarterly report"), "the session artifact");

    // Stop by run, then retry that run.
    await send("slow task");
    await waitFor(() => document.querySelector('.working[role="status"]'), "the running turn");
    const runs = region("Runs")!;
    click(await waitFor(() => byText("button", "Stop run", runs), "Stop run"), "Stop run");
    await waitFor(() => byText("button", "Retry run", region("Runs")!), "the stopped run to offer a retry");
    const interrupt = api.calls.filter((c) => c.path.endsWith("/interrupt"));
    expect(interrupt.length).toBe(1);
    click(byText("button", "Retry run", region("Runs")!), "Retry run");
    await waitFor(() => transcript().includes("You said: task"), "the retried run's answer");
    expect(api.calls.some((c) => c.method === "POST" && /^\/v1\/runs\/run_[^/]+\/retry$/.test(c.path))).toBe(true);

    // A dropped stream reconnects and reads what it missed.
    const sessionId = [...api.sessions.keys()].at(-1)!;
    api.dropStreams(sessionId);
    await send("after the drop");
    await waitFor(() => transcript().includes("You said: after the drop"), "an answer after reconnecting");
    expect(transcript().match(/You said: hello there/g)?.length).toBe(1);

    // In the browser the stream opens with a single-use ticket, a new one for each open (the reconnect included).
    expect(api.ticketStreams.filter((id) => id === sessionId).length).toBeGreaterThanOrEqual(2);
    // Every call went to the public API; every one carried the key except the ticketed stream, which carries none.
    for (const call of api.calls) {
      expect(call.path.startsWith("/v1/"), call.path).toBe(true);
      if (/^\/v1\/sessions\/[^/]+\/stream$/.test(call.path)) expect(call.bearer, call.path).toBeNull();
      else expect(call.bearer, call.path).toBe(API_KEY);
    }
    expect(api.calls.some((call) => call.path.endsWith("/stream_tickets"))).toBe(true);

    // Sign out: back to the sign-in screen, nothing kept.
    click(byText("button", "Sign out"), "Sign out");
    await waitFor(() => document.querySelector("#api-key"), "the sign-in screen again");
    expect([...store.map.keys()].filter((k) => k.endsWith(":credential"))).toEqual([]);
  });

  it("stops a run and shows a failed run's retry", async () => {
    await signInWithKey(new MemoryStore());
    await newSession();
    await send("this will fail");
    await waitFor(() => transcript().includes("The agent hit an error."), "the failure notice");
    click(await waitFor(() => byText("button", "Retry run", region("Runs")!), "Retry run"), "Retry run");
    await waitFor(() => transcript().includes("You said: this will"), "the retried run's answer");
  });

  it("refuses a key that is not one and never calls the API with it", async () => {
    app = mount(api, new MemoryStore());
    type(await waitFor(() => document.querySelector<HTMLInputElement>("#api-key"), "the key field"), "not a key");
    submit(document.querySelector<HTMLInputElement>("#api-key")!.form);
    await waitFor(() => text().includes("does not look like an API key"), "the refusal");
    expect(api.calls).toEqual([]);
  });
});

describe("the starter journey with a registered app (PKCE)", () => {
  async function consent(store: MemoryStore) {
    app = mount(api, store);
    click(await waitFor(() => byText("button", "Sign in with AgentSky"), "the app sign-in button"), "Sign in with AgentSky");
    const authorize = new URL(await waitFor(() => app!.navigated[0], "the authorize redirect"));
    expect(`${authorize.origin}${authorize.pathname}`).toBe(`${api.url}/api/auth/oauth2/authorize`);
    const q = authorize.searchParams;
    expect(q.get("client_id")).toBe(CLIENT_ID);
    expect(q.get("response_type")).toBe("code");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("redirect_uri")).toBe("http://127.0.0.1:5173/");
    expect(q.get("resource")).toBe(api.apiUrl);
    expect(q.get("scope")).toBe("openid offline_access read write");
    // The person allows the app; the issuer sends them back with a code bound to the challenge.
    const { code } = (await (await fetch(`${api.url}/test/consent`, { method: "POST", body: JSON.stringify({ challenge: q.get("code_challenge"), redirect: q.get("redirect_uri") }) })).json()) as { code: string };
    app.unmount();
    app = mount(api, store, { location: { origin: "http://127.0.0.1:5173", pathname: "/", search: `?code=${code}&state=${q.get("state")}` } });
    await waitFor(() => document.querySelector('select[aria-label="Workspace"]'), "the signed-in app");
    expect(app.replaced).toEqual(["http://127.0.0.1:5173/"]);
  }

  it("signs in through consent, refreshes an expired token, and revokes at sign-out", async () => {
    const store = new MemoryStore();
    await consent(store);
    const first = api.calls.find((c) => c.path === "/v1/whoami")!;
    expect(first.bearer).toMatch(/^jwt_/);

    // The access token expires: the next call is refreshed once and repeated.
    api.tokens.delete(first.bearer!);
    await newSession();
    await send("hello app");
    await waitFor(() => transcript().includes("You said: hello app"), "an answer on the refreshed token");
    expect(api.calls.some((c) => c.bearer !== first.bearer && c.bearer?.startsWith("jwt_"))).toBe(true);
    // The requests that failed together shared one refresh: one code exchange plus one refresh in all.
    expect(api.calls.filter((c) => c.path === "/api/auth/oauth2/token")).toHaveLength(2);

    click(byText("button", "Sign out"), "Sign out");
    await waitFor(() => byText("button", "Sign in with AgentSky"), "the sign-in screen again");
    expect(api.revoked).toHaveLength(1);
    expect(api.revoked[0]).toMatch(/^rt_/);
  });

  it("refuses a sign-in answer this page did not start", async () => {
    app = mount(api, new MemoryStore(), { location: { origin: "http://127.0.0.1:5173", pathname: "/", search: "?code=forged&state=nope" } });
    await waitFor(() => text().includes("was not started here"), "the refusal");
    expect(api.calls.filter((c) => c.path === "/api/auth/oauth2/token")).toEqual([]);
  });

  it("works in the one workspace an app may use, and says what the app cannot reach", async () => {
    await api.close();
    api = await startMockApi({ appScopes: "app" });
    await consent(new MemoryStore());
    const picker = document.querySelector<HTMLSelectElement>('select[aria-label="Workspace"]')!;
    expect([...picker.options].map((o) => o.value)).toEqual(["personal-ada"]);
    await waitFor(() => text(region("Balance")!).includes("n/a"), "balance unavailable to an app");
    await newSession();
    await send("hello app");
    await waitFor(() => transcript().includes("You said: hello app"), "a turn as an app");
    await waitFor(() => text(region("Runs")!).includes("not available to this sign-in"), "runs unavailable to an app");
    await waitFor(() => /Not available: .*files \(403\).*artifacts \(403\)/.test(text(region("Files and artifacts")!)), "files unavailable to an app");
  });
});
