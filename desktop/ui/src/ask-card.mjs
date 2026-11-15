import { html, useLayoutEffect, useRef } from "htm/preact/standalone";
import { Icon } from "./icons.mjs";
import { Button, Input, useFileDrop } from "./parts.mjs";
import { t } from "./i18n.mjs";
import { askActionDisabled, askBody, askFillCanSubmit, askFillLocked } from "./web-ask-card-model.mjs";

/// The one card an agent asks the person with, inside the conversation, drawn
/// the way the web's `AskCard` is: an icon and one title line naming what is
/// asked, then one of four forms — options, fill (plain or secret), file, or
/// confirm — then one quiet status line. The caller owns the answer endpoint.

const DIGIT = /^[1-9]$/;

/**
 * `form` is "options", "fill", "file", "confirm", or absent for a card with
 * nothing to answer. `answer` replaces the form once given; `children` come
 * after the form (a free-text field, a link); `status` is the last line. A "fill" form draws `lede` (what the
 * value is for) above its field and `consent` under it.
 */
export function AskCard(props) {
  const { icon = "lucide-circle-help", title, label, form, answer, status, error, disabled = false, children, ...rest } = props;
  const data = Object.fromEntries(Object.entries(rest).filter(([key]) => key.startsWith("data-") || key.startsWith("aria-") || key === "onKeyDown"));
  const body = askBody(answer, form ?? null);
  const card = useRef(null);
  const answerLine = useRef(null);
  const asking = useRef(body !== "answer");
  useLayoutEffect(() => {
    const wasAsking = asking.current;
    asking.current = body !== "answer";
    if (!wasAsking || body !== "answer") return;
    const focused = document.activeElement;
    if (!focused || focused === document.body || !focused.isConnected || card.current?.contains(focused)) answerLine.current?.focus({ preventScroll: true });
  }, [body]);
  return html`
    <section ref=${card} class="ui-panel question ask" aria-label=${label ?? title} data-ask-form=${form ?? "none"} ...${data}>
      <header class="question-head ask-head"><${Icon} name=${icon} size=${14} /><p class="question-text ask-title">${title}</p></header>
      ${body === "answer" ? html`<p ref=${answerLine} class="question-answer" data-question-answer tabindex="-1" role="status"><${Icon} name="lucide-check" size=${14} /><span>${answer}</span></p>`
        : form === "options" ? html`<${OptionsBody} ...${props} disabled=${disabled} />`
        : form === "fill" ? html`<${FillBody} ...${props} disabled=${disabled} />`
        : form === "file" ? html`<${FileBody} ...${props} disabled=${disabled} />`
        : form === "confirm" ? html`<${ConfirmBody} ...${props} disabled=${disabled} />`
        : null}
      ${children}
      <${AskStatus} error=${error}>${status}</${AskStatus}>
    </section>
  `;
}

/** The sentence under a card's form: what happens next, or what went wrong. */
export function AskStatus({ error, children }) {
  if (error) return html`<p class="question-status is-error" role="alert">${error}</p>`;
  return children ? html`<p class="question-status" role="status">${children}</p>` : null;
}

