import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import { library as bridge } from "./bridge.mjs";
import { Spinner } from "./icons.mjs";
import { Button, Dialog, Notice, Progress } from "./parts.mjs";
import { ARTIFACT_UPGRADE_COPY, artifactUpgradeErrorText, artifactUpgradeNoticeBody, artifactUpgradeTitle, artifactUpgradeView, runArtifactUpgrade } from "./web-artifact-upgrade.mjs";

export const UPGRADE_MENU_LABEL = ARTIFACT_UPGRADE_COPY.menu;

/** Whether new upgrades can start, and the person's unfinished ones. A failed read offers nothing: the files keep working. */
export function useArtifactUpgrades() {
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState([]);
  const refresh = useCallback(() => {
    bridge.upgrades().then((answer) => { setEnabled(answer.new_starts_enabled === true); setOpen(answer.open ?? []); }, () => { setEnabled(false); setOpen([]); });
  }, []);
  useEffect(refresh, [refresh]);
  return { enabled, open, refresh };
}

/** Upgrades one older file the person owns. Each step answers from durable state, so closing and reopening resumes. */
export function ArtifactUpgradeDialog({ artifact, onClose }) {
  const id = artifact.id;
  const [state, setState] = useState(null);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState(null);
  const stop = useRef(false);
  useEffect(() => { stop.current = false; return () => { stop.current = true; }; }, []);
  const failedWith = (cause) => setError(artifactUpgradeErrorText(cause?.code));
  const load = useCallback(() => bridge.upgrade({ id }).then(setState, failedWith), [id]);
  useEffect(() => { void load(); }, [load]);
  const advance = useCallback(() => bridge.upgradeAdvance({ id }), [id]);
  const failed = (cause) => { failedWith(cause); void load(); };
  const run = async () => {
    setError(null); setRunning(true); stop.current = false;
    try { await runArtifactUpgrade(advance, setState, () => stop.current); }
    catch (cause) { failed(cause); }
    finally { setRunning(false); }
  };
  const act = async (action) => {
    if (action === "close") return onClose();
    if (action === "advance") return run();
    setError(null);
    if (action === "cancel" && running) { stop.current = true; setStopping(true); return undefined; }
    setRunning(true);
    try {
      const after = await bridge.upgradeCancel({ id });
      setState(after);
      if (action === "restart") { stop.current = false; await runArtifactUpgrade(advance, setState, () => stop.current); }
      else if (after.stage === "ready") onClose();
    } catch (cause) { failed(cause); }
    finally { setRunning(false); setStopping(false); }
    return undefined;
  };
  useEffect(() => { if (stopping && !running) void act("cancel"); }, [stopping, running]);
  const view = state ? artifactUpgradeView(state, { running, stopping }) : null;
  const footer = !view && error ? html`<${Button} onClick=${() => { setError(null); void load(); }}>${ARTIFACT_UPGRADE_COPY.retry}</${Button}>` : view?.primary || view?.secondary ? html`
    ${view.secondary ? html`<${Button} variant="secondary" disabled=${view.secondary.disabled} onClick=${() => act(view.secondary.action)}>${view.secondary.label}</${Button}>` : null}
    ${view.primary ? html`<${Button} onClick=${() => act(view.primary.action)}>${view.primary.label}</${Button}>` : null}
  ` : null;
  return html`<${Dialog} title=${artifactUpgradeTitle(artifact.name)} onClose=${() => { stop.current = true; onClose(); }} footer=${footer} data-artifact-upgrade=${state?.stage ?? "loading"}>
    ${!view && !error ? html`<${Spinner} />` : null}
    ${view ? html`<p class="quiet" role="status">${view.body}</p>` : null}
    ${view?.progress ? html`<${Progress} label=${ARTIFACT_UPGRADE_COPY.copying} max=${view.progress.max} value=${view.progress.value} />` : null}
    ${error ? html`<${Notice} tone="danger">${error}</${Notice}>` : null}
  </${Dialog}>`;
}

/** The files whose upgrade has started and not ended: they can't be edited, and a copied one isn't listed until it finishes. */
export function ArtifactUpgradesNotice({ open, onContinue }) {
  return open.map((file) => html`<${Notice} key=${file.id} tone="warning" title=${ARTIFACT_UPGRADE_COPY.noticeTitle} data-artifact-upgrade-notice=${file.id}>
    <span>${artifactUpgradeNoticeBody(file.name)}</span>
    <div><${Button} variant="secondary" size="sm" onClick=${() => onContinue(file)}>${ARTIFACT_UPGRADE_COPY.noticeAction}</${Button}></div>
  </${Notice}>`);
}
