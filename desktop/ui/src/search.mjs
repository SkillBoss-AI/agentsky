import { t } from "./i18n.mjs";
import { useEffect, useRef, useState } from "htm/preact/standalone";
import * as bridge from "./bridge.mjs";
import { coverageNotice, everythingRows } from "./everything-model.mjs";
import { historyQueryLongEnough, readHistory } from "./history-search-model.mjs";
import { readContextBatch } from "./context-search-model.mjs";

const DELAY_MS = 300;

/**
 * Searches the words of the person's conversations as they type, the way the
 * web's search does: three characters (two in Chinese, Japanese or Korean),
 * then page after page, newest thread first, until every conversation was
 * read. Answers `{ status, hits }` where status is `idle`, `searching`,
 * `done` or `error`; an error keeps the hits found before it.
 */
export function useHistorySearch(query, filter = "active") {
  const needle = query.trim();
  const [state, setState] = useState({ status: "idle", hits: [] });
  useEffect(() => {
    if (!historyQueryLongEnough(needle)) {
      setState({ status: "idle", hits: [] });
      return undefined;
    }
    let current = true;
    let found = [];
    setState({ status: "searching", hits: [] });
    const timer = setTimeout(async () => {
      try {
        const hits = await readHistory(({ cursor }) => bridge.threads.search({ q: needle, filter, cursor }), {
          isCurrent: () => current,
          onHits: (hits) => { found = hits; setState({ status: "searching", hits }); },
        });
        if (current && hits) setState({ status: "done", hits });
      } catch {
        if (current) setState({ status: "error", hits: found });
      }
    }, DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [needle, filter]);
  return state;
}

const PAGE_SIZE = 20;

/**
 * Searches everything in the selected workspace as the web's Everything search does — its chats, its trace library,
 * the artifacts shared into it and the person's memory — one batch at first, then another each time `showMore`
 * is called, reading past empty scan pages. Answers `{ status, rows, notice, hasMore, loadingMore, showMore, retry }`; `notice` names any source
 * that failed or was only partly searched, so an incomplete search never reads as "nothing found".
 */
export function useEverythingSearch(query, enabled, workspace, scope = "everything") {
  const needle = query.trim();
  const [pages, setPages] = useState([]);
  const [status, setStatus] = useState("idle");
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState(null);
  const generation = useRef(0);
  useEffect(() => {
    generation.current += 1;
    setError(null);
    setPages([]);
    setLoadingMore(false);
    if (!enabled || !needle) {
      setStatus("idle");
      return undefined;
    }
    let current = true;
    setStatus("searching");
    const timer = setTimeout(async () => {
      try {
        const pages = await readContextBatch(({ cursor }) => bridge.threads.contextSearch({ q: needle, scope, limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) }), {
          isCurrent: () => current,
          onPage: page => setPages(previous => [...previous, page]),
        });
        if (current && pages) setStatus("done");
      } catch (cause) {
        if (current) { setError(cause.message); setStatus("error"); }
      }
    }, DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [needle, enabled, attempt, workspace, scope]);
  const last = pages.at(-1) ?? null;
  const showMore = async () => {
    if (status === "searching" || !last?.nextCursor || loadingMore) return;
    const current = generation.current;
    setLoadingMore(true);
    setError(null);
    try {
      await readContextBatch(({ cursor }) => bridge.threads.contextSearch({ q: needle, scope, limit: PAGE_SIZE, cursor }), {
        cursor: last.nextCursor,
        isCurrent: () => current === generation.current,
        onPage: page => setPages(previous => [...previous, page]),
      });
    } catch (cause) {
      if (current === generation.current) setError(cause.message);
    } finally {
      if (current === generation.current) setLoadingMore(false);
    }
  };
  return {
    status,
    error,
    rows: everythingRows(pages.flatMap((page) => page.hits ?? []), workspace),
    notice: last ? coverageNotice(last.sources, t) ?? (last.partial ? t("Some sources could only be partly searched. Results may be incomplete.") : null) : null,
    hasMore: status !== "searching" && Boolean(last?.hasMore && last.nextCursor),
    loadingMore,
    showMore: () => void showMore(),
    retry: () => setAttempt((value) => value + 1),
  };
}

/** Search App-owned local messages through the same bounded reader lent to host MCP. */
export function useLocalHistorySearch(query, scopeKey) {
  const needle = query.trim();
  const [state, setState] = useState({ scopeKey, status: "idle", hits: [], partial: false });
  useEffect(() => {
    let current = true;
    const requestId = crypto.randomUUID();
    setState({ scopeKey, status: "idle", hits: [], partial: false });
    if (!historyQueryLongEnough(needle) || typeof bridge.local.search !== "function") return () => { current = false; };
    setState({ scopeKey, status: "searching", hits: [], partial: false });
    const timer = setTimeout(async () => {
      let cursor = null, hits = [], partial = false;
      try {
        do {
          const page = await bridge.local.search({ q: needle, cursor, requestId });
          if (!current) return;
          hits = [...hits, ...(page.results ?? [])]; partial ||= page.partial === true;
          if (page.nextCursor && page.nextCursor === cursor) throw Error("search_stalled");
          cursor = page.nextCursor;
          setState({ scopeKey, status: cursor ? "searching" : "done", hits, partial });
        } while (current && cursor);
      } catch { if (current) setState({ scopeKey, status: "error", hits, partial: true }); }
    }, DELAY_MS);
    return () => { current = false; clearTimeout(timer); void bridge.local.cancelSearch?.({ requestId }).catch(() => {}); };
  }, [needle, scopeKey]);
  return state.scopeKey === scopeKey ? state : { status: "idle", hits: [], partial: false };
}
