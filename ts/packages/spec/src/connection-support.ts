import { z } from "zod";

export const CHANNEL_IDS = ["slack", "telegram", "whatsapp", "imessage", "discord", "lark", "teams", "x", "email", "gchat", "line", "buzz"] as const;
export type ChannelId = (typeof CHANNEL_IDS)[number];
export const CONNECTION_SUPPORT_KEY = "connectionSupport";
export const connectionSupportSchema = z.object({
  channels: z.union([z.literal("all"), z.array(z.enum(CHANNEL_IDS)).transform(ids => [...new Set(ids)])]),
  connectors: z.enum(["all", "none"]),
}).strict();
export type ConnectionSupport = z.infer<typeof connectionSupportSchema>;
export const DEFAULT_CONNECTION_SUPPORT: ConnectionSupport = { channels: "all", connectors: "all" };

/** Parse a declaration for storage. Unknown keys or channel IDs are refused. */
export function parseConnectionSupport(value: unknown): ConnectionSupport | null {
  const result = connectionSupportSchema.safeParse(value);
  return result.success ? result.data : null;
}

/** Read the public metadata declaration with the established default for absent
 * or unreadable values. This controls presentation, not connector authorization. */
export function connectionSupportFrom(metadata: unknown): ConnectionSupport {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return DEFAULT_CONNECTION_SUPPORT;
  return parseConnectionSupport((metadata as Record<string, unknown>)[CONNECTION_SUPPORT_KEY]) ?? DEFAULT_CONNECTION_SUPPORT;
}

/** Whether a connection entry is included in the developer's declaration. */
export function supportsChannel(support: ConnectionSupport, channel: string): boolean {
  return support.channels === "all" || (support.channels as readonly string[]).includes(channel);
}

/** Connector visibility does not revoke existing account credentials. */
export function supportsConnectors(support: ConnectionSupport): boolean {
  return support.connectors === "all";
}

/** Store defaults as a deleted metadata key; normalize channel lists as sets. */
export function connectionSupportMetadata(support: ConnectionSupport): Record<string, unknown> {
  const channels = support.channels === "all" ? "all" : [...new Set(support.channels)];
  const everything = (channels === "all" || channels.length === CHANNEL_IDS.length) && support.connectors === "all";
  return { [CONNECTION_SUPPORT_KEY]: everything ? null : { channels, connectors: support.connectors } };
}
