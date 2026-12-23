import {
  type AuthSessionId,
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { isOwnerHimself } from "../people/AvalonAccess.ts";
import { holderOf, type TasksKeyHolder } from "../tasksKey/TasksKeys.ts";
import { companyListSql } from "./keyGuard.ts";
import { docKeyWithheld } from "../docs/docRules.ts";
import { keyWithheld } from "./recordRows.ts";

/**
 * A person's own coding agent, calling with its key: who it acts as, from `admit`, never from a
 * request. Each Work method that takes one checks it in its own transaction, on top of the
 * person's own screen check, and marks what it writes with `sessionId`.
 */
export interface CodingAgentConnection {
  readonly _tag: "codingAgent";
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly sessionId: AuthSessionId;
  /** What the calling tool works on: a Work task (the default), a promise, or a company list's entry. */
  readonly kind?: "task" | "promise" | "entry";
}

export const connectionOf = (
  holder: TasksKeyHolder,
  kind: CodingAgentConnection["kind"] = "task",
): CodingAgentConnection => ({
  _tag: "codingAgent",
  orgId: holder.orgId,
  personId: holder.personId,
  sessionId: holder.sessionId,
  kind,
});

export const connectionEnded = new AvalonChatError({
  reason: "not_allowed",
  message: "This coding agent key no longer works. Ask its holder for a new one.",
});

/**
 * In the caller's transaction: the key is live for this person, and the person still has a screen
 * to act from, an unrevoked device binding, unless they are the owner, whose devices are paired.
 */
export const connectionLive = Effect.fn("AvalonCodingAgent.live")(function* (
  connection: CodingAgentConnection,
) {
  const holder = yield* holderOf(connection.sessionId);
  if (Option.isNone(holder) || holder.value.personId !== connection.personId) return false;
  const { owner } = yield* AvalonIdentity;
  if (isOwnerHimself(owner, connection.personId)) return true;
  const sql = yield* SqlClient.SqlClient;
  const bound = yield* sql`SELECT 1 FROM avalon_session_bindings b
    WHERE b.org_id = ${connection.orgId} AND b.person_id = ${connection.personId}
      AND b.revoked_at IS NULL LIMIT 1`;
  return bound.length > 0;
});

/**
 * In the caller's transaction: what the key adds to the screen's own check for one entry: it is
 * the calling tool's own kind. Task tools use the app's privacy rules; promise and entry tools
 * still withhold private and dropped records.
 */
// Work stores the default task category as NULL.
const kindSql = (kind: NonNullable<CodingAgentConnection["kind"]>) =>
  kind === "entry"
    ? companyListSql("r")
    : kind === "promise"
      ? "(r.register_id = 'work' AND r.category = 'obligation')"
      : // An issue is work to do like a task; a promise has its own tools.
        "(r.register_id = 'work' AND COALESCE(r.category, 'task') <> 'obligation')";

export const connectionReaches = Effect.fn("AvalonCodingAgent.reaches")(function* (
  connection: CodingAgentConnection,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const kind = connection.kind ?? "task";
  const found = yield* sql`SELECT 1 FROM avalon_records r
    WHERE r.org_id = ${connection.orgId} AND r.record_id = ${recordId}
      AND ${sql.literal(kindSql(kind))}
      AND r.state <> 'dropped'
      ${kind === "task" ? sql`` : sql`AND NOT ${keyWithheld(sql)}`}`;
  return found.length > 0;
});

/**
 * In the caller's transaction: which of these entries the separate key privacy filter withholds.
 */
export const keyHidden = Effect.fn("AvalonCodingAgent.hidden")(function* (
  orgId: AvalonOrgId,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const ids = [...new Set(recordIds)];
  const rows = yield* sql<{ id: string }>`SELECT r.record_id AS id FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(ids)}
      AND ${keyWithheld(sql)}
    UNION
    SELECT r.record_id AS id FROM avalon_docs r
    WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(ids)}
      AND ${docKeyWithheld(sql)}
    ORDER BY 1`;
  return new Set(rows.map((row) => row.id));
});
