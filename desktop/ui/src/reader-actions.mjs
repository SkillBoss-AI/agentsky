import { html, useEffect, useState } from "htm/preact/standalone";
import { Spinner } from "./icons.mjs";
import { LANGUAGE, t } from "./i18n.mjs";
import { stageDockFiles } from "./native-intents.mjs";
import { navigate } from "./navigate.mjs";
import { Button } from "./parts.mjs";
import { library } from "./bridge.mjs";
import { chatActivity, documentChatKey, openingChat, proposalNotice, readerActions, rememberChat, rememberedChat } from "./reader-actions-model.mjs";
import { StatusBar } from "./status-bar.mjs";
import { currentWorkspace } from "./thread-actions.mjs";

let activity = {};
let asking = null;
const watchers = new Set();

/** Tells every open reader which chats are running or failed. `working` and `errors` are the app's own. */
export function publishChatActivity(next) {
  activity = chatActivity(next);
  watchers.forEach((watch) => watch(activity));
}

function useChatActivity() {
  const [current, setCurrent] = useState(activity);
  useEffect(() => {
    watchers.add(setCurrent);
    setCurrent(activity);
    return () => watchers.delete(setCurrent);
  }, []);
  return current;
}

/** Links a chat that has just started from the draft a document left, when that draft is what started it. */
export function linkStartedChat(chatId, text) {
  if (!asking || !String(text).includes(asking.draft)) return;
  rememberChat(localStorage, asking.workspace, asking.key, chatId);
  asking = null;
}

async function documentFile(source, view, read) {
  const body = view?.text ?? (await (view?.documentSource ?? read)?.read?.().catch(() => null))?.text;
  return typeof body === "string" ? new File([body], view?.title || source?.name || t("Document")) : null;
}

async function askAbout({ key, source, view, read }) {
  const name = view?.title || source?.name || t("Document");
  const draft = t("About {name}: ", { name });
  asking = key ? { key, draft: draft.trim(), workspace: currentWorkspace() } : null;
  const file = await documentFile(source, view, read);
  navigate({ view: "new", prefill: draft });
  if (file) stageDockFiles([file]);
}

/** The first proposal waiting for Start on this document, as an Ask, read again each time `round` changes. A list that cannot be read offers nothing. */
function useDocumentProposal(documentId, round) {
  const [item, setItem] = useState(null);
  useEffect(() => {
    let current = true;
    setItem(null);
    if (documentId) library.asks({ source_id: documentId, kind: "document_proposal", lang: LANGUAGE }).then((page) => { if (current) setItem(page?.data?.[0] ?? null); }, () => {});
    return () => { current = false; };
  }, [documentId, round]);
  return item;
}

/** A document's actions under the reader contract. `read` is the document's reader when `view` has none of its own. */
export function useReaderActions({ own, source, view, chat, read = null, run }) {
  const states = useChatActivity();
  const key = documentChatKey(source);
  const linked = openingChat(chat) ?? rememberedChat(localStorage, currentWorkspace(), key);
  const custom = view ? own?.actions?.(view, { source, run }) ?? null : null;
  const [proposalRound, setProposalRound] = useState(0);
  const proposal = useDocumentProposal(view?.artifactId ?? source?.artifactId ?? null, proposalRound);
  const actOnProposal = (item) => run(async () => {
    const answer = await library.answerAsk({ id: item.id });
    setProposalRound((count) => count + 1);
    if (!answer?.thread_id) return;
    rememberChat(localStorage, currentWorkspace(), key, answer.thread_id);
    navigate({ view: "chat", id: answer.thread_id });
  });
  const ask = (chatId) => {
    if (!chatId) return askAbout({ key, source, view, read });
    if (chatId === chat?.id) document.querySelector(".composer-dock textarea")?.focus();
    else navigate({ view: "chat", id: chatId });
  };
  return readerActions(custom, { linked, state: linked ? states[linked] ?? null : null, proposal: proposalNotice(proposal, actOnProposal, t), ask, t });
}

/** The reader's one agent button: a spinner while the linked chat runs. A chat that stopped says so in the reader's notice. */
export function AgentButton({ agent, busy = false }) {
  const running = busy || agent.state === "running";
  return html`<${Button} variant="ghost" size="sm" class="reader-agent" data-agent-state=${agent.state} aria-busy=${running} onClick=${agent.run}>
    ${running ? html`<${Spinner} label="" />` : null}${agent.label}
  </${Button}>`;
}

/** The one slot under a reader's header. Dismissing it lasts until the document or its notice changes. */
export function ReaderNotice({ notice, slot }) {
  const [dismissed, setDismissed] = useState(null);
  const id = notice ? `${slot}:${notice.label}` : null;
  if (!notice || dismissed === id) return null;
  return html`<${StatusBar} class="reader-notice" placement="composer" tone=${notice.tone ?? "default"} busy=${notice.busy === true} label=${notice.label} role="status" onDismiss=${() => setDismissed(id)}>
    ${notice.action ? html`<${Button} size="sm" onClick=${notice.action.run}>${notice.action.label}</${Button}>` : null}
  </${StatusBar}>`;
}
