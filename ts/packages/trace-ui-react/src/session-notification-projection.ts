import {readSessionCompletion} from '@agent/trace-store';

export type SessionNotificationReceipt = {
  id: string;
  sessionId: string;
  at: string;
  kind: 'completed';
};

const RETAINED_RECEIPTS = 32;
const isTerminal = (type: unknown) =>
  type === 'session.status_idle' || type === 'session.status_terminated';

/** Observe one authenticated Session's stream for local notification delivery.
 * Keep this observer across reconnects. Dispose it on logout or owner change.
 * Initial activity must come from the existing server Session snapshot, not
 * an optimistic send; replay frames never create a notification or activity.
 */
export function createSessionNotificationProjection(
  sessionId: string,
  initial: {active?: boolean} = {},
) {
  let active = initial.active === true;
  let disposed = false;
  const receipts = new Set<string>();
  const receiptOrder: string[] = [];
  const remember = (eventId: string) => {
    if (receipts.has(eventId)) return;
    receipts.add(eventId);
    receiptOrder.push(eventId);
    if (receiptOrder.length > RETAINED_RECEIPTS) receipts.delete(receiptOrder.shift() as string);
  };

  return {
    isActive() {
      return active;
    },
    observeRunningSnapshot() {
      if (!disposed) active = true;
    },
    observe(event: unknown, delivery: {replay: boolean}): SessionNotificationReceipt | null {
      if (disposed || !event || typeof event !== 'object' || Array.isArray(event)) return null;
      const frame = event as Record<string, unknown>;
      if (!sessionId || frame.sessionId !== sessionId ||
          typeof frame.id !== 'string' || !frame.id.trim() ||
          typeof frame.at !== 'string' || !Number.isFinite(Date.parse(frame.at))) return null;
      const receipt = readSessionCompletion(frame, sessionId);
      if (receipt && receipts.has(receipt.eventId)) return null;
      if (delivery.replay) {
        if (isTerminal(frame.type)) active = false;
        if (receipt) remember(receipt.eventId);
        return null;
      }

      if (frame.type === 'session.status_idle') {
        const wasActive = active;
        active = false;
        if (!wasActive || !receipt) return null;
        remember(receipt.eventId);
        return {id: receipt.eventId, sessionId, at: receipt.occurredAt, kind: 'completed'};
      }
      if (isTerminal(frame.type)) {
        active = false;
        return null;
      }
      if (frame.type === 'session.status_running') {
        active = true;
        return null;
      }
      const part = frame.part;
      if (part && typeof part === 'object' && !Array.isArray(part)) {
        const value = part as Record<string, unknown>;
        if ((frame.type === 'agent.status' && value.type === 'status' &&
             ['thinking', 'working', 'waiting'].includes(String(value.level))) ||
            (frame.type === 'agent.reasoning' && value.type === 'reasoning') ||
            (frame.type === 'agent.tool_use' && value.type === 'tool_call')) active = true;
      }
      if (frame.type === 'agent.message' && Array.isArray(frame.parts) && frame.parts.length) {
        const hasError = frame.parts.some(part => part && typeof part === 'object' && part.type === 'error');
        active = !hasError;
      }
      return null;
    },
    dispose() {
      disposed = true;
      active = false;
      receipts.clear();
      receiptOrder.length = 0;
    },
  };
}
