import type {
  EnvironmentId,
  PullRequestFilesViewedResult,
  PullRequestFileViewedState,
  PullRequestRef,
} from "@t3tools/contracts";

import { type AtomCommandResult, isAtomCommandInterrupted } from "./state/runtime.ts";

export type FileViewedStates = ReadonlyMap<string, PullRequestFileViewedState>;

export type FileViewedOverlay = ReadonlyMap<string, boolean>;

export function toFileViewedStates(
  result: PullRequestFilesViewedResult | null,
): FileViewedStates | null {
  if (result === null) return null;
  return new Map(result.files.map((file) => [file.path, file.state]));
}

function isViewedState(state: PullRequestFileViewedState | undefined): boolean {
  return state === "viewed";
}

export function isStaleViewedState(state: PullRequestFileViewedState | undefined): boolean {
  return state === "dismissed";
}

export function isFileViewed(
  path: string,
  states: FileViewedStates | null,
  overlay: FileViewedOverlay,
): boolean {
  const pressed = overlay.get(path);
  return pressed ?? isViewedState(states?.get(path));
}

export function countViewedFiles(
  states: FileViewedStates | null,
  overlay: FileViewedOverlay,
): number {
  let count = 0;
  for (const [path, state] of states ?? []) {
    if (overlay.get(path) ?? isViewedState(state)) count++;
  }
  for (const [path, viewed] of overlay) {
    if (viewed && !states?.has(path)) count++;
  }
  return count;
}

/** Retain presses until a read could have observed the write. */
export function settleFileViewedOverlay(
  overlay: FileViewedOverlay,
  states: FileViewedStates | null,
  pending: ReadonlySet<string>,
  answered: ReadonlySet<string>,
): FileViewedOverlay {
  if (states === null || overlay.size === 0) return overlay;
  const next = new Map(overlay);
  for (const [path, pressed] of overlay) {
    if (pending.has(path)) continue;
    if (answered.has(path) || isViewedState(states.get(path)) === pressed) next.delete(path);
  }
  return next.size === overlay.size ? overlay : next;
}

/** Revert only owned paths; later presses belong to other requests. */
export function revertFileViewedOverlay(
  overlay: FileViewedOverlay,
  batch: ReadonlyArray<{ readonly path: string; readonly viewed: boolean }>,
  owned: ReadonlySet<string>,
): FileViewedOverlay {
  const next = new Map(overlay);
  for (const { path, viewed } of batch) {
    if (!owned.has(path)) continue;
    if (next.get(path) === viewed) next.delete(path);
  }
  return next.size === overlay.size ? overlay : next;
}

export interface FileViewedPress {
  readonly viewed: boolean;
  readonly revision: string | undefined;
}

export function toFileViewedBatch(
  presses: ReadonlyMap<string, FileViewedPress>,
): ReadonlyArray<{ readonly path: string; readonly viewed: boolean; readonly revision?: string }> {
  return [...presses].map(([path, { viewed, revision }]) =>
    revision === undefined ? { path, viewed } : { path, viewed, revision },
  );
}

export interface FilesViewedTarget {
  readonly environmentId: EnvironmentId;
  readonly reference: PullRequestRef;
}

export type FilesViewedBatch = ReadonlyArray<{
  readonly path: string;
  readonly viewed: boolean;
  readonly revision?: string;
}>;

export type FilesViewedCommandFailure = Extract<
  AtomCommandResult<unknown, unknown>,
  { readonly _tag: "Failure" }
>;

export interface FilesViewedFailureDetails {
  readonly target: FilesViewedTarget;
  readonly result: FilesViewedCommandFailure;
}

export interface FilesViewedStoreDeps {
  readonly flushDelayMs: number;
  /** Calls `onAnswer` only after completed server reads, excluding persisted values. */
  readonly subscribeAnswers: (
    target: FilesViewedTarget,
    onAnswer: (answer: PullRequestFilesViewedResult | null) => void,
  ) => () => void;
  readonly send: (
    target: FilesViewedTarget,
    batch: FilesViewedBatch,
  ) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly refresh: (target: FilesViewedTarget) => void;
  readonly reportFailure: (failure: FilesViewedFailureDetails) => void;
}

