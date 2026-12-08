import { KinMessageId, KinWaitingId, type KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { iso } from "../dayText.ts";
import { DAY_MS } from "../durations.ts";
import { episodeNotice } from "../hostBackup.ts";
import * as Status from "../host/statusRows.ts";
import { memoryAction, recordMemoryWrite } from "../host/memoryStatus.ts";
import {
  MEMORY_WRITE_FAILURE_WORDS,
  MEMORY_WRITE_OPERATION_WORDS,
  type WriteEpisode,
} from "../memory/writeFailure.ts";
import * as Chat from "../chat/KinChatServiceKey.ts";
import { KinChatHub } from "../chat/KinChatHub.ts";
import * as KinChatRepository from "../chat/KinChatRepository.ts";
import { accessSql } from "../people/KinAccess.ts";
import { HELD_ID } from "../triggers/heldDelivery.ts";
import { replaceSystemNotice } from "../chat/systemNotice.ts";
import { recordInterruptedWrites } from "./OwnerNotices.restart.ts";
import * as Memory from "../memory/Memory.ts";
import { holdIfQuiet } from "../triggers/quietHold.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "./orgLeads.ts";

/**
 * Memory's notices for the owner, in one chat: theirs with the Chief of staff, else the first
 * lead's. Host status carries the plain explanation; only a needed action also reaches chat.
 */
export const layer = Layer.effect(
  Memory.MemoryRecoveryHooks,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const chat = yield* KinChatRepository.KinChatRepository;
    const hub = yield* Effect.serviceOption(KinChatHub);
    const chatService = yield* Effect.serviceOption(Chat.KinChatService);
    const recentNotice = (orgId: KinOrgId, prefix: string, since: number) =>
      sql<{ messageId: KinMessageId; body: string }>`SELECT m.message_id AS "messageId", m.body
        FROM kin_messages m WHERE m.org_id = ${orgId} AND m.author_kind = 'system'
          AND m.kind = 'system' AND m.status = 'posted' AND m.created_at > ${iso(since)}
          AND (substr(m.message_id, 1, ${prefix.length}) = ${prefix} OR EXISTS (
            SELECT 1 FROM kin_held_posts h WHERE h.org_id = m.org_id AND h.kind = ${prefix}
              AND m.message_id = ${HELD_ID} || h.hold_id))
        ORDER BY m.created_at DESC, m.message_id LIMIT 1`;

    const loss = Effect.fn("KinMemoryRecovery.recordLoss")(function* (
      orgId: KinOrgId,
      body: string,
    ) {
      const [previous] = yield* sql<{ sentence: string }>`SELECT sentence FROM kin_host_status
        WHERE org_id = ${orgId} AND area = 'memory_online' AND source = 'data-loss'
          AND state = 'needs_attention'`;
      const lines = [...new Set([...(previous?.sentence.split("\n") ?? []), body])];
      yield* Status.record(
        orgId,
        "memory_online",
        { state: "needs_attention", sentence: lines.join("\n"), action: null },
        { source: "data-loss" },
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    });
    const writeEpisode: WriteEpisode = Effect.fn("KinMemoryRecovery.writeEpisode")(
      function* (orgId, operation, failure, link) {
        yield* sql.withTransaction(
          Effect.gen(function* () {
            yield* recordMemoryWrite(orgId, operation, failure).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            );
            if (
              Option.isNone(chatService) ||
              (failure !== undefined && memoryAction(failure) === null)
            )
              return;
            const prefix = `kin-memory-write:${orgId}:${operation}:`;
            const body =
              failure === undefined
                ? undefined
                : failure === "direct-push-refused"
                  ? MEMORY_WRITE_FAILURE_WORDS[failure]
                  : `${MEMORY_WRITE_OPERATION_WORDS[operation]} ${MEMORY_WRITE_FAILURE_WORDS[failure]}${link === undefined ? "" : ` ${link}`}`;
            if (failure !== undefined && body !== undefined) {
              if (failure === "purged-history")
                yield* loss(orgId, MEMORY_WRITE_FAILURE_WORDS[failure]);
              const now = yield* Clock.currentTimeMillis;
              const [prior] = yield* sql<{
                waitingId: KinWaitingId;
                personId: string;
                messageId: KinMessageId;
                body: string;
              }>`SELECT w.waiting_id AS "waitingId", w.person_id AS "personId",
                  m.message_id AS "messageId", m.body
                FROM kin_messages m JOIN kin_waiting w ON w.org_id = m.org_id AND w.message_id = m.message_id
                JOIN kin_people p ON p.org_id = w.org_id AND p.person_id = w.person_id
                WHERE m.org_id = ${orgId} AND substr(m.message_id, 1, ${prefix.length}) = ${prefix}
                  AND m.author_kind = 'system' AND m.kind = 'system' AND m.status = 'posted'
                  AND m.created_at > ${iso(now - DAY_MS)} AND w.reason = 'question'
                  AND p.removed_at IS NULL AND ${sql.literal(accessSql("p"))} = 'owner'
                ORDER BY m.created_at DESC, m.message_id LIMIT 1`;
              if (prior !== undefined) {
                const [recorded] = yield* sql`SELECT 1 FROM kin_pulse_told
                  WHERE org_id = ${orgId} AND fact_key = ${prefix} AND sig = ${failure}
                  LIMIT 1`;
                if (recorded !== undefined) return;
                if (prior.body !== body)
                  yield* chatService.value.replaceSystemNotice({
                    orgId,
                    messageId: prior.messageId,
                    before: prior.body,
                    body,
                    at: iso(now),
                  });
                const reopened =
                  yield* sql`UPDATE kin_waiting SET resolved_at = NULL, resolution = NULL
                  WHERE org_id = ${orgId} AND waiting_id = ${prior.waitingId} AND resolved_at IS NOT NULL
                  RETURNING waiting_id`;
                if (reopened.length > 0 && Option.isSome(hub)) {
                  const item = yield* chat.getWaiting({ orgId, waitingId: prior.waitingId });
                  if (Option.isSome(item))
                    yield* sql.afterCommit(
                      hub.value.publish({ type: "waiting.updated", orgId, item: item.value }),
                    );
                }
                yield* sql`INSERT INTO kin_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
                  VALUES (${orgId}, ${prior.personId}, ${prefix}, ${prior.messageId}, ${failure}, ${now})
                  ON CONFLICT (org_id, person_id, fact_key, event_id)
                  DO UPDATE SET sig = excluded.sig, told_at = excluded.told_at`;
                return;
              }
            }
            yield* episodeNotice(
              orgId,
              prefix,
              failure === undefined || body === undefined
                ? undefined
                : {
                    id: failure,
                    body,
                    scope: "cause",
                    silentDuringQuietHours: true,
                  },
              { rememberUntilRecovery: true },
            ).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.provideService(KinChatRepository.KinChatRepository, chat),
              Effect.provideService(Chat.KinChatService, chatService.value),
              Effect.catch((cause) => Effect.logError("Kin memory owner notice failed", cause)),
            );
          }),
        );
      },
      Effect.catchCause((cause) => Effect.logError("Kin memory owner notice failed", cause)),
    );
    return Memory.MemoryRecoveryHooks.of({
      writeEpisode,
      notify: Effect.fn("KinMemoryRecovery.notify")(
        function* (notice) {
          yield* Effect.logWarning("Kin memory recovery requires operator attention", notice);
          if (notice.owner === undefined && notice.rules !== true && notice.restartOf === undefined)
            return;
          const orgId = notice.orgId;
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const now = yield* Clock.currentTimeMillis;
              const restarted = notice.restartOf !== undefined;
              const kind = restarted
                ? "restarted-write"
                : notice.rules === true
                  ? "rules"
                  : "recovery";
              const prefix = `kin-memory:${kind}:`;
              const body = notice.owner;
              if (notice.dataLost === true && body !== undefined) yield* loss(orgId, body);
              const action =
                notice.restartOf === undefined
                  ? notice.needsAction === true
                    ? (body ?? null)
                    : null
                  : yield* recordInterruptedWrites(
                      orgId,
                      notice.restartOf,
                      notice.restartWakeupId,
                      now,
                    ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
              if (!restarted && notice.dataLost !== true)
                yield* Status.record(
                  orgId,
                  "memory_online",
                  body === undefined
                    ? Status.healthyStatus("memory_online")
                    : {
                        state: "needs_attention",
                        sentence:
                          action === null ? body : MEMORY_WRITE_OPERATION_WORDS["online-copy"],
                        action,
                      },
                  {
                    source: kind,
                    at: now,
                    ...(notice.rules === true || notice.needsAction === true
                      ? {}
                      : { expiresAt: now + DAY_MS }),
                  },
                ).pipe(Effect.provideService(SqlClient.SqlClient, sql));

              if (action === null || notice.rules === true) {
                // Memory rules approvals stay one standing host-status item updated in place,
                // never a chat line on restart or new commit.
                if (notice.rules === true)
                  yield* sql`DELETE FROM kin_held_posts
                    WHERE org_id = ${orgId} AND kind = ${prefix} AND delivered_at IS NULL`;
                return;
              }
              const [previous] = yield* recentNotice(orgId, prefix, now - DAY_MS);
              if (previous !== undefined) {
                if (restarted && previous.body !== action) {
                  const replace = replaceSystemNotice({
                    orgId,
                    messageId: previous.messageId,
                    before: previous.body,
                    body: action,
                    at: iso(now),
                  }).pipe(
                    Effect.provideService(SqlClient.SqlClient, sql),
                    Effect.provideService(KinChatRepository.KinChatRepository, chat),
                  );
                  yield* Option.isSome(hub)
                    ? replace.pipe(Effect.provideService(KinChatHub, hub.value))
                    : replace;
                }
                return;
              }
              const pending = yield* sql`UPDATE kin_held_posts SET body = ${action}
                WHERE org_id = ${orgId} AND kind = ${prefix} AND delivered_at IS NULL
                RETURNING hold_id`;
              if (pending.length > 0) return;
              const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
              if (lead === undefined) return;
              const held = yield* holdIfQuiet({
                orgId,
                chatId: lead.ownerChatId,
                personId: lead.ownerPersonId,
                kind: prefix,
                body: action,
                audience: "owner",
              }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
              if (held) return;
              const message = yield* chat.insertMessage({
                orgId,
                chatId: lead.ownerChatId,
                audience: "owner",
                messageId: KinMessageId.make(`${prefix}${now}:${lead.ownerChatId}`),
                author: { _tag: "system" },
                kind: "system",
                body: action,
                intent: null,
                mentions: [],
                replyTo: null,
                widgetId: null,
                floorRunId: null,
                status: "posted",
                sentBy: null,
                clientMessageId: null,
                createdAt: iso(now),
                editedAt: null,
              });
              if (Option.isSome(hub))
                yield* sql.afterCommit(
                  hub.value.publish({ type: "message.posted", orgId, message }),
                );
            }),
          );
        },
        Effect.catchCause((cause) => Effect.logError("Kin memory owner notice failed", cause)),
      ),
    });
  }),
);
