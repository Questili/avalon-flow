import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineIcon } from "@t3tools/contracts/avalonEngineIcon";
import { msg, type M } from "gt-i18n";

import { formatConjunctionList } from "../../listFormat.ts";

type Card = Pick<AvalonEngineCard, "space" | "name" | "icon" | "paused" | "inside">;

/** One row, tab or button in an app's navigation: a Space by itself, or one with the parts it holds. */
export interface AvalonSpacePlace<C extends Card = AvalonEngineCard> {
  /** The holder's id, even for someone who can open only a part of it. */
  readonly space: string;
  readonly name: string;
  /** The holder's own. Absent shows the squares. */
  readonly icon?: AvalonEngineIcon | undefined;
  /** Nothing in it can change: every Space here is paused. */
  readonly paused: boolean;
  /** What this person can open here, in order: the holder first when it is one of them. */
  readonly spaces: ReadonlyArray<C>;
  /** The Space it opens on. */
  readonly opens: string;
}

/** The Spaces a person may open, as the places they are found in. Cards keep the host's order. */
export function avalonSpacePlaces<C extends Card>(
  cards: ReadonlyArray<C>,
): ReadonlyArray<AvalonSpacePlace<C>> {
  const places = new Map<
    string,
    Pick<AvalonSpacePlace, "name" | "icon"> & { readonly spaces: C[] }
  >();
  for (const card of cards) {
    const { space, name, icon } = card.inside ?? card;
    const place = places.get(space);
    if (place === undefined) places.set(space, { name, icon, spaces: [card] });
    else place.spaces.push(card);
  }
  return [...places].map(([space, { name, icon, spaces }]) => ({
    space,
    name,
    ...(icon === undefined ? {} : { icon }),
    paused: spaces.every((card) => card.paused),
    spaces,
    opens: spaces[0]!.space,
  }));
}

/** The place a Space is in, by its own id or the holder's. */
export const avalonPlaceOf = <C extends Card>(
  places: ReadonlyArray<AvalonSpacePlace<C>>,
  space: string,
): AvalonSpacePlace<C> | undefined =>
  places.find((place) => place.space === space || place.spaces.some((one) => one.space === space));

/** What `counts` has for the whole place. */
const avalonPlaceCount = (
  place: Pick<AvalonSpacePlace<Card>, "spaces">,
  counts: Readonly<Record<string, number>>,
) => place.spaces.reduce((sum, card) => sum + (counts[card.space] ?? 0), 0);

/**
 * Which places a bottom bar takes first until its person chooses: the most waiting on them now, then
 * the most of their own open work, then the one that holds more Spaces, then the list's own order. Paused ones come last. Places in `held` keep
 * the order they had, so finishing something never moves a tab under a thumb.
 */
export function avalonBarOrder<C extends Card>(
  places: ReadonlyArray<AvalonSpacePlace<C>>,
  counts: Readonly<Record<string, number>>,
  yours: Readonly<Record<string, number>>,
  held: ReadonlyArray<string> = [],
): ReadonlyArray<string> {
  const kept = held.filter((space) => places.some((place) => place.space === space));
  const fresh = places
    .filter((place) => !kept.includes(place.space))
    .sort(
      (a, b) =>
        Number(a.paused) - Number(b.paused) ||
        avalonPlaceCount(b, counts) - avalonPlaceCount(a, counts) ||
        avalonPlaceCount(b, yours) - avalonPlaceCount(a, yours) ||
        b.spaces.length - a.spaces.length,
    );
  return fresh.length === 0 && kept.length === held.length
    ? held
    : [...kept, ...fresh.map((place) => place.space)];
}

/** The Spaces to be found inside it, as people read them. Null for a Space by itself. */
export function avalonPlaceParts(
  place: Pick<AvalonSpacePlace<Card>, "spaces">,
  locale: string,
  m: M,
): string | null {
  const parts = place.spaces.flatMap((card) => (card.inside === undefined ? [] : [card.name]));
  return parts.length === 0 ? null : formatConjunctionList(parts, locale, m);
}

export interface AvalonPlaceTab {
  readonly id: string;
  readonly space: string;
  /** Absent for the Space's first page. */
  readonly screen?: string;
  /** Null for a holder's own first page: the app calls it Overview. */
  readonly label: string | null;
  readonly current: boolean;
}

/**
 * The tabs over a page: a holder's own pages, then its parts, one each. A Space by itself has its
 * own pages, and none when there is only one.
 */
export function avalonPlaceTabs(
  place: AvalonSpacePlace,
  at: { readonly space: string; readonly screen?: string | undefined },
): ReadonlyArray<AvalonPlaceTab> {
  const held = place.spaces.some((card) => card.inside !== undefined);
  const tabs = place.spaces.flatMap((card): ReadonlyArray<AvalonPlaceTab> => {
    if (card.inside !== undefined)
      return [
        {
          id: card.space,
          space: card.space,
          label: card.name,
          current: card.space === at.space,
        },
      ];
    const [first] = card.screens;
    return card.screens.map(({ id, label }) => ({
      id: `${card.space}.${id}`,
      space: card.space,
      ...(id === first?.id ? {} : { screen: id }),
      label:
        held && id === first?.id && label === card.name && card.kinds.length === 0 ? null : label,
      current: card.space === at.space && id === (at.screen ?? first?.id),
    }));
  });
  return held || tabs.length > 1 ? tabs : [];
}

/** Whether a Space can go inside another, and which: one level only, and never into a paused one. */
export function avalonPlacesFor(
  places: ReadonlyArray<AvalonSpacePlace>,
  space: string,
): ReadonlyArray<{ readonly space: string; readonly name: string }> {
  const from = avalonPlaceOf(places, space);
  const holds = from?.space === space && from.spaces.length > 1;
  if (from === undefined || holds) return [];
  return places.flatMap((place) =>
    place === from || place.spaces[0]?.space !== place.space || place.spaces[0].paused
      ? []
      : [{ space: place.space, name: place.name }],
  );
}

/** What happens to the Spaces it keeps when a holder is paused or put away. Null when it keeps none. */
export function avalonPartsStay(
  cards: ReadonlyArray<AvalonEngineCard>,
  space: string,
  locale: string,
  m: M,
): string | null {
  const parts = cards.flatMap((card) => (card.inside?.space === space ? [card.name] : []));
  if (parts.length === 0) return null;
  const names = formatConjunctionList(parts, locale, m);
  return parts.length === 1
    ? m(msg`${{ names }} stays on and gets a row of its own.`)
    : m(msg`${{ names }} stay on and get rows of their own.`);
}
