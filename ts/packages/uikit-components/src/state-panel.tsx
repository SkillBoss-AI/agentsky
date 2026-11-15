import { CircleAlert, Lock, WifiOff, type LucideIcon } from "lucide-react";
import { isValidElement, type HTMLAttributes, type ReactElement, type ReactNode } from "react";
import { Spinner } from "./spinner";
import { STATE_KINDS, type StateKind } from "./state-kinds";
import { cn } from "./utils";

export { displayValue, type StateKind } from "./state-kinds";

export type StatePanelProps = {
  /** What the region is: nothing yet, on its way, failed, not allowed, or out of reach. */
  kind?: StateKind;
  /** One quiet row in place of the part that failed, while the rest of the page still works. */
  inline?: boolean;
  /** A plain glyph; a server component passes the rendered element. Replaces the kind's own mark. */
  icon?: LucideIcon | ReactElement;
  title?: ReactNode;
  children?: ReactNode;
  /** The one way forward, usually Retry. A failure that trying again cannot fix has none. */
  action?: ReactNode;
  /**
   * With `inline`, a tone makes the row a notice that sits on a surface: a tinted strip on a page or card
   * (`size="block"`, the default) or the one line of meta text under a field or action (`size="field"`).
   * A danger notice announces itself as an alert, every other as a polite status, unless `role` says otherwise.
   */
  tone?: NoticeTone;
  /** For a block notice: `outlined` (default) is a bordered strip; `soft` a borderless fill, for one nested in a card. */
  surface?: "outlined" | "soft";
  size?: "block" | "field";
  role?: string;
  className?: string;
} & Omit<HTMLAttributes<HTMLDivElement>, "title" | "children" | "className" | "role">;

type NoticeTone = "default" | "success" | "warning" | "danger";

const MARKS: Partial<Record<StateKind, LucideIcon>> = { error: CircleAlert, forbidden: Lock, offline: WifiOff };

const MARK_TONES = {
  muted: "text-muted-ink",
  danger: "text-destructive",
  warning: "text-warning-ink",
} as const;

const NOTICE_OUTLINED = {
  default: "border-line/70 bg-muted/20 text-ink",
  success: "border-success/25 bg-success/8 text-ink",
  warning: "border-warning/40 bg-warning/8 text-ink",
  danger: "border-destructive/25 bg-destructive/8 text-ink",
} as const;

const NOTICE_SOFT = {
  default: "bg-muted/30 text-ink",
  success: "bg-success/10 text-ink",
  warning: "bg-warning/10 text-ink",
  danger: "bg-destructive/10 text-ink",
} as const;

const NOTICE_FIELD = {
  default: "text-muted-ink",
  success: "text-success",
  warning: "text-warning-ink",
  danger: "text-ink",
} as const;

function Notice({ tone, surface = "outlined", size = "block", icon, title, children, role, className, ...props }: Omit<StatePanelProps, "kind" | "inline" | "action" | "tone"> & { tone: NoticeTone }) {
  const Icon = icon ?? (tone === "danger" ? CircleAlert : undefined);
  const iconClass = cn("mt-0.5 shrink-0", size === "field" ? "size-3.5" : "h-4 w-4", tone === "danger" ? "text-destructive" : null);
  const mark = isValidElement(Icon)
    ? Icon
    : Icon
      ? (() => { const Glyph = Icon as LucideIcon; return <Glyph className={iconClass} aria-hidden />; })()
      : null;
  const noticeRole = role ?? (tone === "danger" ? "alert" : "status");
  if (size === "field") {
    return (
      <div className={cn("flex items-start gap-1.5 text-meta leading-5", NOTICE_FIELD[tone], className)} role={noticeRole} {...props}>
        {mark}
        <div className="min-w-0 flex-1">
          {title ? <span className="font-medium">{title} </span> : null}
          {children}
        </div>
      </div>
    );
  }
  return (
    <div
      className={cn(
        "flex items-start gap-3 text-ui leading-5",
        surface === "outlined" ? cn("rounded-card border px-3 py-3", NOTICE_OUTLINED[tone]) : cn("rounded-card px-4 py-3", NOTICE_SOFT[tone]),
        className,
      )}
      role={noticeRole}
      {...props}
    >
      {mark}
      <div className="min-w-0 flex-1">
        {title ? <div className="font-medium text-ink">{title}</div> : null}
        {children ? <div className={cn(title ? "mt-0.5" : null)}>{children}</div> : null}
      </div>
    </div>
  );
}

/**
 * The State block: every region with nothing to show yet, on a list, a panel
 * or a page.
 *
 * A quiet line or two centred in the space it has, an optional plain glyph
 * above and one action below. No box, no dashed border, no tinted tile: the
 * surface around it is enough. Colour stays on the mark; the words stay
 * readable. With `inline` it is one row instead, where the failed part would
 * be. Mirrors the Mac app's StatePanel.
 *
 * With `inline` and a `tone` it is the notice that sits on a surface: a tinted
 * strip, or with `size="field"` the one line of meta text under a field or
 * action. `kind` and `action` do not apply to a notice.
 */
export function StatePanel({ kind = "empty", inline = false, icon, title, children, action, tone, surface, size, role: roleOverride, className, ...props }: StatePanelProps) {
  if (inline && tone) {
    return <Notice tone={tone} surface={surface} size={size} icon={icon} title={title} role={roleOverride} className={className} {...props}>{children}</Notice>;
  }
  const { markTone } = STATE_KINDS[kind];
  const role = roleOverride ?? STATE_KINDS[kind].role;
  const Mark = icon ?? MARKS[kind];
  const markClass = cn("shrink-0", MARK_TONES[markTone], inline ? "size-3.5" : "size-icon-lg");
  const mark = kind === "loading"
    ? <Spinner size={inline ? "sm" : "lg"} />
    : isValidElement(Mark)
      ? Mark
      : Mark
        ? (() => { const Glyph = Mark as LucideIcon; return <Glyph aria-hidden className={markClass} />; })()
        : null;
  if (inline) {
    return (
      <div {...props} data-slot="state-panel" data-kind={kind} data-inline role={role ?? undefined} className={cn("flex min-w-0 items-center gap-sm text-ui text-ink", className)}>
        {mark}
        <div className="min-w-0 flex-1 break-words">
          {title ? <span className="font-medium">{title} </span> : null}
          {children}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    );
  }
  return (
    <div
      {...props}
      data-slot="state-panel"
      data-kind={kind}
      role={role ?? undefined}
      className={cn("flex min-w-0 flex-col items-center justify-center gap-sm p-xl text-center text-ui text-muted-ink", className)}
    >
      {mark}
      {title ? <p className="m-0 max-w-full break-words font-medium text-ink">{title}</p> : null}
      {children ? <div className="m-0 max-w-xs break-words select-text">{children}</div> : null}
      {action ? <div className="mt-sm">{action}</div> : null}
    </div>
  );
}
