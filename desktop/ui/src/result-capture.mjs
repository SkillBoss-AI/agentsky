import * as bridge from "./bridge.mjs";
import { resultPicture } from "./result-picture.mjs";

/** Exports only the trusted window's requested Result after every expected fact settles. */
export function captureRequestedResult({ request, chat, entries, card, current = () => true }) {
  if (!request || request.threadId !== chat.id) return () => {};
  let cancelled = false;
  const same = () => !cancelled && current() && card?.isConnected;
  const owner = { requestId: request.requestId, documentNonce: request.documentNonce };
  const reply = value => bridge.arena.resultReply({ ...owner, ...value }).catch(() => {});
  const expected = request.sessionIds;
  if (JSON.stringify(chat.columns?.map(column => column.sessionId)) !== JSON.stringify(expected)) {
    void reply({ error: "result_changed" });
    return () => { cancelled = true; };
  }
  if ((chat.comparison?.pending && chat.comparison.hidden) || chat.columns?.some(column => column.blind) || entries.some(entry => entry.loadState === "error")) {
    void reply({ error: "result_unavailable" });
    return () => { cancelled = true; };
  }
  if (entries.length !== expected.length || entries.some((entry, index) => entry.sessionId !== expected[index] || entry.loadState !== "ready")) return () => {
    cancelled = true;
    if (!card?.isConnected) void reply({ error: "result_changed" });
  };
  void (async () => {
    try {
      const bytes = new TextEncoder().encode(JSON.stringify({ chatId: chat.id, comparison: chat.comparison, entries }));
      const dataRevision = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(value => value.toString(16).padStart(2, "0")).join("");
      if (!same()) return;
      await bridge.arena.resultReady({ ...owner, threadId: chat.id, sessionIds: entries.map(entry => entry.sessionId), dataRevision });
      if (!same()) return;
      const dataUrl = await resultPicture(card);
      if (!same()) return;
      await reply({ dataRevision, dataUrl });
    } catch { await reply({ error: same() ? "result_unavailable" : "result_changed" }); }
  })();
  return () => { cancelled = true; void reply({ error: "result_changed" }); };
}
