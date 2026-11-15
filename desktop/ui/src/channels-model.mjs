// The chat-app connect rules every Mac surface shares, read from the web's
// generated data (web-logos.mjs) so they say and do what agentsky.dev does.
import { CHAT_APP_NAMES, CONNECT_COPY } from "./web-logos.mjs";

/** Whether connecting this app continues on its own page rather than here: every app but the web's `in_place` ones. */
export function opensElsewhere(app) {
  return app.connect !== "in_place";
}

/**
 * What a chat app's connect button says, from the web's words: Connect (Connect
 * in browser for an app set up on its own page, which leaves the app), or once
 * one is connected the app's own "Add another …". Null when a connected app
 * holds only one connection, so it offers no button.
 */
export function connectLabel(app, { busy, steps, connected = false }) {
  if (busy) return opensElsewhere(app) ? CONNECT_COPY.opening : CONNECT_COPY.connecting;
  if (steps) return CONNECT_COPY.waiting;
  if (connected) return app.another ?? null;
  return opensElsewhere(app) ? CONNECT_COPY.connectInBrowser : CONNECT_COPY.connect;
}

/** The new chat a pending connect is waiting for, once `chats` lists it: the pending connection itself, or for an app set up elsewhere a chat of that app that was not there before. */
export function landedChat(app, steps, chats, known) {
  if (!steps) return null;
  return chats.find((chat) => (steps.connectionId ? chat.id === steps.connectionId : chat.platform === app.id && !known.has(chat.id))) ?? null;
}

/** The display name of a chat platform, the web's chatAppName. */
export function chatAppName(platform) {
  return CHAT_APP_NAMES[platform] ?? platform;
}
