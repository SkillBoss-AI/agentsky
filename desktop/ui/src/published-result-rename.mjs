import { html, useState } from "htm/preact/standalone";
import { library as bridge } from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { Button, Dialog, Input, Notice } from "./parts.mjs";

/** Give a published result a new name. Its links and versions stay. */
export function RenameResult({ artifact, onRenamed, onClose }) {
  const [name, setName] = useState(artifact.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true); setError(null);
    try { onRenamed((await bridge.platformRename({ id: artifact.id, name: name.trim() })).name); }
    catch (cause) { setError(cause.code === "name_taken" ? t("This task already has a result with that name.") : t("The name could not be changed.")); setBusy(false); }
  };
  return html`<${Dialog} title=${t("Rename {name}", { name: artifact.name })} dismissible=${!busy} onClose=${onClose} data-rename-result>
    <form onSubmit=${submit}>
      ${error ? html`<${Notice} tone="danger">${error}</${Notice}>` : null}
      <${Input} aria-label=${t("New name")} maxLength="120" value=${name} disabled=${busy} autofocus onInput=${(event) => setName(event.currentTarget.value)} />
      <p class="share-note">${t("Its links and versions stay as they are.")}</p>
      <${Button} type="submit" disabled=${busy || !name.trim() || name.trim() === artifact.name}>${busy ? t("Saving…") : t("Rename")}</${Button}>
    </form>
  </${Dialog}>`;
}
