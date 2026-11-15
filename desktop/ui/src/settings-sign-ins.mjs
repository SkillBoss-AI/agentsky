import { html, useEffect, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { useMacOnlyMode } from "./cloud-state.mjs";
import { t } from "./i18n.mjs";
import { Spinner } from "./icons.mjs";
import { Button, Section, SettingRow, StatePanel } from "./parts.mjs";

const PROVIDERS = { google: "Google", apple: "Apple", linkedin: "LinkedIn" };

/** The account's sign-in methods and the accounts linked into it, with a way to link another; hidden where linking is off and in Mac-only mode. */
export function SignInMethods() {
  return useMacOnlyMode() === false ? html`<${SignInMethodsContent} />` : null;
}

function SignInMethodsContent() {
  const [view, setView] = useState(undefined);
  const [error, setError] = useState(null);
  const [opening, setOpening] = useState(false);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    let live = true;
    const read = () => bridge.signIns.list().then((next) => { if (live) { setView(next); setError(null); } }, (cause) => { if (live) setError(cause.message); });
    void read();
    const stop = bridge.on("auth:changed", () => void read());
    const refocus = () => { if (opened) void read(); };
    window.addEventListener("focus", refocus);
    return () => { live = false; stop(); window.removeEventListener("focus", refocus); };
  }, [opened]);
  if (!view) return null;
  const link = async () => {
    if (opening) return;
    setOpening(true); setError(null);
    try { await bridge.signIns.link(); setOpened(true); } catch (cause) { setError(cause.message); }
    setOpening(false);
  };
  return html`
    <h3 class="settings-heading" data-tooltip=${t("Signed in with two accounts? Link them so your connected apps, workspaces and chats follow you whichever one you sign in with.")}>${t("Sign-in methods")}</h3>
    <${Section} data-sign-in-methods>
      ${view.sign_ins.map((method) => html`
        <${SettingRow} key=${method.id} title=${method.provider === "password" ? t("Email and password") : PROVIDERS[method.provider] ?? method.provider} description=${method.label ?? undefined} />
      `)}
      ${view.links.map((linked) => html`
        <${SettingRow} key=${linked.id} title=${linked.linked_email ?? t("Linked account")}><span class="settings-value">${linked.state === "done" ? t("Linked") : t("Linking")}</span></${SettingRow}>
      `)}
      <${SettingRow} title=${t("Link another account")} description=${opened ? t("Finish in your browser. You will see both accounts before anything changes.") : undefined}>
        <${Button} variant="secondary" size="sm" data-link-account disabled=${opening} onClick=${link}>${opening ? html`<${Spinner} />` : null}${t("Link")}</${Button}>
      </${SettingRow}>
      ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
    </${Section}>
  `;
}
