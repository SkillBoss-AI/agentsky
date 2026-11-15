import { html, render, useEffect, useLayoutEffect, useRef, useState } from "htm/preact/standalone";
import { Icon, Spinner } from "./icons.mjs";
import { LOCALE, t } from "./i18n.mjs";
import { THREAD_ATTENTION_LABELS, relativeAge } from "./web-app-copy.mjs";
import { rowMark } from "./web-chat-status.mjs";
import { readableChatTitle } from "./web-notifications.mjs";
import { getOpenMenu } from "./menu-state.mjs";
import { closeTooltip, hoverCardPlace, openTooltip } from "./tooltips.mjs";
import { popoverPlace } from "./popover-place.mjs";
import { STATE_KINDS } from "./web-state-kinds.mjs";

/** How many identity colours the tokens define (--ast-identity-1 … -8, synced from the web's tokens.css). */
export const IDENTITY_COLOURS = 8;

export function timeLabel(at, now = new Date()) {
  if (!at) return "";
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const days = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(date.getFullYear(), date.getMonth(), date.getDate())) / 86400000);
  if (days <= 0) return date.toLocaleTimeString(LOCALE, { hour: "numeric", minute: "2-digit" });
  if (days === 1) return t("Yesterday");
  if (days < 7) return date.toLocaleDateString(LOCALE, { weekday: "long" });
  return date.toLocaleDateString(LOCALE, { month: "short", day: "numeric" });
}

/** How long ago a moment was, in the reader's language: "Now", "24m ago", "Yesterday", then a date. */
export const ageLabel = (value, now) => relativeAge(value, now, t, LOCALE);

/** A person or agent avatar, with initials or custom content. */
export function Avatar({ seed, name, size = 36, children = null }) {
  let hash = 0;
  for (const character of seed) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join("");
  return html`<span class="avatar" style=${{ width: `${size}px`, height: `${size}px`, fontSize: `${Math.max(10, Math.round(size * 0.42))}px`, "--avatar-tint": `var(--ast-identity-${(hash % IDENTITY_COLOURS) + 1})` }} aria-hidden="true">${children ?? initials}</span>`;
}

/*
 * The web's uikit primitives, drawn by styles/ui.css with the synced web
 * tokens. Variants and sizes take the web's names, so a screen ported from
 * ts/apps/agent-use keeps its `variant="ghost" size="sm"` as written.
 */

const join = (...names) => names.filter(Boolean).join(" ");

const showsSpinner = (children) => [children].flat(Infinity).some((child) => child?.type === Spinner);

/**
 * A button: variant default | outline | secondary | ghost | destructive | link | composer; size xs | sm | default | lg | icon | icon-xs | icon-sm | icon-lg.
 * While a Spinner is among its children it is `aria-busy`, unless the caller sets `aria-busy` itself.
 */
export function Button({ variant = "default", size = "default", class: extra, className, type = "button", "aria-busy": busy, children, ...props }) {
  return html`<button type=${type} class=${join("ui-button", extra, className)} data-variant=${variant} data-size=${size} aria-busy=${busy ?? (showsSpinner(children) || undefined)} ...${props}>${children}</button>`;
}

/** An icon-only ghost button whose label is its accessible name and its tooltip. */
export function IconButton({ icon, label, tooltip, size = "icon-sm", variant = "ghost", class: extra, ...props }) {
  return html`<${Tooltip} text=${tooltip ?? label}>
    <${Button} variant=${variant} size=${size} class=${extra} aria-label=${label} data-slot="icon-button" ...${props}><${Icon} name=${icon} size=${14} /></${Button}>
  </${Tooltip}>`;
}

/** A small pill label: variant default | secondary | destructive | outline | brand. */
export function Badge({ tone = "neutral", class: extra, children, ...props }) {
  return html`<span class=${join("chip", extra)} data-tone=${tone} ...${props}>${children}</span>`;
}

/** A count that changes (unread, pending, waiting), as the web's NumberBadge: an outlined pill, capped at "99+". `label` is its accessible name; a `decorative` badge is hidden from assistive tech. */
export function NumberBadge({ count, label, decorative = false, class: extra, ...props }) {
  return html`<span class=${join("number-badge", extra)} aria-label=${decorative ? undefined : label} aria-hidden=${decorative ? "true" : undefined} ...${props}>${count > 99 ? "99+" : count}</span>`;
}

