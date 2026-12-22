import {
  AVALON_INVOICE_CHAT_TEAM_PREFIX,
  AvalonChatError,
  avalonAgreementParts,
  type AvalonAgentId,
  type AvalonChangeChatPromiseInput,
  type AvalonChatPromise,
  type AvalonChatPromisesInput,
  type AvalonMessage,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { typedBy } from "../chat/keySent.ts";
import { personReads, readableFrom } from "../chat/sharing.ts";
import * as Reach from "../lead/Reach.ts";

/** Called only on a newly posted human text, never on history reads or a send replay. */
export const captureChatPromises = Effect.fn("AvalonPromises.captureChat")(function* (
  message: Pick<AvalonMessage, "orgId" | "chatId" | "messageId" | "body">,
  personId: AvalonPersonId,
) {
  const { orgId, chatId, messageId } = message;
  const parts = avalonAgreementParts(message.body);
  if (!parts.length) return;
  const sql = yield* SqlClient.SqlClient;
  const agents = yield* sql<{ id: AvalonAgentId }>`SELECT DISTINCT a.agent_id AS id
    FROM avalon_messages JOIN avalon_chats c ON c.org_id = avalon_messages.org_id AND c.chat_id = avalon_messages.chat_id
    JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.left_at IS NULL
      AND m.principal_kind = 'agent'
    JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id AND a.role = 'lead' AND a.retired_at IS NULL
    WHERE c.org_id = ${orgId} AND c.archived_at IS NULL AND c.kind IN ('direct','team_group')
      AND c.task_record_id IS NULL
      AND COALESCE(c.team_id,'') NOT GLOB ${AVALON_INVOICE_CHAT_TEAM_PREFIX + "*"}
      AND avalon_messages.message_id = ${messageId} AND avalon_messages.status = 'posted'
      AND avalon_messages.kind = 'text' AND avalon_messages.widget_id IS NULL
      AND avalon_messages.body = ${message.body} AND ${typedBy(sql, "avalon_messages", personId, chatId)}
      AND ${personReads(sql, personId)}
      AND ${readableFrom(sql, orgId, sql`MAX(COALESCE(m.joined_seq,0),COALESCE(c.shared_from_seq,0))`, sql`0`)}
    ORDER BY id`;
  for (const agent of agents) {
    if (!(yield* Reach.reaches(orgId, Reach.person(personId), Reach.agent(agent.id)))) continue;
    const rows = parts.map(({ words }, position) => ({
      org_id: orgId,
      person_id: personId,
      message_id: messageId,
      position,
      title: words,
    }));
    if (Arr.isArrayNonEmpty(rows))
      yield* sql`INSERT INTO avalon_chat_promises ${sql.insert(rows)} ON CONFLICT(org_id,message_id,position) DO NOTHING`;
    break;
  }
});

const gone = new AvalonChatError({
  reason: "not_found",
  message: "That promise is no longer available.",
});

/** Bound to the original author and current access, even for an owner. */
const canRead = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, personId: AvalonPersonId) =>
  sql`p.org_id = ${orgId} AND p.person_id = ${personId}
    AND EXISTS (SELECT 1 FROM avalon_people WHERE org_id = p.org_id AND person_id = p.person_id AND removed_at IS NULL)
    AND EXISTS (SELECT 1 FROM avalon_messages
      WHERE org_id = p.org_id AND message_id = p.message_id AND status = 'posted'
        AND author_person_id = p.person_id AND ${personReads(sql, personId)})`;

export const list = Effect.fn("AvalonPromises.listChat")(function* (
  people: readonly PersonIdentity[],
  input: AvalonChatPromisesInput,
) {
  const person = people.find((one) => one.orgId === input.orgId);
  if (!person) return yield* gone;
  const sql = yield* SqlClient.SqlClient;
  type Row = AvalonChatPromise & { seq: number };
  const page = (rows: readonly Row[]) => ({
    promises: rows.slice(0, 20).map(({ seq: _seq, ...one }) => one),
    ...(rows.length > 20 ? { next: rows[19]!.seq } : {}),
  });
  const source = sql`FROM avalon_chat_promises p JOIN avalon_messages m ON m.org_id = p.org_id AND m.message_id = p.message_id
    WHERE ${canRead(sql, input.orgId, person.personId)}
      AND ${input.result === "both" ? sql`p.state IN ('done','dropped')` : sql`p.state = ${input.result}`}
      AND ${input.before === undefined ? sql`1=1` : sql`p.seq < ${input.before}`}`;
  const fields = sql`p.seq, m.chat_id AS "chatId", p.message_id AS "messageId",p.position AS "index",p.title,p.rev,p.state`;
  if (input.messageId !== undefined && input.additional?.length) {
    const ids = [input.messageId, ...input.additional];
    const rows =
      yield* sql<Row>`SELECT seq, "chatId", "messageId", "index", title, rev, state FROM (
      SELECT ${fields}, ROW_NUMBER() OVER (PARTITION BY p.message_id ORDER BY p.seq DESC) AS n
      ${source} AND p.message_id IN ${sql.in(ids)}
    ) WHERE n <= 21 ORDER BY seq DESC`;
    const grouped = Map.groupBy(rows, (row) => row.messageId);
    const byMessage = (id: AvalonChatPromise["messageId"]) => page(grouped.get(id) ?? []);
    return { ...byMessage(input.messageId), additional: input.additional.map(byMessage) };
  }
  return page(
    yield* sql<Row>`SELECT ${fields} ${source}
      AND ${input.messageId === undefined ? sql`1=1` : sql`p.message_id = ${input.messageId}`}
    ORDER BY p.seq DESC LIMIT 21`,
  );
});

export const change = Effect.fn("AvalonPromises.changeChat")(function* (
  people: readonly PersonIdentity[],
  input: AvalonChangeChatPromiseInput,
) {
  const person = people.find((one) => one.orgId === input.orgId);
  if (!person) return yield* gone;
  const sql = yield* SqlClient.SqlClient;
  const visible = sql`${canRead(sql, input.orgId, person.personId)}
    AND p.message_id = ${input.messageId} AND p.position = ${input.index}`;
  const rows = yield* sql`UPDATE avalon_chat_promises AS p
    SET title = ${input.title},state = ${input.state},rev = rev + 1
    WHERE ${visible} AND rev = ${input.rev} AND (state = 'open' OR ${input.state} = 'open') RETURNING seq`;
  if (rows.length) return;
  const [stale] =
    yield* sql`SELECT 1 FROM avalon_chat_promises p WHERE ${visible} AND p.rev <> ${input.rev}`;
  if (!stale) return yield* gone;
  return yield* new AvalonChatError({
    reason: "conflict",
    message: "This promise changed. Check the latest version before trying again.",
  });
});
