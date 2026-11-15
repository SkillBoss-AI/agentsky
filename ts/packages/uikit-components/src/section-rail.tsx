"use client";

import { createContext, useContext, type ReactNode } from "react";
import { ArrowUpRight, PanelRightOpen, type LucideIcon } from "lucide-react";
import { Button } from "./button";
import { RailList, RailRow, RailSectionLabel } from "./rail-row";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export const sectionRailCollapseContext = createContext<(() => void) | undefined>(undefined);

export type SectionRailItem = { key: string; label: string; href: string; newWindow?: boolean };
export type SectionRailGroup = { label: string | null; items: readonly SectionRailItem[] };

/** The same directory in a desktop rail and a mobile drawer. Apps supply
 * routing/return behavior; this component owns row and header geometry. */
export function SectionRail({
  ariaLabel, groups, active, icons, fallbackIcon: Fallback, prefetchPolicy,
  back, footer, onCollapse: suppliedCollapse, onNavigate,
}: {
  ariaLabel: string;
  groups: readonly SectionRailGroup[];
  active: string | null;
  icons: Readonly<Record<string, LucideIcon | undefined>>;
  fallbackIcon: LucideIcon;
  prefetchPolicy: (href: string) => boolean | undefined;
  back: ReactNode;
  footer?: ReactNode;
  onCollapse?: () => void;
  onNavigate?: () => void;
}) {
  const inheritedCollapse = useContext(sectionRailCollapseContext);
  const onCollapse = suppliedCollapse ?? inheritedCollapse;
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-[color:var(--app-rail-bg)]" data-section-rail>
      <div className="flex h-[var(--app-rail-header-height)] shrink-0 items-center gap-1 pl-2 pr-3">
        {back}
        {onCollapse && <Tooltip>
          <TooltipTrigger render={<Button type="button" variant="ghost" size="icon-xs" onClick={onCollapse} aria-label="Collapse sidebar" data-rail-collapse className="size-6 shrink-0 rounded-control text-[color:var(--app-rail-muted)] hover:text-ink" />}>
            <PanelRightOpen className="size-4" aria-hidden />
          </TooltipTrigger>
          <TooltipContent side="bottom">Collapse sidebar</TooltipContent>
        </Tooltip>}
      </div>
      <nav aria-label={ariaLabel} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {groups.map((group, index) => <div key={group.label ?? index} className={group.label === null && index > 0 ? "mt-[var(--app-rail-section-gap)]" : undefined}>
          {group.label !== null && <RailSectionLabel first={index === 0}>{group.label}</RailSectionLabel>}
          <RailList>{group.items.map((item) => {
            const Icon = icons[item.key] ?? Fallback;
            const selected = item.key === active && !item.newWindow;
            return <RailRow key={item.key} href={item.href} newWindow={item.newWindow}
              prefetch={item.newWindow ? false : prefetchPolicy(item.href)} onClick={onNavigate}
              lead={<Icon className="size-4" strokeWidth={1.5} aria-hidden />}
              label={item.newWindow ? <span className="inline-flex items-center gap-1">{item.label}<ArrowUpRight className="size-3 shrink-0 text-placeholder" aria-hidden /></span> : item.label}
              active={selected} aria-current={selected ? "page" : undefined} />;
          })}</RailList>
        </div>)}
        {footer}
      </nav>
    </div>
  );
}