/** Lines added and removed, as the web's DiffCount: "+12 −3", a zero side left out. */
export function DiffCount({ added = 0, removed = 0, class: extra, ...props }) {
  return html`<span class=${join("counts", extra)} ...${props}>${added ? html`<span class="is-added">+${added}</span>` : null}${removed ? html`<span class="is-removed">−${removed}</span>` : null}</span>`;
}

/** A text field on the control scale: size xs | sm | default. */
export function Input({ size = "default", class: extra, inputRef, ...props }) {
  return html`<input ref=${inputRef} class=${join("ui-input", extra)} data-size=${size} aria-required=${props.required ? "true" : undefined} ...${props} />`;
}

export function Textarea({ class: extra, inputRef, ...props }) {
  return html`<textarea ref=${inputRef} class=${join("ui-textarea", extra)} aria-required=${props.required ? "true" : undefined} ...${props}></textarea>`;
}

/** A labelled field: the label above the control, an optional hint below. */
export function Field({ label, hint, children }) {
  return html`<label class="field"><span>${label}</span>${children}${hint ? html`<small class="ui-dialog-description">${hint}</small>` : null}</label>`;
}

/** The standard card: tone default | subtle | quiet | accent. */
export function Card({ tone = "default", as = "div", class: extra, children, ...props }) {
  return html`<${as} class=${join("ui-card", extra)} data-tone=${tone} ...${props}>${children}</${as}>`;
}

/**
 * The app's one modal: a blurred scrim, the panel, a title, a body and a
 * footer of actions. Escape, the scrim and the close X close it while it is
 * `dismissible`; pass `dismissible={false}` while work is in flight (or for a
 * step that must be finished) and none of them do. Only the topmost dialog
 * answers Escape, and it keeps that Escape from reaching anything beneath.
 * Focus moves to an available `autofocus` control (or the panel), stays within
 * the topmost dialog for Tab/Shift-Tab, and returns to its available opener
 * on close. An optional `finalFocus` ref names the return target; an unavailable
 * target falls back to the available opener. size default | wide; extra props
 * (data-*) land on the panel.
 */
export function Dialog({ title, description, size = "default", dismissible = true, onClose, footer, children, finalFocus = null, class: extra, role = "dialog", ...props }) {
  const panel = useRef(null);
  const close = useRef(null);
  const returnFocus = useRef(finalFocus);
  returnFocus.current = finalFocus;
  close.current = dismissible && onClose ? onClose : null;
  useLayoutEffect(() => {
    const previous = document.activeElement;
    const available = node => node?.isConnected && typeof node.focus === "function" && !node.closest("[hidden], [inert], [aria-hidden='true']")
      && !node.matches(":disabled") && node.getClientRects().length > 0 && !["hidden", "collapse"].includes(getComputedStyle(node).visibility);
    const topmost = () => [...document.querySelectorAll(".ui-dialog")].filter(available).at(-1) === panel.current;
    const tabStops = () => {
      const controls = [...panel.current.querySelectorAll("button, a[href], area[href], input:not([type='hidden']), select, textarea, iframe, object, embed, summary, audio[controls], video[controls], [contenteditable], [tabindex]")]
        .filter(node => available(node) && node.closest(".ui-dialog") === panel.current && (node.tabIndex >= 0 || node.isContentEditable && !node.hasAttribute("tabindex")));
      return controls.filter(node => node.type !== "radio" || !node.name || node === (controls.find(other => other.type === "radio" && other.name === node.name && other.form === node.form && other.checked)
        ?? controls.find(other => other.type === "radio" && other.name === node.name && other.form === node.form)))
        .sort((a, b) => (a.tabIndex > 0 ? a.tabIndex : Infinity) - (b.tabIndex > 0 ? b.tabIndex : Infinity));
    };
    const autofocus = panel.current?.querySelector("[autofocus]");
    if (topmost()) (available(autofocus) ? autofocus : panel.current)?.focus();
    const onKey = (event) => {
      if (!topmost() || getOpenMenu()) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        close.current?.();
      } else if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
        const controls = tabStops(), active = document.activeElement;
        const boundary = !controls.includes(active) || (event.shiftKey ? active === controls[0] : active === controls.at(-1));
        if (boundary) {
          event.preventDefault();
          event.stopPropagation();
          (event.shiftKey ? controls.at(-1) ?? panel.current : controls[0] ?? panel.current).focus();
        }
      }
    };
    const onFocus = event => {
      if (topmost() && !panel.current.contains(event.target) && !getOpenMenu()?.contains(event.target)) (tabStops()[0] ?? panel.current).focus();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("focusin", onFocus, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("focusin", onFocus, true);
      const requested = returnFocus.current?.current;
      const target = available(requested) ? requested : previous;
      if (available(target)) target.focus();
    };
  }, []);
  return html`<div class="ui-scrim" onMouseDown=${(event) => event.target === event.currentTarget && close.current?.()}>
    <div ref=${panel} class=${join("ui-dialog", extra)} data-size=${size} role=${role} aria-modal="true" aria-label=${title} tabindex="-1" ...${props}>
      <div class="ui-dialog-header">
        ${title ? html`<h2 class="ui-dialog-title">${title}</h2>` : null}
        ${description ? html`<p class="ui-dialog-description">${description}</p>` : null}
        ${onClose ? html`<span class="ui-dialog-close"><${IconButton} icon="close" label=${t("Close")} disabled=${!dismissible} onClick=${() => close.current?.()} /></span>` : null}
      </div>
      <div class="ui-dialog-body">${children}</div>
      ${footer ? html`<div class="ui-dialog-footer">${footer}</div>` : null}
    </div>
  </div>`;
}

