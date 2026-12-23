import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { KinOrgId, KinPersonId } from "@t3tools/contracts";
import { ownerLevel } from "../../../people/KinAccess.ts";
import { teamVisible } from "./teamView.ts";

// Apart from recordComments.ts, whose mail imports load the chat stack that reads these.

/** Whether this person sees the entry: the owner level every one, anyone else by `personSees`. */
export const personSeesRecord = Effect.fn("KinRecordSight.personSees")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  recordId: string,
) {
  if (yield* ownerLevel(orgId, personId)) return true;
  return (yield* teamVisible(orgId, personId, [recordId])).has(recordId);
});

export const canHearRecord = Effect.fn("KinRecordSight.canHear")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const here = yield* sql`SELECT 1 FROM kin_people WHERE org_id = ${orgId}
    AND person_id = ${personId} AND removed_at IS NULL`;
  return here.length > 0 && (yield* personSeesRecord(orgId, personId, recordId));
});
