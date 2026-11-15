import { html, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { AskCard } from "./ask-card.mjs";
import { t } from "./i18n.mjs";
import { approvalCardWords } from "./local-approval-model.mjs";

export { waitingLine } from "./local-approval-model.mjs";

const NONE = new Map();
const watchers = new Set();
let waiting = NONE;
let prompts = NONE;
let started = false;

function take(view) {
  const open = (Array.isArray(view?.prompts) ? view.prompts : []).filter((prompt) => typeof prompt?.chatId === "string" && prompt.chatId);
  prompts = new Map(open.map((prompt) => [prompt.chatId, prompt]));
  waiting = new Map(open.map((prompt) => [prompt.chatId, String(prompt.command ?? "")]));
  watchers.forEach((watch) => watch());
}

function start() {
  if (started) return;
  started = true;
  bridge.on("remoteControl:changed", take);
  bridge.remoteControl.state?.().then(take, () => {});
}

function useWatched(read) {
  const [shown, setShown] = useState(read);
  useEffect(() => {
    const watch = () => setShown(read);
    watchers.add(watch);
    start();
    watch();
    return () => watchers.delete(watch);
  }, []);
  return shown;
}

/**
 * The commands chats on this Mac wait for the person to allow, by chat id: the shell's open command prompts, the same
 * list a paired phone answers from. A chat in it is waiting on the person, not running, until the question is answered.
 */
export function useLocalApprovals() {
  return useWatched(() => waiting);
}

/**
 * The Ask card a chat on this Mac shows while its agent waits for the person to allow a command. Allow and Deny answer
 * the shell's open prompt for this chat, the one a paired phone answers too; the card leaves once it was answered
 * anywhere, and the turn goes on. Renders nothing while the chat asks nothing.
 */
export function LocalApprovalCard({ chatId }) {
  const prompt = useWatched(() => prompts).get(chatId) ?? null;
  const [state, setState] = useState({ id: null, busy: null, error: null });
  if (!prompt) return null;
  const mine = state.id === prompt.id ? state : { id: prompt.id, busy: null, error: null };
  const words = approvalCardWords(prompt, t);
  const answer = (decision) => {
    setState({ id: prompt.id, busy: decision, error: null });
    Promise.resolve(bridge.remoteControl.answerHere?.({ promptId: prompt.id, decision, chatId })).then(
      (result) => { if (!result?.accepted) setState({ id: prompt.id, busy: null, error: result?.reason === "prompt_gone" ? t("This question was already answered.") : t("Your answer could not be saved. Try again.") }); },
      () => setState({ id: prompt.id, busy: null, error: t("Your answer could not be saved. Try again.") }),
    );
  };
  return html`
    <div class="line">
      <${AskCard} form="confirm" icon="lucide-terminal" title=${words.title} label=${t("Allow a command")} data-local-approval=${prompt.id}
        disabled=${mine.busy !== null} summary=${words.summary} error=${mine.error} status=${words.status}
        actions=${[
          { label: words.deny, secondary: true, busy: mine.busy === "deny", onClick: () => answer("deny") },
          { label: words.allow, busy: mine.busy === "allow", onClick: () => answer("allow") },
        ]} />
    </div>
  `;
}
