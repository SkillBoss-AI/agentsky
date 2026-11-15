// Terminal rendering for §7.3 stream events.
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const red = (s: string) => `\x1b[31m${s}\x1b[0m`;
const cyan = (s: string) => `\x1b[36m${s}\x1b[0m`;

function clip(value: unknown, max = 120): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export type EventRenderer = (event: string | undefined, data: Record<string, unknown>) => void;

type Writer = { write(text: string): unknown };

/** One stream's renderer. The live stream can deliver the same event twice (the
 *  runtime's frame and the stored row share an id), so an id is printed once.
 *  Consecutive fragments of one streamed reply (same `stream_id`) print on one
 *  line instead of a line each. */
export function createEventRenderer(out: Writer = process.stdout): EventRenderer {
  const seen = new Set<string>();
  let openStream: string | null = null;
  const closeLine = () => {
    if (openStream === null) return;
    out.write("\n");
    openStream = null;
  };
  return (event, data) => {
    const id = typeof data.id === "string" ? data.id : undefined;
    if (id) {
      if (seen.has(id)) return;
      seen.add(id);
    }
    if (event !== "agent.message") {
      if (event && event !== "keepalive") closeLine();
      renderOther(event, data);
      return;
    }
    const parts = Array.isArray(data.parts) ? (data.parts as { stream_id?: unknown }[]) : [];
    const streamId = typeof parts[0]?.stream_id === "string" ? parts[0].stream_id : null;
    const text = String(data.text ?? "");
    if (streamId === null) {
      closeLine();
      out.write(`${text}\n`);
    } else {
      if (openStream !== streamId) closeLine();
      out.write(text);
      openStream = streamId;
    }
  };
}

function renderOther(event: string | undefined, data: Record<string, unknown>): void {
  const part = data.part as Record<string, unknown> | undefined;
  switch (event) {
    case "agent.reasoning":
      console.log(dim(`· ${clip(part?.text ?? "")}`));
      break;
    case "agent.tool_use":
      console.log(dim(`→ ${String(part?.tool_name ?? "tool")}(${clip(part?.args ?? {}, 80)})`));
      break;
    case "agent.tool_result":
      console.log(dim(`← ${String(part?.tool_name ?? "tool")} ${String(part?.status ?? "")}`));
      break;
    case "agent.status":
      console.log(dim(`… ${String(part?.level ?? "")} ${String(part?.text ?? "")}`.trim()));
      break;
    case "user.interrupt":
      console.log(dim("⏹ interrupting"));
      break;
    case "session.error": {
      const error = data.error as Record<string, unknown> | undefined;
      const message = String(error?.message ?? error?.type ?? "unknown");
      if (error?.retry_status === "retrying") console.error(dim(`retrying: ${message}`));
      else console.error(red(`error: ${message}`));
      break;
    }
    case "session.status_terminated":
      console.log(dim("session terminated"));
      break;
    default:
      break; // session.status_running / session.status_idle / keepalive: control flow, not output
  }
}
