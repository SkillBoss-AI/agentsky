"use client";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { Button } from "./button";
import { StatePanel } from "./state-panel";
import { cn } from "./utils";

/**
 * Shared Dialog primitive wrapping @base-ui/react/dialog.
 *
 * Provides focus trap, Escape-to-close, and backdrop-click-dismiss out of
 * the box so individual call sites don't need to hand-roll those behaviours.
 *
 * Popup is a full-viewport centering wrapper (pointer-events-none). The
 * actual panel must carry pointer-events-auto so backdrop clicks fall through
 * to the Backdrop element and trigger the library's close handler.
 *
 * Below the `sm` width (a phone) a `center` dialog is a bottom sheet: the panel
 * spans the width, sits on the bottom edge with its top corners rounded, keeps
 * the home-indicator inset clear, and slides up in 300ms (no motion when the
 * person asks for reduced motion). Wider screens keep the centred panel.
 *
 * Usage:
 *   <Dialog.Root open={open} onOpenChange={setOpen}>
 *     <Dialog.Portal>
 *       <Dialog.Backdrop />
 *       <Dialog.Popup>
 *         <div className="… pointer-events-auto">
 *           <Dialog.Title>…</Dialog.Title>
 *           …
 *           <Dialog.Close>Cancel</Dialog.Close>
 *         </div>
 *       </Dialog.Popup>
 *     </Dialog.Portal>
 *   </Dialog.Root>
 */
const Root = DialogPrimitive.Root;
const Portal = DialogPrimitive.Portal;
const Trigger = DialogPrimitive.Trigger;
const Title = DialogPrimitive.Title;
const Description = DialogPrimitive.Description;
const Close = DialogPrimitive.Close;

