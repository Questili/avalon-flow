import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import {
  AvalonChatId,
  AvalonMessageId,
  AvalonPersonId,
  type AvalonOrgId,
  type AvalonPromiseFrom,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { readableFrom } from "../../../chat/sharing.ts";
import { fieldText, parseFields } from "./lists.ts";
import { iso } from "./recordRows.ts";

/**
 * Promises both ways: an obligation's source (`fields.from`), the deal it sits on, and who holds
 * one the client owes us. Every rule here is plain code over stored rows.
 */

const SOURCE = /^(meeting|mail|chat):(\S{1,200})$/;

/** Where a promise was made, as stored: `meeting:<touch>`, `mail:<touch>`, `chat:<message>`, or words. */
const fromParts = (text: string) => {
  const found = SOURCE.exec(text.trim());
  if (found === null) return { kind: "note" as const, note: text.trim() };
  return { kind: found[1] as "meeting" | "mail" | "chat", id: found[2]! };
};

/**
 * Who holds what a client owes us: whoever looks after the client while they are still here;
 * for an agent's client, nobody's or a removed person's, or on a deal kept private, the owner.
 */
export const theirsHolder = Effect.fn("AvalonPromises.theirsHolder")(function* (
  orgId: AvalonOrgId,
  partyId: string,
  deal?: { readonly sensitive: number },
) {
  if (deal?.sensitive === 1) return yield* holderFor(orgId, "", "");
  const sql = yield* SqlClient.SqlClient;
  const [client] = yield* sql<{ ownerKind: string; ownerId: string }>`SELECT
      owner_kind AS "ownerKind", owner_id AS "ownerId" FROM avalon_records
    WHERE org_id = ${orgId} AND record_id = ${partyId} AND register_id = 'clients'`;
  return yield* holderFor(orgId, client?.ownerKind ?? "", client?.ownerId ?? "");
});

/** `theirsHolder` for a client looked after by this principal. */
export const holderFor = Effect.fn("AvalonPromises.holderFor")(function* (
  orgId: AvalonOrgId,
  ownerKind: string,
  ownerId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [looks] =
    ownerKind === "person"
      ? yield* sql<{ personId: string }>`SELECT person_id AS "personId" FROM avalon_people
          WHERE org_id = ${orgId} AND person_id = ${ownerId} AND removed_at IS NULL`
      : [];
  if (looks !== undefined)
    return { _tag: "person", personId: AvalonPersonId.make(looks.personId) } as AvalonWorkPrincipal;
  const [owner] = yield* sql<{ personId: string }>`SELECT person_id AS "personId" FROM avalon_people
    WHERE org_id = ${orgId} AND access = 'owner' AND removed_at IS NULL
    ORDER BY person_id LIMIT 1`;
  return owner === undefined
    ? undefined
    : ({ _tag: "person", personId: AvalonPersonId.make(owner.personId) } as AvalonWorkPrincipal);
});

/**
 * Each promise's source as these people may follow it: the day it happened, and a chat message
 * only where every one of them is still in that chat. With no people (an agent) it is words only.
 */
export const fromsOf = Effect.fn("AvalonPromises.fromsOf")(function* (
  orgId: AvalonOrgId,
  recordIds: ReadonlyArray<string>,
  readers: ReadonlyArray<string>,
) {
  const out = new Map<string, AvalonPromiseFrom>();
  if (recordIds.length === 0) return out;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string; fieldsJson: string }>`SELECT record_id AS
      "recordId", fields_json AS "fieldsJson" FROM avalon_records
    WHERE org_id = ${orgId} AND record_id IN ${sql.in([...new Set(recordIds)])}
      AND json_extract(fields_json, '$.from') IS NOT NULL
    ORDER BY record_id`;
  for (const row of rows) {
    const text = fieldText(parseFields(row.fieldsJson), "from");
    if (text === null) continue;
    const parts = fromParts(text);
    if (parts.kind === "note") {
      out.set(row.recordId, {
        kind: "note",
        note: parts.note as NonNullable<AvalonPromiseFrom["note"]>,
      });
      continue;
    }
    if (parts.kind !== "chat") {
      const [touch] = yield* sql<{ at: number }>`SELECT at FROM avalon_client_touches
        WHERE org_id = ${orgId} AND touch_id = ${parts.id}`;
      out.set(row.recordId, {
        kind: parts.kind,
        ...(touch === undefined ? {} : { at: iso(touch.at) }),
      });
      continue;
    }
    const [message] = yield* sql<{ chatId: string; at: string }>`SELECT chat_id AS "chatId",
        created_at AS at FROM avalon_messages WHERE org_id = ${orgId} AND message_id = ${parts.id} AND status = 'posted'`;
    if (message === undefined) {
      out.set(row.recordId, { kind: "chat" });
      continue;
    }
    const members =
      readers.length === 0
        ? []
        : yield* sql<{ personId: string }>`SELECT DISTINCT m.person_id AS "personId"
            FROM avalon_chat_members m JOIN avalon_messages
              ON m.org_id = avalon_messages.org_id AND m.chat_id = avalon_messages.chat_id
            WHERE m.org_id = ${orgId} AND avalon_messages.message_id = ${parts.id}
              AND m.principal_kind = 'person' AND m.left_at IS NULL
              AND m.person_id IN ${sql.in([...readers])}
              AND ${readableFrom(sql, orgId, sql`COALESCE(m.joined_seq,0)`)}
            ORDER BY m.person_id`;
    const opens = readers.length > 0 && members.length === new Set(readers).size;
    out.set(row.recordId, {
      kind: "chat",
      at: iso(Date.parse(message.at)),
      ...(opens
        ? { chatId: AvalonChatId.make(message.chatId), messageId: AvalonMessageId.make(parts.id) }
        : {}),
    });
  }
  return out;
});

/** A client's open promises it owes us, held by `holder`: what moves when the client is handed over. */
export const theirsHeldBy = Effect.fn("AvalonPromises.theirsHeldBy")(function* (
  orgId: AvalonOrgId,
  partyId: string,
  holder: AvalonWorkPrincipal,
) {
  const sql = yield* SqlClient.SqlClient;
  const id = holder._tag === "person" ? holder.personId : holder.agentId;
  const rows = yield* sql<{ key: string }>`SELECT key FROM avalon_records
    WHERE org_id = ${orgId} AND register_id = 'work' AND party_id = ${partyId}
      AND category = 'obligation' AND side = 'theirs' AND state IN ('open', 'doing', 'waiting')
      AND owner_kind = ${holder._tag} AND owner_id = ${id}
    ORDER BY key`;
  return rows.map((row) => row.key);
});
