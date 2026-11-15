"use client";

import { type HTMLAttributes } from "react";
import { cn } from "./utils";

/**
 * Semantic typography system for AgentSky.
 *
 * Every text style is a `variant` of `Type`, so the element and class for
 * each style live in exactly one place.
 *
 * All classes read from the closed type scale in globals.css.
 *
 * @example
 * ```tsx
 * <Type variant="body">Regular paragraph text.</Type>
 * <Type variant="title">Section heading</Type>
 * ```
 */

type TypeTag = "span" | "p" | "h1" | "h2" | "h3" | "h4" | "div";

const typeVariantSpec = {
  label: { tag: "span", className: "type-label" },
  caption: { tag: "p", className: "type-caption" },
  body: { tag: "p", className: "type-body" },
  titleSm: { tag: "h3", className: "type-title-sm" },
  title: { tag: "h2", className: "type-title" },
  sectionLabel: { tag: "span", className: "app-section-label" },
} as const satisfies Record<string, { tag: TypeTag; className: string }>;

export type TypeVariant = keyof typeof typeVariantSpec;

export function Type({
  variant,
  as,
  className,
  ...props
}: HTMLAttributes<HTMLElement> & { variant: TypeVariant; as?: TypeTag }) {
  const spec = typeVariantSpec[variant];
  const Tag = (as ?? spec.tag) as "span";
  return <Tag className={cn(spec.className, className)} {...props} />;
}