/**
 * A question with one answer that acts: Cancel, any `actions`, then the
 * confirm button. tone "danger" draws the confirm as destructive. While
 * `busy` it cannot be dismissed and shows `busyLabel`; `error` is the inline
 * error State above the footer (announced as an alert), as on the web.
 */
const OWNS_RETURN = "button, a[href], select, textarea, summary, form, [contenteditable], [role='button'], [role='menuitem'], [role='option'], [role='tab'], [role='switch'], [role='checkbox'], [role='radio'], input[type='checkbox'], input[type='radio']";

/** Whether a key press asks a ConfirmDialog to confirm: a bare Return no focused control already answers, never for a destructive confirm. */
export function confirmsOnReturn(event, tone) {
  if (tone === "danger" || event.key !== "Enter" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return false;
  if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return false;
  return !event.target?.closest?.(OWNS_RETURN);
}

export function ConfirmDialog({ title, description, children, confirmLabel, busyLabel, cancelAutoFocus = false, tone = "default", busy = false, disabled = false, error, actions, confirmProps, onConfirm, onClose, ...props }) {
  const footer = html`
    <${Button} variant="secondary" disabled=${busy} autoFocus=${cancelAutoFocus} onClick=${onClose}>${t("Cancel")}</${Button}>
    ${actions ?? null}
    <${Button} variant=${tone === "danger" ? "destructive" : "default"} disabled=${busy || disabled} aria-busy=${busy || undefined} data-confirm onClick=${onConfirm} ...${confirmProps}>${busy && busyLabel ? busyLabel : confirmLabel}</${Button}>
  `;
  const onKeyDown = (event) => {
    props.onKeyDown?.(event);
    if (!confirmsOnReturn(event, tone)) return;
    const confirm = event.currentTarget.querySelector(".ui-dialog-footer [data-confirm]");
    if (!confirm || confirm.disabled) return;
    event.preventDefault();
    confirm.click();
  };
  return html`<${Dialog} title=${title} description=${description} role="alertdialog" dismissible=${!busy} onClose=${onClose} footer=${footer} ...${props} onKeyDown=${onKeyDown}>
    ${children}
    ${error ? html`<${StatePanel} kind="error" inline class="confirm-error">${error}</${StatePanel}>` : null}
  </${Dialog}>`;
}

/** The app's one back button: an icon named by `label`, which is also its tooltip unless a shorter `tooltip` is given. */
export function BackButton({ label, tooltip = label, onClick }) {
  return html`<button type="button" class="ui-button" data-variant="ghost" data-size="icon-sm" aria-label=${label} data-tooltip=${tooltip} data-back onClick=${onClick}><${Icon} name="back" /></button>`;
}

/** A page's frame: its title bar with an optional back button and actions, an optional lede, and a scrolling column of content. */
export function PageFrame({ title, subtitle, actions, back, name, children }) {
  return html`
    <div class="agents-page" data-page=${name}>
      <div class="agents-drag" aria-hidden="true"></div>
      <div class="agents-scroll">
        <div class="agents-inner">
          <header class="page-header">
            ${back ? html`<${BackButton} label=${back.label} onClick=${back.onClick} />` : null}
            <h1>${title}</h1>
            <span class="toolbar-space"></span>
            ${actions}
          </header>
          ${subtitle ? html`<p class="agents-lede">${subtitle}</p>` : null}
          ${children}
        </div>
      </div>
    </div>
  `;
}

/** Makes an element a drop target for files: spread `handlers` on it; `active` while files are dragged over it. Drags that carry no files are ignored. */
export function useFileDrop(onDrop) {
  const [active, setActive] = useState(false);
  const depth = useRef(0);
  const carriesFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes("Files");
  const handlers = {
    onDragEnter: (event) => { if (!carriesFiles(event)) return; event.preventDefault(); depth.current += 1; setActive(true); },
    onDragLeave: (event) => { if (!carriesFiles(event)) return; event.preventDefault(); depth.current = Math.max(0, depth.current - 1); if (depth.current === 0) setActive(false); },
    onDragOver: (event) => { if (carriesFiles(event)) event.preventDefault(); },
    onDrop: (event) => { if (!carriesFiles(event)) return; event.preventDefault(); depth.current = 0; setActive(false); onDrop(event.dataTransfer); },
  };
  return { active, handlers };
}

/**
 * A row of tabs, or a segmented control (variant "pill", the default).
 * `tabs` is [{ id, label, icon?, disabled?, attrs? }]; `attrs` (data-*) land
 * on that tab's button and other props on the row. `disabled` locks them all.
 * `size` "sm" is the compact control the narrow dock panels use. The row is
 * one tab stop; Arrow keys, Home and End move between the tabs that can be
 * chosen and select them.
 */
export function Tabs({ tabs, value, onChange, variant = "pill", size = "default", label, disabled = false, class: extra, ...props }) {
  const list = useRef(null);
  useLayoutEffect(() => {
    const container = list.current;
    if (!container) return;
    const keepSelectedVisible = () => {
      const selected = container.querySelector('[aria-selected="true"]');
      if (!selected || container.scrollWidth <= container.clientWidth) return;
      const frame = container.getBoundingClientRect();
      const item = selected.getBoundingClientRect();
      if (item.left < frame.left) container.scrollLeft -= frame.left - item.left;
      else if (item.right > frame.right) container.scrollLeft += item.right - frame.right;
    };
    keepSelectedVisible();
    const resize = new ResizeObserver(keepSelectedVisible);
    resize.observe(container);
    return () => resize.disconnect();
  }, [value]);
  // One tab stop for the row (roving tabindex): the selected tab, or the first one that can be chosen. The arrow keys,
  // Home and End move to the next, first and last tab that can be chosen and select it, as the web's Tabs do.
  const open = tabs.filter((tab) => !(disabled || tab.disabled));
  const stop = open.some((tab) => tab.id === value) ? value : open[0]?.id;
  const move = (event) => {
    props.onKeyDown?.(event);
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || !open.length) return;
    const from = event.target.closest?.('[role="tab"]')?.dataset.tabId ?? String(stop);
    const at = open.findIndex((tab) => String(tab.id) === from);
    const next = event.key === "ArrowRight" || event.key === "ArrowDown" ? open[(at + 1) % open.length]
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? open[(at - 1 + open.length) % open.length]
      : event.key === "Home" ? open[0] : event.key === "End" ? open.at(-1) : null;
    if (!next) return;
    event.preventDefault();
    if (next.id !== value) onChange(next.id);
    list.current?.querySelector(`[data-tab-id="${CSS.escape(String(next.id))}"]`)?.focus();
  };
  return html`<div ref=${list} class=${join("ui-tabs", extra)} data-variant=${variant} data-size=${size} role="tablist" aria-label=${label} ...${props} onKeyDown=${move}>
    ${tabs.map((tab) => html`<button type="button" role="tab" key=${tab.id} data-tab-id=${tab.id} class="ui-tab" aria-selected=${tab.id === value ? "true" : "false"} tabindex=${tab.id === stop ? 0 : -1} disabled=${disabled || tab.disabled} onClick=${() => onChange(tab.id)} ...${tab.attrs}>
      ${tab.icon ? html`<${Icon} name=${tab.icon} size=${16} />` : null}${tab.label}
    </button>`)}
  </div>`;
}

