import type {
  KinChatId,
  KinMessageId,
  KinOrgId,
  KinPersonId,
  KinPushPlatform,
} from "@t3tools/contracts";
import type { KinWhyCode, KinWhyPushOutcome } from "./schema.ts";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";

export interface PushDecision {
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
  readonly chatId?: KinChatId | undefined;
  readonly messageId?: KinMessageId | undefined;
  readonly platform?: KinPushPlatform | undefined;
  readonly outcome: KinWhyPushOutcome;
  readonly reason: KinWhyCode;
  readonly httpStatus?: number | undefined;
}

export const makePushDecisions = Effect.fn("KinWhy.makePushDecisions")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* Queue.dropping<
    | { readonly decision: PushDecision; readonly at: number }
    | { readonly drained: Deferred.Deferred<void> }
  >(512);
  let lost = 0;

  const insert = Effect.fn("KinWhy.insertPushDecision")(function* (item: PushDecision, at: number) {
    const { orgId, personId, chatId, messageId, platform, outcome, reason, httpStatus } = item;
    yield* sql`INSERT INTO kin_push_outcomes (at, org_id, person_id, chat_id, message_id,
        platform, outcome, reason, http_status)
      SELECT ${at}, p.org_id, p.person_id, ${chatId ?? null}, ${messageId ?? null},
        ${platform ?? null}, ${outcome}, ${reason},
        ${httpStatus !== undefined && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? httpStatus : null}
      FROM kin_people p WHERE p.org_id = ${orgId} AND p.person_id = ${personId}
        AND (${chatId ?? null} IS NULL OR EXISTS (
          SELECT 1 FROM kin_chats c WHERE c.org_id = p.org_id AND c.chat_id = ${chatId ?? null}))`;
  });

  yield* Effect.forever(
    Effect.gen(function* () {
      const item = yield* Queue.take(queue);
      if ("drained" in item) return yield* Deferred.succeed(item.drained, undefined);
      yield* insert(item.decision, item.at).pipe(
        Effect.catchCause(() =>
          Effect.sync(() => {
            lost++;
          }),
        ),
      );
    }),
  ).pipe(Effect.forkScoped);

  const record = Effect.fn("KinWhy.recordPushDecision")(function* (decision: PushDecision) {
    if (!(yield* Queue.offer(queue, { decision, at: yield* Clock.currentTimeMillis }))) lost++;
  });
  const drain = Effect.gen(function* () {
    const drained = yield* Deferred.make<void>();
    if (yield* Queue.offer(queue, { drained })) yield* Deferred.await(drained);
  });
  return { record, drain, lost: Effect.sync(() => lost) };
});
