import { html, useState } from "htm/preact/standalone";
import { AskCard } from "./ask-card.mjs";
import { t } from "./i18n.mjs";
import { ageLabel } from "./parts.mjs";
import { askStatus } from "./mac-unavailable-ask-model.mjs";

/// The question a chat synced from another Mac asks when a message cannot run
/// there: the reason in words, then whether to continue in the cloud. Nothing
/// is sent, and the composer keeps the message, until the person answers. Once
/// `ask.folder` is known (`{ storedAt }`, or null when no folder is stored for
/// this person), the card says what of the working folder comes along.

export function MacUnavailableAsk({ ask, onAnswer }) {
  const [state, setState] = useState({ busy: false, error: null });
  const answer = (yes) => {
    setState({ busy: true, error: null });
    Promise.resolve(onAnswer(yes)).catch((cause) => setState({ busy: false, error: t(cause?.message || "Could not continue this chat in the cloud. Try again.") }));
  };
  return html`<${AskCard} data-mac-unavailable-ask form="confirm" title=${ask.question} status=${askStatus(ask, t("Uses AgentSky credits"), t, (at) => ageLabel(at).toLowerCase())} error=${state.error} disabled=${state.busy}
    actions=${[{ label: t("Continue in the cloud"), onClick: () => answer(true) }, { label: t("Not now"), secondary: true, onClick: () => answer(false) }]} />`;
}