export interface FilesViewedScopeHandle {
  /** Holds the scope open while subscribed; the last reader to leave sends its last presses. */
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => FileViewedOverlay;
  /** `revision` is the file's version in the diff the press was made on, when it names one. */
  readonly setViewed: (path: string, viewed: boolean, revision?: string) => void;
}

const NO_OVERLAY: FileViewedOverlay = new Map();

/** No-op handle for change requests that cannot record viewed state. */
export const DISABLED_FILES_VIEWED_SCOPE: FilesViewedScopeHandle = {
  subscribe: () => () => {},
  getSnapshot: () => NO_OVERLAY,
  setViewed: () => {},
};

export function filesViewedScopeKey({ environmentId, reference }: FilesViewedTarget): string {
  return JSON.stringify([
    environmentId,
    reference.projectId,
    reference.host ?? null,
    reference.expectedAccountId ?? null,
    reference.allowStale ?? null,
    reference.repository,
    reference.number,
  ]);
}

export interface FilesViewedAnswerListeners {
  readonly subscribe: (
    target: FilesViewedTarget,
    onAnswer: (answer: PullRequestFilesViewedResult) => void,
  ) => () => void;
  readonly notify: (target: FilesViewedTarget, answer: PullRequestFilesViewedResult) => void;
}

export function createFilesViewedAnswerListeners(): FilesViewedAnswerListeners {
  const listenersByKey = new Map<string, Set<(answer: PullRequestFilesViewedResult) => void>>();

  return {
    subscribe(target, onAnswer) {
      const key = filesViewedScopeKey(target);
      let listeners = listenersByKey.get(key);
      if (listeners === undefined) listenersByKey.set(key, (listeners = new Set()));
      listeners.add(onAnswer);
      return () => {
        listeners.delete(onAnswer);
        if (listeners.size === 0) listenersByKey.delete(key);
      };
    },
    notify(target, answer) {
      for (const listener of listenersByKey.get(filesViewedScopeKey(target)) ?? []) {
        listener(answer);
      }
    },
  };
}

interface FilesViewedScope {
  readonly target: FilesViewedTarget;
  readonly listeners: Set<() => void>;
  readonly unsubscribeAnswers: () => void;
  overlay: FileViewedOverlay;
  queued: Map<string, FileViewedPress>;
  readonly sentBy: Map<string, number>;
  requests: number;
  timer: ReturnType<typeof setTimeout> | null;
  // Completed reads retire acknowledged presses even when equal data is structurally shared.
  readonly answeredFrom: Set<string>;
}

/**
 * Presses on one change request on one environment. The environment is part of the scope: two of
 * them can hand out the same project id, and a press made against one must never be answered for
 * by the other.
 */
