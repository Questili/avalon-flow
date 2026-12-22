import {
  type KinAgentId,
  KinChatError,
  type KinMessageId,
  type KinOrgId,
  type KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { KinChatHub } from "../chat/KinChatHub.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { unlinkDoc, updateDoc } from "../docs/store.ts";
import { parseChanges } from "../work/recordRows.ts";
import { KIN_OWNER_LEVEL } from "../work/teamView.ts";
import { changeOf, docChangeRows, linkOf, reversal } from "./changeRows.ts";

/** Every reader of the replies from this wake-up gets them again, their receipt as it is now. */
const rereadReplies = Effect.fn("KinAgentChanges.rereadReplies")(
  function* (orgId: KinOrgId, wakeupId: string) {
    const sql = yield* SqlClient.SqlClient;
    // Any update moves the message's change_seq (K010), so a resuming reader gets it as well.
    const touched = yield* sql<{ messageId: KinMessageId }>`UPDATE kin_messages
    SET edited_at = edited_at
    WHERE org_id = ${orgId} AND source_wakeup_id = ${wakeupId} AND author_kind = 'agent'
      AND body <> ''
    RETURNING message_id AS "messageId"`;
    const hub = yield* Effect.serviceOption(KinChatHub);
    const repo = yield* Effect.serviceOption(KinChatRepository);
    if (Option.isNone(hub) || Option.isNone(repo)) return;
    for (const { messageId } of touched) {
      const message = yield* repo.value.getMessage({ orgId, messageId });
      if (Option.isSome(message))
        yield* hub.value.publish({ type: "message.changed", orgId, message: message.value });
    }
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Kin couldn't refresh a turn's receipt", { cause }),
  ),
);

/**
 * Puts back what one of the agent's changes to a doc replaced, as `by`'s own change. Refused once
 * the doc changed since. A record's change is undone from its own history in its Space.
 */
export const ownerLevelUndoAgentChange = Effect.fn("KinAgentChanges.undo")(
  function* (input: {
    readonly orgId: KinOrgId;
    readonly agentId: KinAgentId;
    readonly seq: number;
    readonly by: KinPersonId;
  }) {
    const [row] = yield* docChangeRows(
      KIN_OWNER_LEVEL,
      (sql) =>
        sql`c.org_id = ${input.orgId} AND c.actor_id = ${input.agentId} AND c.seq = ${input.seq}`,
      1,
    );
    if (row === undefined)
      return yield* new KinChatError({ reason: "not_found", message: "That change isn't there." });
    if (changeOf(row).since)
      return yield* new KinChatError({
        reason: "invalid_state",
        message: `${row.key} changed since, so Avalon Flow won't put this back over it. Open it to change it yourself.`,
      });
    const writer = {
      actor: { _tag: "person", personId: input.by },
      via: "owner",
      askedBy: input.by,
    } as const;
    const fields = parseChanges(row.fieldsJson);
    const made = linkOf({ ...row, fields });
    if (made !== undefined) {
      const target = yield* unlinkDoc(input.orgId, writer, row.recordId, made);
      if (target === undefined)
        return yield* new KinChatError({
          reason: "invalid_state",
          message: `That link on ${row.key} is already gone.`,
        });
      if (made.kind === "record")
        yield* unlinkDoc(input.orgId, writer, target, { kind: made.kind, target: row.recordId });
      return row.wakeupId;
    }
    const patch = reversal({ ...row, fields });
    if (patch === undefined)
      return yield* new KinChatError({
        reason: "invalid_state",
        message: `Avalon Flow can't put this change to ${row.key} back on its own. Open it to change it yourself.`,
      });
    yield* updateDoc(input.orgId, { ...writer, reversal: true }, row.key, patch);
    return row.wakeupId;
  },
  (effect, input) =>
    Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(effect)).pipe(
      Effect.flatMap((wakeupId) =>
        wakeupId === null ? Effect.void : rereadReplies(input.orgId, wakeupId),
      ),
    ),
);
