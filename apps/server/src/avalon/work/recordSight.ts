import * as Effect from "effect/Effect";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { docVisible } from "../docs/access.ts";
import { openAmong } from "../spaceEngine/service/chatRefs.ts";

/** Whether this person may open the record or doc now; someone who left opens nothing. */
export const canHearRecord = Effect.fn("AvalonRecordSight.canHear")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  id: string,
) {
  return (
    (yield* openAmong(orgId, personId, [id])).has(id) || (yield* docVisible(orgId, [personId], id))
  );
});
