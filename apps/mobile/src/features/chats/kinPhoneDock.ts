import {
  kinPlaceCount,
  kinPlaceOf,
  kinSpacePlaces,
  type KinSpacePlace,
} from "@t3tools/client-runtime/kin/engine/places";
import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import type { KinEngineCard, KinEngineIcon } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { isEngineIcon } from "./engine/engineIcon";

/** A Space tab on the phone dock, keyed by the place's id: a Space by itself, or what holds it. */
export type KinPhoneSpaceTab = `engine:${string}`;

/** Every tab the phone dock can hold: Chats, Files, Waiting, and the person's chosen Spaces. */
export type KinPhoneDockTab = "chats" | "files" | "waiting" | KinPhoneSpaceTab;

/** The icon of each Space on the dock, by tab. One that has none is left out. */
export type KinPhoneDockIcons = Readonly<Record<string, KinEngineIcon>>;

/** Maximum Spaces pinned on the phone dock so native bars stay within 5 tabs. */
export const KIN_PHONE_DOCK_MAX_SPACES = 2;

const SPACE_ID_PATTERN = /^[a-z][a-z0-9_]{0,59}$/;

export function isKinPhoneSpaceId(value: string): boolean {
  return SPACE_ID_PATTERN.test(value);
}

export function kinPhoneSpaceTab(space: string): KinPhoneSpaceTab {
  return `engine:${space}`;
}

export function kinPhoneSpaceId(tab: string): string | null {
  if (!tab.startsWith("engine:")) return null;
  const space = tab.slice("engine:".length);
  return isKinPhoneSpaceId(space) ? space : null;
}

export function isKinPhoneDockTab(tab: string): tab is KinPhoneDockTab {
  return tab === "chats" || tab === "files" || tab === "waiting" || kinPhoneSpaceId(tab) !== null;
}

export type KinPhoneSpaceCard = Pick<
  KinEngineCard,
  "space" | "name" | "icon" | "paused" | "inside"
>;

export interface KinPhoneDockLayout<Card extends KinPhoneSpaceCard = KinPhoneSpaceCard> {
  readonly tabs: readonly KinPhoneDockTab[];
  readonly titles: Readonly<Record<string, string>>;
  readonly icons: KinPhoneDockIcons;
  readonly pinnedSpaces: readonly string[];
  readonly places: readonly KinSpacePlace<Card>[];
  readonly unpinnedSpaces: readonly KinSpacePlace<Card>[];
}

/**
 * Builds the phone dock: Chats, Files, Waiting, then up to two of the person's chosen Spaces.
 * Without a saved choice, the first two active Spaces stand in; any Space the host no longer
 * lists leaves the dock at once. A chosen Space that went inside another shows as the one that
 * holds it, and as itself again when it comes out.
 */
export function kinPhoneDockLayout<Card extends KinPhoneSpaceCard>(input: {
  readonly spaces: readonly Card[];
  /** Null follows the default order; an empty array pins no Spaces. */
  readonly chosen: readonly string[] | null;
  readonly files?: boolean;
}): KinPhoneDockLayout<Card> {
  const cards = new Map<string, Card>();
  for (const card of input.spaces) {
    if (isKinPhoneSpaceId(card.space) && !cards.has(card.space)) cards.set(card.space, card);
  }
  const available = kinSpacePlaces([...cards.values()]);
  const pinnedSpaces: string[] = [];
  if (input.chosen === null) {
    const active = available.filter((card) => !card.paused);
    const paused = available.filter((card) => card.paused);
    for (const card of [...active, ...paused]) {
      if (pinnedSpaces.length >= KIN_PHONE_DOCK_MAX_SPACES) break;
      pinnedSpaces.push(card.space);
    }
  } else {
    for (const id of input.chosen) {
      if (pinnedSpaces.length >= KIN_PHONE_DOCK_MAX_SPACES) break;
      const place = kinPlaceOf(available, id);
      if (place !== undefined && !pinnedSpaces.includes(place.space)) {
        pinnedSpaces.push(place.space);
      }
    }
  }
  const pinnedSet = new Set(pinnedSpaces);
  const tabs: KinPhoneDockTab[] = [
    "chats",
    ...(input.files === false ? [] : (["files"] as const)),
    "waiting",
    ...pinnedSpaces.map(kinPhoneSpaceTab),
  ];
  const titles: Record<string, string> = {};
  const icons: Record<string, KinEngineIcon> = {};
  for (const id of pinnedSpaces) {
    const place = kinPlaceOf(available, id);
    if (place === undefined) continue;
    titles[kinPhoneSpaceTab(id)] = place.name;
    if (place.icon !== undefined) icons[kinPhoneSpaceTab(id)] = place.icon;
  }
  const unpinnedSpaces = available.filter((card) => !pinnedSet.has(card.space));
  return { tabs, titles, icons, pinnedSpaces, places: available, unpinnedSpaces };
}

