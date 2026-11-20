import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { AgentSkyClient } from "@agentsky/sdk";
import { isActivityItem, runIsOpen, sessionRunning, type ReducerState, type TranscriptItem } from "@agent/trace-store";
import { askClosure, askFillCanSubmit } from "@uikit/components/ask-card-model";
import { formatTokens } from "@uikit/components/metric-format";
import {
  apiClient, errorCode, errorText,
  type Artifact, type Connection, type FileRow, type Session, type SessionUsage, type Task, type TaskRequest, type Universe, type Whoami,
} from "./api";
import {
  beginSignIn, completeSignIn, forgetCredential, loadCredential, loadWorkspace, revokeCredential, saveCredential, saveWorkspace, validApiKey,
  type Credential, type KeyValueStore,
} from "./auth";
import type { StarterConfig } from "./config";
import { followSession, TranscriptFold } from "./transcript";
import { AgentsProduct, RuntimeSettings, teammateRuntime } from "./agents";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
/** Dollars as a balance or a charge reads: always cents, sub-cent charges to four places. */
export function formatUsd(value: number): string {
  return money.format(value);
}

export interface AppProps {
  config: StarterConfig;
  /** Endpoint settings this build refused; shown, never silently applied. */
  problems?: string[];
  store: KeyValueStore;
  fetch: typeof fetch;
  location: Pick<Location, "origin" | "pathname" | "search">;
  /** Sends the browser to the sign-in service. */
  navigate(url: string): void;
  /** Removes the sign-in answer from the address bar. */
  replaceUrl(url: string): void;
}

