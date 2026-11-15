import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Icon } from "./icons.mjs";
import { takePastedSecrets, vaultReference } from "./rich-text.mjs";
import { t } from "./i18n.mjs";

/** Whether a pasted credential names its service plainly enough to save without asking. */
const savable = (hint) => Boolean(hint.injection && hint.suggestedHost && !hint.hostAmbiguous);

/**
 * Keeps pasted credentials out of a message. Each becomes a chip; sending
 * saves it in the conversation's vault and the message carries only a
 * reference. `sessionId` names that conversation; before one exists, `vault`
 * says whether the chat being started can take secrets. `read` and `write`
 * are the composer's text.
 */
export function useSecretGuard({ sessionId = null, vault = false, read, write }) {
  const [chips, setChips] = useState([]);
  const [sessionVault, setSessionVault] = useState(false);
  const text = useRef(read);
  text.current = read;

  useEffect(() => {
    setSessionVault(false);
    if (!sessionId) return undefined;
    let live = true;
    bridge.transcript.vault({ sessionId }).then((answer) => { if (live) setSessionVault(answer?.available === true); }, () => {});
    return () => { live = false; };
  }, [sessionId]);

  const canStore = sessionId ? sessionVault : vault;
  const saved = (hint) => canStore && savable(hint);

  return {
    chips,
    saved,
    /** Takes the credentials out of a paste; answers whether it handled the event. */
    acceptPaste(event) {
      const { text: rest, hints } = takePastedSecrets(event.clipboardData?.getData("text") ?? "");
      if (!hints.length) return false;
      event.preventDefault();
      setChips((current) => [...current, ...hints.filter((hint) => !current.some((entry) => entry.value === hint.value))]);
      const target = event.currentTarget;
      write(target.value.slice(0, target.selectionStart) + rest + target.value.slice(target.selectionEnd));
      return true;
    },
    /** Puts a chip's value back in the message as plain text. */
    keep(hint) {
      setChips((current) => current.filter((entry) => entry.value !== hint.value));
      write([text.current().trimEnd(), hint.value].filter(Boolean).join(" "));
    },
    /**
     * Readies the chips for a send: the text that refers to them and, before
     * a conversation exists, the secrets its start stores. With one open
     * they are stored here first.
     */
    async seal(words) {
      const secrets = chips.filter(saved).map((hint) => ({ name: hint.suggestedName, host: hint.suggestedHost, header: hint.injection.header, valueTemplate: hint.injection.valueTemplate, value: hint.value }));
      const references = [];
      for (const secret of secrets) {
        const stored = sessionId ? await bridge.transcript.storeSecret({ sessionId, ...secret }) : null;
        references.push(stored?.reference ?? vaultReference(secret));
      }
      return { text: [words, ...references].filter(Boolean).join(" "), secrets: sessionId ? [] : secrets };
    },
    reset: () => setChips([]),
  };
}

/** The pasted credentials, one chip each, above the composer's text. */
export function SecretChips({ guard, disabled = false }) {
  if (!guard.chips.length) return null;
  return html`
    <div class="compare-chips" aria-label=${t("Pasted credentials")}>
      ${guard.chips.map((hint) => html`
        <span class="chip secret-chip" key=${hint.value} data-secret-chip=${hint.suggestedName}
          data-tooltip=${guard.saved(hint) ? t("Saved to Secrets when you send. The agent gets a reference for {suggestedHost}, not the value.", { suggestedHost: hint.suggestedHost }) : t("Not sent. Add it on Settings › Secrets, or × to keep it as text.")}>
          <${Icon} name="lucide-lock" size=${12} />${hint.kind}
          <button type="button" aria-label=${t("Keep {kind} as text", { kind: hint.kind })} disabled=${disabled} onClick=${() => guard.keep(hint)}>×</button>
        </span>
      `)}
    </div>
  `;
}
