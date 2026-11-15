import type { ElementType, HTMLAttributes, ReactNode } from "react";

export type CatalogFact = {
  id: string;
  term: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  rowProps?: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string | boolean | undefined>;
  valueClassName?: string;
};

export type CatalogFactsClasses = { row?: string; term?: string; value?: string; note?: string };

/** A catalog detail's fact rows; content, links and row shells remain with its host. */
export function CatalogFacts({ facts, className, label, classes = {}, rowComponent: Row = "div" }: {
  facts: CatalogFact[];
  className?: string;
  label?: string;
  classes?: CatalogFactsClasses;
  rowComponent?: ElementType;
}) {
  return <dl className={className} aria-label={label}>
    {facts.map(({ id, term, value, note, rowProps, valueClassName }) => <Row key={id} className={classes.row} {...rowProps}>
      <dt className={classes.term}>{term}</dt>
      <dd className={valueClassName ?? classes.value}>{value}</dd>
      {note ? <dd className={classes.note}>{note}</dd> : null}
    </Row>)}
  </dl>;
}
