"use client";
import { useEffect, useState, type ComponentProps, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, X } from "lucide-react";
import { Button, RailRow, SectionRail, Tooltip, TooltipContent, TooltipTrigger } from "@uikit/components/ds";
import { useHostTranslate, type WorkspaceHost } from "./host";

export const RAIL_SECTION_ICON_CLS = "size-4";
export const RAIL_SECTION_ICON_STROKE = 1.5;

function useHubReturn(host: WorkspaceHost): string | null {
  const [href, setHref] = useState<string | null>(null);
  const { takeReturn } = host;
  useEffect(() => { setHref(takeReturn()); }, [takeReturn]);
  return href;
}

function HubBackLink({ host, onNavigate }: { host: WorkspaceHost; onNavigate?: () => void }) {
  const href = useHubReturn(host);
  const t = useHostTranslate(host);
  return <RailRow href={href ?? undefined} disabled={href === null} onClick={onNavigate} data-settings-back lead={<ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden />} label={t("Back")} />;
}

function HubHeading({ heading, host }: { heading: string; host: WorkspaceHost }) {
  const href = useHubReturn(host);
  const t = useHostTranslate(host);
  const label = t("Close {section}", { section: heading });
  return <div className="flex min-w-0 flex-1 items-center gap-1">
    <span className="min-w-0 flex-1 truncate px-2 text-ui font-medium text-ink">{heading}</span>
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-xs" nativeButton={false} disabled={href === null} aria-label={label} data-hub-close className="size-6 shrink-0 rounded-control text-[color:var(--app-rail-muted)] hover:text-ink" render={<Link href={href ?? host.href.consumer("/playground/new")} prefetch={false} />} />}>
        <X className="size-4" aria-hidden />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  </div>;
}

/** A hub's section list. With `heading`, it is the page's own section column: it names the hub
 *  and offers a close button back to where the hub was opened; the phone sheet keeps the Back row. */
export function RailSectionNav({ host, heading, back, ...props }: Omit<ComponentProps<typeof SectionRail>, "back"> & { host: WorkspaceHost; heading?: string; back?: ReactNode }) {
  return <SectionRail {...props} back={back ?? (heading ? <HubHeading heading={heading} host={host} /> : <HubBackLink host={host} onNavigate={props.onNavigate} />)} />;
}
