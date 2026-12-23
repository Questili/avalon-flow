import { useState, useSyncExternalStore } from "react";

const SINGLE_KEY = Symbol("avalon-pending-single");

type PendingKey = string | typeof SINGLE_KEY;

export interface AvalonPendingStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => ReadonlySet<PendingKey>;
  readonly isBusy: (key?: string) => boolean;
  readonly run: <T>(task: () => Promise<T>) => Promise<T | undefined>;
  readonly runKey: <T>(key: string, task: () => Promise<T>) => Promise<T | undefined>;
}

export interface AvalonPendingGuard {
  /** True while any guarded action (single or keyed) is in flight. */
  readonly busy: boolean;
  /** True while `key` (or any guarded action when omitted) is in flight. */
  readonly isBusy: (key?: string) => boolean;
  /** Runs `task` if no single guarded action is in flight; otherwise ignores the trigger. */
  readonly run: <T>(task: () => Promise<T>) => Promise<T | undefined>;
  /** Runs `task` if `key` is not already in flight; otherwise ignores the trigger. */
  readonly runKey: <T>(key: string, task: () => Promise<T>) => Promise<T | undefined>;
}

/**
 * Synchronous in-flight guard for single and keyed async actions.
 * Re-entrant triggers are ignored before yielding, and keys always clear in `finally`.
 */
export function createAvalonPendingGuard(): AvalonPendingStore {
  const active = new Set<PendingKey>();
  let snapshot: ReadonlySet<PendingKey> = new Set();
  const listeners = new Set<() => void>();

  const emit = () => {
    snapshot = new Set(active);
    for (const listener of listeners) listener();
  };

  const execute = <T>(key: PendingKey, task: () => Promise<T>): Promise<T | undefined> => {
    if (active.has(key)) return Promise.resolve(undefined);
    active.add(key);
    emit();
    return (async () => {
      try {
        return await task();
      } finally {
        active.delete(key);
        emit();
      }
    })();
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    isBusy: (key) => (key === undefined ? active.size > 0 : active.has(key)),
    run: (task) => execute(SINGLE_KEY, task),
    runKey: (key, task) => execute(key, task),
  };
}

/** Tracks synchronous in-flight state and reactive `busy` status for single and keyed actions. */
export function useAvalonPendingGuard(): AvalonPendingGuard {
  const [store] = useState(createAvalonPendingGuard);
  const active = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return {
    busy: active.size > 0,
    isBusy: (key) => (key === undefined ? active.size > 0 : active.has(key)),
    run: store.run,
    runKey: store.runKey,
  };
}