export function App(props: AppProps) {
  const { config, store } = props;
  const [credential, setCredential] = useState<Credential | null>(() => loadCredential(config, store));
  const [signInError, setSignInError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(() => /[?&](code|error)=/.test(props.location.search));

  useEffect(() => {
    if (!finishing) return;
    let live = true;
    completeSignIn(config, store, props.location.search, props.fetch)
      .then((next) => {
        if (!live || !next) return;
        saveCredential(config, store, next);
        setCredential(next);
      })
      .catch((error: unknown) => live && setSignInError(error instanceof Error ? error.message : String(error)))
      .finally(() => {
        if (!live) return;
        props.replaceUrl(`${props.location.origin}${props.location.pathname}`);
        setFinishing(false);
      });
    return () => { live = false; };
    // Runs once for the page the sign-in service sent the person back to.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onCredential = useCallback((next: Credential | null) => {
    if (next) saveCredential(config, store, next);
    else forgetCredential(config, store);
    setCredential(next);
  }, [config, store]);

  const signOut = useCallback(async () => {
    if (credential) await revokeCredential(config, credential, props.fetch);
    forgetCredential(config, store);
    setCredential(null);
  }, [config, credential, props.fetch, store]);

  return (
    <div className="app">
      {props.problems?.length ? (
        <div className="banner" role="alert">
          {props.problems.map((problem) => <div key={problem}>{problem}. Using AgentSky instead.</div>)}
        </div>
      ) : null}
      {finishing ? <Centered><p>Finishing sign-in…</p></Centered>
        : credential ? <Signed key={credential.kind} {...props} credential={credential} onCredential={onCredential} signOut={signOut} />
        : <SignIn {...props} error={signInError} onKey={(apiKey) => onCredential({ kind: "api_key", apiKey: apiKey.trim(), apiUrl: config.apiUrl })} />}
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <main className="centered">{children}</main>;
}

// ---------------------------------------------------------------------------
// Sign in
// ---------------------------------------------------------------------------

function SignIn(props: AppProps & { error: string | null; onKey(key: string): void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(props.error);
  useEffect(() => setError(props.error), [props.error]);
  const appSignIn = async () => {
    setBusy(true);
    try {
      props.navigate(await beginSignIn(props.config, props.store, props.location));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!validApiKey(key)) return setError("That does not look like an API key (ast_…).");
    props.onKey(key);
  };
  return (
    <Centered>
      <section className="card sign-in" aria-labelledby="sign-in-title">
        <h1 id="sign-in-title">{props.config.brand.name}</h1>
        <p className="muted">Chat with agents on AgentSky from your own web app.</p>
        {props.config.clientId ? (
          <button type="button" className="primary wide" onClick={appSignIn} disabled={busy}>Sign in with AgentSky</button>
        ) : (
          <p className="muted small">This build has no registered app. Paste an API key, or set <code>VITE_AGENTSKY_CLIENT_ID</code>.</p>
        )}
        <form onSubmit={submit} className="stack">
          <label htmlFor="api-key">API key (local development)</label>
          <input id="api-key" type="password" autoComplete="off" spellCheck={false} placeholder="ast_…" value={key} onChange={(event) => setKey(event.target.value)} />
          <button type="submit" className={props.config.clientId ? "" : "primary"}>Use API key</button>
        </form>
        {error ? <p role="alert" className="error">{error}</p> : null}
        <p className="muted small">Talking to {new URL(props.config.apiUrl).host}</p>
      </section>
    </Centered>
  );
}

// ---------------------------------------------------------------------------
// Signed in: workspace, sessions, the open session
// ---------------------------------------------------------------------------

type SignedProps = AppProps & { credential: Credential; onCredential(next: Credential | null): void; signOut(): Promise<void> };

function useConnection(props: SignedProps): Connection {
  const ref = useRef<Connection | null>(null);
  if (!ref.current) ref.current = { config: props.config, credential: props.credential, fetch: props.fetch, onCredential: props.onCredential };
  ref.current.credential = props.credential;
  return ref.current;
}

function Signed(props: SignedProps) {
  const connection = useConnection(props);
  const base = useMemo(() => apiClient(connection), [connection]);
  const [whoami, setWhoami] = useState<Whoami | null>(null);
  const [universes, setUniverses] = useState<Universe[] | null>(null);
  const [workspace, setWorkspace] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const me = await base.GET("/whoami");
      if (!live) return;
      if (me.error || !me.data) {
        if (me.response.status === 401) return props.onCredential(null);
        return setError(errorText(me.error, "Could not read who you are."));
      }
      setWhoami(me.data);
      let list: Universe[] = [];
      const listed = await base.GET("/universes");
      if (listed.data) list = listed.data.universes;
      // An app acts only in the workspace the person chose at consent, and cannot list others.
      if (!list.length && me.data.universe.slug) list = [{ slug: me.data.universe.slug, name: me.data.universe.name, isPersonal: me.data.universe.isPersonal }];
      if (!list.length && !listed.error) {
        const slug = `starter-${Math.random().toString(36).slice(2, 8)}`;
        const created = await base.POST("/universes", { body: { slug, name: "Starter" } });
        if (created.data) list = [created.data as unknown as Universe];
        else return live && setError(errorText(created.error, "Could not create a workspace."));
      }
      if (!live) return;
      setUniverses(list);
      const saved = loadWorkspace(props.config, props.store);
      const chosen = list.find((u) => u.slug === saved) ?? list.find((u) => u.isDefault) ?? list.find((u) => u.slug === me.data!.universe.slug) ?? list[0];
      if (chosen?.slug) setWorkspace(chosen.slug);
    })().catch((failure: unknown) => live && setError(failure instanceof Error ? failure.message : "Could not reach AgentSky."));
    return () => { live = false; };
    // Read once per credential connection; config, store and onCredential are stable for its life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);

  const choose = (slug: string) => {
    saveWorkspace(props.config, props.store, slug);
    setWorkspace(slug);
  };

  return (
    <>
      <header className="topbar">
        <strong className="brand">{props.config.brand.name}</strong>
        {universes && workspace ? (
          <label className="workspace">
            <span className="sr-only">Workspace</span>
            <select aria-label="Workspace" value={workspace} onChange={(event) => choose(event.target.value)}>
              {universes.map((u) => <option key={u.slug} value={u.slug}>{u.name || u.slug}</option>)}
            </select>
          </label>
        ) : null}
        <span className="spacer" />
        {workspace ? <Balance connection={connection} workspace={workspace} /> : null}
        {whoami ? <span className="muted small who" title={whoami.user.email}>{whoami.user.name || whoami.user.email}</span> : null}
        <button type="button" onClick={() => void props.signOut()}>Sign out</button>
      </header>
      {error ? <Centered><p role="alert" className="error">{error}</p></Centered>
        : workspace ? <WorkspaceView key={workspace} connection={connection} workspace={workspace} store={props.store} />
        : <Centered><p>Loading your workspace…</p></Centered>}
    </>
  );
}

function Balance({ connection, workspace }: { connection: Connection; workspace: string }) {
  const sky = useMemo(() => apiClient(connection, workspace), [connection, workspace]);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    sky.GET("/billing").then(({ data, error, response }) => {
      if (!live) return;
      if (data) setText(formatUsd(data.balance_usd));
      else setText(response.status === 403 ? "n/a" : errorText(error, "—"));
    }, () => live && setText("—"));
    return () => { live = false; };
  }, [sky]);
  return <span className="balance" aria-label="Balance">Balance {text ?? "…"}</span>;
}