export function createFilesViewedStore(deps: FilesViewedStoreDeps) {
  const scopes = new Map<string, FilesViewedScope>();
  const handles = new Map<string, FilesViewedScopeHandle>();

  const publish = (scope: FilesViewedScope, overlay: FileViewedOverlay) => {
    if (overlay === scope.overlay) return;
    scope.overlay = overlay;
    for (const listener of scope.listeners) listener();
  };

  const isLive = (key: string, scope: FilesViewedScope) => scopes.get(key) === scope;

  const settle = (scope: FilesViewedScope, answer: PullRequestFilesViewedResult | null) => {
    if (answer === null) return;
    const pending = new Set([...scope.queued.keys(), ...scope.sentBy.keys()]);
    const answered = new Set<string>();
    for (const path of scope.answeredFrom) {
      if (pending.has(path)) continue;
      answered.add(path);
      scope.answeredFrom.delete(path);
    }
    publish(
      scope,
      settleFileViewedOverlay(scope.overlay, toFileViewedStates(answer), pending, answered),
    );
  };

  const flush = (key: string, scope: FilesViewedScope) => {
    scope.timer = null;
    const batch = toFileViewedBatch(scope.queued);
    if (batch.length === 0) return;
    scope.queued = new Map();
    const request = ++scope.requests;
    for (const file of batch) scope.sentBy.set(file.path, request);
    void deps.send(scope.target, batch).then((result) => {
      const mine = batch
        .map((file) => file.path)
        .filter((path) => scope.sentBy.get(path) === request);
      for (const path of mine) scope.sentBy.delete(path);
      if (!isLive(key, scope)) {
        // The overlay this press stood in is gone, but the cached answer still predates the
        // write, and a reader coming back to this change request would be shown that.
        if (result._tag === "Success" || !isAtomCommandInterrupted(result)) {
          deps.refresh(scope.target);
        }
        return;
      }
      if (result._tag === "Failure") {
        const owned = new Set(mine.filter((path) => !scope.queued.has(path)));
        publish(scope, revertFileViewedOverlay(scope.overlay, batch, owned));
        if (owned.size > 0 && !isAtomCommandInterrupted(result)) {
          deps.reportFailure({ target: scope.target, result });
          deps.refresh(scope.target);
        }
        return;
      }
      // Answered for from the next read on, whatever it says. A push landing between the write
      // and that read comes back as `dismissed`, and the press must not stand over it.
      for (const path of mine) scope.answeredFrom.add(path);
      deps.refresh(scope.target);
    });
  };

  const acquire = (
    key: string,
    target: FilesViewedTarget,
    handle: FilesViewedScopeHandle,
    listener: () => void,
  ) => {
    // Registered from `subscribe`, which runs at commit, so a render that never commits leaves
    // nothing behind. Re-registering here also carries a handle across StrictMode's
    // subscribe-release-subscribe, so later renders keep returning it.
    if (!handles.has(key)) handles.set(key, handle);
    let scope = scopes.get(key);
    if (scope === undefined) {
      const listeners = new Set<() => void>();
      let created: FilesViewedScope | undefined;
      const unsubscribeAnswers = deps.subscribeAnswers(target, (answer) => {
        if (created !== undefined) settle(created, answer);
      });
      created = {
        target,
        listeners,
        unsubscribeAnswers,
        overlay: NO_OVERLAY,
        queued: new Map(),
        sentBy: new Map(),
        requests: 0,
        timer: null,
        answeredFrom: new Set(),
      };
      scope = created;
      scopes.set(key, scope);
    }
    const owned = scope;
    owned.listeners.add(listener);
    return () => {
      if (!owned.listeners.delete(listener) || owned.listeners.size > 0) return;
      // Leaving a change request, the environment it lives on, or the page itself records what
      // was pressed and then drops the rest, sending those last presses to the scope being left.
      if (owned.timer !== null) {
        clearTimeout(owned.timer);
        flush(key, owned);
      }
      scopes.delete(key);
      handles.delete(key);
      owned.unsubscribeAnswers();
    };
  };

  return {
    /**
     * One stable handle per open scope, so readers keep their subscription across renders. Pure
     * during render: an uncommitted handle is not cached, and any handle for a key behaves the same.
     */
    scope(target: FilesViewedTarget): FilesViewedScopeHandle {
      const key = filesViewedScopeKey(target);
      const cached = handles.get(key);
      if (cached !== undefined) return cached;
      const owned = { environmentId: target.environmentId, reference: { ...target.reference } };
      const handle: FilesViewedScopeHandle = {
        subscribe: (listener) => acquire(key, owned, handle, listener),
        getSnapshot: () => scopes.get(key)?.overlay ?? NO_OVERLAY,
        setViewed: (path, viewed, revision) => {
          const scope = scopes.get(key);
          if (scope === undefined) return;
          scope.queued.set(path, { viewed, revision });
          publish(scope, new Map(scope.overlay).set(path, viewed));
          if (scope.timer !== null) clearTimeout(scope.timer);
          // @effect-diagnostics-next-line globalTimers:off - Batch debounce timer runs in web and native clients, outside an Effect runtime.
          scope.timer = setTimeout(() => flush(key, scope), deps.flushDelayMs);
        },
      };
      return handle;
    },
  };
}
