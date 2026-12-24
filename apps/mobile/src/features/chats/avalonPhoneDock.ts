import { avalonMoved } from "@t3tools/client-runtime/avalon/engine/adjustEdit";
import {
  avalonPlaceOf,
  avalonSpacePlaces,
  type AvalonSpacePlace,
} from "@t3tools/client-runtime/avalon/engine/places";
import type { AvalonEngineCard, AvalonEngineIcon } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { isEngineIcon } from "./engine/engineIcon";

/** A Space tab on the phone dock, keyed by the place's id: a Space by itself, or what holds it. */
export type AvalonPhoneSpaceTab = `engine:${string}`;

/**
 * Every tab the phone dock can hold: Chats, Files, and the person's chosen Spaces. `start` comes
 * first, and only for an owner whose company has no Space.
 */
export type AvalonPhoneDockTab = "start" | "chats" | "files" | AvalonPhoneSpaceTab;

/** The icon of each Space on the dock, by tab. One that has none is left out. */
export type AvalonPhoneDockIcons = Readonly<Record<string, AvalonEngineIcon>>;

/** Maximum Spaces pinned on the phone dock so native bars stay within 5 tabs. */
export const AVALON_PHONE_DOCK_MAX_SPACES = 3;

/** On every bar, in their default order. */
const ALWAYS_TABS: readonly AvalonPhoneDockTab[] = ["chats", "files"];

const SPACE_ID_PATTERN = /^[a-z][a-z0-9_]{0,59}$/;

export function isAvalonPhoneSpaceId(value: string): boolean {
  return SPACE_ID_PATTERN.test(value);
}

export function avalonPhoneSpaceTab(space: string): AvalonPhoneSpaceTab {
  return `engine:${space}`;
}

export function avalonPhoneSpaceId(tab: string): string | null {
  if (!tab.startsWith("engine:")) return null;
  const space = tab.slice("engine:".length);
  return isAvalonPhoneSpaceId(space) ? space : null;
}

export function isAvalonPhoneDockTab(tab: string): tab is AvalonPhoneDockTab {
  return tab === "start" || tab === "chats" || tab === "files" || avalonPhoneSpaceId(tab) !== null;
}

export type AvalonPhoneSpaceCard = Pick<
  AvalonEngineCard,
  "space" | "name" | "icon" | "paused" | "inside"
>;

export interface AvalonPhoneDockLayout<Card extends AvalonPhoneSpaceCard = AvalonPhoneSpaceCard> {
  readonly tabs: readonly AvalonPhoneDockTab[];
  readonly titles: Readonly<Record<string, string>>;
  readonly icons: AvalonPhoneDockIcons;
  readonly pinnedSpaces: readonly string[];
  readonly places: readonly AvalonSpacePlace<Card>[];
  readonly unpinnedSpaces: readonly AvalonSpacePlace<Card>[];
}

const isSpaceTab = (tab: string) => avalonPhoneSpaceId(tab) !== null;

/**
 * Builds the phone dock in the person's own order. Without one it is Chats, Files, then the first
 * three of `start`. Chats and Files are always on it; a Space the host no longer lists leaves at
 * once, and one that went inside another shows as the one that holds it until it comes out.
 */
