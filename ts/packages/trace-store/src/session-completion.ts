export type SessionCompletion = {
  eventId: string;
  sessionId: string;
  occurredAt: string;
};

/** Read an explicit successful turn boundary from an already authorized Session stream.
 * This projects a receipt, including historical receipts. The subscriber owns
 * replay suppression, duplicate suppression and notification visibility.
 */
export function readSessionCompletion(
  event: unknown,
  expectedSessionId: string,
): SessionCompletion | null {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  const frame = event as Record<string, unknown>;
  if (frame.type !== 'session.status_idle' || !expectedSessionId ||
      frame.sessionId !== expectedSessionId ||
      typeof frame.id !== 'string' || !frame.id.trim() ||
      typeof frame.at !== 'string' || !Number.isFinite(Date.parse(frame.at))) return null;
  const reason = frame.stop_reason;
  if (!reason || typeof reason !== 'object' || Array.isArray(reason) ||
      (reason as Record<string, unknown>).type !== 'end_turn') return null;
  return {eventId: frame.id, sessionId: expectedSessionId, occurredAt: frame.at};
}
