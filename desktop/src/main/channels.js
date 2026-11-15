"use strict";

const { requireExternalOpen } = require("./external-browser");

const { ApiError } = require("./api");

const HIDDEN_PLATFORMS = new Set(["loopback", "web", "api"]);
const CONNECTABLE = new Set(["imessage", "telegram", "lark"]);
const ELSEWHERE = new Set(["slack", "discord", "whatsapp"]);
const WECHAT_THIS_MAC = "wechat-this-mac";

const LARK_RAW_ID = /^o[cun]_[0-9a-f]{16,}$/i;

const readerOf = (reader) => (typeof reader === "function" ? reader() : reader);

/** A connection's name to show: a Lark chat claimed before its name was read carries its raw open id, which means nothing to a person. */
function chatLabel(connection) {
  const label = connection.label ?? connection.platform;
  if (connection.platform === "lark" && LARK_RAW_ID.test(label)) return label.startsWith("oc_") ? "Lark group" : "Lark direct message";
  return label;
}

/**
 * Registers channel handlers: list chats and identities, connect/disconnect/unlink,
 * and open-elsewhere: the page where Slack is installed for the person's default
 * agent, or where Discord and WhatsApp are set up on it, which the consumer app
 * works out as the web does; until it can, the web's Channels page opens.
 * A Lark chat claimed before its name was read is listed as "Lark direct
 * message" or "Lark group", as the web lists it, never by its raw open id.
 * While the WeChat reader is on with chats to read, the list carries it as the local chat
 * `wechat-this-mac`; disconnecting that one turns the reader off on this Mac.
 */
function register({ handle, api, authorized, openOutside, appBase, wechatReader: getWechatReader }) {
  handle("channels:list", () => authorized(async () => {
    const [{ connections }, identityResult] = await Promise.all([
      api.request("GET", "/channels/connections"),
      api.request("GET", "/channels/identities").catch(() => ({ identities: [] })),
    ]);
    const chats = (connections ?? [])
      .filter((c) => c.status === "CONNECTED" && !HIDDEN_PLATFORMS.has(c.platform))
      .map((c) => ({ id: c.id, platform: c.platform, label: chatLabel(c), createdAt: c.created_at ?? null, boundTo: c.bound_session?.label ?? null, boundSession: c.bound_session?.id ?? null }));
    const identities = (identityResult.identities ?? [])
      .map((id) => ({ id: id.id, platform: id.platform, displayName: id.display_name ?? null, externalUserId: id.external_user_id, linkedAt: id.linked_at ?? null }));
    const wechat = readerOf(getWechatReader)?.status() ?? null;
    const local = wechat?.enabled && (wechat.readAll || wechat.allowlist?.length) ? [{ id: WECHAT_THIS_MAC, platform: "wechat", label: "Read on this Mac", local: true, createdAt: null, boundTo: null }] : [];
    return { chats: [...chats, ...local], identities };
  }));

  handle("channels:connect", ({ platform, workspace: selectedWorkspace }) => authorized(async () => {
    if (!CONNECTABLE.has(String(platform))) throw new ApiError(400, "not_connectable", "That chat app cannot be connected here.");
    const workspace = selectedWorkspace === undefined ? (typeof api.universe === "function" ? api.universe("/channels/connections") : null) : selectedWorkspace;
    const pending = await api.request("POST", "/channels/connections", { platform }, { workspace });
    const url = pending.connect?.url ?? null;
    const start = platform === "telegram" && url ? new URL(url).searchParams.get("start") : null;
    return { connectionId: pending.id, url, code: pending.connect?.code ?? (start ? `/start ${start}` : null), expiresAt: pending.connect?.expires_at ?? null, workspace };
  }));

  handle("channels:disconnect", ({ connectionId }) => authorized(async () => {
    if (connectionId === WECHAT_THIS_MAC) {
      readerOf(getWechatReader)?.configure({ enabled: false });
      return null;
    }
    await api.request("DELETE", `/channels/connections/${encodeURIComponent(String(connectionId))}`);
    return null;
  }));

  handle("channels:cancel-pending", ({ connectionId, workspace }) => authorized(async () => {
    if (workspace !== null && typeof workspace !== "string") throw new ApiError(400, "invalid_request", "Reload this setup before canceling it.");
    await api.request("DELETE", `/channels/connections/${encodeURIComponent(String(connectionId))}/pending`, undefined, { workspace });
    return null;
  }));

  handle("channels:unlink", ({ identityId }) => authorized(async () => {
    await api.request("DELETE", `/channels/identities/${encodeURIComponent(String(identityId))}`);
    return null;
  }));

  handle("channels:open-elsewhere", ({ platform }) => authorized(async () => {
    if (!ELSEWHERE.has(platform)) throw new ApiError(400, "not_connectable", "That chat app cannot be connected here.");
    try {
      const { url } = await api.request("POST", "/consumer/channels", { platform });
      if (!/^https:\/\//.test(String(url ?? ""))) throw new ApiError(502, "no_url", "The chat app could not be opened. Try again.");
      await requireExternalOpen(openOutside, url);
    } catch (error) {
      if (error?.status !== 404) throw error;
      await requireExternalOpen(openOutside, `${appBase}/channels`);
    }
    return null;
  }));
}

module.exports = { register, chatLabel };
