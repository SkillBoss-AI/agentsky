
/** What a transcript line is worth to an import. */
export type Verdict =
  | {keep: true; reason: string}
  | {keep: false; reason: string};

const KEPT_ATTACHMENT_KINDS = new Set([
  'queued_command',
  'edited_text_file',
]);

const DROPPED_ATTACHMENT_KINDS = new Set([
  'total_tokens_reminder',
  'batching_reminder_sent',
  'hook_success',
  'hook_non_blocking_error',
  'hook_additional_context',
  'environment',
  'deferred_tools_delta',
  'compact_file_reference',
]);

const DROPPED_LINE_TYPES = new Set([
  'bridge-session',
  'queue-operation',
  'last-prompt',
  'custom-title',
  'atis-latch',
  'pr-link',
  'frame-link',
  'mode',
  'file-history-snapshot',
  'file-history-delta',
  'ai-title',
  'agent-setting',
  'permission-mode',
  'cost-state',
  'relocated',
  'artifact-autoreact-ledger',
  'artifact-comment-monitor',
]);

/** True when this Claude Code line is one the harness injected rather than one
 *  the reader or the model produced. Measured: 165 `isMeta` and 12
 *  `isCompactSummary` lines in 63,177; `isSynthetic` and `isSidechain` never
 *  appeared as true. Rare, but each one renders as a stray bubble. */
export function isInjectedTurn(line: Record<string, unknown>): boolean {
  return (
    line.isMeta === true || line.isSynthetic === true || line.isCompactSummary === true
  );
}

/** True when every block is an `[Image: source: …]` marker.
 *
 *  Why this exception exists: Claude Code records a pasted image as a companion
 *  turn marked `isMeta`, holding one marker per image, and the base64 blocks on
 *  the prompt itself carry no path and are dropped. Filtering all injected turns
 *  therefore left a turn with images rendering with no images at all. */
export function isImageCompanion(blocks: readonly unknown[]): boolean {
  if (blocks.length === 0) return false;
  return blocks.every((block) => {
    if (typeof block !== 'object' || block === null) return false;
    const b = block as {type?: unknown; text?: unknown};
    return b.type === 'text' && typeof b.text === 'string' && /^\s*\[Image:\s*source:/.test(b.text);
  });
}

/** Classify one parsed transcript line. The caller decodes what this keeps. */
export function triage(line: Record<string, unknown>): Verdict {
  const type = typeof line.type === 'string' ? line.type : null;
  if (type === null) return {keep: false, reason: 'no line type'};

  if (type === 'attachment') {
    const payload =
      typeof line.attachment === 'object' && line.attachment !== null
        ? (line.attachment as Record<string, unknown>)
        : line;
    const kind = typeof payload.type === 'string' ? payload.type : '';
    if (KEPT_ATTACHMENT_KINDS.has(kind)) return {keep: true, reason: `attachment:${kind}`};
    if (DROPPED_ATTACHMENT_KINDS.has(kind)) return {keep: false, reason: `bookkeeping:${kind}`};
    return {keep: true, reason: `attachment:unclassified:${kind || 'unnamed'}`};
  }

  if (DROPPED_LINE_TYPES.has(type)) return {keep: false, reason: `bookkeeping:${type}`};
  if (type === 'user' || type === 'assistant') return {keep: true, reason: type};
  if (type === 'system') return {keep: false, reason: 'harness system line'};
  return {keep: true, reason: `unclassified:${type}`};
}

/** Fields the importer never uploads because the same content is already in
 *  `message.content`. Measured at 44.1 MB on one machine's six largest
 *  transcripts — nearly half the bytes, losslessly removable. */
export const DUPLICATE_FIELDS: readonly string[] = ['toolUseResult'];
