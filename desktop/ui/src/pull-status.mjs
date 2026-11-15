import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { app, composer } from "./bridge.mjs";
import { t } from "./i18n.mjs";
import { HoverCard, ageLabel } from "./parts.mjs";
import { PULL_STATUS_FRESH_MS, PULL_STATUS_REFRESH_MS, pullStatusCard, pullStatusTarget } from "./web-app-copy.mjs";

const reads = new Map();

function readPull({ repo, number }) {
  const key = `${repo}#${number}`;
  const held = reads.get(key);
  if (held && Date.now() - held.at < PULL_STATUS_FRESH_MS) return held.pull;
  const pull = composer.pullStatus({ repo, number }).then((answer) => answer?.pull ?? null, () => null);
  reads.set(key, { at: Date.now(), pull });
  return pull;
}

/** A pull request link as a chip whose dot is its real state: a plain link until, or unless, that state can be read. */
export function PullChip({ href, label, text }) {
  const target = pullStatusTarget(href);
  const box = useRef(null);
  const [pull, setPull] = useState(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!target || !seen || pull?.final) return undefined;
    let live = true;
    const read = () => { if (box.current?.isConnected) void readPull(target).then((next) => { if (live) setPull(next); }); };
    read();
    const timer = setInterval(read, PULL_STATUS_REFRESH_MS);
    return () => { live = false; clearInterval(timer); };
  }, [href, seen, pull?.final]);
  if (!pull) return html`<span ref=${box}><a href=${href}>${text}</a></span>`;
  const card = pullStatusCard(pull, t, pull.updated_at ? ageLabel(pull.updated_at) : null);
  const facts = () => ({ title: card.title, meta: card.meta, rows: card.rows, action: { label: card.action, run: () => void app.openExternal({ url: href }).catch(() => {}) } });
  return html`<span ref=${box}><${HoverCard} facts=${facts} icon=${(row) => (row.kind === "state" ? html`<span class="pull-chip-dot" data-pull-status=${card.tone} aria-hidden="true"></span>` : null)}><a class="github-chip" href=${href} data-github="pull" data-pull-status=${card.tone}>${label}</a></${HoverCard}></span>`;
}
