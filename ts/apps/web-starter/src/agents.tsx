import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import type { AgentSkyClient } from "@agentsky/sdk";
import {
  createRuntime, executionModeFromEnv, type ExecutionMode, type StateStore, type TeammateRuntime, type RuntimeState,
} from "@agentsky/runtime";
import type { KeyValueStore } from "./auth";

class BrowserStateStore implements StateStore {
  constructor(private readonly store: KeyValueStore, private readonly key: string) {}

  load(): RuntimeState | null {
    const raw = this.store.getItem(this.key);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as RuntimeState;
      return parsed.version === 1 ? parsed : null;
    } catch {
      return null;
    }
  }

  save(state: RuntimeState): void {
    this.store.setItem(this.key, JSON.stringify(state));
  }
}

const runtimes = new WeakMap<KeyValueStore, Map<string, TeammateRuntime>>();

/** One runtime per workspace, kept outside React so a task keeps running when the view unmounts. */
export function teammateRuntime(storageKey: string, workspace: string, store: KeyValueStore, env: Record<string, string | undefined> = {}): TeammateRuntime {
  let forStore = runtimes.get(store);
  if (!forStore) {
    forStore = new Map();
    runtimes.set(store, forStore);
  }
  const key = `${storageKey}:${workspace}`;
  const existing = forStore.get(key);
  if (existing) return existing;
  const created = createRuntime({
    workspaceId: workspace,
    mode: executionModeFromEnv({ AGENTSKY_EXECUTION_MODE: env.VITE_AGENTSKY_EXECUTION_MODE ?? env.AGENTSKY_EXECUTION_MODE }),
    store: new BrowserStateStore(store, `${storageKey}:teammates:${workspace}`),
  });
  forStore.set(key, created);
  return created;
}

export function useTeammate(runtime: TeammateRuntime): RuntimeState {
  useSyncExternalStore(runtime.subscribe, runtime.getVersion, runtime.getVersion);
  return runtime.getState();
}

export function RuntimeSettings({ runtime }: { runtime: TeammateRuntime }) {
  const state = useTeammate(runtime);
  return (
    <div className="runtime-settings" role="group" aria-label="Runtime">
      <label>
        Computer
        <select aria-label="Agent computer" value={state.mode === "sandbox" ? "sandbox" : "shared"} onChange={(event) => runtime.setMode(event.target.value as ExecutionMode)}>
          <option value="shared">Shared VM</option>
          <option value="sandbox">Sandbox</option>
        </select>
      </label>
      <label>
        Harness
        <select aria-label="Agent harness" value={state.globalHarnessId} onChange={(event) => runtime.setGlobalHarness(event.target.value)}>
          {runtime.listHarnesses().map((harness) => <option key={harness.id} value={harness.id}>{harness.label}</option>)}
        </select>
      </label>
    </div>
  );
}

interface ListedAgent { id: string; name: string }

export function AgentsProduct({ sky, runtime }: { sky: AgentSkyClient; runtime: TeammateRuntime }) {
  const state = useTeammate(runtime);
  const [agents, setAgents] = useState<ListedAgent[] | null>(null);
  const [agentId, setAgentId] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    sky.GET("/agents").then(({ data }) => {
      if (!live) return;
      const list = (data?.agents ?? []).filter((agent) => agent.id && !agent.archived).map((agent) => ({ id: agent.id!, name: agent.displayName || agent.name || agent.id! }));
      setAgents(list);
    }, () => live && setError("Could not list agents."));
    return () => { live = false; };
  }, [sky]);

  useEffect(() => {
    const timer = setInterval(() => { void runtime.sweepIdle(); }, 30_000);
    return () => clearInterval(timer);
  }, [runtime]);

  const open = (agent: ListedAgent) => {
    runtime.openAgent(agent);
    setAgentId(agent.id);
    setTaskId(null);
  };

  const bot = agentId ? state.bots[agentId] : undefined;
  const thread = bot ? state.threads[bot.mainThreadId] : undefined;
  const tasks = agentId ? runtime.tasksFor(agentId) : [];
  const task = taskId ? state.tasks[taskId] : undefined;

  return (
    <div className="agents-product">
      <aside className="sessions pane" aria-label="Agents">
        <h2>Agents</h2>
        <p className="muted small">{state.mode === "sandbox" ? "Sandbox: a fresh computer each task, unless a teammate has their own VM." : "Shared VM: one machine for this workspace. A teammate can take a VM of their own."}</p>
        {error ? <p role="alert" className="error">{error}</p> : null}
        <ul className="session-list">
          {(agents ?? []).map((agent) => (
            <li key={agent.id}>
              <button type="button" aria-current={agent.id === agentId} onClick={() => open(agent)}>
                <span className="title">{agent.name}</span>
                {runtime.tasksFor(agent.id).some((item) => item.status === "running" || item.status === "queued") ? <span className="status status-running">working</span> : null}
              </button>
            </li>
          ))}
          {agents && !agents.length ? <li className="muted small">No agents yet.</li> : null}
        </ul>
      </aside>
      <section className="chat pane" aria-label={task ? "Task session" : "Main chat"}>
        {thread && agentId ? (
          <div className="row teammate-controls">
            <label className="check">
              <input type="checkbox" aria-label="Dedicated VM for this teammate" checked={runtime.computerFor(agentId) === "dedicated"} onChange={(event) => runtime.setAgentComputer(agentId, event.target.checked ? "dedicated" : "shared")} />
              Dedicated VM
            </label>
            <label>
              Harness
              <select aria-label="Harness for this teammate" value={runtime.harnessIdFor(agentId)} onChange={(event) => runtime.setAgentHarness(agentId, event.target.value)}>
                {runtime.listHarnesses().map((harness) => <option key={harness.id} value={harness.id}>{harness.label}</option>)}
              </select>
            </label>
          </div>
        ) : null}
        {!thread ? <p className="muted empty">Choose an agent to open its chat.</p> : task ? (
          <TaskSessionView runtime={runtime} taskId={task.id} onBack={() => setTaskId(null)} />
        ) : (
          <MainChat runtime={runtime} agentId={agentId!} name={bot?.name ?? "Agent"} onOpenTask={setTaskId} />
        )}
      </section>
      <aside className="details pane" aria-label="Tasks">
        <h2>Tasks</h2>
        {!thread ? <p className="muted small">Tasks for the open agent show up here.</p> : (
          <ul className="session-list">
            {tasks.map((item) => (
              <li key={item.id}>
                <button type="button" aria-current={item.id === taskId} onClick={() => setTaskId(item.id)}>
                  <span className="title">{item.title}</span>
                  <span className={`status status-${item.status}`}>{item.status}</span>
                </button>
              </li>
            ))}
            {!tasks.length ? <li className="muted small">No tasks yet. Send one from the main chat.</li> : null}
          </ul>
        )}
      </aside>
    </div>
  );
}

