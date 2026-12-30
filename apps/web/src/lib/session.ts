import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { env } from './env';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  image?: string | null;
  isAnonymous?: boolean;
  [key: string]: unknown;
}

export interface SessionData {
  user: SessionUser;
  session: {
    id: string;
    userId: string;
    activeOrganizationId?: string | null;
    [key: string]: unknown;
  };
}

type SessionState = {
  data: SessionData | null;
  error: Error | null;
  isPending: boolean;
};

type FetchResult = { ok: true; data: SessionData | null } | { ok: false; error: Error };

type SessionMessage = { type: 'invalidate' } | { type: 'clear' };

const TTL_MS = 30_000;
const CHANNEL_NAME = 'belong-session';
const STORAGE_KEY = 'belong-session-event';

let state: SessionState = { data: null, error: null, isPending: true };
let fetchedAt = 0;
let loaded = false;
let generation = 0;
let requestSeq = 0;
let inflight: { id: number; promise: Promise<SessionData | null> } | null = null;
let browserEventsEnabled = false;
let sessionChannel: BroadcastChannel | null = null;
const listeners = new Set<() => void>();

function emit(next: SessionState) {
  state = next;
  for (const listener of listeners) listener();
}

function parseMessage(value: unknown): SessionMessage | null {
  let parsed = value;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const type = (parsed as { type?: unknown }).type;
  return type === 'invalidate' || type === 'clear' ? { type } : null;
}

function handleRemoteMessage(value: unknown) {
  const message = parseMessage(value);
  if (!message) return;
  if (message.type === 'clear') {
    clearLocal();
    return;
  }
  invalidateLocal();
  if (listeners.size > 0) void getSession();
}

function broadcast(message: SessionMessage) {
  if (sessionChannel) {
    sessionChannel.postMessage(message);
    return;
  }
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...message, nonce: Date.now() }));
  } catch {
    // Storage can be unavailable in private mode; other tabs will revalidate on focus.
  }
}

function revalidate() {
  fetchedAt = 0;
  loaded = false;
  void getSession();
}

function enableBrowserEvents() {
  if (browserEventsEnabled || typeof window === 'undefined') return;
  browserEventsEnabled = true;
  if (typeof BroadcastChannel !== 'undefined') {
    sessionChannel = new BroadcastChannel(CHANNEL_NAME);
    sessionChannel.addEventListener('message', (event) => handleRemoteMessage(event.data));
  }
  window.addEventListener('focus', () => {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') revalidate();
  });
  window.addEventListener('online', revalidate);
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    handleRemoteMessage(event.newValue);
  });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') revalidate();
    });
  }
}

enableBrowserEvents();

async function fetchSession(): Promise<FetchResult> {
  try {
    const res = await fetch(`${env.BELONG_BACKEND_URL}/api/auth/get-session`, {
      credentials: 'include',
    });
    if (res.status === 401) return { ok: true, data: null };
    if (!res.ok) return { ok: false, error: new Error(`Session request failed (${res.status})`) };
    const data = (await res.json()) as SessionData | null;
    return { ok: true, data: data ?? null };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err : new Error('Failed to load session'),
    };
  }
}

async function runRequest(requestGeneration: number): Promise<SessionData | null> {
  const result = await fetchSession();
  if (requestGeneration !== generation) return state.data;
  if (!result.ok) {
    fetchedAt = 0;
    loaded = false;
    emit({ data: state.data, error: result.error, isPending: false });
    return state.data;
  }
  fetchedAt = Date.now();
  loaded = true;
  emit({ data: result.data, error: null, isPending: false });
  return result.data;
}

function startRequest() {
  const requestGeneration = generation;
  const id = ++requestSeq;
  const promise = runRequest(requestGeneration).finally(() => {
    if (inflight?.id === id) inflight = null;
  });
  inflight = { id, promise };
  return promise;
}

/** Shared, short-lived session store so route guards, hooks and tabs make one request. */
export function getSession(force = false): Promise<SessionData | null> {
  if (force) {
    generation++;
    loaded = false;
    fetchedAt = 0;
    inflight = null;
    return startRequest();
  }
  if (loaded && Date.now() - fetchedAt < TTL_MS) return Promise.resolve(state.data);
  if (inflight) return inflight.promise;
  return startRequest();
}

function invalidateLocal() {
  generation++;
  loaded = false;
  fetchedAt = 0;
  inflight = null;
}

export function invalidateSession() {
  invalidateLocal();
  broadcast({ type: 'invalidate' });
}

function clearLocal() {
  generation++;
  fetchedAt = Date.now();
  loaded = true;
  inflight = null;
  emit({ data: null, error: null, isPending: false });
}

export function clearSession() {
  clearLocal();
  broadcast({ type: 'clear' });
}

function subscribeSession(listener: () => void) {
  enableBrowserEvents();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSessionState = () => state;

export function useSession() {
  const snapshot = useSyncExternalStore(subscribeSession, getSessionState, getSessionState);
  useEffect(() => {
    enableBrowserEvents();
    void getSession();
  }, []);
  const refetch = useCallback(async () => {
    invalidateSession();
    return getSession();
  }, []);
  return {
    data: snapshot.data,
    error: snapshot.error,
    isPending: snapshot.isPending,
    refetch,
  };
}
