import { KinMessageId, kinTroubleWords } from "@t3tools/contracts";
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
import * as Memory from "../memory/Memory.ts";
import { holdIfQuiet } from "../triggers/quietHold.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "./orgLeads.ts";

/** A restart cut an agent's turn after it noted something: which agent, and what to do. */
const restartNotice = (name: string) =>
  `${kinTroubleWords({ cause: "restart", agents: [{ name }], count: 0 }, String).what} Something it said it saved may not have been kept. If it matters, tell ${name} again.`;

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
    const postedSince = (orgId: Parameters<WriteEpisode>[0], prefix: string, since: number) =>
      sql`SELECT 1 FROM kin_messages WHERE org_id = ${orgId}
        AND substr(message_id, 1, ${prefix.length}) = ${prefix}
        AND created_at > ${iso(since)} LIMIT 1`;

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
            if (
              failure !== undefined &&
              (yield* postedSince(orgId, prefix, (yield* Clock.currentTimeMillis) - DAY_MS))
                .length > 0
            )
              return;
            yield* episodeNotice(
              orgId,
              prefix,
              failure === undefined
                ? undefined
                : {
                    id: failure,
                    body:
                      failure === "direct-push-refused"
                        ? MEMORY_WRITE_FAILURE_WORDS[failure]
                        : `${MEMORY_WRITE_OPERATION_WORDS[operation]} ${MEMORY_WRITE_FAILURE_WORDS[failure]}${link === undefined ? "" : ` ${link}`}`,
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
          if (notice.owner === undefined && notice.rules !== true) return;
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
              const area = restarted ? "memory_writes" : "memory_online";
              const prefix = `kin-memory:${kind}:`;
              const [agent] =
                notice.restartOf === undefined
                  ? []
                  : yield* sql<{ name: string }>`SELECT name FROM kin_leads
                    WHERE org_id = ${orgId} AND agent_id = ${notice.restartOf} ORDER BY agent_id`;
              const body = agent === undefined ? notice.owner : restartNotice(agent.name);
              const action = restarted || notice.needsAction === true ? (body ?? null) : null;
              yield* Status.record(
                orgId,
                area,
                body === undefined
                  ? Status.healthyStatus(area)
                  : {
                      state: "needs_attention",
                      sentence:
                        action === null || restarted
                          ? body
                          : "The online copy of memory needs attention.",
                      action,
                    },
                {
                  source: kind,
                  at: now,
                  ...(notice.rules === true ? {} : { expiresAt: now + DAY_MS }),
                },
              ).pipe(Effect.provideService(SqlClient.SqlClient, sql));

              if (action === null) {
                // Don't deliver a held review request after the review has closed or merged.
                if (notice.rules === true)
                  yield* sql`DELETE FROM kin_held_posts
                    WHERE org_id = ${orgId} AND kind = ${prefix} AND delivered_at IS NULL`;
                return;
              }
              if ((yield* postedSince(orgId, prefix, now - DAY_MS)).length > 0) return;
              const [heldAlready] = yield* sql`SELECT 1 FROM kin_held_posts
                WHERE org_id = ${orgId} AND kind = ${prefix}
                  AND (delivered_at IS NULL OR delivered_at > ${now - DAY_MS}) LIMIT 1`;
              if (heldAlready !== undefined) return;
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