/** The dock tab a held one is now: a Space that went inside another is found in that one's tab. */
export function kinPhoneTabNow(
  tab: KinPhoneDockTab,
  places: readonly KinSpacePlace<KinPhoneSpaceCard>[],
): KinPhoneDockTab {
  const space = kinPhoneSpaceId(tab);
  const place = space === null ? undefined : kinPlaceOf(places, space);
  return place === undefined ? tab : kinPhoneSpaceTab(place.space);
}

export type KinPhoneDockAction =
  | { readonly kind: "toggle"; readonly space: string }
  | { readonly kind: "replace"; readonly replace: string; readonly add: string }
  | { readonly kind: "move"; readonly space: string; readonly delta: -1 | 1 }
  | { readonly kind: "reset" };

export type KinPhoneDockMutation =
  | { readonly kind: "save"; readonly chosen: readonly string[] | null }
  | { readonly kind: "full"; readonly current: readonly string[] }
  | { readonly kind: "noop" };

/** Computes the next personal Space pin list for the phone dock. */
export function kinPhoneDockMutate(input: {
  readonly spaces: readonly { readonly space: string }[];
  readonly currentPinned: readonly string[];
  readonly action: KinPhoneDockAction;
}): KinPhoneDockMutation {
  const liveIds = new Set(input.spaces.map((card) => card.space));
  const current = input.currentPinned
    .filter((id) => liveIds.has(id))
    .slice(0, KIN_PHONE_DOCK_MAX_SPACES);
  const { action } = input;
  if (action.kind === "reset") {
    return { kind: "save", chosen: null };
  }
  if (action.kind === "toggle") {
    if (!liveIds.has(action.space)) return { kind: "noop" };
    if (current.includes(action.space)) {
      return { kind: "save", chosen: current.filter((id) => id !== action.space) };
    }
    if (current.length >= KIN_PHONE_DOCK_MAX_SPACES) {
      return { kind: "full", current };
    }
    return { kind: "save", chosen: [...current, action.space] };
  }
  if (action.kind === "replace") {
    if (!liveIds.has(action.add) || current.includes(action.add)) return { kind: "noop" };
    const at = current.indexOf(action.replace);
    if (at < 0) return { kind: "noop" };
    const next = [...current];
    next[at] = action.add;
    return { kind: "save", chosen: next };
  }
  const at = current.indexOf(action.space);
  const to = at + action.delta;
  if (at < 0 || to < 0 || to >= current.length) return { kind: "noop" };
  const next = [...current];
  const [moved] = next.splice(at, 1);
  if (moved === undefined) return { kind: "noop" };
  next.splice(to, 0, moved);
  return { kind: "save", chosen: next };
}

/** Keeps a pending full-bar replacement prompt open only while the choice is still valid. */
export function kinPhoneDockActiveReplace<T extends { readonly space: string }>(input: {
  readonly target: T | null;
  readonly pinnedSpaces: readonly string[];
  readonly spaces: readonly { readonly space: string }[];
}): T | null {
  if (input.target === null) return null;
  if (input.pinnedSpaces.includes(input.target.space)) return null;
  if (input.pinnedSpaces.length < KIN_PHONE_DOCK_MAX_SPACES) return null;
  return input.spaces.some((card) => card.space === input.target?.space) ? input.target : null;
}

/**
 * Badges on the phone dock: unread messages on Chats, items waiting on you on Waiting, and what
 * waits anywhere in each Space's tab.
 */
