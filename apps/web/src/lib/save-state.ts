import { useSyncExternalStore } from 'react';

export type SaveState = 'saved' | 'saving' | 'failed';

let pending = 0;
let state: SaveState = 'saved';
const listeners = new Set<() => void>();
const set = (next: SaveState) => {
  if (next === state) return;
  state = next;
  for (const listener of listeners) listener();
};

/** Follows a write to the server, so the page can say whether everything is saved. */
export async function trackSave<T>(write: Promise<T>): Promise<T> {
  pending++;
  set('saving');
  let ok = false;
  try {
    const result = await write;
    ok = true;
    return result;
  } finally {
    pending--;
    if (!ok) set('failed');
    else if (pending === 0) set('saved');
  }
}

export const useSaveState = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
