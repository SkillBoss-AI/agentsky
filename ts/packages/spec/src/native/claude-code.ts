
import type {MessagePart} from '../message';
import type {NativeEvent as SessionStreamEvent} from './event';
import {isImageCompanion, isInjectedTurn, triage} from './triage';

const INTERRUPT_MARKERS = [
  '[Request interrupted by user',
  'Tool use was rejected',
];

export type DecodeNote =
  | {kind: 'dropped'; reason: string}
  | {kind: 'unsupported'; reason: string}
  | {kind: 'interrupted'}
  | {kind: 'image-companion'; count: number};

/** What a Claude Code line says about the agent that wrote it: `model` sits on
 *  every assistant line, `effort` beside it. Collected per line so the stream
 *  can keep the latest — the landing offers them as the default selection. */
export type ClaudeSpecFragment = {
  llm?: string;
  reasoningEffort?: string;
};

export type DecodeResult = {
  events: SessionStreamEvent[];
  notes: DecodeNote[];
  spec?: ClaudeSpecFragment;
};

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function basename(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] ?? path;
}

function guessMediaType(name: string): string {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const map: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    pdf: 'application/pdf', json: 'application/json', csv: 'text/csv',
    md: 'text/markdown', html: 'text/html', css: 'text/css',
    js: 'text/javascript', ts: 'text/typescript', tsx: 'text/typescript', py: 'text/x-python',
  };
  return map[ext] ?? 'text/plain';
}

function looksInterrupted(blocks: readonly unknown[]): boolean {
  return blocks.some((block) => {
    if (typeof block !== 'object' || block === null) return false;
    const text = textOf((block as {text?: unknown}).text);
    return INTERRUPT_MARKERS.some((marker) => text.includes(marker));
  });
}

function imageBlockToPart(block: Record<string, unknown>, index: number): MessagePart | null {
  const source =
    typeof block.source === 'object' && block.source !== null
      ? (block.source as Record<string, unknown>)
      : {};
  const data = textOf(source.data);
  const uri = textOf(source.url) || textOf((block as {url?: unknown}).url);
  if (!data && !uri) return null;
  const embedded = uri && isEmbeddedImage(uri) ? uri : '';
  if (!data && !embedded) return {type: 'text', index, text: imageLinkText(uri)};
  return {
    type: 'image',
    index,
    media_type: textOf(source.media_type) || imageMediaType(embedded || uri || `data:${textOf(source.type)};`),
    ...(embedded ? {uri: embedded} : {}),
    ...(data ? {data} : {}),
  };
}

function documentBlockToPart(block: Record<string, unknown>, index: number): MessagePart | null {
  const source =
    typeof block.source === 'object' && block.source !== null
      ? (block.source as Record<string, unknown>)
      : {};
  const mediaType = textOf(source.media_type) || 'application/pdf';
  const name = textOf(block.title) || `document.${mediaType === 'application/pdf' ? 'pdf' : mediaType === 'text/plain' ? 'txt' : 'bin'}`;
  if (source.type === 'base64' && textOf(source.data)) {
    const data = textOf(source.data);
    return {type: 'file', index, name, media_type: mediaType, data, size_bytes: Math.floor(data.replace(/=+$/, '').length * 3 / 4)};
  }
  if (source.type === 'text' && textOf(source.data)) {
    const bytes = new TextEncoder().encode(textOf(source.data));
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return {type: 'file', index, name, media_type: 'text/plain', data: btoa(binary), size_bytes: bytes.length};
  }
  const url = textOf(source.url);
  return url ? {type: 'text', index, text: remoteLinkText('document', url)} : null;
}

/** Bytes the transcript carries itself — a data URL — as opposed to a URL
 *  somewhere else that a renderer would have to fetch. */
export function isEmbeddedImage(url: string): boolean {
  return /^data:/i.test(url);
}

/** How a remote image the transcript only linked to is carried: as the link. */
export function imageLinkText(url: string): string {
  return remoteLinkText('image', url);
}

/** How any remote media a transcript only linked to is carried: as the link,
 *  so nothing fetches a transcript-controlled URL just because the import
 *  was opened. */
export function remoteLinkText(kind: string, url: string): string {
  return `[${kind} not carried, linked at ${url}]`;
}

/** A message part whose media lives only at a remote URI becomes the link it
 *  is; a part carrying its own bytes keeps them and loses the remote URI; a
 *  data URI passes through unchanged. Attached content is never discarded,
 *  and a transcript-controlled address is never left where a renderer would
 *  fetch it. */