export function kinPhoneDockBadges(input: {
  readonly unread: string | null;
  readonly waitingCount: number;
  readonly spaceCounts?: Readonly<Record<string, number>>;
  readonly places?: readonly KinSpacePlace<KinPhoneSpaceCard>[];
}): Partial<Readonly<Record<KinPhoneDockTab, string>>> {
  const next: Partial<Record<KinPhoneDockTab, string>> = {};
  if (input.unread !== null && input.unread !== "") next.chats = input.unread;
  const waiting = kinAttentionBadge(input.waitingCount);
  if (waiting !== null) next.waiting = waiting;
  for (const place of input.places ?? []) {
    const badge = kinAttentionBadge(kinPlaceCount(place, input.spaceCounts ?? {}));
    if (badge !== null) next[kinPhoneSpaceTab(place.space)] = badge;
  }
  return next;
}

export const KinPhoneDockPrefSchema = Schema.Struct({
  v: Schema.Literal(1),
  chosen: Schema.NullOr(Schema.Array(Schema.String)),
});
export type KinPhoneDockPref = typeof KinPhoneDockPrefSchema.Type;

export const KinPhoneCachedDockSchema = Schema.Struct({
  v: Schema.Literal(1),
  tabs: Schema.Array(Schema.String),
  titles: Schema.Record(Schema.String, Schema.String),
  icons: Schema.Record(Schema.String, Schema.String),
});
export type KinPhoneCachedDockStored = typeof KinPhoneCachedDockSchema.Type;

export interface KinPhoneCachedDock {
  readonly tabs: readonly KinPhoneDockTab[];
  readonly titles: Readonly<Record<string, string>>;
  readonly icons: KinPhoneDockIcons;
}

export function normalizeKinPhoneCachedDock(
  stored: KinPhoneCachedDockStored | null | undefined,
): KinPhoneCachedDock | null {
  if (stored == null) return null;
  const tabs: KinPhoneDockTab[] = [];
  let spaceCount = 0;
  for (const raw of stored.tabs) {
    if (!isKinPhoneDockTab(raw) || tabs.includes(raw)) continue;
    if (kinPhoneSpaceId(raw) !== null) {
      if (spaceCount >= KIN_PHONE_DOCK_MAX_SPACES) continue;
      spaceCount++;
    }
    tabs.push(raw);
  }
  if (!tabs.includes("chats")) return null;
  const titles: Record<string, string> = {};
  const icons: Record<string, KinEngineIcon> = {};
  for (const tab of tabs) {
    const icon = stored.icons[tab];
    if (isEngineIcon(icon)) icons[tab] = icon;
    const title = stored.titles[tab];
    const space = kinPhoneSpaceId(tab);
    if (typeof title === "string" && title.length > 0) titles[tab] = title;
    else if (space !== null) titles[tab] = space;
  }
  return { tabs, titles, icons };
}

export function buildKinPhoneCachedDock(snapshot: KinPhoneCachedDock): KinPhoneCachedDockStored {
  const tabs: string[] = [];
  const titles: Record<string, string> = {};
  for (const tab of snapshot.tabs) {
    if (!tabs.includes(tab)) tabs.push(tab);
    const title = snapshot.titles[tab];
    if (typeof title === "string" && title.length > 0) titles[tab] = title;
  }
  return { v: 1, tabs, titles, icons: snapshot.icons };
}

export function kinPhoneCachedDockKey(snapshot: KinPhoneCachedDock | null | undefined): string {
  if (snapshot == null) return "";
  return JSON.stringify({
    tabs: snapshot.tabs,
    titles: snapshot.tabs.map((tab) => snapshot.titles[tab] ?? ""),
    icons: snapshot.tabs.map((tab) => snapshot.icons[tab] ?? ""),
  });
}

const DEFAULT_COLD_TABS: readonly KinPhoneDockTab[] = ["chats", "files", "waiting"];

/**
 * Resolves the phone dock to draw right now: the live engine dock once answered, otherwise the
 * cached dynamic dock (never legacy built-ins), or Chats, Files, and Waiting on a fresh install.
 */
export function kinPhoneColdOpenDock(input: {
  readonly live: KinPhoneCachedDock | null;
  readonly cached: KinPhoneCachedDock | null;
}): KinPhoneCachedDock & { readonly known: boolean } {
  if (input.live !== null) {
    return { ...input.live, known: true };
  }
  if (input.cached !== null && input.cached.tabs.length > 0) {
    return { ...input.cached, known: false };
  }
  return { tabs: DEFAULT_COLD_TABS, titles: {}, icons: {}, known: false };
}
