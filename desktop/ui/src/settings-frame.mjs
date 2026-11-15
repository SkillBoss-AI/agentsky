import { html } from "htm/preact/standalone";
import { Icon } from "./icons.mjs";
import { t } from "./i18n.mjs";

/**
 * Settings' two-pane frame, as the web's LibraryShell draws it: the
 * SettingsNav column (page title, optional `lead` rows, the sections in their
 * groups, optional `foot` rows), then the chosen section's title and body.
 *
 * `groups` is `[{ label, items: [{ id, title, icon }] }]`; a group with
 * `separator: true` draws its `label` as a quiet line between groups instead.
 * `current` is the chosen item (its `title` heads the body), and
 * `name` is the frame's data attribute (`data-settings`). With `onBack` the
 * frame is a hub: its section list takes the sidebar's place, headed by a
 * Back row instead of the title.
 */
export function SettingsFrame({ title, name, groups, section, current, onSection, onBack = null, lead = null, foot = null, children }) {
  return html`
    <div class=${onBack ? "settings is-hub" : "settings"} ...${{ [`data-${name}`]: "" }}>
      <${SettingsNav} title=${title} groups=${groups} section=${section} onSection=${onSection} onBack=${onBack} lead=${lead} foot=${foot} />
      <section class="settings-body" aria-label=${current?.title ?? section}>
        <header class="page-header settings-head"><h1>${current?.title ?? section}</h1></header>
        ${children}
      </section>
    </div>
  `;
}

/** The section list Settings and Library share: the page title (or, with `onBack`, a Back row), optional `lead` rows,
 *  the grouped sections and optional `foot` rows. */
export function SettingsNav({ title, groups, section, onSection, onBack = null, lead = null, foot = null }) {
  return html`
    <nav class="settings-nav" aria-label=${title}>
      ${onBack
        ? html`<div class="settings-nav-head"><button type="button" class="nav-row" data-settings-back onClick=${onBack}><${Icon} name="lucide-arrow-left" size=${15} /><span>${t("Back")}</span></button></div>`
        : html`<h1>${title}</h1>`}
      ${lead ? html`<div class="settings-group">${lead}</div>` : null}
      ${groups.map((group, index) => group.separator
        ? html`<div class="settings-workspace-sep" key=${`sep-${index}`}>${group.label ?? ""}</div>`
        : html`
          <div class="settings-group" key=${group.label ?? `group-${index}`}>
            ${group.label ? html`<h2>${group.label}</h2>` : null}
            ${(group.items ?? []).map((entry) => html`
              <button type="button" key=${entry.id} class=${`nav-row ${entry.id === section ? "is-selected" : ""}`} aria-current=${entry.id === section ? "page" : undefined} data-section=${entry.id} onClick=${() => onSection(entry.id)}>
                <${Icon} name=${entry.icon} size=${15} /><span>${entry.title}</span>
              </button>
            `)}
          </div>
        `)}
      ${foot ? html`<div class="settings-group settings-foot">${foot}</div>` : null}
    </nav>
  `;
}
