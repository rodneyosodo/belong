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

const TTL_MS = 30_000;
let state: SessionState = { data: null, error: null, isPending: true };
let fetchedAt = 0;
let loaded = false;
let inflight: Promise<SessionData | null> | null = null;
const listeners = new Set<() => void>();

function emit(next: SessionState) {
  state = next;
  for (const listener of listeners) listener();
}

async function fetchSession(): Promise<SessionData | null> {
  try {
    const res = await fetch(`${env.BELONG_BACKEND_URL}/api/auth/get-session`, {
      credentials: 'include',
    });
    if (!res.ok) throw new Error(`Session request failed (${res.status})`);
    const data = (await res.json()) as SessionData | null;
    fetchedAt = Date.now();
    loaded = true;
    emit({ data, error: null, isPending: false });
    return data;
  } catch (err) {
    fetchedAt = 0;
    loaded = true;
    const error = err instanceof Error ? err : new Error('Failed to load session');
    emit({ data: null, error, isPending: false });
    return null;
  }
}

/** Shared, short-lived session store so route guards, hooks and tabs make one request. */
export function getSession(force = false): Promise<SessionData | null> {
  if (!force) {
    if (loaded && Date.now() - fetchedAt < TTL_MS) return Promise.resolve(state.data);
    if (inflight) return inflight;
  }
  if (inflight) return inflight;
  const request = fetchSession().finally(() => {
    if (inflight === request) inflight = null;
  });
  inflight = request;
  return request;
}

export function invalidateSession() {
  fetchedAt = 0;
  loaded = false;
}

export function clearSession() {
  fetchedAt = Date.now();
  loaded = true;
  inflight = null;
  emit({ data: null, error: null, isPending: false });
}

function subscribeSession(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSessionState = () => state;

export function useSession() {
  const snapshot = useSyncExternalStore(subscribeSession, getSessionState, getSessionState);
  useEffect(() => {
    void getSession();
  }, []);
  const refetch = useCallback(async () => {
    invalidateSession();
    return getSession(true);
  }, []);
  return {
    data: snapshot.data,
    error: snapshot.error,
    isPending: snapshot.isPending,
    refetch,
  };
}