function MainChat({ runtime, agentId, name, onOpenTask }: { runtime: TeammateRuntime; agentId: string; name: string; onOpenTask(id: string): void }) {
  const state = useTeammate(runtime);
  const thread = state.threads[state.bots[agentId]!.mainThreadId]!;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async (event: FormEvent, asTask: boolean) => {
    event.preventDefault();
    const message = text.trim();
    if (!message) return;
    setText("");
    if (asTask) {
      runtime.startTask(agentId, message);
      return;
    }
    setBusy(true);
    try { await runtime.say(agentId, message); } finally { setBusy(false); }
  };
  return (
    <>
      <p className="muted small">Main chat with {name}. This thread keeps the conversation. A task runs in the background and reports back here.</p>
      <ol className="transcript" aria-label="Main transcript">
        {thread.messages.map((message) => (
          <li key={message.id} className={`turn turn-${message.role === "user" ? "user" : "agent"}`}>
            <span className="who">{label(message.role, message.fromAgentId)}</span>
            <div className="bubble">{message.text}</div>
            {message.taskSessionId ? <button type="button" className="link" onClick={() => onOpenTask(message.taskSessionId!)}>Open task</button> : null}
          </li>
        ))}
        {!thread.messages.length ? <li className="muted empty">Say hello, or run a task.</li> : null}
      </ol>
      <form className="composer" onSubmit={(event) => void send(event, false)}>
        <label htmlFor="agent-message" className="sr-only">Message</label>
        <textarea id="agent-message" rows={2} placeholder={`Message ${name}…`} value={text} onChange={(event) => setText(event.target.value)} />
        <div className="row">
          <span />
          <button type="button" disabled={busy || !text.trim()} onClick={(event) => void send(event, true)}>Run task</button>
          <button type="submit" className="primary" disabled={busy || !text.trim()}>Send</button>
        </div>
      </form>
    </>
  );
}

function TaskSessionView({ runtime, taskId, onBack }: { runtime: TeammateRuntime; taskId: string; onBack(): void }) {
  const state = useTeammate(runtime);
  const task = state.tasks[taskId];
  const [text, setText] = useState("");
  if (!task) return <p className="muted">That task is gone.</p>;
  const redirect = (event: FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if (!message) return;
    runtime.steer(taskId, message);
    setText("");
  };
  return (
    <>
      <div className="row">
        <button type="button" onClick={onBack}>Back to main chat</button>
        <strong>{task.title}</strong>
        <span className={`status status-${task.status}`}>{task.status}</span>
        {task.status === "running" || task.status === "queued" ? <button type="button" onClick={() => runtime.stop(taskId)}>Stop</button> : null}
      </div>
      <p className="muted small">This session has its own history. Stopping or redirecting it does not clear the main chat.</p>
      <ol className="transcript" aria-label="Task transcript">
        {task.history.map((message) => (
          <li key={message.id} className="turn">
            <span className="who">{label(message.role)}</span>
            <div className="bubble">{message.text}</div>
          </li>
        ))}
      </ol>
      {task.report ? <p className="notice">Report: {task.report}</p> : null}
      <form className="composer" onSubmit={redirect}>
        <label htmlFor="steer" className="sr-only">Redirect this task</label>
        <textarea id="steer" rows={2} placeholder="Redirect this task…" value={text} onChange={(event) => setText(event.target.value)} />
        <div className="row">
          <span />
          <button type="submit" disabled={!text.trim()}>Redirect</button>
        </div>
      </form>
    </>
  );
}

function label(role: string, from?: string): string {
  if (role === "user") return "You";
  if (role === "peer") return from ?? "Agent";
  if (role === "progress") return "Progress";
  if (role === "report") return "Report";
  if (role === "system") return "System";
  return "Agent";
}
