import { useAtomValue } from "@effect/atom-react";
import { avalonMeIn } from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAvalonHost } from "./useAvalonHost";

export interface AvalonEngineNavPrefs {
  readonly order: ReadonlyArray<string>;
  readonly hidden: ReadonlyArray<string>;
}

export const EMPTY_ENGINE_NAV_PREFS: AvalonEngineNavPrefs = { order: [], hidden: [] };

const STORAGE_PREFIX = "avalon:engine-nav:";

function isStringArray(value: unknown): value is ReadonlyArray<string> {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function dedupe(items: ReadonlyArray<string>): ReadonlyArray<string> {
  const seen = new Set<string>();
  const next: string[] = [];
  for (const item of items) {
    if (item !== "" && !seen.has(item)) {
      seen.add(item);
      next.push(item);
    }
  }
  return next;
}

export function parseEngineNavPrefs(raw: string | null): AvalonEngineNavPrefs {
  if (raw === null || raw === "") return EMPTY_ENGINE_NAV_PREFS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return EMPTY_ENGINE_NAV_PREFS;
    const record = parsed as Record<string, unknown>;
    return {
      order: isStringArray(record.order) ? dedupe(record.order) : [],
      hidden: isStringArray(record.hidden) ? dedupe(record.hidden) : [],
    };
  } catch {
    return EMPTY_ENGINE_NAV_PREFS;
  }
}

function readStoredPrefs(storageKey: string): AvalonEngineNavPrefs {
  try {
    return parseEngineNavPrefs(window.localStorage.getItem(storageKey));
  } catch {
    return EMPTY_ENGINE_NAV_PREFS;
  }
}

function writeStoredPrefs(storageKey: string, prefs: AvalonEngineNavPrefs): void {
  try {
    if (prefs.order.length === 0 && prefs.hidden.length === 0) {
      window.localStorage.removeItem(storageKey);
    } else {
      window.localStorage.setItem(storageKey, JSON.stringify(prefs));
    }
  } catch {
    // Storage quota or privacy mode: keep the in-memory atom updated.
  }
}

export function engineNavStorageKey(target: AvalonScreenTarget, viewerId: string | null): string {
  return `${STORAGE_PREFIX}${target.environmentId}:${target.orgId}:${viewerId ?? "anon"}`;
}

const prefsAtomFamily = Atom.family((storageKey: string) =>
  Atom.make<AvalonEngineNavPrefs>(readStoredPrefs(storageKey)).pipe(
    Atom.keepAlive,
    Atom.withLabel(`avalon:engine-nav:${storageKey}`),
  ),
);

let storageListenerInstalled = false;
function ensureStorageListener(): void {
  if (storageListenerInstalled || typeof window === "undefined") return;
  storageListenerInstalled = true;
  window.addEventListener("storage", (event) => {
    if (event.key === null || !event.key.startsWith(STORAGE_PREFIX)) return;
    appAtomRegistry.set(prefsAtomFamily(event.key), parseEngineNavPrefs(event.newValue));
  });
}

export function getEngineNavPrefs(storageKey: string): AvalonEngineNavPrefs {
  return appAtomRegistry.get(prefsAtomFamily(storageKey));
}

export function setEngineNavPrefs(storageKey: string, next: AvalonEngineNavPrefs): void {
  const clean: AvalonEngineNavPrefs = {
    order: dedupe(next.order),
    hidden: dedupe(next.hidden),
  };
  writeStoredPrefs(storageKey, clean);
  appAtomRegistry.set(prefsAtomFamily(storageKey), clean);
}

const emptyPrefsAtom = Atom.make<AvalonEngineNavPrefs>(EMPTY_ENGINE_NAV_PREFS).pipe(Atom.keepAlive);

