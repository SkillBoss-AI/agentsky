'use client';

import {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {sseTransport, type SessionStreamEvent} from '@agent/trace-store';
import {createSessionStreamSubscriptions} from './session-stream-subscriptions';
import {createSessionNotificationProjection} from './session-notification-projection';
import {deliverSessionNotification, type CompletionNotificationMode} from './browser-session-notifications';

type Frame = SessionStreamEvent & {column?: string};
export type ObservedSession = {
  id: string;
  references: readonly string[];
  column?: string;
  cursor: number;
  active: boolean;
  title: string;
  href: string;
};
export type SessionStreamSubscription = {
  key: string;
  sessions: readonly ObservedSession[];
  makeUrl: (cursors: ReadonlyMap<string, number>) => string | null;
  headers?: Record<string, string>;
  /** Reopen a connection silent this long; only for an endpoint with a shorter heartbeat. */
  stallMs?: number;
  onEvent: (frame: Frame) => void;
  onGone?: () => void;
  onFirstByte?: () => void;
  onDisconnected?: (receivedBytes: boolean) => void;
};
type StreamHost = {
  viewerId: string | null;
  identityPending: boolean;
  subscribe: (subscription: SessionStreamSubscription) => () => void;
  setViewedSessions: (key: string, sessionIds: readonly string[]) => void;
};
const Context = createContext<StreamHost | null>(null);

/** Keep the existing Session streams above page navigation. The host's
 * session reader (`viewerUrl`, answering `{user: {id}}` or null for a signed-out
 * viewer) supplies the local account identity and is rechecked before delivery.
 * The host names it, so this package calls no sign-in route of its own.
 */
export function SessionStreamProvider({mode = 'never', viewerUrl, children}: {
  mode?: CompletionNotificationMode;
  viewerUrl: string;
  children: ReactNode;
}) {
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [identityPending, setIdentityPending] = useState(true);
  useEffect(() => {
    let alive = true;
    let revision = 0;
    const controller = new AbortController();
    const refresh = async () => {
      const current = ++revision;
      try {
        const response = await fetch(viewerUrl, {cache: 'no-store', signal: controller.signal});
        if (!response.ok) return;
        const auth = await response.json() as {user?: {id?: string}} | null;
        if (alive && current === revision) setViewerId(typeof auth?.user?.id === 'string' ? auth.user.id : null);
      } catch {
        // Unknown identity is never sufficient to deliver a notification.
      } finally {
        if (alive && current === revision) setIdentityPending(false);
      }
    };
    void refresh();
    window.addEventListener('focus', refresh);
    return () => {alive = false; controller.abort(); window.removeEventListener('focus', refresh);};
  }, [viewerUrl]);
  const owner = useMemo(() => createSessionStreamSubscriptions(error => console.error('Session stream failed', error)), [viewerId]);
  const projections = useRef(new Map<string, ReturnType<typeof createSessionNotificationProjection>>());
  const observed = useRef(new Map<string, readonly string[]>());
  const viewing = useRef(new Map<string, Set<string>>());
  const alerts = useRef(new Map<string, () => void>());
  const generation = useRef(0);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const release = useCallback((key: string) => {
    observed.current.delete(key);
    owner.releaseDetached(key);
    const remaining = new Set([...observed.current.values()].flat());
    for (const [sessionId, projection] of projections.current) {
      if (remaining.has(sessionId)) continue;
      projection.dispose();
      projections.current.delete(sessionId);
    }
  }, [owner]);

  useEffect(() => {
    if (mode === 'never') for (const key of owner.closeDetached()) release(key);
  }, [mode, owner, release]);

  useEffect(() => {
    owner.bind(viewerId);
    const clear = () => {
      generation.current++;
      owner.dispose();
      for (const projection of projections.current.values()) projection.dispose();
      projections.current.clear();
      observed.current.clear();
      viewing.current.clear();
      for (const close of alerts.current.values()) close();
      alerts.current.clear();
    };
    const hide = (event: PageTransitionEvent) => {if (!event.persisted) clear();};
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('pagehide', hide);
      clear();
    };
  }, [owner, viewerId]);

  const subscribe = useCallback((subscription: SessionStreamSubscription) => {
    if (!viewerId) return () => {};
    owner.bind(viewerId);
    let attached = true;
    const token = generation.current;
    const cursors = new Map(subscription.sessions.map(session => [session.column ?? session.id, session.cursor]));
    viewing.current.set(subscription.key, new Set(subscription.sessions.map(session => session.id)));
    observed.current.set(subscription.key, subscription.sessions.map(session => session.id));
    for (const session of subscription.sessions) {
      if (!projections.current.has(session.id)) projections.current.set(session.id, createSessionNotificationProjection(session.id, {active: session.active}));
      else if (session.active) projections.current.get(session.id)?.observeRunningSnapshot();
    }
    const running = () => subscription.sessions.some(session => projections.current.get(session.id)?.isActive());
    const project = (event: Frame) => {
      const frame = event as unknown as Record<string, unknown>;
      const session = subscription.sessions.find(candidate => candidate.column ? candidate.column === frame.column : subscription.sessions.length === 1);
      if (!session) return;
      if (typeof frame.sessionId === 'string' && !session.references.includes(frame.sessionId)) return;
      const key = session.column ?? session.id;
      if (typeof frame.rowId === 'number' && Number.isFinite(frame.rowId)) cursors.set(key, Math.max(cursors.get(key) ?? 0, frame.rowId));
      if (typeof frame.sessionId !== 'string') return;
      const receipt = projections.current.get(session.id)?.observe({...frame, sessionId: session.id}, {replay: frame.notificationReplay === true});
      if (!receipt || modeRef.current === 'never') return;
      void (async () => {
        try {
          const response = await fetch(viewerUrl, {cache: 'no-store'});
          if (!response.ok || token !== generation.current) return;
          const auth = await response.json() as {user?: {id?: string}} | null;
          if (auth?.user?.id !== viewerId) {
            owner.dispose();
            setViewerId(typeof auth?.user?.id === 'string' ? auth.user.id : null);
            generation.current++;
            for (const close of alerts.current.values()) close();
            alerts.current.clear();
            return;
          }
          if (token !== generation.current) return;
          const alert = `${session.id}:${receipt.id}`;
          const result = deliverSessionNotification({
            id: receipt.id, sessionId: session.id, title: 'Response finished', body: session.title,
            mode: modeRef.current,
            viewingSession: [...viewing.current.values()].some(ids => ids.has(session.id)),
            openSession: () => window.location.assign(session.href),
            onReleased: () => alerts.current.delete(alert),
          });
          if (result.state === 'created') alerts.current.set(alert, result.close);
        } catch {
          // An unknown current identity must not deliver an account notification.
        }
      })();
    };
    const observe = (event: Frame) => {
      project(event);
      if (!attached && observed.current.has(subscription.key) && !running()) release(subscription.key);
    };
    const detach = owner.attach(viewerId, subscription.key, () => sseTransport(
      () => subscription.makeUrl(cursors), 0, {
        headers: subscription.headers,
        stallMs: subscription.stallMs,
        onResponse: status => {
          if (status === 401 || status === 403) {
            owner.dispose();
            setViewerId(null);
            generation.current++;
            return 'stop';
          }
          if (status === 404) {
            if (attached) subscription.onGone?.();
            else release(subscription.key);
            return 'stop';
          }
        },
        onFirstByte: () => {if (attached) subscription.onFirstByte?.();},
        onDisconnected: received => {if (attached) subscription.onDisconnected?.(received);},
      },
    ), observe, subscription.onEvent);
    return () => {
      attached = false;
      viewing.current.delete(subscription.key);
      const retain = modeRef.current !== 'never' && running();
      detach(retain);
      if (!retain) release(subscription.key);
    };
  }, [owner, viewerId, release, viewerUrl]);
  const setViewedSessions = useCallback((key: string, sessionIds: readonly string[]) => {
    if (viewing.current.has(key)) viewing.current.set(key, new Set(sessionIds));
  }, []);
  const value = useMemo(() => ({viewerId, identityPending, subscribe, setViewedSessions}), [subscribe, viewerId, identityPending, setViewedSessions]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSessionStreamHost() {
  return useContext(Context);
}
