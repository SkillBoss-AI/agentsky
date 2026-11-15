import {decodeLine, type ClaudeSpecFragment, type DecodeNote} from './claude-code';
import {decodeCodexLine, type CodexSpec} from './codex';
import type {NativeEvent} from './event';

export * from './claude-code';
export * from './codex';
export * from './event';
export * from './triage';

/** The engines whose on-disk records this package can read. */
export type NativeEngine = 'claude_code' | 'codex';

export type NativeParse = {
  /** The records' content as session events, in order. */
  events: NativeEvent[];
  /** Why lines were dropped or marked (Claude Code only). */
  notes: DecodeNote[];
  /** The model and effort the records name; the latest value wins. */
  spec: ClaudeSpecFragment & Partial<CodexSpec>;
  /** Tool results whose call was not in the records (Codex only). */
  unattachedResults: number;
};

/** Reads one engine's native transcript records into session events. Pure: no ids are invented and nothing is redacted here. */
export function parseNative(engine: NativeEngine, records: readonly Record<string, unknown>[]): NativeParse {
  const parse: NativeParse = {events: [], notes: [], spec: {}, unattachedResults: 0};
  const absorb = (spec: Partial<NativeParse['spec']> | undefined) => {
    for (const [key, value] of Object.entries(spec ?? {})) {
      if (value !== undefined) (parse.spec as Record<string, unknown>)[key] = value;
    }
  };
  for (const record of records) {
    if (engine === 'codex') {
      const decoded = decodeCodexLine(record);
      parse.events.push(...decoded.events);
      if (decoded.unattachedResult) parse.unattachedResults += 1;
      absorb(decoded.spec);
    } else {
      const decoded = decodeLine(record);
      parse.events.push(...decoded.events);
      parse.notes.push(...decoded.notes);
      absorb(decoded.spec);
    }
  }
  return parse;
}