export function inertRemotePart(part: MessagePart): MessagePart {
  if (part.type !== 'image' && part.type !== 'file' && part.type !== 'video') return part;
  const uri = part.uri ?? undefined;
  const data = part.data ?? undefined;
  const thumbnail = part.type === 'video' ? part.thumbnail_uri ?? undefined : undefined;
  if (!uri && !thumbnail) return part;
  let next: MessagePart = part;
  if (uri && !isEmbeddedImage(uri)) {
    if (!data) return {type: 'text', index: part.index, text: remoteLinkText(part.type, uri)};
    const {uri: _dropped, ...rest} = next as Extract<MessagePart, {type: 'image' | 'file' | 'video'}>;
    next = rest as MessagePart;
  }
  if (thumbnail && !isEmbeddedImage(thumbnail)) {
    const {thumbnail_uri: _dropped, ...rest} = next as Extract<MessagePart, {type: 'video'}>;
    next = rest as MessagePart;
  }
  return next;
}

export function imageMediaType(url: string): string {
  const data = /^data:([a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+)[;,]/.exec(url);
  if (data) return data[1]!.toLowerCase();
  const ext = /\.([a-zA-Z0-9]+)(?:[?#]|$)/.exec(url)?.[1]?.toLowerCase();
  const byExtension: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
  };
  return (ext && byExtension[ext]) || 'application/octet-stream';
}

function assistantParts(blocks: readonly unknown[]): {
  parts: MessagePart[];
  calls: SessionStreamEvent[];
} {
  const parts: MessagePart[] = [];
  const calls: SessionStreamEvent[] = [];
  blocks.forEach((raw, index) => {
    if (typeof raw !== 'object' || raw === null) return;
    const block = raw as Record<string, unknown>;
    switch (block.type) {
      case 'text': {
        const text = textOf(block.text);
        if (text) parts.push({type: 'text', index, text});
        return;
      }
      case 'thinking': {
        const text = textOf(block.thinking);
        if (text) parts.push({type: 'reasoning', index, text, redacted: false});
        return;
      }
      case 'image': {
        const part = imageBlockToPart(block, index);
        if (part) parts.push(part);
        return;
      }
      case 'tool_use': {
        calls.push({
          type: 'agent.tool_use',
          part: {
            type: 'tool_call',
            index,
            call_id: textOf(block.id),
            tool_name: textOf(block.name),
            args: (block.input as Record<string, unknown>) ?? {},
          },
        });
        return;
      }
      default:
        return;
    }
  });
  return {parts, calls};
}

function toolResults(blocks: readonly unknown[]): SessionStreamEvent[] {
  const out: SessionStreamEvent[] = [];
  blocks.forEach((raw, index) => {
    if (typeof raw !== 'object' || raw === null) return;
    const block = raw as Record<string, unknown>;
    if (block.type !== 'tool_result') return;
    const content = block.content;
    const output =
      typeof content === 'string' ? content : content === undefined ? '' : JSON.stringify(content);
    out.push({
      type: 'agent.tool_result',
      part: {
        type: 'tool_result',
        index,
        call_id: textOf(block.tool_use_id),
        tool_name: '',
        status: block.is_error === true ? 'error' : 'ok',
        result: {output},
      },
    });
  });
  return out;
}

/** Which subagent produced this line: Claude Code marks a subagent turn with
 *  `isSidechain: true` and an `agentId`; the same session id is shared with the
 *  parent, so `agentId` is the stable channel key. Null on the main thread. */
export function claudeSubagentOf(line: Record<string, unknown>): string | null {
  if (line.isSidechain !== true) return null;
  return typeof line.agentId === 'string' && line.agentId ? line.agentId : 'sidechain';
}

const RENDERED_BLOCKS = new Set(['text', 'thinking', 'image', 'document', 'tool_use', 'tool_result']);

function unsupportedBlock(content: unknown): boolean {
  if (!Array.isArray(content)) return false;
  return content.some((raw) => {
    if (typeof raw !== 'object' || raw === null) return false;
    const type = (raw as Record<string, unknown>).type;
    return typeof type === 'string' && !RENDERED_BLOCKS.has(type);
  });
}

function preservedAsJson(label: string, filename: string, payload: unknown, reason: string): DecodeResult {
  const text = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return {
    events: [{type: 'agent.message', parts: [
      {type: 'text', index: 0, text: label},
      {type: 'file', index: 1, name: filename, media_type: 'application/json', data: btoa(binary), size_bytes: bytes.length},
    ]}],
    notes: [{kind: 'unsupported', reason}],
  };
}

export function decodeLine(line: Record<string, unknown>): DecodeResult {
  const verdict = triage(line);
  if (!verdict.keep) return {events: [], notes: [{kind: 'dropped', reason: verdict.reason}]};

  const type = line.type;

  if (type === 'attachment') {
    const payload =
      typeof line.attachment === 'object' && line.attachment !== null
        ? (line.attachment as Record<string, unknown>)
        : line;
    if (payload.type === 'queued_command') {
      const text = textOf(payload.prompt);
      if (!text) return {events: [], notes: []};
      return {
        events: [{type: 'user.message', parts: [{type: 'text', index: 0, text}]}],
        notes: [],
      };
    }
    if (payload.type === 'file' || payload.type === 'edited_text_file') {
      const name = textOf(payload.displayPath) || basename(textOf(payload.filename)) || 'attachment.txt';
      const content = payload.content;
      const nested = content && typeof content === 'object' ? content as Record<string, unknown> : {};
      const file = nested.file && typeof nested.file === 'object' ? nested.file as Record<string, unknown> : {};
      const text = typeof content === 'string' ? content : textOf(file.content) || textOf(nested.content) || textOf(payload.snippet);
      const bytes = new TextEncoder().encode(text);
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      if (!name) return {events: [], notes: []};
      return {
        events: [
          {
            type: 'user.message',
            parts: [{type: 'file', index: 0, name, media_type: guessMediaType(name), ...(text ? {data: btoa(binary), size_bytes: bytes.length} : {})}],
          },
        ],
        notes: [],
      };
    }
    return preservedAsJson(
      `Source attachment: ${textOf(payload.type) || 'unnamed'}`,
      'source-attachment.json',
      payload,
      `attachment:${textOf(payload.type) || 'unnamed'} preserved as JSON`,
    );
  }

  const messageContent = typeof line.message === 'object' && line.message !== null
    ? (line.message as Record<string, unknown>).content
    : null;
  if (unsupportedBlock(messageContent)) {
    return preservedAsJson(
      `Source record: ${type || 'untyped'} (it carries a block this reader does not render)`,
      'source-record.json',
      line,
      `unsupported-block:${type || 'untyped'} preserved as JSON`,
    );
  }

  if (verdict.reason.startsWith('unclassified:')) {
    return preservedAsJson(
      `Source record: ${type || 'untyped'}`,
      'source-record.json',
      line,
      `${verdict.reason} preserved as JSON`,
    );
  }

  const message =
    typeof line.message === 'object' && line.message !== null
      ? (line.message as Record<string, unknown>)
      : null;
  if (!message) return {events: [], notes: []};
  const content = message.content;

  if (type === 'user') {
    if (typeof content === 'string') {
      if (isInjectedTurn(line) || !content.trim()) return {events: [], notes: []};
      return {
        events: [{type: 'user.message', parts: [{type: 'text', index: 0, text: content}]}],
        notes: [],
      };
    }
    if (!Array.isArray(content)) return {events: [], notes: []};
    if (looksInterrupted(content)) {
      return {
        events: [
          {type: 'agent.status', part: {type: 'status', index: 0, level: 'idle', text: 'Conversation interrupted'}},
        ],
        notes: [{kind: 'interrupted'}],
      };
    }
    const results = toolResults(content);
    if (isInjectedTurn(line)) {
      if (results.length > 0) return {events: results, notes: []};
      if (isImageCompanion(content)) {
        const parts: MessagePart[] = [];
        let images = 0;
        content.forEach((raw, index) => {
          if (typeof raw !== 'object' || raw === null) return;
          const b = raw as Record<string, unknown>;
          if (b.type === 'image') {
            const part = imageBlockToPart(b, index);
            if (part) {
              parts.push(part);
              images += 1;
            }
          } else if (typeof b.text === 'string' && b.text) {
            parts.push({type: 'text', index, text: b.text});
          }
        });
        if (parts.length === 0) return {events: [], notes: [{kind: 'dropped', reason: 'injected turn'}]};
        return {
          events: [{type: 'user.message', parts}],
          notes: [{kind: 'image-companion', count: images}],
        };
      }
      return {events: [], notes: [{kind: 'dropped', reason: 'injected turn'}]};
    }
    const parts: MessagePart[] = [];
    content.forEach((raw, index) => {
      if (typeof raw !== 'object' || raw === null) return;
      const b = raw as Record<string, unknown>;
      if (b.type === 'text') {
        const text = textOf(b.text);
        if (text.trim()) parts.push({type: 'text', index, text});
      } else if (b.type === 'image') {
        const part = imageBlockToPart(b, index);
        if (part) parts.push(part);
      } else if (b.type === 'document') {
        const part = documentBlockToPart(b, index);
        if (part) parts.push(part);
      }
    });
    const events: SessionStreamEvent[] = [...results];
    if (parts.length > 0) events.push({type: 'user.message', parts});
    return {events, notes: []};
  }

  if (type === 'assistant' && Array.isArray(content)) {
    const {parts, calls} = assistantParts(content);
    const events: SessionStreamEvent[] = [];
    if (parts.length > 0) events.push({type: 'agent.message', parts});
    events.push(...calls);
    return {
      events,
      notes: [],
      spec: {
        llm: textOf(message.model) || undefined,
        reasoningEffort: textOf(line.effort) || undefined,
      },
    };
  }

  return {events: [], notes: []};
}