function WorkspaceView({ connection, workspace, store }: { connection: Connection; workspace: string; store: KeyValueStore }) {
  const sky = useMemo(() => apiClient(connection, workspace), [connection, workspace]);
  const teammates = useMemo(
    () => teammateRuntime(connection.config.brand.storageKey, workspace, store, import.meta.env as Record<string, string | undefined>),
    [connection.config.brand.storageKey, store, workspace],
  );
  const [product, setProduct] = useState<"sessions" | "agents">("sessions");
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [tab, setTab] = useState<"sessions" | "chat" | "details">("chat");
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    // A request that never reaches the API (offline, or the page closing) rejects; it reads as a failed list, not a crash.
    const answer = await sky.GET("/sessions", { params: { query: { limit: 30 } } }).catch((failure: unknown) => ({ data: undefined, error: failure }));
    const { data, error: failure } = answer;
    if (data) setSessions(data.sessions);
    else setError(errorText(failure, "Could not list sessions."));
    return data?.sessions ?? [];
  }, [sky]);

  useEffect(() => {
    void refresh().then((list) => setOpen((current) => current ?? list[0]?.id ?? null));
  }, [refresh]);

  return (
    <div className="workspace">
      <div className="product-switch">
        <div className="row" role="tablist" aria-label="Workspace views">
          <button type="button" aria-pressed={product === "sessions"} onClick={() => setProduct("sessions")}>Sessions</button>
          <button type="button" aria-pressed={product === "agents"} onClick={() => setProduct("agents")}>Agents</button>
        </div>
        <RuntimeSettings runtime={teammates} />
      </div>
      {product === "agents" ? <AgentsProduct sky={sky} runtime={teammates} /> : (
    <div className={`layout tab-${tab}`}>
      <nav className="tabs" aria-label="Views">
        {(["sessions", "chat", "details"] as const).map((name) => (
          <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)}>{name[0]!.toUpperCase() + name.slice(1)}</button>
        ))}
      </nav>
      <aside className="sessions pane" aria-label="Sessions">
        <NewSession sky={sky} onCreated={async (session) => { await refresh(); setOpen(session.id ?? null); setTab("chat"); }} />
        {error ? <p role="alert" className="error">{error}</p> : null}
        <ul className="session-list">
          {(sessions ?? []).map((session) => (
            <li key={session.id}>
              <button type="button" aria-current={session.id === open} onClick={() => { setOpen(session.id ?? null); setTab("chat"); }}>
                <span className="title">{session.title || "Untitled session"}</span>
                <span className={`status status-${session.status}`}>{session.status}</span>
              </button>
            </li>
          ))}
          {sessions && !sessions.length ? <li className="muted small">No sessions yet.</li> : null}
        </ul>
      </aside>
      {open ? <SessionView key={open} sky={sky} apiUrl={connection.config.apiUrl} fetch={connection.fetch} sessionId={open} onChanged={refresh} />
        : <section className="chat pane"><p className="muted empty">Create a session to start.</p></section>}
    </div>
      )}
    </div>
  );
}

