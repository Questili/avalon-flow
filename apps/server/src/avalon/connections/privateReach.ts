import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { privateTo } from "./privateTurn.ts";

/** Who else reads `chatId`: its people other than `personId`. */
export const othersIn = Effect.fn("AvalonPrivateReach.othersIn")(function* (
  orgId: AvalonOrgId,
  chatId: string,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ personId: string }>`SELECT person_id AS "personId" FROM avalon_chat_members
    WHERE org_id = ${orgId} AND chat_id = ${chatId} AND principal_kind = 'person'
      AND left_at IS NULL AND person_id <> ${personId}`;
});

/** Whether a private turn's words in `chatId` would reach anyone but the person it read for. */
export const reachesOthers = Effect.fn("AvalonPrivateReach.reachesOthers")(function* (
  turn: { readonly orgId: AvalonOrgId; readonly wakeupId: string },
  chatId: string,
) {
  const personId = yield* privateTo(turn);
  if (personId === null) return false;
  return (yield* othersIn(turn.orgId, chatId, personId)).length > 0;
});

/** The final write's answer to a private turn's words in a chat someone else reads. */
export const PRIVATE_HELD_WRITE =
  "This turn read someone's own mailbox, so nothing goes to a chat anyone else reads without their tap, and nothing went. To pass it on, use avalon_relay (to a person) or avalon_chat_post (to a chat): either puts the exact words on their Send card.";
