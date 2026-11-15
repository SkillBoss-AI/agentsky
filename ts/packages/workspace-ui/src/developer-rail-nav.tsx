"use client";

// The Developer & API body of the workspace's one left rail: RailSectionNav
// with the developer destinations. Same geometry, Back row and labels as
// Settings — one component, two hubs.

import { usePathname } from "next/navigation";
import {
  Activity,
  BookOpen,
  Bot,
  Compass,
  KeyRound,
  Lock,
  MessageSquare,
  Palette,
  Radio,
  Store,
  Webhook,
  type LucideIcon,
} from "lucide-react";

import type { WorkspaceHost } from "./host";
import { activeDeveloperKey, developerNav, isExternalHref } from "./navigation";
import { RailSectionNav } from "./rail-section-nav";

/** One icon per destination; every key of the Developer directory is listed. */
export const DEVELOPER_ICONS: Record<string, LucideIcon> = {
  overview: Compass,
  agents: Bot,
  docs: BookOpen,
  sessions: MessageSquare,
  vaults: Lock,
  apps: Radio,
  webhooks: Webhook,
  events: Activity,
  "api-keys": KeyRound,
  branding: Palette,
  "white-label": Store,
};

/** In-app sections are fetched in full as soon as the nav is on screen, so
 *  moving between them swaps content without waiting on the server; the other
 *  service's destinations live on another origin and are never prefetched. */
function prefetchPolicy(href: string): boolean | undefined {
  return !isExternalHref(href);
}

export type DeveloperRailNavProps = {
  onCollapse?: () => void;
  onNavigate?: () => void;
  /** Shows the role-gated per-agent Events row. */
  developer?: boolean;
  /** Names the hub in place of Back when the list is the page's own section column. */
  heading?: string;
};

export function DeveloperRailNav({ host, onCollapse, onNavigate, developer = false, heading }: DeveloperRailNavProps & { host: WorkspaceHost }) {
  const pathname = usePathname();
  const parts = pathname.split("/");
  const agent = parts[2] === "agents" && parts[3] && !["new", "clone"].includes(parts[3]) ? parts[3] : null;
  const base = agent ? `/developer/agents/${encodeURIComponent(agent)}` : null;
  const detailItems = base ? [
    { key: "agent-overview", label: "Agent overview", href: base },
    { key: "agent-activity", label: "Activity", href: `${base}/activity` },
    { key: "agent-evals", label: "Evals", href: `${base}/evals` },
    ...(developer ? [{ key: "agent-events", label: "Agent events", href: `${base}/events` }] : []),
  ] : [];
  const detailActive = detailItems.find((item) => item.href === pathname)?.key;
  const directory = developerNav(host.href).map((group) => ({ ...group, items: group.items.filter((item) => !item.parent) }));
  const groups = base ? directory.flatMap((group) => group.items.some((item) => item.key === "agents") ? [group, { label: "This agent", items: detailItems }] : [group]) : directory;
  return (
    <RailSectionNav
      host={host}
      ariaLabel="Developer navigation"
      groups={groups}
      active={detailActive ?? activeDeveloperKey(host.href, pathname)}
      icons={DEVELOPER_ICONS}
      fallbackIcon={Compass}
      prefetchPolicy={prefetchPolicy}
      onCollapse={onCollapse}
      onNavigate={onNavigate}
      heading={heading}
    />
  );
}
