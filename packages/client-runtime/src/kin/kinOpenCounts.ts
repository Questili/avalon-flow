import {
  type KinOpenRead,
  type KinOrgId,
  type KinPulseFact,
  type KinWaitingItem,
} from "@t3tools/contracts";

import type { KinInboxState } from "./kinInboxModel.ts";
import type { KinInboxScreenState } from "./kinScreenState.ts";

/** What a deal or prospect stopping moving reads as: Tasks lists these for whoever has it. */
export const KIN_DEAL_SENSES: ReadonlySet<KinPulseFact["sense"]> = new Set<KinPulseFact["sense"]>([
  "deal_no_next_step",
  "deal_quiet",
  "deal_date_passed",
]);

const kinOpenWaitingItems = (read: KinOpenRead): ReadonlyArray<KinWaitingItem> =>
  read.rows.flatMap((row) => (row.item._tag === "waiting" ? [row.item.waiting] : []));

const inboxCache = new WeakMap<KinInboxState, WeakMap<KinOpenRead, KinInboxState>>();

/**
 * The inbox with this org's waiting rows taken from the list, so Waiting on you, its banner and
 * the chats it marks Needs you show the list's. Unchanged while there is no list (an older host),
 * or when the host's row cap cut some of the viewer's cards: the inbox holds every one.
 */
export function kinInboxWithOpen(
  inbox: KinInboxState,
  orgId: KinOrgId | null,
  read: KinOpenRead | null | undefined,
): KinInboxState {
  if (read == null || orgId === null) return inbox;
  const held = inboxCache.get(inbox)?.get(read);
  if (held !== undefined) return held;
  const items = kinOpenWaitingItems(read);
  if (items.filter((item) => item.waitsFor === undefined).length < read.counts.waiting)
    return inbox;
  const next: KinInboxState = {
    ...inbox,
    waiting: [...inbox.waiting.filter((item) => item.orgId !== orgId), ...items],
  };
  const byRead = inboxCache.get(inbox) ?? new WeakMap<KinOpenRead, KinInboxState>();
  byRead.set(read, next);
  inboxCache.set(inbox, byRead);
  return next;
}

/** `kinInboxWithOpen` on a screen's inbox, once it is ready. */
export function kinInboxScreenWithOpen(
  state: KinInboxScreenState,
  orgId: KinOrgId | null,
  read: KinOpenRead | null | undefined,
): KinInboxScreenState {
  if (state._tag !== "ready") return state;
  const value = kinInboxWithOpen(state.inbox.value, orgId, read);
  return value === state.inbox.value ? state : { ...state, inbox: { ...state.inbox, value } };
}
