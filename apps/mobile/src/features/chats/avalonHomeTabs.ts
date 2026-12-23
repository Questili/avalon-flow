import { avalonHostSignedOut, type AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonPrimarySpace } from "@t3tools/client-runtime/avalon/avalonNavigation";
import type { AvalonDockTab } from "@t3tools/client-runtime/avalon/avalonJoin";
import { type EnvironmentId, AvalonSpaceId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { avalonPhoneSpaceId } from "./avalonPhoneDock";

const isSpace = Schema.is(AvalonSpaceId);

export type AvalonPhoneTabBody =
  | { readonly _tag: "accessEnded" }
  | { readonly _tag: "chats" }
  | { readonly _tag: "files" }
  | { readonly _tag: "waiting" }
  | { readonly _tag: "engine"; readonly space: string };

/**
 * What a phone dock tab draws: Chats, Files, Waiting, or one of the company's own Spaces.
 * Once access ends, every tab says so and nothing held on the phone is drawn.
 */
export function avalonPhoneTabBody(input: {
  readonly tab: string;
  readonly accessEnded: boolean;
  readonly company: boolean;
}): AvalonPhoneTabBody {
  if (input.accessEnded) return { _tag: "accessEnded" };
  if (!input.company) return { _tag: "chats" };
  if (input.tab === "files") return { _tag: "files" };
  if (input.tab === "waiting") return { _tag: "waiting" };
  const space = avalonPhoneSpaceId(input.tab);
  if (space !== null) return { _tag: "engine", space };
  return { _tag: "chats" };
}

/**
 * The dock tabs to keep mounted: those visited that the host still offers, then the open one, in
 * the order first visited. The same array comes back while nothing changes.
 */
export function avalonMountedTabs<Id extends string>(
  previous: ReadonlyArray<Id>,
  active: Id,
  offered: ReadonlyArray<Id>,
): ReadonlyArray<Id> {
  const kept = previous.filter((id) => id === active || offered.includes(id));
  const next = kept.includes(active) ? kept : [...kept, active];
  return next.length === previous.length && next.every((id, at) => id === previous[at])
    ? previous
    : next;
}

type AvalonHomeTabBody =
  | { readonly _tag: "accessEnded" }
  | { readonly _tag: "chats" }
  | { readonly _tag: "space"; readonly space: string }
  | {
      readonly _tag: "place";
      readonly place: "tasks" | "money" | "clients" | "files";
      readonly searchDeals: boolean;
    };

/**
 * What a dock tab draws. Once the host has ended this person's access, every tab says so and
 * none draws the company's tasks, money or files from what the phone held.
 */
export function avalonHomeTabBody(input: {
  readonly tab: string;
  readonly space?: boolean;
  readonly accessEnded: boolean;
  readonly work: boolean;
}): AvalonHomeTabBody {
  const { tab } = input;
  if (input.accessEnded) return { _tag: "accessEnded" } as const;
  if (!input.work) return { _tag: "chats" } as const;
  const primary = avalonPrimarySpace(tab);
  if (primary && input.space) return { _tag: "space", space: primary } as const;
  if (primary || tab === "files")
    return { _tag: "place", place: primary ?? "files", searchDeals: false } as const;
  if (tab === "deals")
    return input.space
      ? ({ _tag: "space", space: "prospects" } as const)
      : ({ _tag: "place", place: "clients", searchDeals: true } as const);
  if (tab.startsWith("space:")) {
    const space = tab.slice("space:".length);
    if (isSpace(space)) return { _tag: "space", space } as const;
  }
  return { _tag: "chats" } as const;
}

type ListedSpace = { readonly id: string; readonly archived?: boolean };

/**
 * Whether a home opens as its Space. The host lists every Space this person may open (an older
 * one left a starter Prospects out until it held something); a host that lists Tasks draws every
 * home as a Space, so that Prospects opens too. A host that lists no Spaces keeps its places.
 */
export function avalonHomeOpensSpace(
  space: "tasks" | "money" | "clients" | "projects" | "prospects",
  spaces: ReadonlyArray<ListedSpace>,
) {
  const listed = spaces.find((one) => one.id === space);
  if (listed) return listed.archived !== true;
  return space === "prospects" && spaces.some((one) => one.id === "tasks");
}

/**
 * Whether a dock tab opens its Space. A primary place does while the host hasn't said which
 * Spaces it has, so a host with Spaces never draws the old screen first; once it has said, one it
 * left out is closed to this person and its place says why.
 */
export function avalonTabOpensSpace(
  tab: string,
  layout: boolean,
  spaces: ReadonlyArray<ListedSpace> | null,
) {
  if (layout) return true;
  if (avalonPrimarySpace(tab)) return spaces === null;
  return tab === "deals" && spaces !== null && avalonHomeOpensSpace("prospects", spaces);
}

/** The environments in `next` that `previous` didn't hold: access that ended just now. */
export const avalonNewlyEnded = <Id extends string>(
  previous: ReadonlyArray<Id>,
  next: ReadonlyArray<Id>,
): ReadonlyArray<Id> => next.filter((id) => !previous.includes(id));

export type AvalonHomeEnded = "teammate" | "owner";

/**
 * Whether the company Home shows ended this phone's session, and whose it was: a teammate's
 * access (a new join link) or an owner's sign-in. Another paired company's end leaves it alone.
 */
export function avalonHomeEnded(
  host: AvalonHost,
  revoked: ReadonlyArray<EnvironmentId>,
  teammateEnded: ReadonlyArray<EnvironmentId>,
): AvalonHomeEnded | null {
  if (!avalonHostSignedOut(host, revoked)) return null;
  if (host._tag === "host")
    return teammateEnded.includes(host.environmentId) ? "teammate" : "owner";
  return teammateEnded.length > 0 ? "teammate" : "owner";
}

/** The theme each mounted tab last drew in while showing, and how often it was drawn afresh. */
export type AvalonTabThemes<Id extends string> = {
  readonly shown: Id;
  readonly drawn: Partial<Record<Id, string>>;
  readonly fresh: Partial<Record<Id, number>>;
};

/**
 * React Native drops what a hidden Activity draws: a tab hidden through a light/dark switch comes
 * back in the old colours. A tab shown again after the theme changed is drawn afresh (it loses its
 * scroll); the showing tab follows the theme in place.
 */
export function avalonTabThemes<Id extends string>(
  previous: AvalonTabThemes<Id> | null,
  shown: Id,
  theme: string,
): AvalonTabThemes<Id> {
  if (previous === null)
    return { shown, drawn: { [shown]: theme }, fresh: {} } as AvalonTabThemes<Id>;
  const was = previous.drawn[shown];
  if (previous.shown === shown && was === theme) return previous;
  const stale = previous.shown !== shown && was !== undefined && was !== theme;
  return {
    shown,
    drawn: { ...previous.drawn, [shown]: theme },
    fresh: stale
      ? { ...previous.fresh, [shown]: (previous.fresh[shown] ?? 0) + 1 }
      : previous.fresh,
  };
}

/** Keep an open form through a layout change, but never through loss of access. */
export function avalonBarDuringDraft(
  tabs: readonly AvalonDockTab[],
  active: AvalonDockTab,
  editing: boolean,
  available: Readonly<Record<string, string>> | undefined,
): readonly AvalonDockTab[] {
  if (!editing || tabs.includes(active) || !available?.[active] || !tabs.includes("files"))
    return tabs;
  return ["chats", ...tabs.slice(1, -1).slice(0, 2), active, "files"];
}
