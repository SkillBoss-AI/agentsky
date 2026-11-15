import { html, useState } from "htm/preact/standalone";
import { Icon } from "./icons.mjs";
import { Button, Input } from "./parts.mjs";
import { AskCard } from "./ask-card.mjs";
import { t } from "./i18n.mjs";
import { askLifecycle, askTogglePick } from "./web-ask-card-model.mjs";

/// An agent's question in a transcript, drawn on the one `AskCard`: the
/// question as its title, full-width option rows with a number badge, one
/// click to answer a single choice, and a quiet "Write your own answer" row.


/**
 * A question with options, free text, or both. A single choice is answered by
 * clicking its row (or pressing its number); several choices are ticked and
 * submitted together. `busy` disables the controls (the chat cannot send
 * now, or this answer is on its way, `sending`). `answer` replaces the controls once it is given;
 * `closed` explains why it can no longer be answered.
 */
export function ChoiceQuestion({ question, messageId, answer, answered, closed, busy, sending = false, error, onSubmit, controlled = null }) {
  const [picked, setPicked] = useState([]);
  const [writing, setWriting] = useState(!question.options.length);
  const [text, setText] = useState("");
  const multiple = question.allowMultiple === true;
  const choose = (option) => {
    if (busy) return;
    if (!multiple) return onSubmit({ optionId: option.id });
    setPicked((current) => askTogglePick(current, option.id));
  };
  const sendText = (event) => {
    event.preventDefault();
    if (text.trim() && !busy) onSubmit({ text });
  };
  const state = askLifecycle({ answer, closed });
  const frame = { title: question.question, label: t("Question"), "data-question-message": messageId, "data-question": question.requestId, "data-question-state": state };
  if (answer) return html`<${AskCard} ...${frame} answer=${`${answered ? t("Answered") : t("Your answer")}: ${answer}`} />`;
  if (closed) return html`<${AskCard} ...${frame} status=${closed} />`;
  if (controlled) return html`
    <${AskCard} ...${frame}>
      <ol class="question-options is-static">${question.options.map((option, index) => html`
        <li key=${option.id} class="question-option"><span class="question-number">${index + 1}</span><span class="question-label"><strong>${option.label}</strong>${option.description ? html`<span>${option.description}</span>` : null}</span></li>`)}
      </ol>
      ${controlled}
    </${AskCard}>
  `;
  const free = question.allowFreeText ? (writing ? html`
    <form class="question-free" onSubmit=${sendText}>
      <${Input} size="sm" value=${text} aria-label=${t("Your answer")} placeholder=${t("Write your answer…")} disabled=${busy} autofocus=${question.options.length > 0}
        onInput=${(event) => setText(event.target.value)} onKeyDown=${(event) => { if (event.key === "Escape" && question.options.length) { event.stopPropagation(); setWriting(false); } }} />
      <${Button} type="submit" size="sm" variant=${text.trim() ? "default" : "secondary"} disabled=${busy || !text.trim()}>${t("Send")}</${Button}>
    </form>
  ` : html`
    <button type="button" class="question-option question-write" disabled=${busy} onClick=${() => setWriting(true)}>
      <span class="question-number" aria-hidden="true"><${Icon} name="lucide-pencil" size=${12} /></span>
      <span class="question-label"><span>${t("Write your own answer")}</span></span>
    </button>
  `) : null;
  return html`
    <${AskCard} ...${frame} form="options" options=${question.options} picked=${picked} multiple=${multiple} onChoose=${choose} disabled=${busy}
      afterOptions=${html`
        ${multiple && picked.length ? html`
          <div class="question-actions">
            <${Button} size="sm" disabled=${busy} onClick=${() => onSubmit({ optionIds: picked })}>${picked.length > 1 ? t("Submit {count} answers", { count: picked.length }) : t("Submit answer")}</${Button}>
          </div>` : null}
        ${free}
      `}
      error=${error} status=${sending ? t("Sending your answer…") : null} />
  `;
}