function NewSession({ sky, onCreated }: { sky: AgentSkyClient; onCreated(session: Session): void | Promise<void> }) {
  const [agents, setAgents] = useState<Array<{ value: string; label: string }>>([]);
  const [agent, setAgent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      const own = await sky.GET("/agents");
      let list = (own.data?.agents ?? []).filter((a) => !a.archived).map((a) => ({ value: a.id ?? "", label: a.displayName || a.name || a.id || "agent" }));
      if (!list.length) {
        const catalog = await sky.GET("/catalog/agents");
        list = (catalog.data?.agents ?? []).slice(0, 20).map((a) => ({ value: `@${a.handle}`, label: a.name || a.handle }));
      }
      if (!live) return;
      setAgents(list);
      setAgent((current) => current || list[0]?.value || "");
    })().catch(() => live && setError("Could not list agents."));
    return () => { live = false; };
  }, [sky]);
  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!agent) return;
    setBusy(true);
    setError(null);
    const { data, error: failure } = await sky.POST("/sessions", {
      body: { agent, title: "New session" },
      params: { header: { "Idempotency-Key": crypto.randomUUID() } },
    });
    setBusy(false);
    if (data?.session) await onCreated(data.session);
    else setError(errorText(failure, "Could not create a session."));
  };
  return (
    <form className="new-session stack" onSubmit={create}>
      <label htmlFor="agent">Agent</label>
      <select id="agent" value={agent} onChange={(event) => setAgent(event.target.value)}>
        {agents.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
      </select>
      <button type="submit" className="primary" disabled={busy || !agent}>New session</button>
      {error ? <p role="alert" className="error">{error}</p> : null}
    </form>
  );
}

// ---------------------------------------------------------------------------
// One Session: transcript, composer, runs, questions, files, usage
// ---------------------------------------------------------------------------

type Run = { id?: string; status?: string; retry_of?: string };

