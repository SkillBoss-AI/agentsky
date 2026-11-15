const HANDOFF_WORDS = /^(?:the|your) agent needs you in its browser(?: on ([^\s:：—]+))?\s*[:：—-]\s*([\s\S]*?)\s*(?:Take over, finish that step, then hand the browser back\.?)?\s*$/i;

/**
 * What a browser hand-off asks: the agent's own reason, without the platform's English wrapper around it, and the
 * site. `reason` is the question as it is when it is not a hand-off; empty when the agent gave none.
 */
export function handoffAsk(question) {
  const said = String(question ?? "").trim();
  const match = HANDOFF_WORDS.exec(said);
  if (!match) return { site: null, reason: said };
  return { site: match[1] ?? null, reason: match[2] ?? "" };
}
