import { kinIsListSection } from "@t3tools/client-runtime/kin/kinShell";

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