export function avalonPhoneDockLayout<Card extends AvalonPhoneSpaceCard>(input: {
  readonly spaces: readonly Card[];
  /** Null follows the default order. */
  readonly chosen: readonly string[] | null;
  /** The default order of Spaces, from `avalonBarOrder`. */
  readonly start: readonly string[];
  /** The host has said there is no Space yet, to an owner who may add one. */
  readonly none?: boolean;
}): AvalonPhoneDockLayout<Card> {
  const cards = new Map<string, Card>();
  for (const card of input.spaces) {
    if (isAvalonPhoneSpaceId(card.space) && !cards.has(card.space)) cards.set(card.space, card);
  }
  const available = avalonSpacePlaces([...cards.values()]);
  const tabs: AvalonPhoneDockTab[] = [];
  const titles: Record<string, string> = {};
  const icons: Record<string, AvalonEngineIcon> = {};
  const pinnedSpaces: string[] = [];
  const wanted = input.chosen ?? [...ALWAYS_TABS, ...input.start.map(avalonPhoneSpaceTab)];
  if (input.none === true) tabs.push("start");
  for (const raw of [...wanted, ...ALWAYS_TABS]) {
    if (!isAvalonPhoneDockTab(raw) || raw === "start") continue;
    const tab = avalonPhoneTabNow(raw, available);
    if (tabs.includes(tab)) continue;
    const space = avalonPhoneSpaceId(tab);
    if (space !== null) {
      const place = avalonPlaceOf(available, space);
      if (place === undefined || pinnedSpaces.length >= AVALON_PHONE_DOCK_MAX_SPACES) continue;
      pinnedSpaces.push(space);
      titles[tab] = place.name;
      if (place.icon !== undefined) icons[tab] = place.icon;
    }
    tabs.push(tab);
  }
  const unpinnedSpaces = available.filter((card) => !pinnedSpaces.includes(card.space));
  return { tabs, titles, icons, pinnedSpaces, places: available, unpinnedSpaces };
}

/** The dock tab a held one is now: a Space that went inside another is found in that one's tab. */
export function avalonPhoneTabNow(
  tab: AvalonPhoneDockTab,
  places: readonly AvalonSpacePlace<AvalonPhoneSpaceCard>[],
): AvalonPhoneDockTab {
  const space = avalonPhoneSpaceId(tab);
  const place = space === null ? undefined : avalonPlaceOf(places, space);
  return place === undefined ? tab : avalonPhoneSpaceTab(place.space);
}

export type AvalonPhoneDockAction =
  | { readonly kind: "toggle"; readonly space: string }
  | { readonly kind: "replace"; readonly replace: string; readonly add: string }
  | { readonly kind: "move"; readonly from: number; readonly to: number }
  | { readonly kind: "reset" };

export type AvalonPhoneDockMutation =
  | { readonly kind: "save"; readonly chosen: readonly AvalonPhoneDockTab[] | null }
  | { readonly kind: "full" }
  | { readonly kind: "noop" };

/** The person's next bar, from the tabs on it now. */
export function avalonPhoneDockMutate(input: {
  readonly spaces: readonly { readonly space: string }[];
  readonly tabs: readonly AvalonPhoneDockTab[];
  readonly action: AvalonPhoneDockAction;
}): AvalonPhoneDockMutation {
  const { action, tabs } = input;
  const live = (space: string) => input.spaces.some((card) => card.space === space);
  switch (action.kind) {
    case "reset":
      return { kind: "save", chosen: null };
    case "toggle": {
      const tab = avalonPhoneSpaceTab(action.space);
      if (tabs.includes(tab)) return { kind: "save", chosen: tabs.filter((one) => one !== tab) };
      if (!live(action.space)) return { kind: "noop" };
      if (tabs.filter(isSpaceTab).length >= AVALON_PHONE_DOCK_MAX_SPACES) return { kind: "full" };
      return { kind: "save", chosen: [...tabs, tab] };
    }
    case "replace": {
      const [old, added] = [avalonPhoneSpaceTab(action.replace), avalonPhoneSpaceTab(action.add)];
      if (!live(action.add) || tabs.includes(added) || !tabs.includes(old)) return { kind: "noop" };
      return { kind: "save", chosen: tabs.map((one) => (one === old ? added : one)) };
    }
    case "move": {
      const moved = avalonMoved(tabs, action.from, action.to);
      return moved === tabs ? { kind: "noop" } : { kind: "save", chosen: moved };
    }
  }
}

/** Keeps a pending full-bar replacement prompt open only while the choice is still valid. */
export function avalonPhoneDockActiveReplace<T extends { readonly space: string }>(input: {
  readonly target: T | null;
  readonly pinnedSpaces: readonly string[];
  readonly spaces: readonly { readonly space: string }[];
}): T | null {
  if (input.target === null) return null;
  if (input.pinnedSpaces.includes(input.target.space)) return null;
  if (input.pinnedSpaces.length < AVALON_PHONE_DOCK_MAX_SPACES) return null;
  return input.spaces.some((card) => card.space === input.target?.space) ? input.target : null;
}

