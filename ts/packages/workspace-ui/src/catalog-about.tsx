import type { ReactNode } from "react";

export type CatalogAboutClasses = {
  description?: string;
  groups?: string;
  group?: string;
  heading?: string;
  list?: string;
  item?: string;
};

const webAboutClasses: CatalogAboutClasses = {
  description: "text-ui leading-relaxed text-ink",
  groups: "grid gap-4 sm:grid-cols-2",
  heading: "text-ui font-medium text-ink",
  list: "mt-2 space-y-1.5 text-ui text-muted-ink",
  item: "flex gap-2",
};

/** The description and capability lists on a catalog detail page, independent of its host's frame. */
export function CatalogAbout({ description, does, doesNot, classes = webAboutClasses, heading: Heading = "h2", showEmptyDescription = true, positiveIcon, negativeIcon, wrapItems = true, doesLabel = "Does", doesNotLabel = "Does not" }: {
  description: string;
  does: string[];
  doesNot: string[];
  classes?: CatalogAboutClasses;
  heading?: "h2" | "h3" | "h4";
  showEmptyDescription?: boolean;
  positiveIcon?: ReactNode;
  negativeIcon?: ReactNode;
  wrapItems?: boolean;
  doesLabel?: string;
  doesNotLabel?: string;
}) {
  const groups = [
    { title: doesLabel, lines: does, icon: positiveIcon },
    { title: doesNotLabel, lines: doesNot, icon: negativeIcon },
  ];
  return <>
    {description || showEmptyDescription ? <p className={classes.description}>{description}</p> : null}
    {does.length || doesNot.length ? <div className={classes.groups}>
      {groups.filter((group) => group.lines.length).map(({ title, lines, icon }) => <div className={classes.group} key={title}>
        <Heading className={classes.heading}>{title}</Heading>
        <ul className={classes.list}>{lines.map((line) => <li key={line} className={classes.item}>{icon}{wrapItems ? <span>{line}</span> : line}</li>)}</ul>
      </div>)}
    </div> : null}
  </>;
}

/** A listing's static examples. Interactive task-prefill cards remain with their host. */
export function CatalogExamples({ examples, title = "Example tasks", heading: Heading = "h2", headingClassName = "font-medium text-ink", listClassName = "list-disc space-y-1 pl-5 text-ui text-muted-ink" }: {
  examples: string[];
  title?: string;
  heading?: "h2" | "h3";
  headingClassName?: string;
  listClassName?: string;
}) {
  return <>
    <Heading className={headingClassName}>{title}</Heading>
    <ul className={listClassName}>{examples.map((line) => <li key={line}>{line}</li>)}</ul>
  </>;
}
