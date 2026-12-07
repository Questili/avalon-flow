import {
  KinMessageId,
  KinPersonId,
  type KinEventId,
  type KinOrgId,
  type KinWidgetId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export const CardTapAnswer = Schema.Struct({
  personId: KinPersonId,
  optionId: Schema.String,
  revision: Schema.Number,
  label: Schema.String,
  agentName: Schema.String,
});
export const decodeCardTapAnswer = Schema.decodeUnknownEffect(CardTapAnswer);

export const cardTapFailureId = (eventId: KinEventId) =>
  KinMessageId.make(`kin-card-tap-failed:${eventId}`);

export const trackedCardTapIds = Effect.fn("KinLeadDelivery.trackedCardTapIds")(function* (
  orgId: KinOrgId,
  eventIds: ReadonlyArray<KinEventId>,
) {
  if (eventIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    eventId: KinEventId;
  }>`SELECT event_id AS "eventId" FROM kin_lead_deliveries
    WHERE org_id = ${orgId} AND kind = 'card_tap' AND event_id IN ${sql.in(eventIds)}`;
  return rows.map((row) => row.eventId);
});

export const mailOutcome = Effect.fn("KinLeadDelivery.mailOutcome")(function* (
  orgId: KinOrgId,
  widgetId: KinWidgetId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [mail] = yield* sql<{
    state: "sending" | "sent" | "failed";
    edited: number;
    subject: string | null;
    body: string | null;
    reason: string | null;
  }>`WITH latest AS (
      SELECT state, payload_json, reason FROM kin_connection_asks
      WHERE org_id = ${orgId} AND widget_id = ${widgetId}
        AND state IN ('sending', 'sent', 'failed') AND json_extract(payload_json, '$._tag') = 'email'
      ORDER BY (state = 'sending') DESC, done_at DESC, proposed_at DESC, rowid DESC
      LIMIT 1
    )
    SELECT state, COALESCE(json_type(payload_json, '$.confirmed') = 'object', 0) AS edited,
      json_extract(payload_json, '$.confirmed.subject') AS subject,
      json_extract(payload_json, '$.confirmed.body') AS body, reason
    FROM latest`;
  return mail;
});
