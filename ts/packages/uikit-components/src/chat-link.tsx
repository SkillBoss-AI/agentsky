"use client";

import { readableChatTitle } from "@agent/spec/notifications";
import { MessageSquare } from "lucide-react";
import Link from "next/link";

import { rowMark, type ChatState } from "./chat-status";
import { Spinner } from "./spinner";
import { cn } from "./utils";

/** Looks up the translation of an English string; the app supplies its own. */
export type ChatLinkTranslate = (english: string) => string;

const english: ChatLinkTranslate = (text) => text;

/**
 * The one status mark a chat shows at the end of its row, by the rail's rule (chat-status's rowMark): the neutral
 * spinner while it runs, and nothing else. A chat that waits on the person or stopped says so in words elsewhere.
 */
export function ChatMark({ state, t = english }: { state: ChatState | "working" | null | undefined; t?: ChatLinkTranslate }) {
  if (rowMark(state) !== "running") return null;
  return <span role="status" aria-label={t("Working")} data-thread-busy className="flex shrink-0 items-center text-muted-ink"><Spinner variant="ring" /></span>;
}

export type ChatLinkProps = {
  /** The chat's stored title; it is shown as its readable first sentence. */
  title: string | null | undefined;
  /** Where the chat stands, read from the same source as the rail; null when it was not read. */
  state?: ChatState | "working" | null;
  /** The chat's page. Without one, pressing calls `onOpen` only. */
  href?: string;
  onOpen?: () => void;
  t?: ChatLinkTranslate;
  className?: string;
} & Record<`data-${string}`, unknown>;

/**
 * One chat pointed at from anywhere else: a document's linked chat, a fork's source, a hand-off, a chat named in a
 * notice. Its readable title, the one status mark the rail would show for it, and pressing it opens that chat.
 */
export function ChatLink({ title, state = null, href, onOpen, t = english, className, ...rest }: ChatLinkProps) {
  const name = readableChatTitle(title) ?? t("Untitled chat");
  const classes = cn(
    "inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-control align-bottom text-ink underline-offset-4 hover:underline",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    className,
  );
  const body = (
    <>
      <MessageSquare className="size-icon-sm shrink-0 text-muted-ink" aria-hidden="true" />
      <span className="min-w-0 truncate">{name}</span>
      <ChatMark state={state} t={t} />
    </>
  );
  if (href) return <Link href={href} onClick={onOpen} title={name} data-chat-link className={classes} {...rest}>{body}</Link>;
  return <button type="button" onClick={onOpen} title={name} data-chat-link className={classes} {...rest}>{body}</button>;
}
