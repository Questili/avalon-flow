import type { AvalonOrgId, AvalonPersonId, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import { AVALON_DOC_CARD } from "@t3tools/contracts/avalonDocs";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AVALON_VISUAL_CARD_TYPE } from "@t3tools/shared/avalonVisual";
import { STORED_UPDATE_PREFIX } from "./turnVoice.ts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The message id prefix of a relay a wake-up made (`AvalonHandoff.relay`). */
export const relayPrefix = (wakeupId: string) => `${STORED_ID.relay}${wakeupId}:`;
/** The message id prefix of a pulse nudge (`pulse/nudge.ts`). */
export const NUDGE_PREFIX = "pulse-nudge:";

/** Cards that show a chart, visual or file but say nothing: the turn still owes a line. */
export const SHOWS_ONLY = ["chart", AVALON_VISUAL_CARD_TYPE, AVALON_DOC_CARD];

/** An agent message `a` that answers the asker, not progress or someone else's words. */
export function answerMessage(sql: SqlClient.SqlClient, wakeupId: string) {
  const relay = `send:${relayPrefix(wakeupId)}`;
  const nudge = `send:${NUDGE_PREFIX}`;
  return sql`substr(COALESCE(client_message_id, ''), 1, ${relay.length}) <> ${relay}
    AND substr(COALESCE(client_message_id, ''), 1, ${nudge.length}) <> ${nudge}
    AND substr(COALESCE(client_message_id, ''), 1, ${STORED_UPDATE_PREFIX.length}) <> ${STORED_UPDATE_PREFIX}
    AND NOT EXISTS (SELECT 1 FROM avalon_widgets w WHERE w.org_id = a.org_id
      AND w.message_id = a.message_id AND w.type IN ${sql.in(SHOWS_ONLY)})`;
}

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