function SessionView({ sky, apiUrl, fetch, sessionId, onChanged }: { sky: AgentSkyClient; apiUrl: string; fetch: typeof globalThis.fetch; sessionId: string; onChanged(): void }) {
  const fold = useMemo(() => new TranscriptFold(), []);
  const [state, setState] = useState<ReducerState>(fold.state);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const bump = useCallback(() => setRevision((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    // In the browser the stream opens with a single-use ticket, so the long-lived request carries no credential.
    void followSession(sky, sessionId, fold, () => { setState(fold.state); setStreamError(null); }, controller.signal, {
      apiUrl,
      fetch,
      onError: (failure) => setStreamError(errorText(failure, "The live stream dropped; reconnecting…")),
    });
    return () => controller.abort();
  }, [apiUrl, fetch, fold, sessionId, sky]);

  // Runs, questions, files and usage are re-read when a turn starts or ends, and after anything this view sends.
  // Running while any run the fold holds is open (the shared rule the Web and Mac apps draw from).
  const busy = sessionRunning(null, state.runs);
  const runKey = `${busy}|${(state.runs ?? []).map((run) => `${run.runId}:${run.state}`).join(",")}`;
  useEffect(() => { bump(); }, [runKey, bump]);
  useEffect(() => { if (!busy) onChanged(); }, [busy, onChanged]);
  const asked = state.items.some((item) => isActivityItem(item) && item.kind === "tool" && item.toolName === "ask_user" && !item.done);
  useEffect(() => { if (asked) bump(); }, [asked, bump]);

  return (
    <>
      <section className="chat pane" aria-label="Conversation">
        <Transcript items={state.items} />
        {busy ? <p className="working" role="status">{state.status ?? "Working…"}</p> : null}
        {state.error && !state.items.some((item) => isActivityItem(item) && item.kind === "notice" && item.text === state.error!.message)
          ? <p role="alert" className="error">{state.error.message}</p> : null}
        {streamError ? <p className="muted small">{streamError}</p> : null}
        <Questions sky={sky} sessionId={sessionId} revision={revision} onAnswered={bump} />
        <Composer sky={sky} sessionId={sessionId} fold={fold} busy={busy} openRuns={(state.runs ?? []).filter(runIsOpen).map((r) => r.runId)}
          onSent={() => { setState(fold.state); bump(); }} />
      </section>
      <aside className="details pane" aria-label="Details">
        <Runs sky={sky} sessionId={sessionId} revision={revision} onChanged={bump} />
        <Files sky={sky} sessionId={sessionId} revision={revision} />
        <Usage sky={sky} sessionId={sessionId} revision={revision} />
      </aside>
    </>
  );
}

function textOf(item: Extract<TranscriptItem, { role: "user" | "agent" }>): string {
  return item.parts.map((part) => ("text" in part && typeof part.text === "string" ? part.text : "")).filter(Boolean).join("\n");
}

function Transcript({ items }: { items: readonly TranscriptItem[] }) {
  const end = useRef<HTMLDivElement | null>(null);
  useEffect(() => { end.current?.scrollIntoView?.({ block: "nearest" }); }, [items.length]);
  if (!items.length) return <p className="muted empty">Send a message to start.</p>;
  return (
    <ol className="transcript" aria-label="Transcript">
      {items.map((item) => {
        if (!isActivityItem(item)) {
          const text = textOf(item);
          if (!text) return null;
          return (
            <li key={item.key} className={`turn turn-${item.role}`} data-run={item.runId}>
              <span className="who">{item.role === "user" ? (item.actor?.name ?? "You") : "Agent"}</span>
              <div className="bubble">{text}</div>
              {item.stopped ? <span className="muted small">Stopped</span> : null}
            </li>
          );
        }
        if (item.kind === "reasoning") {
          return item.text ? <li key={item.key} className="activity"><details><summary>Thinking</summary><div className="pre">{item.text}</div></details></li> : null;
        }
        if (item.kind === "tool") {
          const label = item.toolName === "ask_user" ? "Asked a question" : item.toolName;
          return (
            <li key={item.key} className="activity tool">
              <span className={`dot ${item.done ? (item.status === "error" ? "bad" : "ok") : "live"}`} aria-hidden />
              <span>{label}</span>
              <span className="muted small">{item.done ? (item.status === "error" ? "failed" : "done") : "running"}</span>
            </li>
          );
        }
        if (item.kind === "notice") return <li key={item.key} className={`notice notice-${item.notice}`}>{item.text}</li>;
        if (item.kind === "goal") return <li key={item.key} className="notice">Goal {item.event}{item.text ? `: ${item.text}` : ""}</li>;
        return null;
      })}
      <div ref={end} />
    </ol>
  );
}

function Composer(props: { sky: AgentSkyClient; sessionId: string; fold: TranscriptFold; busy: boolean; openRuns: string[]; onSent(): void }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if (!message) return;
    setSending(true);
    setError(null);
    const { data, error: failure } = await props.sky.POST("/sessions/{id}/events", {
      params: { path: { id: props.sessionId } },
      body: { events: [{ type: "user.message", content: [{ type: "text", text: message }] }] },
    });
    setSending(false);
    if (!data) return setError(errorCode(failure) === "insufficient_credits" ? "Your balance is too low. Add credit on AgentSky, then send again." : errorText(failure, "Could not send."));
    // The live stream never carries a person's own message: the echo is its history row.
    for (const echo of data.data) props.fold.add(echo);
    setText("");
    props.onSent();
  };
  const stop = async () => {
    const { error: failure } = await props.sky.POST("/sessions/{id}/interrupt", {
      params: { path: { id: props.sessionId } },
      body: props.openRuns.length === 1 ? { run_id: props.openRuns[0]! } : {},
    });
    if (failure) setError(errorText(failure, "Could not stop."));
    props.onSent();
  };
  return (
    <form className="composer" onSubmit={send}>
      <label htmlFor="message" className="sr-only">Message</label>
      <textarea id="message" rows={2} placeholder="Message the agent…" value={text} onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
      <div className="row">
        {error ? <span role="alert" className="error small">{error}</span> : <span />}
        {props.busy ? <button type="button" onClick={() => void stop()}>Stop</button> : null}
        <button type="submit" className="primary" disabled={sending || !text.trim()}>Send</button>
      </div>
    </form>
  );
}

