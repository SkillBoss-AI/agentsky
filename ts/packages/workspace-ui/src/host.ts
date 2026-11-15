/**
 * The workspace UI that the consumer app (the owner) and the developer console
 * both render lives in this package once. Each app
 * supplies only what differs between the two services, through one
 * `WorkspaceHost` it builds at startup.
 */
import type { ComponentType } from "react";
import type { NavigationResolver } from "@uikit/components/workspace-navigation";

export type WorkspaceHost = {
  /** Turns a path owned by each service into a link this app can follow:
   *  relative for its own pages, absolute for the other service's. */
  href: NavigationResolver;
  /** Reads and clears where the person opened a hub from, or null when the
   *  hub was opened directly. */
  takeReturn: () => string | null;
  /** Leaves the app through its sign-out route. */
  signOut: () => void;
  /** The community link at the foot of the Settings rail. */
  community: { href: string; icon: ComponentType<{ className?: string }> };
  /** A hook returning this app's translator for the current page language:
   *  English text in, the page's language out, `{name}` placeholders filled
   *  from `values`. Omitted, the rail draws in English. */
  useTranslate?: () => Translate;
};

/** Translates English UI text, filling `{name}` placeholders from `values`. */
export type Translate = (text: string, values?: Record<string, string | number>) => string;

const fill: Translate = (text, values) =>
  values ? text.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match)) : text;
const useEnglish = (): Translate => fill;

/** The host's translator, or English when the host has none. `host` is fixed
 *  for the app's lifetime, so the hook it picks never changes between renders. */
export function useHostTranslate(host: WorkspaceHost): Translate {
  return (host.useTranslate ?? useEnglish)();
}
