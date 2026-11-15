import { html, useCallback, useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { useDictation } from "./dictation.mjs";
import { Icon, Spinner } from "./icons.mjs";
import { Chip, StatePanel } from "./parts.mjs";
import { ReasonsSheet } from "./vote-sheet.mjs";
import { COMMENT_MAX, SEAT_STATUS, VOTE_REASONS, ballotBody, chipLabel, commentLength, duelBallot, rankingSelection, seatState, selectionFor, tap, unplace, waitingLine } from "./vote-model.mjs";
import { t } from "./i18n.mjs";

/**
 * The verdict on a thread that compares agents, as the web's vote bar: while
 * the agents work it says who it waits on and each agent's state; then two
 * agents are asked "Which one do you like?" with Tie between them, and three
 * or more are ranked by tapping, favorite first. A pick offers the reasons
 * inline, an optional comment and "Flag an issue" for what went wrong with the
 * others; the vote reveals the agents. Once decided it gives way to the
 * choice banner and the Result. `onDecided` is called once the vote is
 * recorded so the caller can read the agents again under their names.
 */
export function VoteBar({ chat, columns, statuses, onDecided }) {
  const [match, setMatch] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const active = Boolean(chat.comparison);
  const id = chat.id;
  const commentBase = useRef("");
  const dictation = useDictation((text) => setDraft((current) => ({ ...current, comment: joinDictation(commentBase.current, text) })));

  const load = useCallback(() => bridge.arena.match({ id }).then((read) => { setMatch(read); setError(null); }, (cause) => setError(cause.message)), [id]);
  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  if (!active || !columns) return null;
  const pending = match ? match.pending : chat.comparison.pending;
  const seats = (match?.contestants ?? []).map((seat) => {
    const column = columns.find((entry) => entry.id === seat.columnId) ?? null;
    const status = statuses[seat.sessionId] ?? column?.status ?? null;
    return { ...seat, column, working: status === "running" || status === "provisioning", ran: status !== null && status !== "provisioning", asking: false };
  });

  if (!pending) return null;
  if (!match) return html`<div class="compare-vote" data-compare-vote="loading">${error ? html`<${StatePanel} kind="error" inline action=${html`<button type="button" class="ui-button" data-variant="secondary" data-size="sm" onClick=${load}>${t("Try again")}</button>`}>${error}</${StatePanel}>` : html`<span class="quiet"><${Spinner} /> ${t("Loading the comparison…")}</span>`}</div>`;

  const ready = seats.length > 0 && seats.every((seat) => seatState(seat) === "done");
  if (!ready) {
    return html`
      <div class="compare-vote is-locked" data-compare-vote=${match.ended ? "ended" : "locked"}>
        <p>${waitingLine(seats, match.ended)}</p>
        <p class="compare-seats">${seats.map((seat) => html`<span key=${seat.columnId} data-seat-state=${seatState(seat)}><i class=${`seat-dot is-${seatState(seat)}`} aria-hidden="true"></i>${seat.label} <span class="quiet">${SEAT_STATUS[seatState(seat)]}</span></span>`)}</p>
      </div>
    `;
  }

  const { selection, ranking, why, failures, comment, reasonsOpen } = draft;
  const duel = seats.length === 2;
  const commentOpen = Boolean(match.commentAs);
  const tooLong = commentOpen && commentLength(comment) > COMMENT_MAX;
  const passedOver = seats.filter((seat) => seat.columnId !== selection?.winnerColumnId);
  const flagged = passedOver.reduce((sum, seat) => sum + (failures[seat.columnId]?.length ?? 0), 0);
  const chosen = selection?.winnerColumnId ? seats.find((seat) => seat.columnId === selection.winnerColumnId)?.label ?? null : null;
  const change = (patch) => { setError(null); setDraft((current) => ({ ...current, ...patch })); };
  const pick = (next, order = ranking) => change({ selection: next, ranking: order, why: [], failures: {} });
  const rank = (order) => pick(rankingSelection(order), order);
  const flip = (list, value) => (list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value]);

  const vote = async () => {
    if (!selection || saving) return;
    dictation.stop();
    setSaving(true);
    setError(null);
    try {
      await bridge.arena.vote({ id, ...ballotBody({ selection, ranking, why, failures, comment, seatCount: seats.length, commentOpen }) });
      setDraft(EMPTY_DRAFT);
      await load();
      onDecided();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSaving(false);
    }
  };

  return html`
    <div class="compare-vote is-ready" data-compare-vote="ready">
      ${match.ended ? html`<p class="quiet" data-compare-vote-ended>${t("This match has ended. Your vote still counts — it just cannot be changed afterwards.")}</p>` : null}
      <div class="compare-ballot-row">
        <strong id=${`vote-question-${id}`}>${duel ? t("Which one do you like?") : t("Rank them, your favorite first")}</strong>
        ${duel ? html`
          <span class="compare-ballot" role="radiogroup" aria-labelledby=${`vote-question-${id}`} data-compare-ballot>
            ${duelBallot(seats).map((option) => {
              const checked = selection ? (selection.winnerColumnId ?? selection.outcome) === option.value : false;
              return html`<button type="button" role="radio" key=${option.value} aria-checked=${checked} class=${checked ? "is-on" : ""} data-vote=${option.value} disabled=${saving} onClick=${() => pick(selectionFor(option.value))}>${option.label}</button>`;
            })}
          </span>
        ` : html`
          <span class="compare-rank" data-compare-rank>
            <span class="compare-rank-seats" role="group" aria-label=${t("Agents to rank")}>
              ${seats.map((seat) => {
                const at = ranking.indexOf(seat.columnId);
                return html`<button type="button" key=${seat.columnId} class=${`compare-rank-seat ${at >= 0 ? "is-placed" : ""}`} aria-label=${at >= 0 ? t("{label}, ranked {value}", { label: seat.label, value: at + 1 }) : t("{label}: tap to rank it next", { label: seat.label })} disabled=${saving} onClick=${() => rank(tap(ranking, seats.length, seat.columnId))}>${chipLabel(seat.label)}</button>`;
              })}
            </span>
            <${Icon} name="lucide-arrow-right" size=${14} />
            <ol class="compare-rank-places" aria-label=${t("Your ranking")}>
              ${seats.map((_, at) => {
                const placed = seats.find((seat) => seat.columnId === ranking[at]);
                return html`<li key=${at} data-rank=${at + 1}><span class=${`rank-number ${at === 0 ? "is-first" : ""}`} aria-hidden="true">${at + 1}</span>${placed
                  ? html`<button type="button" class=${`rank-slot is-filled ${at === 0 ? "is-first" : ""}`} aria-label=${t("Rank {value}: {label}. Remove.", { value: at + 1, label: placed.label })} disabled=${saving} onClick=${() => rank(unplace(ranking, at))}>${chipLabel(placed.label)}</button>`
                  : html`<span class=${`rank-slot ${at === 0 ? "is-first" : ""}`} aria-label=${t("Rank {value}: empty", { value: at + 1 })}></span>`}</li>`;
              })}
            </ol>
          </span>
        `}
        ${selection ? html`<button type="button" class="ui-button compare-reveal" data-variant="default" data-size="sm" data-arena-vote-submit disabled=${saving || tooLong} onClick=${vote}>${saving ? html`<${Spinner} />` : html`<${Icon} name="lucide-eye" size=${14} />`}${saving ? t("Saving vote…") : match.hidden ? t("Reveal who is who") : t("Submit vote")}</button>` : null}
      </div>
      ${selection ? html`
        <div class="compare-why-row" data-compare-why-row>
          <span class="arena-chips" role="group" aria-label=${t("Reasons")}>
            ${VOTE_REASONS.map((reason) => html`<${Chip} key=${reason} selected=${why.includes(reason)} disabled=${saving} onClick=${() => change({ why: flip(why, reason) })}>${reason}</${Chip}>`)}
          </span>
          ${commentOpen ? html`
            <span class=${`compare-why ${dictation.listening ? "is-listening" : ""}`}>
              <input type="text" aria-label=${t("Why")} value=${comment} disabled=${saving} aria-invalid=${tooLong}
                placeholder=${dictation.listening ? t("Your words appear here as you talk…") : t("Why do you like it? Talk or type (optional)")}
                onInput=${(event) => change({ comment: event.target.value })} />
              ${commentLength(comment) > COMMENT_MAX * 0.8 ? html`<span class=${`quiet ${tooLong ? "is-over" : ""}`} data-arena-comment-count>${commentLength(comment)}/${COMMENT_MAX}</span>` : null}
              <button type="button" class="link compare-talk" aria-pressed=${dictation.listening} disabled=${saving} onClick=${() => { commentBase.current = comment; dictation.toggle(); }}>${dictation.listening ? t("Listening… Stop") : html`<${Icon} name="lucide-mic" size=${13} />${comment.trim() ? t("Talk more") : t("Tap to talk")}`}</button>
            </span>
          ` : null}
          <span class="quiet compare-flag">${flagged > 0 ? t("{flagged} {value} flagged ", { flagged, value: flagged === 1 ? "issue" : "issues" }) : ""}<button type="button" class="ui-button" data-variant="ghost" data-size="sm" data-arena-vote-reasons-open onClick=${() => change({ reasonsOpen: true })}>${passedOver.length > 0 ? t("Flag an issue") : t("More")}</button></span>
        </div>
      ` : null}
      ${error && !reasonsOpen ? html`<${StatePanel} kind="error" inline>${error}</${StatePanel}>` : null}
      ${reasonsOpen && selection ? html`<${ReasonsSheet} title=${chosen ? t("You picked {chosen}", { chosen }) : selection.outcome === "both_bad" ? t("You picked none of these") : t("You called it a tie")}
        picked=${Boolean(chosen)} passedOver=${passedOver} why=${why} failures=${failures} comment=${comment} commentAs=${match.commentAs ?? null} busy=${saving} error=${error}
        onWhy=${(reason) => change({ why: flip(why, reason) })} onFailure=${(columnId, tag) => change({ failures: { ...failures, [columnId]: flip(failures[columnId] ?? [], tag) } })}
        onComment=${(value) => change({ comment: value })} onClose=${() => change({ reasonsOpen: false })} />` : null}
    </div>
  `;
}

const EMPTY_DRAFT = { selection: null, ranking: [], why: [], failures: {}, comment: "", reasonsOpen: false };
const joinDictation = (base, text) => (base.trim() ? `${base.trimEnd()} ${text}` : text);
