import { AVALON_WORK_ALSO_ON_MAX, type AvalonWorkPrincipal } from "@t3tools/contracts";

import { avalonTaskWithout } from "./avalonTaskRecord.ts";
import { avalonWorkPrincipalKey, type AvalonWorkDraft } from "./avalonWork.ts";

type Assigned = Pick<AvalonWorkDraft, "owner" | "alsoOn">;

/**
 * Who a new task is for, by key: its holder first (a null owner is the reader, `selfKey`), then
 * whoever else is on it, and whether that list has room for one more.
 */
export function avalonWorkDraftAssigned(draft: Assigned, selfKey: string | null) {
  const ownerKey = draft.owner === null ? selfKey : avalonWorkPrincipalKey(draft.owner);
  const alsoOn = draft.alsoOn ?? [];
  return {
    ownerKey,
    alsoOn,
    keys: [
      ...(ownerKey === null ? [] : [ownerKey]),
      ...alsoOn.map(avalonWorkPrincipalKey).filter((key) => key !== ownerKey),
    ],
    full: alsoOn.length >= AVALON_WORK_ALSO_ON_MAX,
  };
}

/** The holder taken off: the first one also on it holds it instead. Alone, the holder stays. */
export function avalonWorkDraftDropHolder<D extends Assigned>(draft: D, selfKey: string | null): D {
  const [next, ...rest] = draft.alsoOn ?? [];
  if (next === undefined) return draft;
  return { ...draft, owner: avalonWorkPrincipalKey(next) === selfKey ? null : next, alsoOn: rest };
}

/**
 * One tap on a person in a new task's form: the holder passes it on, someone on it comes off, and
 * anyone else goes on while there is room.
 */
export function avalonWorkToggleAssignee<D extends Assigned>(
  draft: D,
  to: { readonly key: string; readonly principal: AvalonWorkPrincipal },
  selfKey: string | null,
): D {
  const { ownerKey, alsoOn, full } = avalonWorkDraftAssigned(draft, selfKey);
  if (to.key === ownerKey) return avalonWorkDraftDropHolder(draft, selfKey);
  if (alsoOn.some((who) => avalonWorkPrincipalKey(who) === to.key))
    return { ...draft, alsoOn: avalonTaskWithout({ alsoOn }, to.principal) };
  return full ? draft : { ...draft, alsoOn: [...alsoOn, to.principal] };
}
