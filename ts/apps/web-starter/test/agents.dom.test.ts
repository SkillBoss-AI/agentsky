// @vitest-environment happy-dom
// @vitest-environment-options {"happyDOM":{"url":"http://127.0.0.1:5173/"}}
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { API_KEY, startMockApi, type MockApi } from "./mock-api";
import { byText, choose, click, MemoryStore, mount, region, text, type, waitFor, type Mounted } from "./dom";

let api: MockApi;
let app: Mounted | null = null;

beforeEach(async () => { api = await startMockApi(); });
afterEach(async () => {
  app?.unmount();
  app = null;
  await new Promise((resolve) => setTimeout(resolve, 20));
  await api.close();
});

async function signIn(store: MemoryStore) {
  app = mount(api, store);
  await waitFor(() => document.querySelector("#api-key"), "the sign-in screen");
  type(document.querySelector<HTMLInputElement>("#api-key")!, API_KEY);
  document.querySelector<HTMLInputElement>("#api-key")!.form!.requestSubmit();
  return waitFor(() => document.querySelector<HTMLSelectElement>('select[aria-label="Workspace"]'), "the workspace picker");
}

describe("an agent's own chat", () => {
  it("opens one persistent main thread, runs a task beside it, and starts on the shared VM", async () => {
    const store = new MemoryStore();
    await signIn(store);
    const computer = document.querySelector<HTMLSelectElement>('select[aria-label="Agent computer"]')!;
    expect(computer.value).toBe("shared");

    click(byText("button", "Agents"));
    const agent = await waitFor(() => byText("button", "Helper agent"), "the agent");
    click(agent);
    await waitFor(() => region("Main chat"), "the main chat");
    const box = document.querySelector<HTMLTextAreaElement>("#agent-message")!;
    type(box, "remember the blue folder");
    box.form!.requestSubmit();
    await waitFor(() => text(region("Main transcript")!).includes("remember the blue folder"), "the message");
    await waitFor(() => text(region("Main transcript")!).includes("Noted."), "the reply");

    click(byText("button", "Sessions"));
    await waitFor(() => byText("button", "New session"), "the session list");
    click(byText("button", "Agents"));
    click(await waitFor(() => byText("button", "Helper agent"), "the agent again"));
    await waitFor(() => text(region("Main transcript")!).includes("blue folder"), "the same thread");

    type(document.querySelector<HTMLTextAreaElement>("#agent-message")!, "write the notes");
    click(byText("button", "Run task"));
    await waitFor(() => text(region("Main transcript")!).includes("Noted. write the notes"), "the report on the main thread");
    expect(text(region("Tasks")!)).toMatch(/done/);

    expect(text()).toContain("one machine for this workspace");
    const own = document.querySelector<HTMLInputElement>('input[aria-label="Dedicated VM for this teammate"]')!;
    expect(own.checked).toBe(false);
    click(own);
    expect(own.checked).toBe(true);
    choose(document.querySelector<HTMLSelectElement>('select[aria-label="Harness for this teammate"]')!, "shell");
    expect(document.querySelector<HTMLSelectElement>('select[aria-label="Harness for this teammate"]')!.value).toBe("shell");
    choose(computer, "sandbox");
    expect(computer.value).toBe("sandbox");
    choose(computer, "shared");
    expect(computer.value).toBe("shared");
  });
});
