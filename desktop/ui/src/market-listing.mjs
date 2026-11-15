import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import { mountCatalogChecks, mountCatalogPublicationStatus, mountCatalogPublicationForm, mountCatalogEarnings, mountCatalogNotices } from "/editors/catalog.mjs";
import { CatalogIsland, renderCatalogSlot, clearCatalogSlot } from "./catalog-island.mjs";
import * as bridge from "./bridge.mjs";
import { HostingPanel } from "./market-hosting.mjs";
import { Spinner } from "./icons.mjs";
import { listingCheckOutcome } from "./listing-check-outcome.mjs";
import { LOCALE, t } from "./i18n.mjs";
import { StatePanel } from "./parts.mjs";

const day = (iso) => new Date(iso).toLocaleDateString(LOCALE, { year: "numeric", month: "short", day: "numeric" });

/** Whole US cents as a person reads them: "200" is "$2.00". */
export function centsText(cents) {
  const value = Math.round(Number(cents) || 0);
  return `$${Math.floor(value / 100)}.${String(value % 100).padStart(2, "0")}`;
}

/** A typed dollar price as whole cents; null when it is not a price. */
export function priceToCents(text) {
  const match = /^\$?(\d{1,6})(?:\.(\d{1,2}))?$/.exec(String(text).trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : null;
}

/** Where a listing stands, in one word the page and its checks can read. */
export function listingStage(submission) {
  if (!submission || submission.error) return "unknown";
  if (submission.submission?.status === "in_review") return "in_review";
  if (submission.published) return "public";
  if (submission.taken_down) return "taken_down";
  if (submission.submission?.status === "sent_back") return "sent_back";
  return "workspace";
}

const STAGE_WORDS = { unknown: t("Unavailable"), in_review: t("Waiting for review"), public: t("Public"), taken_down: t("Taken down"), sent_back: t("Sent back"), workspace: t("Only your workspace") };
const checkName = (id) => String(id).replace(/[_-]+/g, " ").replace(/^./, (letter) => letter.toUpperCase());
const publicationInput = ({ onChange, ...props }) => html`<input type="text" ...${props} onInput=${onChange} />`;
const publicationButton = ({ children, ...props }, secondary) => html`<button type="button" class="ui-button" data-variant=${secondary ? "secondary" : "default"} data-size="sm" ...${props}>${children}</button>`;


/**
 * A maker's own listing: where it stands, its checks with a button that runs
 * them, the form that submits it to the public Market (with a price where the
 * workspace may set one), withdraw and take down, what it has earned, and
 * removing the listing. `onRemoved` is called once it is gone.
 */
export function MakerPanel({ handle, title, onRemoved }) {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [sellerName, setSellerName] = useState("");
  const [price, setPrice] = useState("");
  const [notices, setNotices] = useState([]);

  const read = useCallback(() => bridge.listing.state({ handle }).then((next) => { setState(next); return next; }, (cause) => { setError(cause.message); return null; }), [handle]);
  useEffect(() => { void read(); }, [read]);
  useEffect(() => {
    let live = true;
    setNotices([]);
    if (typeof bridge.listing.notices === "function") {
      bridge.listing.notices({ handle }).then((items) => { if (live) setNotices(items ?? []); }, () => { if (live) setNotices([]); });
    }
    return () => { live = false; };
  }, [handle]);
  const running = state?.conformance?.status === "running";
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => void read(), 5000);
    return () => clearInterval(timer);
  }, [running, read]);

  const act = async (name, work) => {
    setBusy(name);
    setError(null);
    try {
      const result = await work();
      await read();
      return result;
    } catch (cause) {
      setError(cause.message);
      return null;
    } finally {
      setBusy(null);
    }
  };

  if (!state) return html`<section class="agents-panel" aria-label=${t("Your listing")} data-listing="loading">${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : html`<p class="quiet"><${Spinner} /> ${t("Reading your listing…")}</p>`}</section>`;
  const { submission, conformance, earnings } = state;
  const stage = listingStage(submission);
  const range = submission.pricing ?? null;
  const typed = price.trim() ? priceToCents(price) : 0;
  const priceError = !range || !price.trim() ? null : typed === null || typed < range.fee_cents_min || typed > range.fee_cents_max ? t("Enter a price from {min} to {max}, or leave it empty.", { min: centsText(range.fee_cents_min), max: centsText(range.fee_cents_max) }) : null;
  const feeCents = range && typed && !priceError ? typed : 0;
  const sellerCents = range ? Math.floor((feeCents * range.seller_share_percent) / 100) : 0;

  return html`
    <section class="agents-panel" aria-label=${t("Your listing")} data-listing=${stage}>
      <h3>${t("Your listing")} <span class="agents-count" data-listing-stage>${STAGE_WORDS[stage]}</span></h3>
      ${error ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
      <${CatalogIsland} mount=${mountCatalogPublicationStatus} props=${{ state: submission, formatDay: day, formatMoney: centsText }} />

      <${CatalogIsland} mount=${mountCatalogChecks} props=${{ run: conformance, checkLabel: checkName, checkOutcome: listingCheckOutcome,
        render: renderCatalogSlot, clear: clearCatalogSlot, runningMark: html`<${Spinner} />`,
        action: html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-listing-run-checks disabled=${busy !== null || running} onClick=${() => act("check", () => bridge.listing.check({ handle }))}>${running ? t("Running Checks…") : t("Run Checks")}</button>` }} />

      <${HostingPanel} handle=${handle} onChanged=${read} />

      <${CatalogIsland} mount=${mountCatalogPublicationForm} props=${{ state: submission, sellerName, price, priceError, feeCents, sellerCents,
        onSellerName: setSellerName, onPrice: setPrice, formatMoney: centsText, input: publicationInput, button: publicationButton, render: renderCatalogSlot, clear: clearCatalogSlot,
        actions: { busy: busy !== null, submitting: busy === "submit",
          onSubmit: () => act("submit", () => bridge.listing.submit({ handle, sellerName, feeCents })),
          onWithdraw: () => act("withdraw", () => bridge.listing.withdraw({ handle })),
          onUnpublish: () => act("unpublish", () => bridge.listing.unpublish({ handle, title })) } }} />

      ${earnings ? html`<${CatalogIsland} mount=${mountCatalogEarnings} props=${{ handle, formatDay: day, formatMoney: centsText,
        earnings: { ...earnings, listings: earnings.listings ?? (earnings.listing ? [earnings.listing] : []), lines: earnings.lines ?? [] } }} />` : null}

      <${CatalogIsland} mount=${mountCatalogNotices} props=${{ notices: notices ?? [], formatDay: day }} />

      <div class="agents-card-actions">
        <span class="agents-count">${t("Removing the listing takes it out of Discover for your workspace. The agent stays in Yours.")}</span>
        <span class="toolbar-space"></span>
        <button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-listing-remove disabled=${busy !== null} onClick=${async () => { const result = await act("remove", () => bridge.listing.remove({ handle, title })); if (result?.done) onRemoved?.(); }}>${t("Remove Listing")}</button>
      </div>
    </section>
  `;
}
