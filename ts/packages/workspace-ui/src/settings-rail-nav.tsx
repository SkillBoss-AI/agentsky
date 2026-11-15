"use client";

// The Settings body of the workspace's one left rail: RailSectionNav with the
// Settings destinations, plus what the old account menu at the rail's bottom
// held. The section is URL-driven, so this nav and the page content stay in
// sync without shared state.

import { usePathname, useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  Brain,
  Clock,
  Code2,
  Gauge,
  Import,
  KeyRound,
  Layers,
  Lock,
  LogOut,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";

import { RailList, RailRow } from "@uikit/components/ds";
import { useHostTranslate, type WorkspaceHost } from "./host";
import { activeSettingsKey, isExternalHref, settingsNav } from "./navigation";
import { RAIL_SECTION_ICON_CLS, RAIL_SECTION_ICON_STROKE, RailSectionNav } from "./rail-section-nav";

/** One icon per destination: the glyph the shared navigation names for it, so the
 *  Mac draws the same one. Every key of the Settings directory (and the referral
 *  row) is listed, so no two rows share the gear by accident. */
export const SETTINGS_ICONS: Record<string, LucideIcon> = {
  account: User,
  plans: KeyRound,
  rules: ShieldCheck,
  memory: Brain,
  automations: Clock,
  import: Import,
  billing: Gauge,
  "gateway-pricing": Tag,
  members: Users,
  vaults: Lock,
  artifacts: Layers,
  api: Code2,
  advanced: SlidersHorizontal,
};

/** Billing reads live state, so it loads on open rather than being fetched in full ahead of time. */
const DEFAULT_PREFETCH = new Set(["/settings?tab=billing", "/settings?tab=plans"]);

function prefetchPolicy(href: string): boolean | undefined {
  if (isExternalHref(href)) return false;
  return DEFAULT_PREFETCH.has(href) ? undefined : true;
}

export type SettingsRailNavProps = {
  /** Names the hub in place of Back when the list is the page's own section column. */
  heading?: string;
  /** Consumer account settings can own infrequent account actions instead. */
  showSignOut?: boolean;
  /** Shows the role-gated Ops destination. */
  developer?: boolean;
  /** Folds the rail away — the same control the work rail's header carries. */
  onCollapse?: () => void;
  onNavigate?: () => void;
};

/** The Settings body of the rail. Every read-only in-app destination is fetched
 *  in full as soon as the nav is on screen, so moving between settings tabs
 *  swaps content without waiting on the server; the other service's
 *  destinations live on another origin and are never prefetched. */
export function SettingsRailNav({
  host,
  developer = false,
  onCollapse,
  onNavigate,
  heading,
  showSignOut = true,
}: SettingsRailNavProps & { host: WorkspaceHost }) {
  const t = useHostTranslate(host);
  const pathname = usePathname();
  const search = useSearchParams();
  const groups = settingsNav(host.href).map((group) => ({
    label: group.label ? t(group.label) : group.label,
    items: group.items.filter((item) => !item.parent)
      .map((item) => ({ ...item, label: t(item.label), description: item.description ? t(item.description) : item.description })),
  }));
  const Community = host.community.icon;

  return (
    <RailSectionNav
      host={host}
      ariaLabel={t("Settings navigation")}
      groups={groups}
      active={activeSettingsKey(host.href, pathname, search.get("tab"), search.get("subtab"))}
      icons={SETTINGS_ICONS}
      fallbackIcon={Settings}
      prefetchPolicy={prefetchPolicy}
      onCollapse={onCollapse}
      onNavigate={onNavigate}
      heading={heading ? t(heading) : heading}
      footer={
        <RailList>
          {developer && (
            <RailRow
              href={host.href.console("/intern")}
              prefetch={false}
              lead={<Gauge className={RAIL_SECTION_ICON_CLS} strokeWidth={RAIL_SECTION_ICON_STROKE} />}
              label="Ops"
            />
          )}
          <RailRow
            href={host.community.href}
            newWindow
            lead={<Community className={RAIL_SECTION_ICON_CLS} />}
            label={
              <span className="inline-flex items-center gap-1">
                {t("Discord community")}
                <ArrowUpRight className="size-3 shrink-0 text-placeholder" aria-hidden />
              </span>
            }
          />
          {showSignOut && <RailRow
            onClick={() => host.signOut()}
            lead={<LogOut className={RAIL_SECTION_ICON_CLS} strokeWidth={RAIL_SECTION_ICON_STROKE} />}
            label={t("Sign out")}
          />}
        </RailList>
      }
    />
  );
}