/** An on/off switch; `onChange` gets the next state. Put it in a `.setting` row or give it a `label`. */
export function Switch({ checked, onChange, size = "default", label, disabled, class: extra, ...props }) {
  return html`<button type="button" role="switch" class=${join("ui-switch", extra)} data-size=${size} aria-checked=${checked ? "true" : "false"} aria-label=${label} disabled=${disabled} onClick=${() => onChange(!checked)} ...${props}></button>`;
}

/**
 * Pick one of many: the native select, which opens the app's menu in its
 * place (menu.mjs). `selectRef` reaches the element; options are `children`;
 * every other prop (value, onChange, aria-label, data-*) goes on the select.
 */
export function Select({ class: extra, selectRef, children, ...props }) {
  return html`<select ref=${selectRef} class=${join("ui-select", extra)} ...${props}>${children}</select>`;
}

/** Choose several of a set: a checkbox. A setting that applies at once is a Switch instead. `inputRef` reaches the element. */
export function Checkbox({ class: extra, inputRef, ...props }) {
  return html`<input ref=${inputRef} type="checkbox" class=${extra || "ui-checkbox"} ...${props} />`;
}

/**
 * Progress of a long job: the progress line, filled to `value` of `max` and
 * named by `label`. Extra props (data-phase, data-*) go on the line. `native`
 * draws the platform's own bar instead, for the inline download meters that
 * sit beside a percentage.
 */
