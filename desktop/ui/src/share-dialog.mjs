import { html } from "htm/preact/standalone";
import { Icon } from "./icons.mjs";
import { Button, Dialog, Select, SkeletonRows } from "./parts.mjs";
import { t } from "./i18n.mjs";

const LEVEL_ICONS = { private: "lucide-lock", workspace: "lucide-users", link: "lucide-globe", public: "lucide-globe" };

/** The icon for an access level: a lock, the workspace's people, or the globe for anyone with the link. */
export const levelIcon = (level) => LEVEL_ICONS[level] ?? "lucide-lock";

/**
 * A row's access when it has one choice only (a guest can only view): the same compact Select every other row draws,
 * holding that one choice, so access never reads three ways in one dialog.
 */
export function AccessSelect({ label, value }) {
  return html`<${Select} class="share-access" aria-label=${label} value="only" data-access-only><option value="only">${value}</option></${Select}>`;
}

/**
 * The one Share dialog, for anything that can be shared: a chat, an artifact,
 * a result an agent published. What is being shared supplies its state; the
 * dialog is always the same: the people who can use it (when the thing has
 * people), General access with its level and what that level means, anything
 * particular to the thing, and one Copy link.
 *
 * `kind` marks the dialog for tests and styles (`data-share-dialog`). `title` names the kind of thing shared ("Share
 * chat"); `subject`, when given, is the thing's own name on a line of its own, cut with an ellipsis.
 * `levels` is `[{ value, label }]`; without `onLevel` the level is read only
 * and shows `levelName`. `role` is what the level lets people do ("Can view");
 * with `roles` (`[{ value, label }]`) and `onRole` it is a choice, `roleValue` the
 * current one. `detail` is a second line under the explanation.
 * `copy` is `{ onCopy, copied, disabled, label? }`, or null when there is no link to
 * copy yet; `footerStart` sits before it (a download menu).
 */
export function ShareDialog({
  kind, title, subject = null, onClose, loading = false, busy = false, people = null, level = null, levels = [], onLevel = null,
  levelName = "", explanation = null, role = null, roles = null, roleValue = null, onRole = null, detail = null, children = null, note = null, error = null, copy = null, footerStart = null,
}) {
  const footer = html`
    <div class="share-dialog-foot">
      ${footerStart}
      ${copy ? html`<${Button} size="sm" class="share-copy" disabled=${busy || copy.disabled} onClick=${copy.onCopy} data-share-copy><${Icon} name="lucide-link-2" size=${14} />${copy.copied ? t("Copied") : copy.label ?? t("Copy link")}</${Button}>` : null}
    </div>
  `;
  return html`
    <${Dialog} title=${title} size="wide" class="share-dialog" onClose=${() => { if (!busy) onClose(); }} footer=${footer}>
      <div class="share-body" data-share-dialog=${kind}>
        ${subject ? html`<p class="share-subject" data-share-subject data-tooltip=${subject}>${subject}</p>` : null}
        ${loading && !error ? html`<${SkeletonRows} rows=${3} label=${t("Loading sharing…")} data-share-loading />` : null}
        ${people}
        ${level ? html`
          <section class="share-section" aria-label=${t("General access")} data-general-access>
            <div class="share-level">
              <span class="share-avatar is-muted"><${Icon} name=${levelIcon(level)} size=${16} /></span>
              <div class="share-level-text">
                ${onLevel ? html`
                  <${Select} class="share-select" aria-label=${t("Access level")} value=${level} disabled=${busy} onChange=${(event) => { if (!busy) onLevel(event.target.value); }} data-visibility-select>
                    ${levels.map((option) => html`<option key=${option.value} value=${option.value}>${option.label}</option>`)}
                  </${Select}>
                ` : html`<span class="share-level-name">${levelName}</span>`}
                ${explanation ? html`<p role="status" class="share-note" data-share-summary>${explanation}</p>` : null}
                ${detail ? html`<p class="share-note" data-share-detail>${detail}</p>` : null}
              </div>
              ${roles && onRole ? html`
                <${Select} class="share-access" aria-label=${t("What people with the link can do")} value=${roleValue} disabled=${busy} onChange=${(event) => { if (!busy) onRole(event.target.value); }} data-link-role-select>
                  ${roles.map((option) => html`<option key=${option.value} value=${option.value}>${option.label}</option>`)}
                </${Select}>
              ` : role ? html`<${AccessSelect} label=${t("What people with the link can do")} value=${role} />` : null}
            </div>
          </section>
        ` : null}
        ${children}
        ${note ? html`<p role="status" class="share-note">${note}</p>` : null}
        ${error ? html`<p role="alert" class="share-alert">${error}</p>` : null}
      </div>
    </${Dialog}>
  `;
}
