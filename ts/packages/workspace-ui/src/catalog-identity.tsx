import { Fragment, type ElementType, type HTMLAttributes, type ReactNode } from "react";

type IdentityAttributes = HTMLAttributes<HTMLElement> & Record<`data-${string}`, string | boolean | undefined>;

export type CatalogMetaItem = {
  id: string;
  label: ReactNode;
  leading?: ReactNode;
  component?: ElementType;
  href?: string;
  target?: string;
  rel?: string;
  props?: IdentityAttributes;
};

export type CatalogMetaProps = {
  items: CatalogMetaItem[];
  as?: "span" | "p";
  className?: string;
  props?: IdentityAttributes;
  wrapItems?: boolean;
  separator?: string;
};

/** A listing's metadata in host-selected wrappers, retaining item and link order. */
export function CatalogMeta({ items, as: Meta = "span", className, props, wrapItems = true, separator = "" }: CatalogMetaProps) {
  return <Meta className={className} {...props}>{items.map(({ id, label, leading, component, href, target, rel, props: itemProps }, index) => {
    const Item = component ?? (href ? "a" : "span");
    return <Fragment key={id}>{index ? separator : null}{wrapItems ? <Item {...itemProps} {...(href ? { href, target, rel } : {})}>{leading}{label}</Item> : <>{leading}{label}</>}</Fragment>;
  })}</Meta>;
}

/** A listing name with its host's mark, for a page title or identity heading. */
export function CatalogTitle({ name, mark, as: Title = "span", className }: { name: string; mark?: ReactNode; as?: "span" | "h2"; className?: string }) {
  return <Title className={className}>{mark}{name}</Title>;
}

/** A detail page's mark, heading, tagline and metadata, outside its navigation and actions. */
export function CatalogIdentity({ name, mark, tagline, meta, className, props }: { name: string; mark: ReactNode; tagline: string; meta: CatalogMetaProps; className?: string; props?: IdentityAttributes }) {
  return <div className={className} {...props}>{mark}<div><CatalogTitle as="h2" name={name} /><p>{tagline}</p><CatalogMeta {...meta} /></div></div>;
}
