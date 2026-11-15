
import type {MessagePart} from '../message';
import type {NativeEvent as SessionStreamEvent} from './event';
import {unsafeNumberSpans} from '../import-redact';
import {imageLinkText, isEmbeddedImage} from './claude-code';

/** What a rollout says about the agent that produced it. Collected while
 *  decoding because `turn_context` repeats per turn and the last one wins. */
export type CodexSpec = {
  llm?: string;
  reasoningEffort?: string;
};

export type CodexDecodeResult = {
  events: SessionStreamEvent[];
  spec: Partial<CodexSpec>;
  unattachedResult?: boolean;
};

const EMPTY: CodexDecodeResult = {events: [], spec: {}};

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function messageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => {
      const b = record(block);
      if (!b) return '';
      return str(b.text) || str(b.output_text);
    })
    .join('');
}

function imageMediaType(url: string): string {
  const data = /^data:([a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+)[;,]/.exec(url);
  if (data) return data[1]!.toLowerCase();
  const ext = /\.([a-zA-Z0-9]+)(?:[?#]|$)/.exec(url)?.[1]?.toLowerCase();
  const byExtension: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
  };
  return (ext && byExtension[ext]) || 'application/octet-stream';
}

function messageParts(content: unknown): {parts: MessagePart[]; text: string} {
  if (typeof content === 'string') {
    return content ? {parts: [{type: 'text', index: 0, text: content}], text: content} : {parts: [], text: ''};
  }
  if (!Array.isArray(content)) return {parts: [], text: ''};
  const parts: MessagePart[] = [];
  let text = '';
  for (const raw of content) {
    const b = record(raw);
    if (!b) continue;
    if (b.type === 'input_image' || b.type === 'image' || b.type === 'image_url') {
      const url = str(b.image_url) || str(record(b.image_url)?.url) || str(b.url);
      const declared = str(b.media_type) || str(b.mime_type);
      if (url && isEmbeddedImage(url)) parts.push({type: 'image', index: parts.length, media_type: declared || imageMediaType(url), uri: url});
      else if (url) parts.push({type: 'text', index: parts.length, text: imageLinkText(url)});
      continue;
    }
    const chunk = str(b.text) || str(b.output_text);
    if (!chunk) continue;
    text += chunk;
    const last = parts[parts.length - 1];
    if (last && last.type === 'text') last.text += chunk;
    else parts.push({type: 'text', index: parts.length, text: chunk});
  }
  return {parts, text};
}

function reasoningText(payload: Record<string, unknown>): string {
  const direct = str(payload.text);
  if (direct) return direct;
  const summary = payload.summary;
  if (typeof summary === 'string') return summary;
  if (Array.isArray(summary)) {
    return summary
      .map((entry) => (typeof entry === 'string' ? entry : str(record(entry)?.text)))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function callArgs(payload: Record<string, unknown>): Record<string, unknown> {
  const raw = payload.arguments;
  if (typeof raw === 'string' && raw.trim()) {
    if (unsafeNumberSpans(raw).length > 0) return {arguments: raw};
    try {
      const parsed = JSON.parse(raw);
      if (record(parsed)) return parsed as Record<string, unknown>;
      return {arguments: parsed};
    } catch {
      return {arguments: raw};
    }
  }
  return record(payload.action) ?? record(payload.input) ?? {};
}

const INJECTED_USER_OPENERS = [
  '# AGENTS.md instructions',
  '<INSTRUCTIONS>',
  '<codex_internal_context',
  '<in-app-browser-context',
  '<user_instructions>',
  '<environment_context>',
  '[Context: repo=',
];

function looksInjected(text: string): boolean {
  const head = text.trimStart();
  return INJECTED_USER_OPENERS.some((marker) => head.startsWith(marker));
}

function toolName(payload: Record<string, unknown>): string {
  const named = str(payload.name);
  if (named) return named;
  if (payload.type === 'local_shell_call') return 'shell';
  return str(payload.type) || 'tool';
}

function callIdOf(payload: Record<string, unknown>): string {
  return str(payload.call_id);
}

function callOrOwnId(payload: Record<string, unknown>): string {
  return str(payload.call_id) || str(payload.id);
}

/** Which subagent produced this line: Codex tags inter-agent traffic with an
 *  `author` task path (e.g. `/root/release_ready`); the root agent is `/root`.
 *  Null for the main thread. Forked subagent rollouts are separate files the
 *  importer links; this covers the inline case. */
export function codexSubagentOf(line: Record<string, unknown>): string | null {
  const p = typeof line.payload === 'object' && line.payload !== null ? (line.payload as Record<string, unknown>) : {};
  const author = typeof p.author === 'string' ? p.author : '';
  if (author && author !== '/root') return author;
  return null;
}

/** A rollout boundary in a concatenated import. `session_meta` opens each
 *  rollout the importer stitched together; `id` names it and `forkedFrom` is
 *  set when it is a forked subagent rather than the root session. The stream
 *  keeps the current rollout so every line of a forked segment — not just its
 *  messages — is attributed to the fork instead of reading as main-thread work.
 *  Null on any other line. */
export function codexRolloutBoundary(
  line: Record<string, unknown>,
): {id: string; forkedFrom: string | null} | null {
  if (str(line.type) !== 'session_meta') return null;
  const p = record(line.payload);
  if (!p) return null;
  const id = str(p.id) || str(p.session_id);
  if (!id) return null;
  const source = record(p.source);
  const spawn = record(source?.spawn) ?? record(record(source?.subagent)?.spawn);
  return {id, forkedFrom: str(p.forked_from_id) || str(spawn?.parent_thread_id) || null};
}

/** Decode one rollout line. Lines that carry no conversation return no events. */
export function decodeCodexLine(line: Record<string, unknown>): CodexDecodeResult {
  const type = str(line.type);
  const payload = record(line.payload);

  if (type === 'session_meta') {
    if (!payload) return EMPTY;
    return {
      events: [],
      spec: {},
    };
  }

  if (type === 'turn_context') {
    if (!payload) return EMPTY;
    return {
      events: [],
      spec: {
        llm: str(payload.model) || undefined,
        reasoningEffort: str(payload.effort) || str(payload.reasoning_effort) || undefined,
      },
    };
  }

  if (type === 'compacted') return {events: [], spec: {}};

  if (type !== 'event_msg' && type !== 'response_item') return EMPTY;
  if (!payload) return EMPTY;

  const kind = str(payload.type);

  if (kind === 'message') {
    const role = str(payload.role);
    if (role === 'developer' || role === 'system') return EMPTY;
    const {parts, text} = messageParts(payload.content);
    if (parts.length === 0) return EMPTY;
    if (role === 'user' && text.trim() && looksInjected(text)) return EMPTY;
    if (role === 'user') return {events: [{type: 'user.message', parts}], spec: {}};
    if (role === 'assistant') return {events: [{type: 'agent.message', parts}], spec: {}};
    return EMPTY;
  }

  if (kind === 'agent_message' || kind === 'agent_message_delta') {
    const text = messageText(payload.content) || str(payload.delta) || str(payload.text);
    if (!text) return EMPTY;
    const from = str(payload.author) || 'agent';
    const to = str(payload.recipient);
    return {events: [{type: 'agent.message', parts: [{type: 'text', index: 0, text: `[${from}${to ? ` → ${to}` : ''}]\n${text}`}]}], spec: {}};
  }

  if (kind === 'reasoning') {
    const text = reasoningText(payload);
    if (!text.trim()) return EMPTY;
    return {
      events: [
        {type: 'agent.reasoning', part: {type: 'reasoning', index: 0, text, redacted: false}},
      ],
      spec: {},
    };
  }

  if (kind === 'function_call' || kind === 'local_shell_call' || kind === 'custom_tool_call') {
    const id = callOrOwnId(payload);
    if (!id) return EMPTY;
    return {
      events: [
        {
          type: 'agent.tool_use',
          part: {
            type: 'tool_call',
            index: 0,
            call_id: id,
            tool_name: toolName(payload),
            args: callArgs(payload),
          },
        },
      ],
      spec: {},
    };
  }

  if (kind === 'function_call_output' || kind === 'custom_tool_call_output') {
    const id = callIdOf(payload);
    if (!id) return {
      events: [{type: 'agent.message', parts: [{type: 'text', index: 0,
        text: `[Imported tool output: ${str(payload.name) || 'unknown tool'}; source has no call ID]\n${typeof payload.output === 'string' ? payload.output : JSON.stringify(payload.output ?? '')}`}]}],
      spec: {}, unattachedResult: true,
    };
    const output = payload.output;
    const inner = record(output);
    const text =
      typeof output === 'string'
        ? output
        : inner && typeof inner.output === 'string'
          ? inner.output
          : JSON.stringify(output ?? '');
    const failed =
      (inner && inner.success === false) ||
      (record(inner?.metadata)?.exit_code !== undefined &&
        record(inner?.metadata)?.exit_code !== 0);
    return {
      events: [
        {
          type: 'agent.tool_result',
          part: {
            type: 'tool_result',
            index: 0,
            call_id: id,
            tool_name: '',
            status: failed ? 'error' : 'ok',
            result: {output: text},
          },
        },
      ],
      spec: {},
    };
  }

  if (kind === 'turn_aborted') {
    return {
      events: [
        {
          type: 'agent.status',
          part: {type: 'status', index: 0, level: 'idle', text: 'Turn interrupted'},
        },
      ],
      spec: {},
    };
  }

  if (type === 'response_item' && kind) {
    const text = JSON.stringify(line);
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return {
      events: [{type: 'agent.message', parts: [
        {type: 'text', index: 0, text: `Source record: ${kind} (this reader does not render it)`},
        {type: 'file', index: 1, name: 'source-record.json', media_type: 'application/json', data: btoa(binary), size_bytes: bytes.length},
      ]}],
      spec: {},
    };
  }
  return EMPTY;
}
