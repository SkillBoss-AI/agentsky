import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { Icon, Spinner } from "./icons.mjs";
import * as bridge from "./bridge.mjs";
import { Button, Dialog, Input, Notice, StatePanel, Checkbox, Section } from "./parts.mjs";
import { t } from "./i18n.mjs";

const kilobytes = (bytes) => `${Math.max(1, Math.round(bytes / 1024))} KB`;
const count = (number, word) => {
  const key = `{count} ${word}${number === 1 ? "" : "s"}`;
  return t(key, { count: number });
};
const homeRelative = (path, home) => (home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);

/** What the scan of this Mac found, and whether the person allowed it. */
export function useSetup() {
  const [state, setState] = useState(null);
  const [scan, setScan] = useState(null);
  const [sourceAgents, setSourceAgents] = useState([]);
  const revision = useRef(0);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState(null);

  useEffect(() => {
    bridge.setup.state().then(setState, () => setState({ files: "not-determined", available: false, home: null }));
  }, []);

  const rescan = async (agents) => {
    const mine = ++revision.current;
    setScanning(true);
    setScanError(null);
    try {
      const next = await bridge.setup.scan(agents ? { agents } : undefined);
      if (mine !== revision.current) return;
      setScan(next);
      if (!agents) setSourceAgents(next.agents);
    } catch (cause) {
      if (mine === revision.current) setScanError(t("Could not scan local setup. Try again."));
    } finally {
      if (mine === revision.current) setScanning(false);
    }
  };
  const allowFiles = async (allow) => {
    const next = await bridge.setup.allowFiles({ allow });
    setState(next);
    if (!allow) { revision.current += 1; setScan(null); setSourceAgents([]); setScanning(false); setScanError(null); }
    return next;
  };
  useEffect(() => () => { revision.current += 1; }, []);
  return { state, scan, sourceAgents, scanning, scanError, rescan, allowFiles };
}

/** The Files grant: an in-app permission, since macOS asks nothing for these folders. */
export function FilesRow({ setup }) {
  const on = setup.state?.files === "granted";
  const [busy, setBusy] = useState(false);
  const flip = async () => {
    setBusy(true);
    try { await setup.allowFiles(!on); } finally { setBusy(false); }
  };
  return html`
    <${Section}>
      <div class="setting">
        <span class=${`setting-icon ${on ? "is-on" : ""}`}><${Icon} name="folder" size=${16} /></span>
        <div class="setting-text"><strong>${t("Files")}</strong><span>${t("~/.claude, ~/.codex and ~/.cursor — agents, skills and plans.")}</span></div>
        <span class=${`grant ${on ? "is-on" : ""}`}>${on ? t("On") : t("Off")}</span>
        <${Button} variant="secondary" size="sm" disabled=${busy || setup.state === null} onClick=${flip}>${busy ? html`<${Spinner} />` : on ? t("Turn off") : t("Turn on")}</${Button}>
      </div>
    </${Section}>
  `;
}

function FilesOff({ what }) {
  return html`<p class="quiet">${t("Files is off, so AgentSky did not look for {what} on this Mac. Turn it on in the previous step, or later in Settings.", { what })}</p>`;
}

const PLAIN_REASONS = [
  [/reserved/i, "This name is kept for AgentSky itself. Rename the skill to bring it."],
  [/`name` is required|name_mismatch/i, "Its name needs lowercase letters, digits and hyphens."],
  [/`description` is required/i, "It needs a description."],
  [/frontmatter/i, "Its SKILL.md has no name and description at the top."],
  [/30 ?MB|too large/i, "It is larger than 30 MB."],
];

function plainReason(reason) {
  return PLAIN_REASONS.find(([pattern]) => pattern.test(reason ?? ""))?.[1] ?? reason;
}

function outcomeLine(event) {
  if (event.type === "imported_skill") {
    const left = event.outcome.startsWith("skipped");
    return { key: `skill:${event.name}`, kind: left ? "left" : event.outcome === "unchanged" ? "current" : "added", name: event.name, reason: left ? plainReason(event.outcome.replace(/^skipped:\s*/, "")) : null };
  }
  if (event.type === "instructions" && event.outcome !== "none") {
    return { key: "instructions", kind: event.outcome === "failed" ? "left" : event.outcome === "kept" ? "current" : "added", name: t("Instructions"), reason: event.outcome === "failed" ? event.detail ?? t("Not uploaded.") : null };
  }
  if (event.type === "secret" && event.outcome !== "skipped") {
    return { key: `secret:${event.name}`, kind: event.outcome === "failed" ? "left" : "key", name: event.name, reason: event.outcome === "failed" ? event.detail ?? t("Could not be saved.") : null };
  }
  return null;
}