export function Progress({ value = 0, max = 100, label, native = false, class: extra, ...props }) {
  if (native) return html`<progress class=${extra || undefined} max=${max} value=${value} aria-label=${label} ...${props}></progress>`;
  const percent = max ? Math.min(100, Math.floor((value / max) * 100)) : 0;
  return html`<span class=${join("drive-bar", extra)} role="progressbar" aria-label=${label} aria-valuemin="0" aria-valuemax=${max} aria-valuenow=${value} ...${props}><span style=${`width:${percent}%`}></span></span>`;
}

/**
 * A Setting Row: one setting or fact. Its name (`title`), at most one short
 * line under it (`description`), and its value or control (`children`) at the
 * right end. Put it in a Section. Extra props (key, data-*) go on the row.
 */
export function SettingRow({ title, description, class: extra, children, ...props }) {
  return html`<div class=${join("setting", extra)} ...${props}><div class="setting-text"><strong>${title}</strong>${description === undefined ? null : html`<span>${description}</span>`}</div>${children}</div>`;
}

/**
 * A Section: one card of Setting Rows (`.group`). `as="form"` makes the card
 * the form; extra props (onSubmit, data-*) go on it.
 */
export function Section({ as = "div", class: extra, children, ...props }) {
  return html`<${as} class=${join("group", extra)} ...${props}>${children}</${as}>`;
}

/**
 * One step of a setup checklist, as a Settings row: a numbered mark that turns
 * into a check when `done`, the title (its `tooltip` holds any explanation),
 * an optional one-line `meta`, and the step's one control as `children`.
 * Extra props (data-* hooks) go on the row.
 */
export function SetupStep({ index, done = false, title, meta = null, tooltip = null, optional = false, children, ...props }) {
  return html`
    <div class="setting setup-step" data-done=${done ? "true" : "false"} ...${props}>
      <span class=${join("setup-step-mark", done ? "is-done" : null)} aria-hidden="true">${done ? html`<${Icon} name="check" size=${12} />` : index}</span>
      <div class="setting-text">
        <strong data-tooltip=${tooltip ?? undefined}>${title}${optional ? html` <span class="step-optional">${t("Optional")}</span>` : null}</strong>
        ${meta ? html`<span>${meta}</span>` : null}
      </div>
      ${children}
    </div>
  `;
}

/** A pill a person presses: a toggle, pressed when chosen, when `selected` is given; otherwise a one-press action. */
export function Chip({ selected, class: extra, children, ...props }) {
  return html`<button type="button" class=${join("ui-chip", extra)} aria-pressed=${selected === undefined ? undefined : selected ? "true" : "false"} ...${props}>${children}</button>`;
}

let tooltipCount = 0;

/** The web's tooltip on hover and keyboard focus of its one child, placed above it (below near the top edge), or below it when `side` is "bottom", and kept inside the window.
 *  While open it describes the child (`aria-describedby`) unless it only repeats the child's name, and Esc closes it. */
export function Tooltip({ text, side = "top", children }) {
  const anchor = useRef(null);
  const control = () => anchor.current?.firstElementChild ?? null;
  const show = (event) => {
    const target = control();
    if (!target || !text || (event.type === "focus" && !event.target.matches(":focus-visible"))) return;
    openTooltip(target, typeof text === "string" ? text : (into) => render(text, into), { side });
  };
  const hide = () => {
    const target = control();
    if (target) closeTooltip(target.ownerDocument, target);
  };
  useEffect(() => hide, []);
  return html`<span ref=${anchor} class="ui-tooltip-anchor" style="display:contents" onMouseOver=${show} onMouseOut=${(event) => !anchor.current?.contains(event.relatedTarget) && hide()} onFocusCapture=${show} onBlurCapture=${hide} onMouseDown=${hide} onClick=${hide}>
    ${children}
  </span>`;
}

