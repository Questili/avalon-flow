import { STORED_ID } from "@t3tools/contracts";
import type { AvalonOrgId, AvalonPersonId, AvalonWakeupId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The message id prefix of a relay a wake-up made (`AvalonHandoff.relay`). */
export const relayPrefix = (wakeupId: string) => `${STORED_ID.relay}${wakeupId}:`;
/** The message id prefix of a pulse nudge (`pulse/nudge.ts`). */
export const NUDGE_PREFIX = "pulse-nudge:";

export interface RelayAttempt {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: AvalonWakeupId;
  readonly personId: AvalonPersonId;
  readonly name: string;
  readonly sourceEventId: string;
  readonly sent: boolean;
}

const CARD = /\b(?:card|tap confirm)\b/i;

/**
 * A wake-up's reply pointed at a card ("the card below", "tap Confirm") and the wake-up posted
 * none, as when its turn failed after replying and before the card.
 */
export const missingCard = Effect.fn("AvalonReplyPromises.missingCard")(function* (wake: {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const said = yield* sql<{ body: string; card: number }>`SELECT body,
      widget_id IS NOT NULL AS card FROM avalon_messages
    WHERE org_id = ${wake.orgId} AND posting_wakeup_id = ${wake.wakeupId}
    ORDER BY seq`;
  return (
    said.some((one) => one.card === 0 && CARD.test(one.body)) && !said.some((one) => one.card === 1)
  );
});