function Backdrop({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Backdrop>) {
  return (
    <DialogPrimitive.Backdrop
      className={cn(
        "fixed inset-0 isolate z-modal bg-background/60 dark:bg-background/64 backdrop-blur-xs",
        className,
      )}
      {...props}
    />
  );
}

/** Where a dialog sits. `center` is every decision and form, and a bottom
 *  sheet on a phone; `top` is a palette the person types into, which stays at
 *  the top on every screen and lays out its own panel. */
type DialogPlacement = "center" | "top";

function Popup({
  className,
  placement = "center",
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Popup> & { placement?: DialogPlacement }) {
  return (
    <DialogPrimitive.Popup
      data-placement={placement}
      className={cn(
        "fixed inset-0 z-modal grid place-items-center p-4 pointer-events-none",
        placement === "center" && [
          "max-sm:items-end max-sm:justify-items-stretch max-sm:p-0",
          "max-sm:transition-transform max-sm:duration-sheet max-sm:ease-[var(--ease-standard)] max-sm:data-[starting-style]:translate-y-full max-sm:data-[ending-style]:translate-y-full motion-reduce:transition-none",
        ],
        className,
      )}
      {...props}
    />
  );
}

/** The widths a dialog comes in. `default` is a decision or a short form;
 *  `wide` is for a panel whose content is laid out in rows across the width —
 *  a set of answers to pick from, a note box — where the narrow step would
 *  break a row of related choices across lines; `screen` holds a picture of
 *  another screen the person works in, such as an agent's browser. */
const dialogPanelWidths = {
  default: "max-w-[420px]",
  wide: "max-w-[600px]",
  screen: "max-w-[min(1120px,calc(100vw-2rem))]",
} as const;

function DialogPanel({
  className,
  size = "default",
  ...props
}: React.ComponentPropsWithoutRef<"div"> & { size?: keyof typeof dialogPanelWidths }) {
  return (
    <div
      className={cn(
        "pointer-events-auto grid w-full max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-bubble border border-line bg-panel text-ink shadow-[var(--shadow-overlay)] outline-none",
        dialogPanelWidths[size],
        "max-sm:max-w-none max-sm:max-h-[calc(100dvh-env(safe-area-inset-top,0px)-2rem)] max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[env(safe-area-inset-bottom,0px)]",
        className,
      )}
      {...props}
    />
  );
}

function Header({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  return <div className={cn("relative flex items-start px-5 pt-5 pr-16", className)} {...props} />;
}

function Body({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  return <div className={cn("min-h-0 overflow-y-auto px-5 pt-2", className)} {...props} />;
}

function Footer({
  className,
  ...props
}: React.ComponentPropsWithoutRef<"div">) {
  return <div className={cn("flex shrink-0 justify-end gap-2 px-5 py-5", className)} {...props} />;
}

function CloseButton({
  className,
  "aria-label": ariaLabel = "Close dialog",
  ...props
}: Omit<React.ComponentPropsWithoutRef<typeof DialogPrimitive.Close>, "children" | "render">) {
  return (
    <DialogPrimitive.Close
      render={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={ariaLabel}
          className={cn("absolute right-4 top-4 text-muted-ink", className)}
        />
      }
      {...props}
    >
      <X className="size-4" aria-hidden="true" />
    </DialogPrimitive.Close>
  );
}

export const Dialog = {
  Root,
  Portal,
  Trigger,
  Backdrop,
  Popup,
  Panel: DialogPanel,
  Header,
  Body,
  Footer,
  Title,
  Description,
  Close,
  CloseButton,
};

/**
 * The one "are you sure?" dialog: a title, what will happen, Cancel and one
 * confirming action. Built on Dialog, so Escape, the backdrop and the visible
 * close button all cancel — except while `busy`, when the action is in flight
 * and the dialog stays put until it settles. A bare Return confirms when the
 * confirm is not destructive and the focused control does not answer Return itself.
 *
 * @param onConfirm   Runs on the confirming button. Close the dialog yourself when it succeeds.
 * @param tone        `danger` draws the confirming button destructive.
 * @param error       A failure line shown above the buttons: the inline error State, announced as an alert, as on the Mac.
 * @param confirmProps Extra props (data attributes) for the confirming button.
 * @param alert       A stray click on the backdrop does not cancel. Escape and the visible
 *                    close still do. Every Confirm Dialog is announced as an alert dialog.
 * @param finalFocus  Where focus returns on close, when the opener is gone (a menu item).
 */
const OWNS_RETURN = "button, a[href], select, textarea, summary, form, [contenteditable], [role='button'], [role='menuitem'], [role='option'], [role='tab'], [role='switch'], [role='checkbox'], [role='radio'], input[type='checkbox'], input[type='radio']";

/** Whether a key press asks a ConfirmDialog to confirm: a bare Return no focused control already answers, never for a destructive confirm. */
export function confirmsOnReturn(
  event: Pick<KeyboardEvent, "key" | "defaultPrevented" | "isComposing" | "keyCode" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey" | "repeat"> & { target: EventTarget | null },
  tone: "default" | "danger",
): boolean {
  if (tone === "danger" || event.key !== "Enter" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return false;
  if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return false;
  return !(event.target as Partial<Element> | null)?.closest?.(OWNS_RETURN);
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  busyLabel,
  cancelLabel = "Cancel",
  onConfirm,
  busy = false,
  disabled = false,
  tone = "default",
  error,
  confirmProps,
  alert = false,
  finalFocus,
  ...panelProps
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  confirmLabel: React.ReactNode;
  busyLabel?: React.ReactNode;
  cancelLabel?: React.ReactNode;
  onConfirm: () => void;
  busy?: boolean;
  disabled?: boolean;
  tone?: "default" | "danger";
  error?: React.ReactNode;
  confirmProps?: Omit<React.ComponentPropsWithoutRef<typeof Button>, "onClick" | "children"> & Record<`data-${string}`, string | boolean | undefined>;
  alert?: boolean;
  finalFocus?: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Popup>["finalFocus"];
} & Omit<React.ComponentPropsWithoutRef<"div">, "title" | "children">) {
  return (
    <Root open={open} disablePointerDismissal={alert} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <Portal>
        <Backdrop />
        <Popup role="alertdialog" finalFocus={finalFocus}>
          <DialogPanel
            {...panelProps}
            onKeyDown={(event) => {
              panelProps.onKeyDown?.(event);
              if (busy || disabled) return;
              const native = event.nativeEvent;
              if (!confirmsOnReturn({ key: event.key, defaultPrevented: event.defaultPrevented, isComposing: native.isComposing, keyCode: native.keyCode, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, repeat: event.repeat, target: event.target }, tone)) return;
              event.preventDefault();
              onConfirm();
            }}
          >
            <Header>
              <Title className="text-title font-semibold">{title}</Title>
              <CloseButton aria-label="Cancel" disabled={busy} />
            </Header>
            <Body>
              {description ? <Description className="text-ui text-muted-ink">{description}</Description> : null}
              {children}
              {error ? <StatePanel kind="error" inline className="mt-3">{error}</StatePanel> : null}
            </Body>
            <Footer>
              <Close render={<Button type="button" variant="secondary" size="sm" disabled={busy} />}>{cancelLabel}</Close>
              <Button
                type="button"
                size="sm"
                variant={tone === "danger" ? "destructive" : "default"}
                disabled={busy || disabled}
                aria-busy={busy || undefined}
                {...confirmProps}
                onClick={onConfirm}
              >
                {busy && busyLabel ? busyLabel : confirmLabel}
              </Button>
            </Footer>
          </DialogPanel>
        </Popup>
      </Portal>
    </Root>
  );
}
