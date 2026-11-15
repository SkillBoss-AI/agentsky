import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { Button, StatePanel } from "./parts.mjs";
import { Spinner } from "./icons.mjs";
import { PLUGIN_VERSIONS_COPY as copy, pluginVersionError } from "./web-plugins.mjs";
import { onWorkspaceChanged } from "./thread-actions.mjs";
import { LOCALE, t } from "./i18n.mjs";

const savedOn = (at) => {
  const when = new Date(at ?? "");
  return Number.isFinite(when.getTime()) ? when.toLocaleDateString(LOCALE, { month: "short", day: "numeric", year: when.getFullYear() === new Date().getFullYear() ? undefined : "numeric" }) : "";
};

export function PluginVersions({ pluginId, onChanged }) {
  const [history, setHistory] = useState(null);
  const [error, setError] = useState(null);
  const [restoring, setRestoring] = useState(null);
  const [round, setRound] = useState(0);
  const generation = useRef(0);
  const supported = typeof bridge.plugins.revisions === "function";
  useEffect(() => {
    const changed = () => {
      generation.current++;
      setRound(value => value + 1);
    };
    const stopWorkspace = onWorkspaceChanged(changed);
    const stopAuth = bridge.on("auth:changed", changed);
    return () => { stopWorkspace(); stopAuth(); };
  }, []);
  useEffect(() => {
    const current = ++generation.current;
    setHistory(null);
    setError(null);
    setRestoring(null);
    if (supported) bridge.plugins.revisions({ id: pluginId }).then(value => {
      if (current === generation.current) setHistory(value);
    }, () => {
      if (current === generation.current) setError(copy.loadFailed);
    });
    return () => { generation.current++; };
  }, [pluginId, round, supported]);
  const restore = async revision => {
    if (!history || restoring) return;
    const current = generation.current;
    setRestoring(revision);
    try {
      await bridge.plugins.update({ id: pluginId, body: { rollback_revision: revision, expected_revision: history.active_revision } });
      if (current !== generation.current) return;
      onChanged();
      setRound(value => value + 1);
    } catch (cause) {
      if (current !== generation.current) return;
      setHistory(null);
      setError(pluginVersionError(cause?.code, true));
      setRestoring(null);
    }
  };
  return html`<section class="plugin-flat-section" aria-label=${t(copy.title)}><h3>${t(copy.title)}</h3>
    ${!supported ? html`<${StatePanel} kind="empty" inline>${t(copy.unavailable)}</${StatePanel}>`
      : error ? html`<${StatePanel} kind="error" inline action=${html`<${Button} variant="secondary" size="sm" onClick=${() => setRound(value => value + 1)}>${t(error === copy.loadFailed ? copy.tryAgain : copy.retry)}</${Button}>`}>${t(error)}</${StatePanel}>`
      : !history ? html`<${StatePanel} kind="loading" inline>${t(copy.loading)}</${StatePanel}>`
      : !history.revisions.length ? html`<${StatePanel} kind="empty" inline>${t(copy.empty)}</${StatePanel}>`
      : html`<ul class="plugin-account-list">${history.revisions.map(version => html`<li key=${version.id} class="plugin-account-row">
        <span class="plugin-account-identity"><span class="plugin-account-name">${version.version || t(copy.unnamed)}</span><span class="plugin-account-meta quiet">${savedOn(version.created_at)}</span></span>
        ${version.id === history.active_revision ? html`<span class="quiet">${t(copy.current)}</span>`
          : html`<${Button} variant="secondary" size="sm" disabled=${restoring !== null} aria-label=${`${t(copy.restore)} ${version.version || t(copy.unnamed)}`} onClick=${() => restore(version.id)}>${restoring === version.id ? html`<${Spinner} />${t(copy.restoring)}` : t(copy.restore)}</${Button}>`}
      </li>`)}</ul>`}
  </section>`;
}