/** The import's outcome in a few counted lines; what was left out stays folded away with its reasons. */
export function importSummary(lines) {
  const of = (kind) => lines.filter((line) => line.kind === kind);
  const skills = (kind) => of(kind).filter((line) => line.key.startsWith("skill:")).length;
  const rows = [];
  if (skills("added")) rows.push(t(skills("added") === 1 ? "{count} skill added" : "{count} skills added", { count: skills("added") }));
  if (skills("current")) rows.push(t(skills("current") === 1 ? "{count} skill already up to date" : "{count} skills already up to date", { count: skills("current") }));
  if (lines.some((line) => line.key === "instructions" && line.kind === "added")) rows.push(t("Your instructions apply to every new conversation"));
  if (of("key").length) rows.push(t(of("key").length === 1 ? "{count} key saved to your vault" : "{count} keys saved to your vault", { count: of("key").length }));
  if (lines.some((line) => line.key === "instructions" && line.kind === "current")) rows.push(t("Existing instructions kept"));
  return { rows, left: of("left") };
}

function ImportResult({ lines, busy, failed }) {
  const { rows, left } = importSummary(lines);
  return html`
    <div class="choices">
      ${busy && rows.length === 0 ? html`<p class="quiet"><${Spinner} /> ${t("Sending…")}</p>` : null}
      ${!busy && !failed && rows.length === 0 && left.length === 0 ? html`<p class="quiet">${t("Nothing needed to change.")}</p>` : null}
      ${rows.map((row) => html`<div class="choice import-row" key=${row}><span class="ready"><${Icon} name="check" size=${14} /></span><div class="choice-text"><strong>${row}</strong></div></div>`)}
      ${left.length ? html`
        <details class="choice import-left">
          <summary><span class="choice-text"><strong>${t("{value} left out", { value: count(left.length, "item") })}</strong></span><span class="quiet">${t("Show")}</span></summary>
          <ul>${left.map((line) => html`<li key=${line.key}><strong>${line.name}</strong> <span class="quiet">${line.reason}</span></li>`)}</ul>
        </details>
      ` : null}
    </div>
  `;
}