function Questions({ sky, sessionId, revision, onAnswered }: { sky: AgentSkyClient; sessionId: string; revision: number; onAnswered(): void }) {
  const [task, setTask] = useState<Task | null>(null);
  useEffect(() => {
    let live = true;
    sky.GET("/tasks/{id}", { params: { path: { id: sessionId }, query: { by: "session" } } })
      .then(({ data }) => live && setTask(data?.task ?? null), () => undefined);
    return () => { live = false; };
  }, [revision, sessionId, sky]);
  const open = (task?.requests ?? []).filter((request) => request.session_id === sessionId && !askClosure({ expiresAt: request.due_at }, Date.now()));
  if (!task || !open.length) return null;
  return <>{open.map((request) => <QuestionCard key={request.id} sky={sky} taskId={task.id ?? sessionId} request={request} onAnswered={onAnswered} />)}</>;
}

function QuestionCard({ sky, taskId, request, onAnswered }: { sky: AgentSkyClient; taskId: string; request: TaskRequest; onAnswered(): void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [answered, setAnswered] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answer = async (body: { option_id: string } | { text: string }, shown: string) => {
    setBusy(true);
    setError(null);
    const { data, error: failure } = await sky.POST("/tasks/{id}/requests/{request_id}/answer", {
      params: { path: { id: taskId, request_id: request.id } },
      body,
    });
    setBusy(false);
    if (!data) return setError(errorText(failure, "Could not answer."));
    setAnswered(shown);
    onAnswered();
  };
  const files = request.input?.type === "files";
  return (
    <section className="card question" aria-label="Question">
      <p className="question-text">{request.question}</p>
      {answered ? <p className="muted">You answered: {answered}</p> : (
        <>
          {request.options.length ? (
            <div className="options">
              {request.options.map((option) => (
                <button key={option.id} type="button" disabled={busy} title={option.description} onClick={() => void answer({ option_id: option.id }, option.label)}>{option.label}</button>
              ))}
            </div>
          ) : null}
          {request.allow_free_text ? (
            <form className="row" onSubmit={(event) => { event.preventDefault(); if (askFillCanSubmit({ value, busy })) void answer({ text: value.trim() }, value.trim()); }}>
              <label htmlFor={`answer-${request.id}`} className="sr-only">Your answer</label>
              <input id={`answer-${request.id}`} value={value} onChange={(event) => setValue(event.target.value)} placeholder="Type an answer" />
              <button type="submit" disabled={!askFillCanSubmit({ value, busy })}>Answer</button>
            </form>
          ) : null}
          {files ? <p className="muted small">This question asks for files; answer it in AgentSky.</p> : null}
        </>
      )}
      {error ? <p role="alert" className="error small">{error}</p> : null}
    </section>
  );
}

function Runs({ sky, sessionId, revision, onChanged }: { sky: AgentSkyClient; sessionId: string; revision: number; onChanged(): void }) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    sky.GET("/runs", { params: { query: { session_id: sessionId, limit: 10 } } }).then(({ data, error, response }) => {
      if (!live) return;
      if (data) { setRuns(data.data as Run[]); setNote(null); } else { setRuns([]); setNote(response.status === 403 ? "Runs are not available to this sign-in." : errorText(error, "Runs unavailable.")); }
    }, () => undefined);
    return () => { live = false; };
  }, [revision, sessionId, sky]);
  const stop = async (run: string) => {
    const { error } = await sky.POST("/sessions/{id}/interrupt", { params: { path: { id: sessionId } }, body: { run_id: run } });
    setNote(error ? errorText(error, "Could not stop.") : null);
    onChanged();
  };
  const retry = async (run: string) => {
    const { error } = await sky.POST("/runs/{id}/retry", { params: { path: { id: run }, header: { "Idempotency-Key": `retry-${run}` } } });
    setNote(error ? errorText(error, "Could not retry.") : null);
    onChanged();
  };
  return (
    <section className="panel" aria-label="Runs">
      <h2>Runs</h2>
      {note ? <p className="muted small">{note}</p> : null}
      <ul className="rows">
        {(runs ?? []).map((run) => {
          const id = run.id ?? "";
          const active = ["queued", "running", "waiting_input", "stopping"].includes(run.status ?? "");
          const retryable = ["failed", "interrupted"].includes(run.status ?? "");
          return (
            <li key={id} aria-label={`Run ${id}`}>
              <code className="small">{id}</code>
              <span className={`status status-${run.status}`}>{run.status}</span>
              {active ? <button type="button" onClick={() => void stop(id)}>Stop run</button> : null}
              {retryable ? <button type="button" onClick={() => void retry(id)}>Retry run</button> : null}
            </li>
          );
        })}
        {runs && !runs.length && !note ? <li className="muted small">No runs yet.</li> : null}
      </ul>
    </section>
  );
}

