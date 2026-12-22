import type { KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { docVisible } from "../docs/access.ts";
import { ownerLevel } from "../people/KinAccess.ts";
import { openAmong } from "../spaceEngine/service/chatRefs.ts";
import { teamVisible } from "./teamView.ts";

/** For the old lists' own pages: the owner level sees every entry, anyone else by `personSees`. */
export const personSeesRecord = Effect.fn("KinRecordSight.personSees")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  recordId: string,
) {
  if (yield* ownerLevel(orgId, personId)) return true;
  return (yield* teamVisible(orgId, personId, [recordId])).has(recordId);
});

/** Whether this person may open the record or doc now; someone who left opens nothing. */
export const canHearRecord = Effect.fn("KinRecordSight.canHear")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  id: string,
) {
  return (
    (yield* openAmong(orgId, personId, [id])).has(id) || (yield* docVisible(orgId, [personId], id))
  );
});
