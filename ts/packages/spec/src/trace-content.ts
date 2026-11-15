import {redactPlainText} from './import-redact';

/** The kinds of content a task trace grant may admit beside metadata. */
export const TRACE_CONTENT_SCOPES = ['prompts', 'tool_output', 'files'] as const;
export type TraceContentScope = (typeof TRACE_CONTENT_SCOPES)[number];

/** The most text one trace event may carry, in UTF-8 bytes. */
export const TRACE_CONTENT_MAX_BYTES = 48 * 1024;

/** Content as a source sends it with one trace event. */
export type TraceContent = {
  scope: TraceContentScope;
  text: string;
  /** For `files`: the path as the source names it. */
  path?: string;
  /** The source cut the text to fit {@link TRACE_CONTENT_MAX_BYTES}. */
  truncated?: boolean;
  /** How many credential-shaped values the source replaced. */
  redactions?: number;
};

const TRACE_GRANT_TOKEN = /(?<![A-Za-z0-9_])(tgr_)[A-Za-z0-9_-]{10,}/g;

function cut(text: string, maxBytes: number): {text: string; truncated: boolean} {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= maxBytes) return {text, truncated: false};
  return {text: new TextDecoder().decode(bytes.subarray(0, maxBytes)).replace(/�$/, ''), truncated: true};
}

/**
 * Text made safe to keep in a task trace: every credential-shaped value the
 * import redactor knows, and trace grant tokens, replaced; then cut to
 * {@link TRACE_CONTENT_MAX_BYTES}. Throws only when redaction itself fails,
 * which callers treat as "keep no content".
 */
export function redactTraceText(text: string, maxBytes: number = TRACE_CONTENT_MAX_BYTES): {text: string; redactions: number; truncated: boolean} {
  let redactions = 0;
  const withoutGrants = text.replace(TRACE_GRANT_TOKEN, (_match, prefix: string) => {
    redactions += 1;
    return `${prefix}●●●●●`;
  });
  const redacted = redactPlainText(withoutGrants);
  redactions += Object.values(redacted.hits).reduce((sum, count) => sum + count, 0);
  return {...cut(redacted.text, maxBytes), redactions};
}
