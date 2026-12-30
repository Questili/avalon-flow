import type {
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { personCanReadChat } from "../chat/memberAccess.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";

export type AvalonStopDecision = "allowed" | "hidden" | "own_turns";

/**
 * The one stop rule: in group/task/Team chats, allowed iff `personCanReadChat`; otherwise `hidden`
 * (answered like a missing chat/run). Outside groups, `own_turns` unless owner-level.
 */
export const avalonStopRule = Effect.fn("AvalonStopRule.decide")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
    readonly target: { readonly chatId: AvalonChatId } | { readonly wakeupId: AvalonWakeupId };
  }) {
    const sql = yield* SqlClient.SqlClient;
    const { orgId, personId, target } = input;
    // A wake-up may batch events from several chats; every non-direct chat among them must be readable.
    const groups = yield* sql<{ chatId: AvalonChatId }>`SELECT c.chat_id AS "chatId"
      FROM avalon_chats c
      WHERE c.org_id = ${orgId} AND c.kind <> 'direct' AND c.chat_id IN ${
        "chatId" in target
          ? sql`(${target.chatId})`
          : sql`(SELECT json_extract(e.json, '$.chatId') FROM avalon_events e
            WHERE e.org_id = ${orgId} AND (e.wakeup_id = ${target.wakeupId} OR e.event_id IN (
              SELECT j.value FROM avalon_wakeups w, json_each(w.event_ids) j
              WHERE w.org_id = ${orgId} AND w.wakeup_id = ${target.wakeupId})))`
      }
      ORDER BY c.chat_id`;
    if (groups.length > 0) {
      for (const { chatId } of groups) {
        if (!(yield* personCanReadChat(orgId, personId, chatId)))
          return "hidden" satisfies AvalonStopDecision;
      }
      return "allowed" satisfies AvalonStopDecision;
    }
    // A run that isn't there gets the same answer as one in a group the person cannot read.
    if ("wakeupId" in target) {
      const [exists] = yield* sql`SELECT 1 FROM avalon_wakeups WHERE org_id = ${orgId}
        AND wakeup_id = ${target.wakeupId} ORDER BY wakeup_id`;
      if (exists === undefined) return "hidden" satisfies AvalonStopDecision;
    }
    // Outside groups the rule is unchanged: a direct chat is only its readable members' to stop by chat.
    if ("chatId" in target) {
      if (!(yield* personCanReadChat(orgId, personId, target.chatId)))
        return "hidden" satisfies AvalonStopDecision;
    }
    return (
      (yield* ownerLevel(orgId, personId)) ? "allowed" : "own_turns"
    ) satisfies AvalonStopDecision;
  },
  Effect.mapError((cause) =>
    SqlError.isSqlError(cause) ? toPersistenceSqlError("AvalonStopRule.decide")(cause) : cause,
  ),
);
