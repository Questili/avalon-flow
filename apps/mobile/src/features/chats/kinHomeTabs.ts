import { kinHostSignedOut, type KinHost } from "@t3tools/client-runtime/kin/kinHost";
import { kinIsListSection } from "@t3tools/client-runtime/kin/kinShell";
import type { EnvironmentId } from "@t3tools/contracts";

/**
 * The dock tabs to keep mounted: those visited that the host still offers, then the open one, in
 * the order first visited. The same array comes back while nothing changes.
 */
export function kinMountedTabs<Id extends string>(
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
 * What a dock tab draws. Once the host has ended this person's access, every tab says so and
 * none draws the company's tasks, money or files from what the phone held.
 */
export function kinHomeTabBody(input: {
  readonly tab: string;
  readonly accessEnded: boolean;
  readonly list: boolean;
  readonly work: boolean;
}): "accessEnded" | "list" | "place" | "chats" {
  if (input.accessEnded) return "accessEnded";
  if (input.list && input.work) return "list";
  if (input.tab !== "chats" && !kinIsListSection(input.tab) && input.work) return "place";
  return "chats";
}

/** The environments in `next` that `previous` didn't hold: access that ended just now. */
export const kinNewlyEnded = <Id extends string>(
  previous: ReadonlyArray<Id>,
  next: ReadonlyArray<Id>,
): ReadonlyArray<Id> => next.filter((id) => !previous.includes(id));

export type KinHomeEnded = "teammate" | "owner";

/**
 * Whether the company Home shows ended this phone's session, and whose it was: a teammate's
 * access (a new join link) or an owner's sign-in. Another paired company's end leaves it alone.
 */
export function kinHomeEnded(
  host: KinHost,
  revoked: ReadonlyArray<EnvironmentId>,
  teammateEnded: ReadonlyArray<EnvironmentId>,
): KinHomeEnded | null {
  if (!kinHostSignedOut(host, revoked)) return null;
  if (host._tag === "host")
    return teammateEnded.includes(host.environmentId) ? "teammate" : "owner";
  return teammateEnded.length > 0 ? "teammate" : "owner";
}

/** The theme each mounted tab last drew in while showing, and how often it was drawn afresh. */
export type KinTabThemes<Id extends string> = {
  readonly shown: Id;
  readonly drawn: Partial<Record<Id, string>>;
  readonly fresh: Partial<Record<Id, number>>;
};

/**
 * React Native drops what a hidden Activity draws: a tab hidden through a light/dark switch comes
 * back in the old colours. A tab shown again after the theme changed is drawn afresh (it loses its
 * scroll); the showing tab follows the theme in place.
 */
export function kinTabThemes<Id extends string>(
  previous: KinTabThemes<Id> | null,
  shown: Id,
  theme: string,
): KinTabThemes<Id> {
  if (previous === null) return { shown, drawn: { [shown]: theme }, fresh: {} } as KinTabThemes<Id>;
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