/**
 * The web's HoverCard: what a list row says about itself on hover or keyboard
 * focus of its one child, as a card beside it rather than a tooltip. `facts()`
 * is read when it opens and answers `{ title, meta, rows }`, rows being
 * `{ kind, text }`; `icon(row)` draws each row's 18px mark.
 */
const HOVER_CARD_LINGER_MS = 160;

/** `alongParent` places the card beside the element that holds the anchor (a row whose actions sit past its button),
 *  not beside the anchor itself, so the card never covers those actions. */
export function HoverCard({ facts, icon = () => null, alongParent = false, children }) {
  const anchor = useRef(null);
  const card = useRef(null);
  const [open, setOpen] = useState(null);
  useLayoutEffect(() => {
    if (!open || open.place || !card.current) return;
    const view = card.current.ownerDocument.defaultView;
    setOpen({ ...open, place: hoverCardPlace(open.box, { width: view.innerWidth, height: view.innerHeight }, { width: card.current.offsetWidth, height: card.current.offsetHeight }) });
  }, [open]);
  const show = () => {
    clearTimeout(leaving.current);
    if (open) return;
    const rect = (alongParent ? anchor.current?.parentElement : anchor.current?.firstElementChild)?.getBoundingClientRect();
    const read = rect ? facts() : null;
    if (read) setOpen({ box: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }, facts: read, place: null });
  };
  const leaving = useRef(null);
  const hide = () => { clearTimeout(leaving.current); if (open?.facts.action) leaving.current = setTimeout(() => setOpen(null), HOVER_CARD_LINGER_MS); else setOpen(null); };
  const place = open?.place;
  return html`<span ref=${anchor} class="ui-tooltip-anchor" style="display:contents" onMouseOver=${show} onMouseOut=${(event) => !anchor.current?.contains(event.relatedTarget) && hide()} onFocusCapture=${show} onBlurCapture=${hide} onMouseDown=${hide}>
    ${children}
    ${open ? html`
      <span ref=${card} class=${`ui-hover-card ${place ? "is-open" : ""}`} role=${open.facts.action ? "group" : "tooltip"} data-hover-card data-hover-card-action=${open.facts.action ? "" : undefined} style=${place ? `left:${place.left}px;top:${place.top}px` : "left:-10000px;top:0"}>
        <span class="ui-hover-card-title"><strong>${open.facts.title}</strong>${open.facts.meta ? html`<span class="ui-hover-card-meta">${open.facts.meta}</span>` : null}</span>
        ${open.facts.rows.map((row) => html`
          <span key=${row.kind} class="ui-hover-card-row" data-hover-card-row=${row.kind}><span class="ui-hover-card-icon">${icon(row)}</span><span class="ui-hover-card-text">${row.text}</span></span>
        `)}
        ${open.facts.action ? html`<${Button} variant="secondary" size="sm" onClick=${open.facts.action.run}>${open.facts.action.label}</${Button}>` : null}
      </span>
    ` : null}
  </span>`;
}

const FOLDED_TEXT = 4000;

