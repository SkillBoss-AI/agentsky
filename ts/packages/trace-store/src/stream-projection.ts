import type {ChatTurn, MessagePart, TranscriptItem} from './types';

type StreamFragment = {id: string; index: number; endIndex: number; kind: 'text' | 'reasoning'};

function fragment(item: TranscriptItem): StreamFragment | undefined {
  const part = 'kind' in item
    ? item.kind === 'reasoning' && !item.redacted ? item : undefined
    : item.role === 'agent' && item.parts.length > 0 && item.parts[0].type === 'text'
      ? item.parts[0] : undefined;
  if (!part?.stream_id || typeof part.stream_index !== 'number'
    || !Number.isInteger(part.stream_index) || part.stream_index < 0) return;
  let endIndex = part.stream_index;
  if (!('kind' in item)) {
    for (const next of item.parts.slice(1)) {
      if (next.type !== 'text' || next.stream_id !== part.stream_id
        || next.stream_index !== endIndex + 1) return;
      endIndex = next.stream_index;
    }
  }
  return {id: part.stream_id, index: part.stream_index, endIndex, kind: 'kind' in item ? 'reasoning' : 'text'};
}

/** Whether a part is an immutable fragment of a streamed text or reasoning block. */
export function isStreamFragment(part: MessagePart): boolean {
  return (part.type === 'text' || part.type === 'reasoning')
    && Boolean(part.stream_id) && typeof part.stream_index === 'number'
    && Number.isInteger(part.stream_index) && part.stream_index >= 0;
}

/** Coalesce consecutive fragments across invisible usage receipts; retain source identities as aliases. */
export function projectStreamFragments(source: readonly TranscriptItem[]): {
  items: TranscriptItem[];
  aliases: ReadonlyMap<string, string>;
  boundaries: ReadonlyMap<string, string>;
} {
  const items: TranscriptItem[] = [];
  const aliases = new Map<string, string>();
  const boundaries = new Map<string, string>();
  let previous: StreamFragment | undefined;
  let previousIndex = -1;
  for (const raw of source) {
    const next = fragment(raw);
    const item = next && !('kind' in raw) && raw.parts.length > 1
      ? {...raw, parts: [{...raw.parts[0], text: raw.parts.map(part => part.type === 'text' ? part.text : '').join('')}]}
      : raw;
    if ('kind' in item && item.kind === 'usage') {
      items.push(item);
      aliases.set(item.key, item.key);
      boundaries.set(item.key, item.key);
      continue;
    }
    const prior = items[previousIndex];
    // History joins a reply's fragments into one item; a live fragment it already holds adds nothing.
    if (next && previous && prior && previous.endIndex > previous.index && next.id === previous.id
      && next.kind === previous.kind && next.index >= previous.index && next.endIndex <= previous.endIndex) {
      aliases.set(item.key, prior.key);
      continue;
    }
    if (next && previous && next.id === previous.id && next.kind === previous.kind
      && next.index === previous.endIndex + 1
      && ('kind' in prior || 'kind' in item || (prior.source === item.source
        && prior.nativeFork?.turnId === item.nativeFork?.turnId
        && prior.nativeFork?.itemId === item.nativeFork?.itemId))) {
      if ('kind' in prior && prior.kind === 'reasoning' && 'kind' in item && item.kind === 'reasoning') {
        items[previousIndex] = {...prior, text: prior.text + item.text};
      } else if (!('kind' in prior) && !('kind' in item)) {
        const first = prior.parts[0];
        const last = item.parts[0];
        if (first.type === 'text' && last.type === 'text') {
          items[previousIndex] = {...prior, parts: [{...first, text: first.text + last.text}]};
        }
      }
      aliases.set(item.key, prior.key);
      boundaries.set(prior.key, item.key);
    } else {
      items.push(item);
      previousIndex = items.length - 1;
      aliases.set(item.key, item.key);
      boundaries.set(item.key, item.key);
    }
    previous = next;
  }
  const projected: TranscriptItem[] = [];
  const reasoningOnly = new Map<string, string>();
  for (const item of items) {
    const split = projectLeadingThoughts(item);
    projected.push(...split);
    if (split[0] !== item && split.every(entry => 'kind' in entry)) {
      reasoningOnly.set(item.key, split[0].key);
    }
  }
  for (const [key, target] of aliases) {
    if (reasoningOnly.has(target)) aliases.set(key, reasoningOnly.get(target)!);
  }
  return {items: projected, aliases, boundaries};
}

/** Chat-visible parts; work records are projected separately into transcript activity. */
export function conversationalParts(parts: MessagePart[]): MessagePart[] {
  return parts.filter((part) => {
    if (part.type === "text") return isStreamFragment(part) || part.text.trim().length > 0;
    return part.type === "image" || part.type === "video" || part.type === "file" || part.type === "error";
  });
}

function projectLeadingThoughts(item: TranscriptItem): TranscriptItem[] {
  if ('kind' in item || item.role !== 'agent') return [item];
  const first = item.parts[0];
  if (first?.type !== 'text' || /^(?:[ \t]*\r?\n)*(?: {4}|\t)/.test(first.text)) return [item];
  const leading = first.text.trimStart();
  if (!leading.startsWith('<think>')
    && !(leading && '<think>'.startsWith(leading) && isStreamFragment(first))) return [item];
  const projected: TranscriptItem[] = [];
  let remaining = first.text;
  let ordinal = 0;
  while (remaining.trimStart()) {
    const next = remaining.trimStart();
    if (!next.startsWith('<think>')) {
      if (isStreamFragment(first) && '<think>'.startsWith(next)) {
        projected.push({key: `${item.key}:think:${ordinal++}`, kind: 'reasoning', text: '', redacted: false,
          ...(item.at ? {at: item.at} : {})});
        remaining = '';
      }
      break;
    }
    const body = next.slice('<think>'.length);
    const end = body.indexOf('</think>');
    const thought = end < 0 ? body.replace(/<\/(?:t(?:h(?:i(?:n(?:k)?)?)?)?)?$/, '') : body.slice(0, end);
    projected.push({
      key: `${item.key}:think:${ordinal++}`, kind: 'reasoning',
      text: thought, redacted: false, ...(item.at ? {at: item.at} : {}),
    });
    remaining = end < 0 ? '' : body.slice(end + '</think>'.length);
  }
  const parts: ChatTurn['parts'] = [
    ...(remaining.trim() ? [{...first, text: remaining}] : []),
    ...item.parts.slice(1),
  ];
  if (parts.length) projected.push({...item, parts});
  return projected;
}
