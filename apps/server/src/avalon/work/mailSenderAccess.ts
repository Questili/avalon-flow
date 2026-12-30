import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerLevel } from "../people/AvalonAccess.ts";

export const onlyOwnerLevel = Effect.fn("AvalonMailSenderAccess.onlyOwnerLevel")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  message: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [active] = yield* sql`SELECT 1 FROM avalon_people WHERE org_id = ${orgId}
    AND person_id = ${personId} AND removed_at IS NULL`;
  if (active !== undefined && (yield* ownerLevel(orgId, personId))) return;
  return yield* new AvalonChatError({
    reason: "not_allowed",
    message,
  });
});