function Files({ sky, sessionId, revision }: { sky: AgentSkyClient; sessionId: string; revision: number }) {
  const [files, setFiles] = useState<FileRow[]>([]);
  const [entries, setEntries] = useState<Array<{ name?: string; type?: string; size?: number }>>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    const missing: string[] = [];
    Promise.all([
      sky.GET("/files", { params: { query: { scope_id: sessionId, limit: 50 } } }).then(({ data, response }) => data ? setFiles(data.data) : missing.push(`files (${response.status})`)),
      sky.GET("/sessions/{id}/workspace/files", { params: { path: { id: sessionId } } }).then(({ data, response }) => data ? setEntries(data.entries ?? []) : missing.push(`workspace (${response.status})`)),
      sky.GET("/artifacts", { params: { query: { task_id: sessionId } } }).then(({ data, response }) => data ? setArtifacts((data.artifacts ?? []) as Artifact[]) : missing.push(`artifacts (${response.status})`)),
    ]).then(() => live && setNotes(missing), () => undefined);
    return () => { live = false; };
  }, [revision, sessionId, sky]);
  const download = async (file: FileRow) => {
    const { data } = await sky.GET("/files/{file_id}/content", { params: { path: { file_id: file.id } }, parseAs: "blob" });
    if (!data) return;
    const url = URL.createObjectURL(data as Blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return (
    <section className="panel" aria-label="Files and artifacts">
      <h2>Files and artifacts</h2>
      <ul className="rows">
        {artifacts.map((artifact) => (
          <li key={artifact.id}>
            <span className="tag">artifact</span>
            {artifact.share_url ? <a href={artifact.share_url} target="_blank" rel="noreferrer">{artifact.name}</a> : <span>{artifact.name}</span>}
          </li>
        ))}
        {files.map((file) => (
          <li key={file.id}>
            <span className="tag">file</span>
            {file.downloadable ? <button type="button" className="link" onClick={() => void download(file)}>{file.filename}</button> : <span>{file.filename}</span>}
            <span className="muted small">{Math.max(1, Math.round(file.size_bytes / 1024))} KB</span>
          </li>
        ))}
        {entries.map((entry) => (
          <li key={`ws-${entry.name}`}>
            <span className="tag">{entry.type === "directory" ? "folder" : "workspace"}</span>
            <span>{entry.name}</span>
          </li>
        ))}
        {!artifacts.length && !files.length && !entries.length ? <li className="muted small">Nothing yet.</li> : null}
      </ul>
      {notes.length ? <p className="muted small">Not available: {notes.join(", ")}</p> : null}
    </section>
  );
}

function Usage({ sky, sessionId, revision }: { sky: AgentSkyClient; sessionId: string; revision: number }) {
  const [usage, setUsage] = useState<SessionUsage | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    sky.GET("/sessions/{id}/usage", { params: { path: { id: sessionId } } }).then(({ data }) => live && data && setUsage(data), () => undefined);
    sky.GET("/billing").then(({ data }) => live && data && setBalance(data.balance_usd), () => undefined);
    return () => { live = false; };
  }, [revision, sessionId, sky]);
  const totals = usage?.totals;
  return (
    <section className="panel" aria-label="Usage">
      <h2>Usage</h2>
      <dl className="metrics">
        <div><dt>This session</dt><dd>{totals ? formatUsd(totals.billedCostUsd ?? 0) : "…"}</dd></div>
        <div><dt>Tokens</dt><dd>{totals ? formatTokens((totals.inputTokens ?? 0) + (totals.outputTokens ?? 0)) : "…"}</dd></div>
        <div><dt>Turns</dt><dd>{totals?.turns ?? "…"}</dd></div>
        <div><dt>Balance</dt><dd>{balance === null ? "n/a" : formatUsd(balance)}</dd></div>
      </dl>
    </section>
  );
}
