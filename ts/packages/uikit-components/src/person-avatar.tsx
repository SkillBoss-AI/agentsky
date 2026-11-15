"use client";

import { useState } from "react";

import { cn } from "./utils";

const avatarSizes = {
  xs: "size-5 text-meta",
  sm: "size-6 text-meta",
  md: "size-8 text-meta",
  lg: "size-10 text-ui",
} as const;

/** The letter a person is shown by when there is no picture: the first letter of their name or email. */
export function personInitial(name: string | null | undefined, fallback = "?"): string {
  const first = (name ?? "").trim()[0];
  return (first ?? fallback).toUpperCase();
}

/**
 * One picture of one person, everywhere a person is shown: their image when
 * there is one (and it loads), otherwise their initial on the avatar tile.
 * Decorative by default because a name almost always sits beside it; pass
 * `label` when the avatar stands alone.
 *
 * @param name     Display name or email; its first letter is the fallback.
 * @param src      Image URL (an IdP avatar). A broken image falls back to the initial.
 * @param size     xs 20px · sm 24px · md 32px (default) · lg 40px.
 * @param pending  A dashed outline for someone invited but not yet joined.
 * @param label    Accessible name when nothing next to the avatar names the person.
 */
export function PersonAvatar({
  name,
  src,
  size = "md",
  pending = false,
  label,
  className,
}: {
  name: string | null | undefined;
  src?: string | null;
  size?: keyof typeof avatarSizes;
  pending?: boolean;
  label?: string;
  className?: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const a11y = label ? { role: "img" as const, "aria-label": label } : { "aria-hidden": true as const };
  const frame = cn(
    "inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-semibold",
    avatarSizes[size],
    className,
  );

  if (src && broken !== src && !pending) {
    return (
      <span className={cn(frame, "ring-1 ring-line")} data-slot="person-avatar" {...a11y}>
        {/* eslint-disable-next-line @next/next/no-img-element -- IdP avatar, any host */}
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          className="size-full object-cover"
          onError={() => setBroken(src)}
        />
      </span>
    );
  }

  return (
    <span
      className={cn(
        frame,
        pending
          ? "border border-dashed border-line-strong text-faint"
          : "bg-surface text-muted-ink",
      )}
      data-slot="person-avatar"
      {...a11y}
    >
      {personInitial(name)}
    </span>
  );
}
