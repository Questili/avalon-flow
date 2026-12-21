import { KIN_WORK_ALSO_ON_MAX, type KinWorkPrincipal } from "@t3tools/contracts";

import { kinTaskWithout } from "./kinTaskRecord.ts";
import { kinWorkPrincipalKey, type KinWorkDraft } from "./kinWork.ts";

type Assigned = Pick<KinWorkDraft, "owner" | "alsoOn">;

/**
 * Who a new task is for, by key: its holder first (a null owner is the reader, `selfKey`), then
 * whoever else is on it, and whether that list has room for one more.
 */
export function kinWorkDraftAssigned(draft: Assigned, selfKey: string | null) {
  const ownerKey = draft.owner === null ? selfKey : kinWorkPrincipalKey(draft.owner);
  const alsoOn = draft.alsoOn ?? [];
  return {
    ownerKey,
    alsoOn,
    keys: [
      ...(ownerKey === null ? [] : [ownerKey]),
      ...alsoOn.map(kinWorkPrincipalKey).filter((key) => key !== ownerKey),
    ],
    full: alsoOn.length >= KIN_WORK_ALSO_ON_MAX,
  };
}

/** The holder taken off: the first one also on it holds it instead. Alone, the holder stays. */
export function kinWorkDraftDropHolder<D extends Assigned>(draft: D, selfKey: string | null): D {
  const [next, ...rest] = draft.alsoOn ?? [];
  if (next === undefined) return draft;
  return { ...draft, owner: kinWorkPrincipalKey(next) === selfKey ? null : next, alsoOn: rest };
}

/**
 * One tap on a person in a new task's form: the holder passes it on, someone on it comes off, and
 * anyone else goes on while there is room.
 */
export function kinWorkToggleAssignee<D extends Assigned>(
  draft: D,
  to: { readonly key: string; readonly principal: KinWorkPrincipal },
  selfKey: string | null,
): D {
  const { ownerKey, alsoOn, full } = kinWorkDraftAssigned(draft, selfKey);
  if (to.key === ownerKey) return kinWorkDraftDropHolder(draft, selfKey);
  if (alsoOn.some((who) => kinWorkPrincipalKey(who) === to.key))
    return { ...draft, alsoOn: kinTaskWithout({ alsoOn }, to.principal) };
  return full ? draft : { ...draft, alsoOn: [...alsoOn, to.principal] };
}
