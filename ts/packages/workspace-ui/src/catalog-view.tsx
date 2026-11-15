"use client";

import type { HTMLAttributes, ReactNode } from "react";

export type CatalogCardClasses = {
  item: string;
  card: string;
  body: string;
  name: string;
  meta: string;
  blurb: string;
  action: string;
};

export const catalogCardClasses: CatalogCardClasses = {
  item: "",
  card: "group/card -mx-3 flex h-full cursor-pointer items-center gap-4 rounded-card px-3 py-3 transition-colors hover:bg-surface",
  body: "min-w-0 flex-1",
  name: "flex min-w-0 items-center gap-1 text-prose",
  meta: "flex min-w-0 items-center gap-1.5 text-meta text-muted-ink",
  blurb: "mt-0.5 truncate text-ui text-muted-ink",
  action: "flex shrink-0 items-center gap-2 self-center",
};

export type CatalogCardProps = {
  mark: ReactNode;
  name: ReactNode;
  badge?: ReactNode;
  meta?: ReactNode;
  blurb?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  classes?: CatalogCardClasses;
  cardProps?: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | boolean | undefined>;
};

/** A catalog entry's shared presentation. Its host owns navigation and the action's behavior. */
export function CatalogCard({ mark, name, badge, meta, blurb, children, action, classes = catalogCardClasses, cardProps }: CatalogCardProps) {
  return (
    <li className={classes.item}>
      <div {...cardProps} className={classes.card}>
        {mark}
        <div className={classes.body}>
          <div className={classes.name}>{name}{badge}</div>
          {meta ? <p className={classes.meta}>{meta}</p> : null}
          {blurb ? <p className={classes.blurb}>{blurb}</p> : null}
          {children}
        </div>
        {action ? <div className={classes.action}>{action}</div> : null}
      </div>
    </li>
  );
}

export type CatalogEntry = CatalogCardProps & { id: string };

/** The catalog grid used by web shelves and a native host's locally bundled renderer. */
export function CatalogView({ entries, children, className = "grid grid-cols-1 @2xl:grid-cols-2 @2xl:gap-x-6", label }: {
  entries?: CatalogEntry[];
  children?: ReactNode;
  className?: string;
  label?: string;
}) {
  return <ul className={className} aria-label={label}>{entries ? entries.map(({ id, ...card }) => <CatalogCard key={id} {...card} />) : children}</ul>;
}
