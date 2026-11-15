/** Presentation lifecycle after the host has projected a tool event. */
export type ToolRenderStatus = "streaming" | "executing" | "complete" | "error" | "settled";

/** Public tool payload with canonical identity and a precomputed failure decision. */
export type ToolRenderCall = {
  id: string;
  sourceKey?: string;
  name: string;
  rawName: string | undefined;
  status: ToolRenderStatus;
  input: Record<string, unknown>;
  output?: unknown;
  error?: unknown;
  repeatCount?: number;
  /** Failed attempts absorbed into this row before the one it now shows.
   *  Distinct from `repeatCount`, which counts operations that all ran. */
  retryCount?: number;
  failure: { line: string; cancelled?: true } | null;
};
