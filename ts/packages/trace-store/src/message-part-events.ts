import type { SessionStreamEvent } from "./types";
import type { MessagePart } from "@agent/spec";
import { conversationalParts } from "./stream-projection";

const PART_EVENTS: Partial<Record<MessagePart["type"], string>> = {
  reasoning: "agent.reasoning", tool_call: "agent.tool_use", tool_result: "agent.tool_result", status: "agent.status",
};
type ProjectedPart = { type: string; messageId: string; part?: MessagePart; parts?: MessagePart[] };

const CARD_TOOL_NAMES = new Set(["ask_user", "request_secret"]);

/** Whether a message holds a question or secret card, whose words must stay on either side of it in order. */
export function carriesCard(parts: MessagePart[]): boolean {
  return parts.some((part) => part.type === "tool_call" && CARD_TOOL_NAMES.has(part.tool_name));
}

/** A user or system row written by the conversation plane holds CMA content
 *  blocks; the transcript renders them as the parts it already knows, with
 *  file sources as asset uris the media resolver turns into loadable urls. */
export function contentBlocksToParts(items: unknown[]): MessagePart[] {
  const parts: MessagePart[] = [];
  for (const item of items as Record<string, unknown>[]) {
    if (!item || typeof item !== "object") continue;
    const index = parts.length;
    if (item.type === "text" && typeof item.text === "string") {
      parts.push({ type: "text", index, text: item.text });
      continue;
    }
    const source = item.source as { type?: string; file_id?: string } | undefined;
    if ((item.type === "image" || item.type === "document") && source?.type === "file" && typeof source.file_id === "string") {
      const uri = `blob://assets/${source.file_id.replace(/^file_/, "")}`;
      if (item.type === "image") parts.push({ type: "image", index, media_type: "image/*", uri });
      else parts.push({ type: "file", index, name: typeof item.title === "string" && item.title ? item.title : "document", media_type: "application/octet-stream", uri });
    }
  }
  return parts;
}

function isContentBlocks(parts: unknown[]): boolean {
  return parts.some((p) => p && typeof p === "object" && (("source" in (p as object)) || !("index" in (p as object))));
}

/** Ordered projection shared by live messages, ledger frames and history. */
export function messagePartEvents(messageId: string, parts: MessagePart[], role = "agent"): ProjectedPart[] {
  if ((role === "user" || role === "system") && isContentBlocks(parts)) parts = contentBlocksToParts(parts);
  const events: ProjectedPart[] = [];
  if (!carriesCard(parts)) {
    for (const part of parts) {
      const type = PART_EVENTS[part.type];
      if (type && part.type !== "status") events.push({ type, messageId: `${messageId}#${part.index}`, part });
    }
    const status = parts.find(part => part.type === "status");
    if (status) events.push({ type: "agent.status", messageId: `${messageId}#${status.index}`, part: status });
    const prose = conversationalParts(parts);
    if (prose.length) events.push({ type: role === "user" ? "user.message" : "agent.message", messageId, parts: prose });
    return events;
  }
  const mixed = parts.some(part => PART_EVENTS[part.type]);
  let prose: MessagePart[] = [];
  const flush = () => {
    if (!prose.length) return;
    events.push({ type: role === "user" ? "user.message" : "agent.message",
      messageId: mixed ? `${messageId}:text:${prose[0].index}` : messageId, parts: prose });
    prose = [];
  };
  for (const part of parts) {
    const type = PART_EVENTS[part.type];
    if (type) { flush(); events.push({ type, messageId: `${messageId}#${part.index}`, part }); }
    else prose.push(...conversationalParts([part]));
  }
  flush();
  return events;
}

export function expandMessageEvent(event: SessionStreamEvent): SessionStreamEvent[] {
  if (event.type !== "agent.message" || !event.messageId || !carriesCard(event.parts)) return [event];
  const { parts, ...metadata } = event;
  return messagePartEvents(event.messageId, parts).map(projected => ({ ...metadata, ...projected }) as SessionStreamEvent);
}
