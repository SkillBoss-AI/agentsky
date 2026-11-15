import { html, useCallback, useEffect, useState } from "htm/preact/standalone";
import { mountArenaCommentField } from "/editors/catalog.mjs";
import * as bridge from "./bridge.mjs";
import { CatalogIsland } from "./catalog-island.mjs";
import { Chip, Dialog, Notice, timeLabel } from "./parts.mjs";
import { COMMENT_MAX, FAILURE_TAGS, VOTE_REASONS, commentLength } from "./vote-model.mjs";
import { t } from "./i18n.mjs";

/** The vote bar's "Flag an issue" sheet over a pick that is not cast yet: its reasons, what went wrong with each agent passed over, and the optional public comment. Every change is the bar's own draft; Done closes it. */
export function ReasonsSheet({ title, picked, passedOver, why, failures, comment, commentAs, busy, error, onWhy, onFailure, onComment, onClose }) {
  return html`
    <${Dialog} title=${title} size="wide" dismissible=${!busy} onClose=${onClose}>
      <div class="form" data-arena-vote-reasons>
        <p class="agents-hint">${picked ? t("What made it better? Pick any that apply, or skip.") : t("What stood out? Pick any that apply, or skip.")}</p>
        <div class="arena-chips" role="group" aria-label=${t("Reasons")}>
          ${VOTE_REASONS.map((reason) => html`<${Chip} key=${reason} selected=${why.includes(reason)} disabled=${busy} onClick=${() => onWhy(reason)}>${reason}</${Chip}>`)}
        </div>
        ${passedOver.length ? html`
          <p class="agents-hint">${picked ? t("Did anything go wrong with the others? Optional.") : t("Did anything go wrong? Optional.")}</p>
          ${passedOver.map((seat) => html`
            <div key=${seat.columnId} class="field"><span>${seat.label}</span>
              <div class="arena-chips" role="group" aria-label=${t("What went wrong with {label}", { label: seat.label })}>
                ${FAILURE_TAGS.map((tag) => html`<${Chip} key=${tag} selected=${(failures[seat.columnId] ?? []).includes(tag)} disabled=${busy} onClick=${() => onFailure(seat.columnId, tag)}>${tag}</${Chip}>`)}
              </div>
            </div>
          `)}
        ` : null}
        ${commentAs ? html`<${CommentField} value=${comment} onChange=${onComment} attribution=${commentAs} placeholder=${t("Add a comment (optional)")} disabled=${busy} />` : null}
        ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
        <div class="sheet-buttons">
          <button type="button" class="ui-button" data-variant="default" data-size="sm" data-arena-vote-reasons-skip disabled=${busy} onClick=${onClose}>${t("Done")}</button>
        </div>
      </div>
    <//>
  `;
}

/** The box a voter writes a public comment in, with the credit it is published under and the room left. */
function CommentField({ value, onChange, attribution, placeholder, disabled }) {
  return html`<${CatalogIsland} mount=${mountArenaCommentField} props=${{ value, onChange, length: commentLength(value), max: COMMENT_MAX, attribution, placeholder, disabled }} />`;
}

/** What voters of the same agents said about a decided match, the voter's own comment with Remove, and Add a Comment; `compact` shrinks a match nobody has commented on to its Add a Comment link. */
export function MatchComments({ id, compact = false }) {
  const [offer, setOffer] = useState(null);
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const load = useCallback(() => bridge.arena.comment({ id }).then(setOffer, () => setOffer(null)), [id]);
  useEffect(() => { void load(); }, [load]);
  if (!offer?.open) return null;
  const act = async (work) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await load();
      return true;
    } catch (cause) {
      setError(cause.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const others = offer.lineup.filter((comment) => !comment.own);
  if (compact && !composing && !offer.posted && offer.lineup.length === 0) return html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-arena-comment-add onClick=${() => setComposing(true)}>${t("Add a comment")}</button>`;
  return html`
    <section class="arena-said" aria-label=${t("What people said")} data-arena-what-people-said>
      ${offer.posted ? html`
        <figure class="arena-own-comment" data-arena-own-comment>
          <blockquote>“${offer.posted.body}”</blockquote>
          <figcaption>— ${offer.posted.attribution} · ${offer.posted.hidden ? t("Hidden from public pages") : t("Public")}${offer.posted.hidden ? null : html` · <button type="button" class="ui-button" data-variant="ghost" data-size="sm" data-arena-comment-remove disabled=${busy} onClick=${() => act(() => bridge.arena.removeComment({ id }))}>${busy ? t("Removing…") : t("Remove")}</button>`}</figcaption>
        </figure>
      ` : null}
      <div class="agents-card-actions">
        <div><h4>${t("What people said")}</h4><p class="agents-count">${t("Same agents · Newest first")}</p></div>
        <span class="toolbar-space"></span>
        ${offer.posted === null && !composing ? html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" data-arena-comment-add onClick=${() => setComposing(true)}>${t("Add a comment")}</button>` : null}
      </div>
      ${composing ? html`
        <div data-arena-comment-composer>
          <${CommentField} value=${draft} onChange=${setDraft} attribution=${offer.attribution} placeholder=${t("What made the difference?")} disabled=${busy} />
          <div class="agents-card-actions">
            <span class="toolbar-space"></span>
            <button type="button" class="ui-button" data-variant="secondary" data-size="sm" disabled=${busy} onClick=${() => { setComposing(false); setError(null); }}>${t("Cancel")}</button>
            <button type="button" class="ui-button" data-variant="default" data-size="sm" data-arena-comment-post disabled=${busy || commentLength(draft) === 0 || commentLength(draft) > COMMENT_MAX}
              onClick=${async () => { if (await act(() => bridge.arena.postComment({ id, body: draft, consent: true }))) { setComposing(false); setDraft(""); } }}>${busy ? t("Posting…") : t("Post comment")}</button>
          </div>
        </div>
      ` : null}
      ${error ? html`<${Notice} tone="danger">${error}<//>` : null}
      ${offer.lineup.length ? html`
        <ul class="arena-lineup-comments">
          ${offer.lineup.map((comment) => html`
            <li key=${comment.id} data-arena-lineup-comment=${comment.own ? "own" : "other"}>
              <p class="agents-count"><strong>${comment.pick}</strong>${comment.reasons.length ? ` · ${comment.reasons.join(", ")}` : ""}${comment.own ? t(" · You") : ""} · <time>${timeLabel(comment.at)}</time></p>
              <blockquote>“${comment.body}”</blockquote>
              ${comment.own ? null : html`<p class="agents-count">— ${comment.attribution}</p>`}
            </li>
          `)}
        </ul>
      ` : null}
      ${offer.lineup.length === 0 ? (compact ? null : html`<p class="agents-count">${t("No comments yet.")}</p>`) : others.length === 0 ? html`<p class="agents-count">${t("Yours is the first comment.")}</p>` : null}
      ${offer.publicPath && offer.lineup.length ? html`<button type="button" class="link" data-arena-comments-page onClick=${() => bridge.market.openOnWeb({ path: offer.publicPath })}>${t("See all on the comparison page")}</button>` : null}
    </section>
  `;
}
