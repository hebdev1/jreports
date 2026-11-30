import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { ApiError, toApiError } from './api';
import { onMemberIdentityChange } from './member/session';

export type Resource<T> =
  | { status: 'loading'; retry: () => void }
  | { status: 'error'; error: ApiError; retry: () => void }
  | { status: 'ready'; data: T; retry: () => void };

// Successful loads are shared across components for the session, so the
// header, home page and episode pages read the episode list once.
const cache = new Map<string, unknown>();
const inflight = new Map<string, Promise<unknown>>();

// What a visitor may read depends on who is signed in, so every load is
// forgotten (and reloaded by the pages showing it) when that changes.
let generation = 0;
const generationListeners = new Set<() => void>();
const subscribeGeneration = (cb: () => void) => {
  generationListeners.add(cb);
  return () => generationListeners.delete(cb);
};
const getGeneration = () => generation;

/** Forgets every load and tells the pages on screen to load again. */
export function resetResources() {
  cache.clear();
  inflight.clear();
  generation += 1;
  for (const l of generationListeners) l();
}
onMemberIdentityChange(resetResources);

function load<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const started = generation;
  const p = fetcher()
    .then((data) => {
      // A load that began before the sign-in changed must not fill the new cache.
      if (started === generation) cache.set(key, data);
      return data;
    })
    .finally(() => {
      if (inflight.get(key) === p) inflight.delete(key);
    });
  inflight.set(key, p);
  return p;
}

export function useResource<T>(key: string, fetcher: () => Promise<T>): Resource<T> {
  const gen = useSyncExternalStore(subscribeGeneration, getGeneration, getGeneration);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error'; error: ApiError } | { status: 'ready'; data: T; key: string }>(() =>
    cache.has(key) ? { status: 'ready', data: cache.get(key) as T, key } : { status: 'loading' },
  );

  useEffect(() => {
    if (cache.has(key)) {
      setState({ status: 'ready', data: cache.get(key) as T, key });
      return;
    }
    let alive = true;
    // Keep showing this item while a sign-in change reloads it; anything else starts loading.
    setState((s) => (s.status === 'ready' && s.key === key ? s : { status: 'loading' }));
    load(key, fetcher).then(
      (data) => alive && setState({ status: 'ready', data, key }),
      (err) => alive && setState({ status: 'error', error: toApiError(err) }),
    );
    return () => {
      alive = false;
    };
    // fetcher is a module-level function per key; re-running on identity changes would refetch needlessly.
  }, [key, attempt, gen]);

  const retry = useCallback(() => {
    cache.delete(key);
    setAttempt((n) => n + 1);
  }, [key]);

  return { ...state, retry } as Resource<T>;
}

/** Test helper: forget every cached load. */
export function clearResourceCache() {
  cache.clear();
  inflight.clear();
}
