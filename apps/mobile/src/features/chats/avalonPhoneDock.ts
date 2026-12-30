import { avalonMoved } from "@t3tools/client-runtime/avalon/engine/adjustEdit";
import {
  avalonPlaceOf,
  avalonSpacePlaces,
  type AvalonSpacePlace,
} from "@t3tools/client-runtime/avalon/engine/places";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineIcon } from "@t3tools/contracts/avalonEngineIcon";
import * as Schema from "effect/Schema";

import { isEngineIcon } from "./engine/engineIcon";

/** A Space tab on the phone dock, keyed by the place's id: a Space by itself, or what holds it. */
export type AvalonPhoneSpaceTab = `engine:${string}`;

/**
 * Every tab the phone dock can hold, each of which a person may take off: Chats, Files, Spaces of
 * their choice, and `spaces`, the list of them all.
 */
export type AvalonPhoneDockTab = "chats" | "files" | AvalonPhonePin;
export type AvalonPhonePin = "spaces" | AvalonPhoneSpaceTab;

/** The icon of each Space on the dock, by tab. One that has none is left out. */
export type AvalonPhoneDockIcons = Readonly<Record<string, AvalonEngineIcon>>;

/** Maximum pins on the phone dock so native bars stay within 5 tabs. */
export const AVALON_PHONE_DOCK_MAX_PINS = 3;

/** First on the default bar, and all of it when nothing a person chose is left. */
const DEFAULT_TABS: readonly AvalonPhoneDockTab[] = ["chats", "files"];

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
  return tab === "chats" || tab === "files" || isAvalonPhonePin(tab);
}

export function isAvalonPhonePin(tab: string): tab is AvalonPhonePin {
  return tab === "spaces" || avalonPhoneSpaceId(tab) !== null;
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

const isFull = (tabs: readonly string[]) =>
  tabs.filter(isAvalonPhonePin).length >= AVALON_PHONE_DOCK_MAX_PINS;

/**
 * Builds the phone dock in the person's own order. Without one it is Chats, Files, then the first
 * three of `start`; the list of all Spaces is on it only once pinned. A Space the host no longer
 * lists leaves at once, and one that went inside another shows as the one that holds it until it
 * comes out. A bar left with nothing is Chats and Files again, so there is always a tab.
 */
export function avalonPhoneDockLayout<Card extends AvalonPhoneSpaceCard>(input: {
  readonly spaces: readonly Card[];
  /** Null follows the default order. */
  readonly chosen: readonly string[] | null;
  /** The default order of Spaces, from `avalonBarOrder`. */
  readonly start: readonly string[];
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
  const wanted = input.chosen ?? [...DEFAULT_TABS, ...input.start.map(avalonPhoneSpaceTab)];
  for (const raw of wanted) {
    if (!isAvalonPhoneDockTab(raw)) continue;
    const tab = avalonPhoneTabNow(raw, available);
    if (tabs.includes(tab) || (isAvalonPhonePin(tab) && isFull(tabs))) continue;
    const space = avalonPhoneSpaceId(tab);
    if (space !== null) {
      const place = avalonPlaceOf(available, space);
      if (place === undefined) continue;
      pinnedSpaces.push(space);
      titles[tab] = place.name;
      if (place.icon !== undefined) icons[tab] = place.icon;
    }
    tabs.push(tab);
  }
  if (tabs.length === 0) tabs.push(...DEFAULT_TABS);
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
  | { readonly kind: "toggle"; readonly tab: AvalonPhoneDockTab }
  | { readonly kind: "replace"; readonly replace: AvalonPhonePin; readonly add: AvalonPhonePin }
  | { readonly kind: "move"; readonly from: number; readonly to: number }
  | { readonly kind: "reset" };

export type AvalonPhoneDockMutation =
  | { readonly kind: "save"; readonly chosen: readonly AvalonPhoneDockTab[] | null }
  | { readonly kind: "full" }
  | { readonly kind: "noop" };

const isTabLive = (tab: AvalonPhoneDockTab, spaces: readonly { readonly space: string }[]) =>
  avalonPhoneSpaceId(tab) === null ||
  spaces.some((card) => avalonPhoneSpaceTab(card.space) === tab);

/** The person's next bar, from the tabs on it now. The last tab stays. */
export function avalonPhoneDockMutate(input: {
  readonly spaces: readonly { readonly space: string }[];
  readonly tabs: readonly AvalonPhoneDockTab[];
  readonly action: AvalonPhoneDockAction;
}): AvalonPhoneDockMutation {
  const { action, tabs } = input;
  const live = (tab: AvalonPhoneDockTab) => isTabLive(tab, input.spaces);
  switch (action.kind) {
    case "reset":
      return { kind: "save", chosen: null };
    case "toggle": {
      const { tab } = action;
      if (tabs.includes(tab))
        return tabs.length === 1
          ? { kind: "noop" }
          : { kind: "save", chosen: tabs.filter((one) => one !== tab) };
      if (!live(tab)) return { kind: "noop" };
      return isAvalonPhonePin(tab) && isFull(tabs)
        ? { kind: "full" }
        : { kind: "save", chosen: [...tabs, tab] };
    }
    case "replace": {
      const { replace, add } = action;
      if (!live(add) || tabs.includes(add) || !tabs.includes(replace)) return { kind: "noop" };
      return { kind: "save", chosen: tabs.map((one) => (one === replace ? add : one)) };
    }
    case "move": {
      const moved = avalonMoved(tabs, action.from, action.to);
      return moved === tabs ? { kind: "noop" } : { kind: "save", chosen: moved };
    }
  }
}

/** Keeps a pending full-bar replacement prompt open only while the choice is still valid. */
export function avalonPhoneDockActiveReplace(input: {
  readonly target: AvalonPhonePin | null;
  readonly tabs: readonly AvalonPhoneDockTab[];
  readonly spaces: readonly { readonly space: string }[];
}): AvalonPhonePin | null {
  const { target, tabs, spaces } = input;
  if (target === null || tabs.includes(target) || !isFull(tabs)) return null;
  return isTabLive(target, spaces) ? target : null;
}

/** Version 1 held only the chosen Spaces, which stood after Chats and Files. */
export const AvalonPhoneDockPrefSchema = Schema.Union([
  Schema.Struct({ v: Schema.Literal(1), chosen: Schema.NullOr(Schema.Array(Schema.String)) }),
  Schema.Struct({ v: Schema.Literal(2), tabs: Schema.NullOr(Schema.Array(Schema.String)) }),
]);
export type AvalonPhoneDockPref = typeof AvalonPhoneDockPrefSchema.Type;

export function avalonPhoneDockChosen(pref: AvalonPhoneDockPref): readonly string[] | null {
  if (pref.v === 2) return pref.tabs;
  return pref.chosen === null ? null : [...DEFAULT_TABS, ...pref.chosen.map(avalonPhoneSpaceTab)];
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
  for (const raw of stored.tabs) {
    if (!isAvalonPhoneDockTab(raw) || tabs.includes(raw)) continue;
    if (isAvalonPhonePin(raw) && isFull(tabs)) continue;
    tabs.push(raw);
  }
  if (tabs.length === 0) return null;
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
  return { tabs: DEFAULT_TABS, titles: {}, icons: {}, known: false };
}