/** What this Mac holds that the account can use: skills, global instructions and the tool keys the person picks. */
export function BringStep({ setup, onContinue, onBusyChange = () => {} }) {
  const [chosen, setChosen] = useState(() => new Set());
  const [sources, setSources] = useState(null);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState(null);
  const [error, setError] = useState(null);
  const allowed = setup.state?.files === "granted";

  useEffect(() => {
    if (allowed && !setup.scan && !setup.scanning && !setup.scanError) void setup.rescan();
  }, [allowed]);

  const found = setup.scan;
  const availableSources = (setup.sourceAgents ?? found?.agents ?? []).map((item) => item.id);
  const selectedSources = sources ?? new Set(availableSources);
  const scan = found ? { ...found,
    skills: found.skills.filter((item) => selectedSources.has(item.agent)),
    instructions: found.instructions.filter((item) => selectedSources.has(item.agent)),
    secrets: found.secrets.filter((item) => selectedSources.has(item.agent)),
  } : null;
  const nothing = found && availableSources.length === 0;
  const toggle = (name) => setChosen((current) => {
    const next = new Set(current);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    return next;
  });
  const bring = async () => {
    if (!selectedSources.size || busy || setup.scanning || setup.scanError) return;
    onBusyChange(true);
    setBusy(true);
    setError(null);
    setLines([]);
    const stop = bridge.on("setup:event", (event) => {
      const line = outcomeLine(event);
      if (line) setLines((current) => [...(current ?? []).filter((existing) => existing.key !== line.key), line]);
    });
    try {
      const secrets = scan.secrets.filter((item) => chosen.has(item.name)).map((item) => item.name);
      const result = await bridge.setup.run({ steps: secrets.length ? ["import", "secrets"] : ["import"], agents: [...selectedSources], secrets });
      setLines(result.events.map(outcomeLine).filter(Boolean));
    } catch (cause) {
      setError({ code: cause.code, message: t("Could not finish importing. Items already imported are kept. Try again.") });
    } finally {
      stop();
      setBusy(false);
      onBusyChange(false);
    }
  };
  const done = lines !== null && !busy && !error;
  const sending = (scan?.skills.length ?? 0) + (scan?.instructions.length ?? 0) + (scan?.secrets ?? []).filter((item) => chosen.has(item.name)).length;

  return html`
    <div class="onboarding-body">
      <p class="lede">${t("Your skills and instructions go to your account. Tool keys go only if you tick them.")}</p>
      ${!allowed ? html`<${FilesOff} what="skills or instructions" />` : null}
      ${allowed && setup.scanning ? html`<p class="quiet"><${Spinner} /> ${t("Looking at your agent folders…")}</p>` : null}
      ${allowed && setup.scanError ? html`<${StatePanel} kind="error" inline action=${html`<${Button} size="sm" variant="secondary" onClick=${() => setup.rescan(sources ? [...sources] : undefined)}>${t("Try again")}</${Button}>`}>${setup.scanError}</${StatePanel}>` : null}
      ${nothing ? html`<p class="quiet">${t("Nothing to bring: no skills, no global instructions file and no tool keys were found.")}</p>` : null}
      ${scan && !nothing && lines === null ? html`
        <${Section}>
          ${availableSources.map((agent) => html`
            <label class="setting" key=${agent}>
              <div class="setting-text"><strong>${(setup.sourceAgents ?? found.agents).find((item) => item.id === agent)?.name ?? agent}</strong><span>${t("Skills and instructions")}</span></div>
              <${Checkbox} class="ui-input" data-size="default" checked=${selectedSources.has(agent)} disabled=${busy} aria-label=${(setup.sourceAgents ?? found.agents).find((item) => item.id === agent)?.name ?? agent}
                onChange=${() => { const next = new Set(selectedSources); if (next.has(agent)) next.delete(agent); else next.add(agent); setSources(next); if (next.size) void setup.rescan([...next]); }} />
            </label>`)}
          ${scan.skills.length ? html`<div class="setting"><div class="setting-text"><strong>${count(scan.skills.length, "skill")}</strong><span class="wrap">${scan.skills.map((skill) => skill.name).join(", ")}</span></div></div>` : null}
          ${scan.instructions.map((item) => html`
            <div class="setting" key=${item.path}><div class="setting-text"><strong>${t("Instructions")}</strong><span class="wrap">${homeRelative(item.path, setup.state?.home)} · ${kilobytes(item.bytes)}${item.imports.length ? t(" · with {value} it imports", { value: count(item.imports.length, "file") }) : ""}</span></div></div>
          `)}
          ${scan.ignored.map((item) => html`
            <div class="setting" key=${item.dir}><div class="setting-text"><strong>${t("Left out")}</strong><span class="wrap">${homeRelative(item.dir, setup.state?.home)}: ${item.reason}</span></div></div>
          `)}
        </${Section}>
        ${scan.secrets.length ? html`
          <p class="quiet">${t("Keys your tools use. Each one you tick is saved to your secrets; the rest stay here.")}</p>
          <div class="choices">
            ${scan.secrets.map((secret) => html`
              <label class="choice" key=${secret.name}>
                <${Checkbox} class="ui-input" data-size="default" checked=${chosen.has(secret.name)} disabled=${busy} onChange=${() => toggle(secret.name)} />
                <div class="choice-text"><strong>${secret.name}</strong><span>${secret.url}</span></div>
              </label>
            `)}
          </div>
        ` : null}
      ` : null}
      ${lines !== null ? html`<${ImportResult} lines=${lines} busy=${busy} failed=${!!error} />` : null}
      ${error?.code === "not_linked" ? html`
        <${Section}><div class="setting">
          <div class="setting-text"><strong>${t("Finish linking in your browser")}</strong><span class="wrap">${t("Open agentsky.dev and sign in once, so your skills have a workspace to land in. Then try again.")}</span></div>
          <${Button} variant="secondary" size="sm" onClick=${() => bridge.setup.openSite()}>${t("Open agentsky.dev")}</${Button}>
        </div></${Section}>
      ` : error ? html`<${Notice} tone="danger">${error.message}<//>` : null}
    </div>
    <footer class="onboarding-foot">
      ${scan && !nothing && !done ? html`<${Button} variant="secondary" disabled=${busy} onClick=${onContinue}>${t("Not now")}</${Button}>` : null}
      ${scan && !nothing && !done
        ? html`<${Button} disabled=${busy || setup.scanning || !!setup.scanError || sending === 0} onClick=${bring}>${busy ? t("Sending…") : error ? t("Try Again") : t("Import")} <${Icon} name="arrow" size=${15} /></${Button}>`
        : html`<${Button} disabled=${setup.scanning} onClick=${onContinue}>${t("Close")} <${Icon} name="arrow" size=${15} /></${Button}>`}
    </footer>
  `;
}

/** The same setup importer is reachable from Settings and Skills. */
export function ImportSetupDialog({ onClose }) {
  const setup = useSetup();
  const [busy, setBusy] = useState(false);
  return html`
    <${Dialog} title=${t("Bring your setup")} size="wide" class="library-clone" dismissible=${!busy} onClose=${onClose} data-clone-from-local>
      ${setup.state?.files === "granted" ? null : html`<${FilesRow} setup=${setup} />`}
      <${BringStep} setup=${setup} onContinue=${onClose} onBusyChange=${setBusy} />
    <//>
  `;
}
