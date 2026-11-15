import type { ElementType, HTMLAttributes } from "react";

export type CatalogNotice = { id: string; kind: string; title: string; text: string; created_at: string };
type Props = {
  notices: CatalogNotice[]; formatDay: (iso: string) => string;
  heading?: "h2" | "h4"; emphasizeTitle?: boolean;
  classes?: { heading?: string; list?: string; title?: string; text?: string; date?: string };
  frame?: ElementType; frameProps?: HTMLAttributes<HTMLElement>;
};

/** Complete seller notices in their server-provided order, including notices about no specific listing. */
export function CatalogNotices({ notices, formatDay, heading: Heading = "h2", emphasizeTitle, classes = {}, frame: Frame, frameProps }: Props) {
  if (notices.length === 0) return null;
  const content = <>
    <Heading className={classes.heading}>Notices</Heading>
    <ul className={classes.list}>
      {notices.map(notice => <li key={notice.id} data-market-notice={notice.kind}>
        <p className={classes.title}>{emphasizeTitle ? <strong>{notice.title}</strong> : notice.title}</p>
        <p className={classes.text}>{notice.text}</p>
        <p className={classes.date}>{formatDay(notice.created_at)}</p>
      </li>)}
    </ul>
  </>;
  return Frame ? <Frame {...frameProps} aria-label="Notices" data-market-notices>{content}</Frame> : content;
}
