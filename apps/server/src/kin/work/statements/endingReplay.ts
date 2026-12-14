import { KinChoiceCardState, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { KinChatHub } from "../../chat/KinChatHub.ts";
import { KinChatRepository } from "../../chat/KinChatRepository.ts";
import { updateCard } from "../../chat/ownerCards.ts";
import { companyAlertMailbox, HELD_ALERT_WINDOW } from "./bankSenderRows.ts";

// An other_account row has no transaction reference. Until replay, its reference names the
// approval that released it. The marker and sender change commit together with the tap.
export const armEnding = Effect.fn("KinBankAlerts.armEnding")(function* (
  orgId: KinOrgId,
  recId: string,
  address: string,
  bank: string,
  ending: string,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const held = yield* sql`UPDATE kin_bank_alerts SET reference = ${recId}
    WHERE org_id = ${orgId} AND sender_address = ${address} AND bank = ${bank}
      AND account = ${ending} AND outcome = 'other_account' AND reference IS NULL
      AND sent_at BETWEEN ${now - HELD_ALERT_WINDOW} AND ${now}
      AND connection_id IN (SELECT connection_id FROM kin_connections c WHERE c.org_id = ${orgId}
        AND ${companyAlertMailbox(sql)}) RETURNING alert_id`;
  return held.length;
});

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(KinChoiceCardState));

export const reportEnding = Effect.fn("KinBankAlerts.reportEnding")(function* (
  orgId: KinOrgId,
  recId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    widgetId: string;
    counted: number;
    failed: number;
    duplicates: number;
    pending: number;
    state: string;
  }>`
    SELECT r.widget_id AS "widgetId", w.state_json AS state,
      COUNT(*) FILTER (WHERE a.outcome = 'recorded') AS counted,
      COUNT(*) FILTER (WHERE a.outcome = 'duplicate') AS duplicates,
      COUNT(*) FILTER (WHERE a.outcome = 'other_account' AND a.reference = r.rec_id) AS pending,
      COUNT(*) FILTER (WHERE a.record_id IS NULL AND a.reference IS NOT r.rec_id) AS failed
    FROM kin_recommendations r JOIN kin_widgets w ON r.org_id = w.org_id AND r.widget_id = w.widget_id
    JOIN json_each(r.change_json, '$.replay') j
    JOIN kin_bank_alerts a ON a.org_id = r.org_id AND a.alert_id = j.value
    WHERE r.org_id = ${orgId} AND r.rec_id = ${recId} AND r.rule = 'bank_ending' AND r.state = 'done'
    GROUP BY r.widget_id`;
  if (!row) return;
  const card = Option.getOrUndefined(decode(row.state));
  if (!card?.outcome) return;
  const text =
    [
      `${row.counted} counted`,
      ...(row.duplicates ? [`${row.duplicates} already counted`] : []),
      ...(row.failed ? [`${row.failed} could not be read`] : []),
      ...(row.pending ? [`${row.pending} not read yet`] : []),
    ].join(", ") + ".";
  const repo = yield* Effect.serviceOption(KinChatRepository);
  const hub = yield* Effect.serviceOption(KinChatHub);
  if (Option.isSome(repo) && Option.isSome(hub))
    yield* updateCard(
      orgId,
      row.widgetId,
      { ...card, outcome: { ...card.outcome, text } },
      true,
    ).pipe(
      Effect.provideService(KinChatRepository, repo.value),
      Effect.provideService(KinChatHub, hub.value),
      Effect.catch(() => Effect.logWarning("Couldn't update a bank alert count")),
    );
});
