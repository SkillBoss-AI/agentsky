import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { LANGUAGE, LANGUAGES, t } from "./i18n.mjs";
import { Select } from "./parts.mjs";

/** Saves the account language before reloading this window; a failed attempt remains available to retry. */
export function LanguageRow() {
  const [failure, setFailure] = useState(null);
  const [saving, setSaving] = useState(false);
  const attempt = useRef(0);
  useEffect(() => {
    const stop = bridge.on("auth:changed", () => { attempt.current += 1; setFailure(null); setSaving(false); });
    return () => { attempt.current += 1; stop(); };
  }, []);
  const choose = async (language) => {
    if (language === LANGUAGE || saving) return;
    const revision = ++attempt.current;
    setSaving(true);
    setFailure(null);
    try {
      const receipt = await bridge.settings.setLanguage({ language });
      if (receipt !== language) throw Object.assign(new Error("Language change unconfirmed."), { code: "language_save_unconfirmed" });
      if (revision !== attempt.current) return;
      const url = new URL(window.location.href);
      url.searchParams.set("lang", language);
      window.location.replace(url.href);
    } catch (cause) {
      if (revision === attempt.current && cause?.code !== "scope_changed") setFailure({ language, unconfirmed: cause?.code !== "language_save_failed" });
    } finally {
      if (revision === attempt.current) setSaving(false);
    }
  };
  return html`
    <div class="setting" data-language-setting=${LANGUAGE}>
      <div class="setting-text"><strong>${t("Language")}</strong><span>${t("Menus, settings and the composer in this app.")}</span>
        ${failure ? html`<span class="is-alert wrap" role="alert">${t(failure.unconfirmed ? "The language change could not be confirmed. This window is still using its previous language." : "Your account language could not be saved. Your previous language is unchanged on this Mac.")} <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${saving} onClick=${() => void choose(failure.language)}>${t("Try again")}</button></span>` : null}
      </div>
      <${Select} aria-label=${t("Language")} value=${LANGUAGE} disabled=${saving} onChange=${(event) => void choose(event.target.value)}>
        ${LANGUAGES.map((entry) => html`<option key=${entry.code} value=${entry.code} lang=${entry.htmlLang}>${entry.name}</option>`)}
      </${Select}>
    </div>
  `;
}