/** Personal order and hidden Spaces for this viewer in this company. */
export function useAvalonEngineNavPrefs(target: AvalonScreenTarget | null) {
  ensureStorageListener();
  const host = useAvalonHost();
  const viewerId = target === null ? null : avalonMeIn(host, target.orgId);
  const storageKey = target === null ? null : engineNavStorageKey(target, viewerId);
  const prefs = useAtomValue(storageKey === null ? emptyPrefsAtom : prefsAtomFamily(storageKey));
  const update = (fn: (current: AvalonEngineNavPrefs) => AvalonEngineNavPrefs) => {
    if (storageKey === null) return;
    setEngineNavPrefs(storageKey, fn(getEngineNavPrefs(storageKey)));
  };
  return {
    prefs,
    move: (visible: ReadonlyArray<Ordered>, space: string, delta: -1 | 1) =>
      update((current) => ({ ...current, order: savedOrder(current, visible, space, delta) })),
    hide: (space: string) => update((current) => hideEngineSpace(current, space)),
    unhide: (space: string) => update((current) => unhideEngineSpace(current, space)),
    resetOrder: () => update((current) => resetEngineSpaceOrder(current)),
    showAll: () => update((current) => showAllEngineSpaces(current)),
  };
}

/** A row, with the Spaces kept in it when it holds others. */
type Ordered = {
  readonly space: string;
  readonly spaces?: ReadonlyArray<{ readonly space: string }> | undefined;
};
const idsIn = (item: Ordered): ReadonlyArray<string> => [
  item.space,
  ...(item.spaces ?? []).map((one) => one.space),
];

/** Splits live Spaces into visible (in the person's order) and hidden, never keeping stale ids. */
export function orderEngineSpaces<T extends Ordered>(
  spaces: ReadonlyArray<T>,
  prefs: AvalonEngineNavPrefs,
): {
  readonly visible: ReadonlyArray<T>;
  readonly hidden: ReadonlyArray<T>;
  readonly customizedOrder: boolean;
} {
  const hiddenSet = new Set(prefs.hidden);
  const rank = new Map(prefs.order.map((id, index) => [id, index]));
  // A row that now holds Spaces this person had placed stands where the first of them did.
  const rankOf = (item: T) =>
    rank.get(item.space) ??
    idsIn(item)
      .flatMap((id) => rank.get(id) ?? [])
      .toSorted((a, b) => a - b)[0];
  const byOrder = (a: T, b: T) => {
    const ra = rankOf(a);
    const rb = rankOf(b);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0;
  };
  const visibleDefault = spaces.filter((item) => !hiddenSet.has(item.space));
  const visible = visibleDefault.toSorted(byOrder);
  const hidden = spaces.filter((item) => hiddenSet.has(item.space)).toSorted(byOrder);
  const customizedOrder = visible.some(
    (item, index) => item.space !== visibleDefault[index]?.space,
  );
  return { visible, hidden, customizedOrder };
}

export function moveEngineSpace(
  visibleIds: ReadonlyArray<string>,
  space: string,
  delta: -1 | 1,
): ReadonlyArray<string> {
  const index = visibleIds.indexOf(space);
  const nextIndex = index + delta;
  if (index === -1 || nextIndex < 0 || nextIndex >= visibleIds.length) return visibleIds;
  const copy = [...visibleIds];
  const neighbor = copy[nextIndex];
  if (neighbor === undefined) return visibleIds;
  copy[nextIndex] = space;
  copy[index] = neighbor;
  return copy;
}

/** Keeps every place ever saved, so a Space that leaves another, or comes back, has one. */
export function savedOrder(
  current: AvalonEngineNavPrefs,
  visible: ReadonlyArray<Ordered>,
  space: string,
  delta: -1 | 1,
): ReadonlyArray<string> {
  const rows = new Map(visible.map((item) => [item.space, idsIn(item)]));
  const moved = moveEngineSpace([...rows.keys()], space, delta);
  return dedupe([...moved.flatMap((id) => rows.get(id) ?? [id]), ...current.order]);
}

export function hideEngineSpace(prefs: AvalonEngineNavPrefs, space: string): AvalonEngineNavPrefs {
  if (prefs.hidden.includes(space)) return prefs;
  return { ...prefs, hidden: [...prefs.hidden, space] };
}

export function unhideEngineSpace(
  prefs: AvalonEngineNavPrefs,
  space: string,
): AvalonEngineNavPrefs {
  if (!prefs.hidden.includes(space)) return prefs;
  return { ...prefs, hidden: prefs.hidden.filter((item) => item !== space) };
}

export function resetEngineSpaceOrder(prefs: AvalonEngineNavPrefs): AvalonEngineNavPrefs {
  return { ...prefs, order: [] };
}

export function showAllEngineSpaces(prefs: AvalonEngineNavPrefs): AvalonEngineNavPrefs {
  return { ...prefs, hidden: [] };
}
