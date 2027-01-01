import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import { avalonHostSignedOut, type AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { avalonPhoneSpaceId } from "./avalonPhoneDock";
import type { AvalonBarAction } from "./components/AvalonAppBar";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonPhoneTabBody =
  | { readonly _tag: "accessEnded" }
  | { readonly _tag: "finding" }
  | { readonly _tag: "chats" }
  | { readonly _tag: "files" }
  | { readonly _tag: "spaces" }
  | { readonly _tag: "engine"; readonly space: string };

/**
 * What a phone dock tab draws: Chats, Files, one of the company's own Spaces, or the list of them.
 * Once access ends, every tab says so and nothing held on the phone is drawn.
 */
export function avalonPhoneTabBody(input: {
  readonly tab: string;
  readonly accessEnded: boolean;
  readonly company: boolean;
  /** The company may still be found, so its own tabs wait rather than show Chats. */
  readonly finding?: boolean;
}): AvalonPhoneTabBody {
  if (input.accessEnded) return { _tag: "accessEnded" };
  if (!input.company) {
    return { _tag: input.finding === true && input.tab !== "chats" ? "finding" : "chats" };
  }
  if (input.tab === "files") return { _tag: "files" };
  if (input.tab === "spaces") return { _tag: "spaces" };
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

/**
 * The saved environments whose host refused this phone's session. Signing out here is answered with
 * that same refusal while the phone still lets the computer go, and nobody else ended that one.
 */
export const avalonEndedByHost = <Id extends string>(
  saved: ReadonlyArray<Id>,
  leaving: ReadonlyArray<Id>,
  refused: (id: Id) => boolean,
): ReadonlyArray<Id> => saved.filter((id) => !leaving.includes(id) && refused(id));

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

/** Keys the offline badge cache per company when resolved, or per host while unresolved. */
export function avalonDockBadgeCacheKey(
  target: AvalonWorkTarget | null,
  host: AvalonHost,
): string | null {
  if (target !== null) return `${target.environmentId}:${target.orgId}`;
  return host._tag === "host" ? `${host.environmentId}:unresolved` : null;
}

/** The Bell on every tab's bar, with overlaid wait count or spoken "new updates" dot. */
export function avalonBellBarAction(input: {
  readonly workTarget: AvalonWorkTarget;
  readonly needs: number;
  /** Part of what needs them couldn't be read: a dot, never too low a number. */
  readonly needsFailed?: boolean;
  readonly news: boolean;
  readonly bellLabel: string;
  readonly needYouLabel: (count: string) => string;
  readonly newUpdatesLabel: string;
  readonly onOpen: (target: AvalonWorkTarget) => void;
}): AvalonBarAction {
  const needing = input.needsFailed === true ? null : avalonAttentionBadge(input.needs);
  const news = input.news || (needing === null && input.needs > 0);
  return {
    accessibilityLabel:
      needing !== null
        ? `${input.bellLabel}, ${input.needYouLabel(needing)}`
        : news
          ? `${input.bellLabel}, ${input.newUpdatesLabel}`
          : input.bellLabel,
    icon: "bell",
    primary: true,
    onPress: () => input.onOpen(input.workTarget),
    ...(needing !== null ? { count: needing } : news ? { count: "" } : {}),
  };
}
