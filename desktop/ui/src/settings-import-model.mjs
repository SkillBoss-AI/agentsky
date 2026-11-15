/**
 * The engine an import continues on: the one it came from, as the imports
 * list reports it once the upload is complete. The prompt is minted for
 * Claude Code, but a Codex agent can paste it too, and the platform records
 * the harness the conversation actually came from.
 */
export function continueAgentType(imports, id) {
  const harness = (imports ?? []).find((item) => item?.id === id)?.harness;
  return harness === "codex" ? "codex" : "claude_code";
}