/** Version 1 held only the chosen Spaces, which stood after Chats and Files. */
export const AvalonPhoneDockPrefSchema = Schema.Union([
  Schema.Struct({ v: Schema.Literal(1), chosen: Schema.NullOr(Schema.Array(Schema.String)) }),
  Schema.Struct({ v: Schema.Literal(2), tabs: Schema.NullOr(Schema.Array(Schema.String)) }),
]);
export type AvalonPhoneDockPref = typeof AvalonPhoneDockPrefSchema.Type;

export function avalonPhoneDockChosen(pref: AvalonPhoneDockPref): readonly string[] | null {
  if (pref.v === 2) return pref.tabs;
  return pref.chosen === null ? null : [...ALWAYS_TABS, ...pref.chosen.map(avalonPhoneSpaceTab)];
}

export const AvalonPhoneCachedDockSchema = Schema.Struct({
  v: Schema.Literal(1),
  tabs: Schema.Array(Schema.String),
  titles: Schema.Record(Schema.String, Schema.String),
  icons: Schema.Record(Schema.String, Schema.String),
});
export type AvalonPhoneCachedDockStored = typeof AvalonPhoneCachedDockSchema.Type;

export interface AvalonPhoneCachedDock {
  readonly tabs: readonly AvalonPhoneDockTab[];
  readonly titles: Readonly<Record<string, string>>;
  readonly icons: AvalonPhoneDockIcons;
}

export function normalizeAvalonPhoneCachedDock(
  stored: AvalonPhoneCachedDockStored | null | undefined,
): AvalonPhoneCachedDock | null {
  if (stored == null) return null;
  const tabs: AvalonPhoneDockTab[] = [];
  let spaceCount = 0;
  for (const raw of stored.tabs) {
    if (!isAvalonPhoneDockTab(raw) || tabs.includes(raw)) continue;
    if (avalonPhoneSpaceId(raw) !== null) {
      if (spaceCount >= AVALON_PHONE_DOCK_MAX_SPACES) continue;
      spaceCount++;
    }
    tabs.push(raw);
  }
  if (!tabs.includes("chats")) return null;
  const titles: Record<string, string> = {};
  const icons: Record<string, AvalonEngineIcon> = {};
  for (const tab of tabs) {
    const icon = stored.icons[tab];
    if (isEngineIcon(icon)) icons[tab] = icon;
    const title = stored.titles[tab];
    const space = avalonPhoneSpaceId(tab);
    if (typeof title === "string" && title.length > 0) titles[tab] = title;
    else if (space !== null) titles[tab] = space;
  }
  return { tabs, titles, icons };
}

export function buildAvalonPhoneCachedDock(
  snapshot: AvalonPhoneCachedDock,
): AvalonPhoneCachedDockStored {
  const tabs: string[] = [];
  const titles: Record<string, string> = {};
  for (const tab of snapshot.tabs) {
    if (!tabs.includes(tab)) tabs.push(tab);
    const title = snapshot.titles[tab];
    if (typeof title === "string" && title.length > 0) titles[tab] = title;
  }
  return { v: 1, tabs, titles, icons: snapshot.icons };
}

export function avalonPhoneCachedDockKey(
  snapshot: AvalonPhoneCachedDock | null | undefined,
): string {
  if (snapshot == null) return "";
  return JSON.stringify({
    tabs: snapshot.tabs,
    titles: snapshot.tabs.map((tab) => snapshot.titles[tab] ?? ""),
    icons: snapshot.tabs.map((tab) => snapshot.icons[tab] ?? ""),
  });
}

/**
 * Resolves the phone dock to draw right now: the live engine dock once answered, otherwise the
 * cached dynamic dock (never legacy built-ins), or Chats and Files on a fresh install.
 */
export function avalonPhoneColdOpenDock(input: {
  readonly live: AvalonPhoneCachedDock | null;
  readonly cached: AvalonPhoneCachedDock | null;
}): AvalonPhoneCachedDock & { readonly known: boolean } {
  if (input.live !== null) {
    return { ...input.live, known: true };
  }
  if (input.cached !== null && input.cached.tabs.length > 0) {
    return { ...input.cached, known: false };
  }
  return { tabs: ALWAYS_TABS, titles: {}, icons: {}, known: false };
}