function OptionsBody({ options = [], picked = [], multiple = false, onChoose, afterOptions = null, disabled }) {
  const rows = useRef(null);
  const onKeyDown = (event) => {
    if (event.target.closest?.("input, textarea") || event.metaKey || event.ctrlKey || event.altKey) return;
    if (DIGIT.test(event.key)) {
      const option = options[Number(event.key) - 1];
      if (option && !disabled) { event.preventDefault(); onChoose(option); }
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = [...(rows.current?.querySelectorAll(".question-option") ?? [])];
    const at = buttons.indexOf(document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    buttons[(at + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length]?.focus();
  };
  return html`
    ${options.length ? html`
      <div class="question-options" ref=${rows} role=${multiple ? "group" : "radiogroup"} aria-label=${multiple ? t("Choose all that apply") : t("Choose one")} onKeyDown=${onKeyDown}>
        ${multiple ? html`<p class="question-hint">${t("Choose all that apply")}</p>` : null}
        ${options.map((option, index) => {
          const on = picked.includes(option.id);
          return html`
            <button type="button" key=${option.id} role=${multiple ? "checkbox" : "radio"} aria-checked=${on} class="question-option" data-picked=${on} disabled=${disabled}
              aria-keyshortcuts=${index < 9 ? String(index + 1) : undefined} onClick=${() => onChoose(option)}>
              <span class="question-number" aria-hidden="true">${multiple && on ? html`<${Icon} name="lucide-check" size=${12} stroke=${2.5} />` : index + 1}</span>
              <span class="question-label"><strong>${option.label}</strong>${option.description ? html`<span>${option.description}</span>` : null}</span>
              ${multiple ? null : html`<span class="question-go" aria-hidden="true"><${Icon} name="lucide-arrow-right" size=${14} /></span>`}
            </button>
          `;
        })}
      </div>` : null}
    ${afterOptions}
  `;
}

function FillBody({ value, onInput, onSubmit, fieldLabel, placeholder, secret = false, submitLabel, submitDisabled = false, busy = false, lede = null, consent = null, secondary = [], disabled }) {
  const locked = askFillLocked({ disabled, busy });
  const canSubmit = askFillCanSubmit({ value, disabled, busy, submitDisabled });
  const submit = (event) => {
    event.preventDefault();
    if (canSubmit) onSubmit();
  };
  return html`
    <form class="ask-fill secret-request" onSubmit=${submit}>
      ${lede}
      <${Input} size="sm" type=${secret ? "password" : "text"} value=${value} autocomplete="off" spellcheck=${secret ? false : undefined} placeholder=${placeholder}
        aria-label=${fieldLabel} disabled=${locked} onInput=${(event) => onInput(event.target.value)} />
      ${consent}
      <div class="question-actions">
        ${secondary.map((action) => html`<${Button} key=${action.label} size="sm" variant=${action.secondary ? "secondary" : "ghost"} disabled=${askActionDisabled(locked, action)} aria-busy=${action.busy || undefined} data-tooltip=${action.tooltip ?? ""} onClick=${action.onClick}>${action.label}</${Button}>`)}
        <${Button} type="submit" size="sm" disabled=${!canSubmit} aria-busy=${busy || undefined}>${submitLabel}</${Button}>
      </div>
    </form>
  `;
}

function FileBody({ onFiles, accept, multiple = false, dropLabel, link = null, disabled }) {
  const picker = useRef(null);
  const take = (list) => { const files = [...(list ?? [])]; if (files.length && !disabled) onFiles(multiple ? files : files.slice(0, 1)); };
  const { active, handlers } = useFileDrop((transfer) => take(transfer.files));
  const sendLink = (event) => { event.preventDefault(); if (!disabled && link.value.trim()) link.onSubmit(); };
  return html`
    <div class="ask-drop" data-active=${active} ...${handlers}>
      <input ref=${picker} type="file" hidden accept=${accept} multiple=${multiple} onChange=${(event) => { take(event.target.files); event.target.value = ""; }} />
      <${Button} size="sm" variant="ghost" disabled=${disabled} onClick=${() => picker.current?.click()}><${Icon} name="lucide-upload" size=${14} />${dropLabel ?? t("Drop a file here, or choose one")}</${Button}>
    </div>
    ${link ? html`
      <form class="question-free" onSubmit=${sendLink}>
        <${Input} size="sm" type="url" value=${link.value} placeholder=${link.placeholder ?? t("Or paste a link")} aria-label=${link.placeholder ?? t("Or paste a link")} disabled=${disabled}
          onInput=${(event) => link.onInput(event.target.value)} />
        <${Button} type="submit" size="sm" variant="secondary" disabled=${disabled || !link.value.trim()}>${link.submitLabel ?? t("Send")}</${Button}>
      </form>` : null}
  `;
}

function ConfirmBody({ summary = [], actions = [], disabled }) {
  return html`
    ${summary.length ? html`<dl class="ask-summary">${summary.map((row) => html`<div key=${row.label}><dt>${row.label}</dt><dd>${row.code ? html`<code class="ask-summary-code">${row.value}</code>` : row.value}</dd></div>`)}</dl>` : null}
    ${actions.length ? html`
      <div class="question-actions">
        ${actions.map((action) => html`<${Button} key=${action.label} size="sm" variant=${action.secondary ? "secondary" : "default"} data-tooltip=${action.tooltip ?? ""} disabled=${askActionDisabled(disabled, action)} aria-busy=${action.busy || undefined} onClick=${action.onClick}>${action.label}</${Button}>`)}
      </div>` : null}
  `;
}
