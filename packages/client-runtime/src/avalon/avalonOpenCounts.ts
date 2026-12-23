import {
  type AvalonOpenRead,
  type AvalonOrgId,
  type AvalonPulseFact,
  type AvalonWaitingItem,
} from "@t3tools/contracts";

import type { AvalonInboxState } from "./avalonInboxModel.ts";
import type { AvalonInboxScreenState } from "./avalonScreenState.ts";

/** What a deal or prospect stopping moving reads as: Tasks lists these for whoever has it. */
export const AVALON_DEAL_SENSES: ReadonlySet<AvalonPulseFact["sense"]> = new Set<
  AvalonPulseFact["sense"]
>(["deal_no_next_step", "deal_quiet", "deal_date_passed"]);

const avalonOpenWaitingItems = (read: AvalonOpenRead): ReadonlyArray<AvalonWaitingItem> =>
  read.rows.flatMap((row) => (row.item._tag === "waiting" ? [row.item.waiting] : []));

const inboxCache = new WeakMap<AvalonInboxState, WeakMap<AvalonOpenRead, AvalonInboxState>>();

/**
 * The inbox with this org's waiting rows taken from the list, so Waiting on you, its banner and
 * the chats it marks Needs you show the list's. Unchanged while there is no list (an older host),
 * or when the host's row cap cut some of the viewer's cards: the inbox holds every one.
 */
export function avalonInboxWithOpen(
  inbox: AvalonInboxState,
  orgId: AvalonOrgId | null,
  read: AvalonOpenRead | null | undefined,
): AvalonInboxState {
  if (read == null || orgId === null) return inbox;
  const held = inboxCache.get(inbox)?.get(read);
  if (held !== undefined) return held;
  const items = avalonOpenWaitingItems(read);
  if (items.filter((item) => item.waitsFor === undefined).length < read.counts.waiting)
    return inbox;
  const next: AvalonInboxState = {
    ...inbox,
    waiting: [...inbox.waiting.filter((item) => item.orgId !== orgId), ...items],
  };
  const byRead = inboxCache.get(inbox) ?? new WeakMap<AvalonOpenRead, AvalonInboxState>();
  byRead.set(read, next);
  inboxCache.set(inbox, byRead);
  return next;
}

/** `avalonInboxWithOpen` on a screen's inbox, once it is ready. */
export function avalonInboxScreenWithOpen(
  state: AvalonInboxScreenState,
  orgId: AvalonOrgId | null,
  read: AvalonOpenRead | null | undefined,
): AvalonInboxScreenState {
  if (state._tag !== "ready") return state;
  const value = avalonInboxWithOpen(state.inbox.value, orgId, read);
  return value === state.inbox.value ? state : { ...state, inbox: { ...state.inbox, value } };
}