/** Text past `collapsedHeight` pixels starts folded to that height with a fade and an Expand / Collapse control under it, as the web's LongTextCollapse does. Whether it folds is decided by the laid-out height, re-measured as the width changes, so a message that fits never shows the control. */
export function LongTextCollapse({ collapsedHeight, labels = { expand: "Expand", collapse: "Collapse" }, class: extra, children }) {
  const root = useRef(null);
  const content = useRef(null);
  const [overflows, setOverflows] = useState(null);
  const [expanded, setExpanded] = useState(false);
  useLayoutEffect(() => {
    const measure = () => content.current && setOverflows(content.current.getBoundingClientRect().height > collapsedHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [collapsedHeight]);
  const clipped = overflows !== false && !expanded;
  const toggle = () => {
    setExpanded(!expanded);
    if (expanded) requestAnimationFrame(() => root.current?.scrollIntoView({ block: "nearest" }));
  };
  return html`<div ref=${root} class=${join("ui-fold", extra)}>
    <div class="ui-fold-body" data-clipped=${clipped ? "true" : undefined} inert=${clipped} style=${clipped ? { maxHeight: `${collapsedHeight}px` } : undefined}><div ref=${content}>${clipped && typeof children === "string" ? children.slice(0, FOLDED_TEXT) : children}</div></div>
    ${overflows ? html`<${Button} variant="ghost" size="sm" class="ui-fold-toggle" aria-expanded=${expanded ? "true" : "false"} onClick=${toggle}><${Icon} name=${expanded ? "lucide-chevron-up" : "lucide-chevron-down"} size=${12} />${expanded ? labels.collapse : labels.expand}</${Button}>` : null}
  </div>`;
}

/**
 * Content still on its way, drawn as grey bars in the shape it will take (the kit's SkeletonBar): `rows` bars, every
 * other one shorter, announced once as `label`. Use it for a list or a page that takes over about 300ms, never a
 * "Loading…" line.
 */
export function SkeletonRows({ rows = 4, label, class: extra, ...props }) {
  return html`<div class=${join("skeleton-rows", extra)} role="status" aria-label=${label} ...${props}>
    ${Array.from({ length: rows }, (_, row) => html`<span key=${row} class="skeleton-bar" data-short=${row % 2 ? "" : undefined} aria-hidden="true"></span>`)}
  </div>`;
}

/** The State block: kind empty | loading | error | forbidden | offline. `inline` is one row where the failed part would be. Other props (id, data-*) land on the block. */
export function StatePanel({ kind = "empty", inline = false, icon, title, children, action, class: extra, ...props }) {
  const { role, mark, markTone } = STATE_KINDS[kind];
  const glyph = mark === "spinner" ? html`<${Spinner} label="" />` : icon || mark ? html`<${Icon} name=${icon ?? mark} size=${inline ? 14 : 20} />` : null;
  if (inline) return html`<div class=${join("state-inline", extra)} data-kind=${kind} data-mark=${markTone} role=${role ?? undefined} ...${props}>
    ${glyph}<div class="state-inline-text">${title ? html`<strong>${title} </strong>` : null}${children}</div>${action}
  </div>`;
  return html`<div class=${join("empty", extra)} data-kind=${kind} data-mark=${markTone} role=${role ?? undefined} ...${props}>
    ${glyph ? html`<div class="empty-icon">${glyph}</div>` : null}
    ${title ? html`<p class="empty-title">${title}</p>` : null}
    ${children ? html`<div class="empty-body">${children}</div>` : null}
    ${action ? html`<div class="empty-action">${action}</div>` : null}
  </div>`;
}

/**
 * A row's one status mark at its end, or nothing: the neutral spinner while it runs (the shared rule, web-chat-status's
 * rowMark), else one accent dot when the row waits on the person (`need`, what it needs, is its label and tooltip),
 * as Claude Code's sidebar marks a session waiting for input. The row stays one line. An unread result has no mark:
 * its title is in the primary ink instead.
 */
export function RowTrail({ state, need = null }) {
  if (rowMark(state)) {
    const label = t(THREAD_ATTENTION_LABELS.working);
    return html`<span class="row-trail" data-trail=${state} role="status" aria-label=${label} title=${label}><${Spinner} label=${null} /></span>`;
  }
  if (!need) return null;
  return html`<span class="row-trail" data-trail="needs_you" title=${need} aria-hidden="true"><span class="row-need-hand"><${Icon} name="lucide-hand" size=${14} /></span></span>`;
}

/**
 * The web's Chat link: one chat pointed at from anywhere else (a document's linked chat, a fork, a hand-off, a chat a
 * notice names). Its readable title, the one status mark the rail would show for it, and pressing it opens that chat.
 * `state` is the chat's state as the rail reads it; null when it was not read.
 */
export function ChatLink({ title, state = null, onOpen, class: extra, ...props }) {
  const name = readableChatTitle(title) ?? t("Untitled chat");
  return html`<button type="button" class=${join("ui-chat-link", extra)} data-chat-link data-tooltip-overflow=${name} onClick=${onOpen} ...${props}>
    <${Icon} name="lucide-message-square" size=${14} /><span class="ui-chat-link-title">${name}</span><${RowTrail} state=${state} />
  </button>`;
}

/** Records compared across columns: `label` names the table; header cells and cells take `is-number` and `is-faint`. */
export function Table({ label, class: extra, children, ...props }) {
  return html`<table class=${join("ui-table", extra)} aria-label=${label} ...${props}>${children}</table>`;
}

/** An inline status strip: tone default | success | warning | danger. A danger notice is announced as an alert. */
export function Notice({ icon, title, children, tone = "default", class: extra, ...props }) {
  return html`<div class=${join("ui-notice", extra)} data-tone=${tone} role=${tone === "danger" ? "alert" : "status"} ...${props}>
    ${icon || tone === "danger" ? html`<${Icon} name=${icon ?? "lucide-circle-alert"} size=${16} />` : null}
    <div>${title ? html`<div class="ui-notice-title">${title}</div>` : null}${children}</div>
  </div>`;
}

/**
 * The error summary of a long form, as the web's FormErrorSummary: drawn above the form after a failed submit when the
 * form holds four fields or more, or a field in error is out of view. One line says how many fields need a fix, then
 * each as "Field: what to fix" (`errors`: `{ field, label, message }`, `field` the field's element id), a link that
 * takes the keyboard to its field, or `onFocusField(field)` when the field must be shown first. It is an alert, and the
 * keyboard moves to it each time `attempt` changes; each field still carries its own error under it.
 */
export function FormErrorSummary({ errors, attempt, onFocusField = null, class: extra, ...props }) {
  const box = useRef(null);
  const shown = errors.length > 0;
  useEffect(() => {
    if (attempt > 0 && shown) box.current?.focus();
  }, [attempt, shown]);
  if (!shown) return null;
  const focusField = (event, field) => {
    event.preventDefault();
    if (onFocusField) onFocusField(field);
    else document.getElementById(field)?.focus();
  };
  return html`<div ref=${box} class=${join("ui-notice form-error-summary", extra)} data-tone="danger" role="alert" tabindex="-1" data-form-error-summary ...${props}>
    <${Icon} name="lucide-circle-alert" size=${16} />
    <div>
      <div class="ui-notice-title">${errors.length === 1 ? t("1 field needs a fix") : t("{count} fields need a fix", { count: errors.length })}</div>
      <ul class="form-error-list">
        ${errors.map((error) => html`<li key=${error.field}><a href=${`#${error.field}`} data-form-error-field=${error.field} onClick=${(event) => focusField(event, error.field)}>${t("{label}: {message}", { label: error.label, message: error.message })}</a></li>`)}
      </ul>
    </div>
  </div>`;
}

const POPOVER_ENTRIES ="button:not(:disabled), a[href], input:not([type='hidden']):not([hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])";

/** Where focus lands when a popover opens: its `autofocus` control, else its first control, else the panel itself. */
export function popoverEntry(panel) {
  if (!panel) return null;
  return panel.querySelector("[autofocus]") ?? panel.querySelector(POPOVER_ENTRIES) ?? panel;
}

/** A small panel opened from a control, beside it, taking focus into itself as it opens: closes on a click outside it or Escape. `align` is `start` (above, left-aligned), `below` or `end` (below, right-aligned). */
export function Popover({ label, onClose, children, align = "start" }) {
  const panel = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onDown = (event) => {
      const ownMenu = panel.current?.querySelector("select.is-menu-open") && event.target.closest?.(".menu-layer");
      if (!ownMenu && !panel.current?.parentElement?.contains(event.target)) close.current();
    };
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close.current();
    };
    // Focus goes back to what opened the popover when it closes, unless the person has already moved it elsewhere.
    const opener = document.activeElement;
    if (!panel.current?.contains(document.activeElement)) popoverEntry(panel.current)?.focus({ preventScroll: true });
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
      const now = document.activeElement;
      const lost = !now || now === document.body || panel.current?.contains?.(now) || now.isConnected === false;
      if (lost && opener?.isConnected && typeof opener.focus === "function") opener.focus({ preventScroll: true });
    };
  }, []);
  const [place, setPlace] = useState(null);
  useLayoutEffect(() => {
    const measure = () => {
      const node = panel.current;
      if (!node) return;
      const previous = { top: node.style.top, bottom: node.style.bottom, maxHeight: node.style.maxHeight };
      Object.assign(node.style, { top: "", bottom: "", maxHeight: "" });
      const box = node.getBoundingClientRect();
      const anchor = node.parentElement?.getBoundingClientRect();
      Object.assign(node.style, previous);
      if (anchor) {
        const next = popoverPlace(box, anchor, window.innerHeight);
        setPlace(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
      }
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [children]);
  return html`<div ref=${panel} class=${`popover is-${align}`} style=${place ?? undefined} role="dialog" aria-label=${label} tabindex="-1">${children}</div>`;
}
