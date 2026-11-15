import { html, useEffect, useRef, useState } from "htm/preact/standalone";
import { computerHistory as history, on } from "./bridge.mjs";
import { Badge, Button, Section } from "./parts.mjs";
import { t } from "./i18n.mjs";
import { CAPTURE_GAP_COPY, readCaptureGaps } from "./web-capture-gaps.mjs";

const when = (value) => new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const ownLog = {
  page: (kind, cursor) => history.captureEvents({ kind, cursor }),
  body: (eventId, part) => history.captureEventBody({ eventId, part }),
};

/** What the person's private log says was never captured; nothing when nothing is missing or the log cannot be read from here. */
export function NotCaptured() {
  const [gaps, setGaps] = useState(null);
  const [failed, setFailed] = useState(false);
  const sequence = useRef(0);
  const load = () => {
    const request = ++sequence.current;
    setFailed(false);
    readCaptureGaps(ownLog).then(
      (next) => { if (request === sequence.current) setGaps(next); },
      () => { if (request === sequence.current) { setGaps(null); setFailed(true); } },
    );
  };
  useEffect(() => {
    load();
    const stop = on("auth:changed", () => { setGaps(null); load(); });
    return () => { sequence.current++; stop(); };
  }, []);
  if (failed) return html`<h3 class="settings-heading">${t("Not captured")}</h3>
    <${Section} data-not-captured="failed"><div class="setting"><div class="setting-text"><span class="wrap">${t("Could not check for missing data.")}</span></div><${Button} size="sm" variant="secondary" onClick=${load}>${t("Try again")}<//></div></${Section}>`;
  if (!gaps || (!gaps.rows.length && gaps.cappedAt === null)) return null;
  return html`<h3 class="settings-heading">${t("Not captured")}</h3>
    ${gaps.rows.length ? html`<${Section} data-not-captured="gaps">${gaps.rows.map((row) => html`<div class="setting" key=${row.key} data-not-captured-row>
      <div class="setting-text"><strong data-tooltip=${row.path ?? undefined}>${row.nameValues ? t(row.name, row.nameValues) : row.name}</strong><span class="wrap">${when(row.at)} · ${t(row.reason, row.reasonValues)}</span></div>
      <${Badge}>${t("Not recoverable")}<//>
    </div>`)}</${Section}>` : null}
    ${gaps.cappedAt !== null ? html`<p class="quiet">${t(CAPTURE_GAP_COPY.capped, { count: gaps.cappedAt })}</p>` : null}`;
}
