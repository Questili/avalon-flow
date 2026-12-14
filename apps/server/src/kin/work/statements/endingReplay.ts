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
  recorded: number,
  duplicate: number,
  failed: number,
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
    UPDATE kin_recommendations SET change_json = json_set(change_json,
      '$.counted', COALESCE(json_extract(change_json, '$.counted'), 0) + ${recorded},
      '$.duplicates', COALESCE(json_extract(change_json, '$.duplicates'), 0) + ${duplicate},
      '$.failed', COALESCE(json_extract(change_json, '$.failed'), 0) + ${failed})
    WHERE org_id = ${orgId} AND rec_id = ${recId} AND state = 'done' AND rule = 'bank_ending'
    RETURNING widget_id AS "widgetId", json_extract(change_json, '$.counted') AS counted,
      json_extract(change_json, '$.duplicates') AS duplicates, json_extract(change_json, '$.failed') AS failed,
      (SELECT COUNT(*) FROM kin_bank_alerts WHERE org_id = ${orgId} AND outcome = 'other_account'
        AND reference = ${recId}) AS pending,
      (SELECT state_json FROM kin_widgets w WHERE w.org_id = ${orgId} AND w.widget_id = kin_recommendations.widget_id) AS state`;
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
