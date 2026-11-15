import { html, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { Button, Section, Select } from "./parts.mjs";
import { LOCAL_HARNESS_IDS, harnessName } from "../../src/shared/local-run.cjs";

const AGENTS = LOCAL_HARNESS_IDS.map((id) => ({ id, name: harnessName(id) }));

function AgentAccounts({ agent, name, accounts, onChanged }) {
  const [label, setLabel] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  const [failure, setFailure] = useState(null);
  const [removing, setRemoving] = useState(null);
  const add = async () => {
    setSigningIn(true);
    setFailure(null);
    try {
      await bridge.local.addAccount({ agent, label });
      setLabel("");
      onChanged();
    } catch (cause) {
      setFailure(cause.message);
    } finally {
      setSigningIn(false);
    }
  };
  const remove = async (id) => {
    setFailure(null);
    setRemoving(id);
    try {
      await bridge.local.removeAccount({ agent, id });
    } catch (cause) {
      setFailure(cause.message);
    } finally {
      setRemoving(null);
      onChanged();
    }
  };
  return html`
    <${Section} data-local-accounts=${agent}>
      ${accounts.map((account) => html`
        <div class="setting" key=${account.id} data-local-account=${account.id}>
          <div class="setting-text">
            <strong>${account.id === "default" ? t("{name} login on this Mac", { name }) : account.label}</strong>
            ${account.removing && removing !== account.id ? html`<span class="wrap">${t("Removal incomplete")}</span>` : account.limited ? html`<span class="wrap">${t("At its limit until {time}", { time: new Date(account.limitedUntil).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) })}</span>` : null}
          </div>
          ${account.id === "default" ? null : html`<${Button} variant="ghost" size="sm" disabled=${removing !== null} onClick=${() => remove(account.id)}>${t(removing === account.id ? "Removing…" : account.removing ? "Retry removal" : "Remove")}<//>`}
        </div>
      `)}
      <div class="setting">
        <input type="text" aria-label=${t("Name for another {name} account", { name })} placeholder=${t("Name for another {name} account", { name })} maxlength="60" value=${label} disabled=${signingIn} onInput=${(event) => setLabel(event.target.value)} />
        ${signingIn
          ? html`<${Button} variant="ghost" size="sm" onClick=${() => bridge.local.cancelAddAccount({ agent }).catch(() => {})}>${t("Cancel sign-in")}<//>`
          : html`<${Button} size="sm" disabled=${!label.trim()} onClick=${add}>${t("Add account")}<//>`}
      </div>
      ${failure ? html`<p class="wrap" role="alert">${failure}</p>` : null}
    </${Section}>
  `;
}

/** Settings › This Mac › Accounts: the accounts local chats can use, and whether a limit switches between them by itself.
 *  The section and its heading show once the accounts are read; until then, or when they cannot be, nothing does. */
export function LocalAccountsSection() {
  const [state, setState] = useState(null);
  const read = async () => {
    const answers = await Promise.all(AGENTS.map((agent) => bridge.local.accounts({ agent: agent.id })));
    setState({ mode: answers[0].mode, accounts: Object.fromEntries(AGENTS.map((agent, index) => [agent.id, answers[index].accounts])) });
  };
  useEffect(() => {
    void read().catch(() => {});
    return bridge.on("localAccounts:changed", () => void read().catch(() => {}));
  }, []);
  if (!state) return null;
  const choose = async (mode) => {
    await bridge.local.setAccountMode({ mode });
    setState({ ...state, mode });
  };
  return html`
    <h3 class="settings-heading" data-mac-section="accounts" tabindex="-1">${t("Accounts")}</h3>
    <div class="settings-section">
      <${Section}>
        <div class="setting">
          <div class="setting-text"><strong>${t("When an account hits its limit")}</strong><span class="wrap">${t(state.mode === "auto" ? "The chat moves to another account here and keeps going." : "You are asked before the chat moves to another account.")}</span></div>
          <${Select} aria-label=${t("When an account hits its limit")} value=${state.mode} onChange=${(event) => void choose(event.target.value).catch(() => {})}>
            <option value="auto">${t("Switch automatically")}</option>
            <option value="ask">${t("Ask first")}</option>
          </${Select}>
        </div>
      </${Section}>
      ${AGENTS.map((agent) => html`<${AgentAccounts} key=${agent.id} agent=${agent.id} name=${agent.name} accounts=${state.accounts[agent.id]} onChanged=${() => void read().catch(() => {})} />`)}
    </div>
  `;
}
