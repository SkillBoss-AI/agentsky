export type BrowserNotificationPermission = NotificationPermission | "unsupported";
export type CompletionNotificationMode = "never" | "background" | "always";

export function getBrowserNotificationPermission(): BrowserNotificationPermission {
  return typeof window === "undefined" || !window.isSecureContext || !("Notification" in window)
    ? "unsupported"
    : window.Notification.permission;
}

/** Call directly from a user gesture, never from stream handling or mounting. */
export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  const current = getBrowserNotificationPermission();
  if (current !== "default") return current;
  return window.Notification.requestPermission();
}

export type BrowserNotificationDelivery =
  | { state: "created"; close: () => void }
  | { state: "suppressed" | "unsupported" | "default" | "denied" | "failed" };

/** Presents an already-confirmed notification; this never interprets lifecycle events. */
export function deliverSessionNotification(options: {
  id: string;
  sessionId: string;
  title: string;
  body?: string;
  mode: CompletionNotificationMode;
  viewingSession: boolean;
  openSession: (sessionId: string) => void;
  onDelivery?: (state: "shown" | "failed") => void;
  onReleased?: () => void;
}): BrowserNotificationDelivery {
  if (options.mode === "never") return { state: "suppressed" };
  if (typeof document !== "undefined" && options.mode === "background"
    && options.viewingSession && document.visibilityState === "visible" && document.hasFocus()) {
    return { state: "suppressed" };
  }
  const permission = getBrowserNotificationPermission();
  if (permission !== "granted") return { state: permission };
  try {
    const notification = new window.Notification(options.title, {
      body: options.body,
      tag: `${options.sessionId}:${options.id}`,
    });
    const release = () => {
      notification.onclick = null;
      notification.onshow = null;
      notification.onerror = null;
      notification.onclose = null;
      options.onReleased?.();
    };
    notification.onclick = () => {
      release();
      notification.close();
      window.focus();
      options.openSession(options.sessionId);
    };
    notification.onshow = () => options.onDelivery?.("shown");
    notification.onerror = () => {
      release();
      options.onDelivery?.("failed");
    };
    notification.onclose = release;
    return {
      state: "created",
      close: () => {
        release();
        notification.close();
      },
    };
  } catch {
    // Some browsers expose Notification but cannot construct desktop alerts.
    return { state: "failed" };
  }
}
