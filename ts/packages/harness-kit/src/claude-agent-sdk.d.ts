// Type stubs for the optional peer dependency @anthropic-ai/claude-agent-sdk:
// only the `query` entry point the adapter calls.
declare module "@anthropic-ai/claude-agent-sdk" {
  export function query(params: {
    prompt: string;
    options: Record<string, unknown>;
  }): AsyncIterable<Record<string, unknown>>;
}
