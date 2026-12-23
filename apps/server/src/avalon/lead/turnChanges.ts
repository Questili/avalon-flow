import { STORED_UPDATE_PREFIX } from "../reply/turnVoice.ts";
import {
  formatAvalonWhen,
  AVALON_TEXT_LOCALE,
  AVALON_TURN_CHANGES_SHOWN,
  type AvalonAgentChange,
  AvalonAgentId as AgentId,
  type AvalonOrgId,
  type AvalonTurnChange,
  type AvalonTurnChanges,
  type AvalonWakeupId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { isContinuation, replyGroupKeySql } from "../chat/AvalonChatRepository.ts";
import { kindOf } from "../chat/messageLinks.ts";
import { type TextClock, textLocale } from "../work/companyProfile.ts";
import { isClosed, ownerZone, parseChanges } from "../work/recordRows.ts";
import { type AvalonViewer, seenBy } from "../work/teamView.ts";
import { everyChange } from "../docs/history.ts";
import {
  ALONG,
  changeOf,
  changeSeen,
  changeSql,
  isState,
  millisOf,
  otherEnd,
  type Row,
} from "./changeRows.ts";

type TurnRow = Row & {
  readonly agentId: string;
  readonly namesJson: string | null;
  readonly filedUnder: string | null;
  readonly partyKey: string | null;
};

const decodeNames = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
);

const STATE_WORDS: Record<string, string> = {
  done: "done",
  dropped: "dropped",
  doing: "started",
  waiting: "waiting",
};
const FIELD_WORDS: Record<string, string> = {
  notes: "notes changed",
  title: "renamed",
  amount: "amount changed",
  party: "client changed",
  category: "kind changed",
  repo: "repo changed",
  repeat: "repeat changed",
};

/** Avalon's own short phrase for what one change did: "given to Finance", "due moved to 24 Nov". */
const whatOf = (
  change: AvalonAgentChange,
  names: Readonly<Record<string, string | null>>,
  filedUnder: string | null,
  clock: TextClock,
) => {
  if (change.kind === "created") return "created";
  if (change.kind === "linked")
    return change.linkedTo == null ? "linked" : `linked to ${change.linkedTo.key}`;
  const nameOf = (shown: string | null) => (shown === null ? null : (names[shown] ?? null));
  const dayOf = (shown: string | null) => {
    const at = millisOf(shown);
    return at === null || at === undefined ? null : formatAvalonWhen(at, "date", clock);
  };
  const handedBack = change.fields.some((one) => one.field === "handedBack");
  const due = change.fields.some((one) => one.field === "due");
  const phrases = change.fields.flatMap(({ field, from, to }): ReadonlyArray<string> => {
    switch (field) {
      case "state":
        return [
          to === "open"
            ? from !== null && isState(from) && isClosed(from)
              ? "reopened"
              : "opened"
            : (STATE_WORDS[to ?? ""] ?? "changed"),
        ];
      case "owner": {
        const name = nameOf(to) ?? "someone else";
        return [handedBack ? `handed back to ${name}` : `given to ${name}`];
      }
      case "waitingOn":
        return [to === null ? "no longer waiting" : `waiting on ${nameOf(to) ?? "someone"}`];
      case "project":
        return [
          to === null ? "taken out of its project" : `filed under ${filedUnder ?? "another entry"}`,
        ];
      case "due": {
        const shown = dayOf(to);
        return [shown === null ? "due date taken off" : `due moved to ${shown}`];
      }
      case "dueAllDay":
        return due ? [] : ["due time changed"];
      case "date": {
        const shown = dayOf(to);
        return [shown === null ? "date taken off" : `moved to ${shown}`];
      }
      case "side":
        return [to === "theirs" ? "theirs to do" : "ours to do"];
      case "sensitive":
        return [to === "true" ? "marked sensitive" : "no longer sensitive"];
      case "team":
        return [to === "true" ? "shared with the team" : "no longer shared with the team"];
      case "confirmed":
        return [to === "true" ? "kept" : "no longer kept"];
      case "payment":
        return [to === null ? "payment taken off" : "payment recorded"];
      default:
        return ALONG.has(field) ? [] : [FIELD_WORDS[field] ?? "changed"];
    }
  });
  const unique = [...new Set(phrases)];
  return unique.length === 0 ? "changed" : unique.join(", ");
};

const visibleChange = (sql: SqlClient.SqlClient, viewer: AvalonViewer) =>
  sql`${changeSeen(sql, viewer)} AND ${changeSql(sql, viewer).listed}`;

export const hasTurnChanges = Effect.fn("AvalonAgentChanges.hasTurnChanges")(function* (
  viewer: AvalonViewer,
  orgId: AvalonOrgId,
  wakeupId: AvalonWakeupId,
  agentId: AgentId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [change] = yield* sql`SELECT 1 FROM ${everyChange(
    sql,
    sql`org_id = ${orgId} AND wakeup_id = ${wakeupId} AND actor_kind = 'agent'
      AND actor_id = ${agentId}`,
  )} c WHERE ${visibleChange(sql, viewer)} LIMIT 1`;
  return change !== undefined;
});

/**
 * What each agent reply's wake-up changed, as this viewer sees it, oldest first: one read for the
 * whole page. A split reply carries its receipt only on its last bubble, even across pages.
 */
export const turnChanges = Effect.fn("AvalonAgentChanges.turn")(function* (
  viewer: AvalonViewer,
  orgId: AvalonOrgId,
  messageIds: ReadonlyArray<string>,
) {
  const receipts = new Map<string, AvalonTurnChanges>();
  if (messageIds.length === 0) return receipts;
  const sql = yield* SqlClient.SqlClient;
  const change = changeSql(sql, viewer);
  const toOf = (field: string) => sql`(SELECT json_extract(f.value, '$.to')
    FROM json_each(c.fields_json) f WHERE json_extract(f.value, '$.field') = ${field} LIMIT 1)`;
  // Each reply's changes are picked first: one statement for both nests deeper than SQLite takes.
  const picked = yield* sql<{
    readonly messageId: string;
    readonly seq: number | null;
    readonly total: number;
  }>`WITH m AS (
        SELECT reply.message_id, reply.source_wakeup_id AS wakeup_id, reply.author_agent_id AS agent_id
        FROM avalon_messages reply WHERE reply.org_id = ${orgId} AND reply.message_id IN ${sql.in(messageIds)}
          AND reply.author_kind = 'agent' AND reply.source_wakeup_id IS NOT NULL AND reply.body <> ''
          AND substr(COALESCE(reply.client_message_id, ''), 1, ${STORED_UPDATE_PREFIX.length}) <> ${STORED_UPDATE_PREFIX}
          AND NOT EXISTS (
            SELECT 1 FROM avalon_messages m
            WHERE m.org_id = reply.org_id AND m.chat_id = reply.chat_id
              AND m.source_wakeup_id = reply.source_wakeup_id AND m.author_kind = 'agent'
              AND m.author_agent_id = reply.author_agent_id AND m.author_thread_id IS reply.author_thread_id
              AND m.seq > reply.seq AND m.kind = 'text' AND m.status = 'posted' AND m.body <> ''
              AND m.silent = 1 AND ${isContinuation(sql, "m")}
              AND ${replyGroupKeySql(sql, "m")} = ${replyGroupKeySql(sql, "reply")}
          )),
      logged AS MATERIALIZED (SELECT * FROM ${everyChange(
        sql,
        sql`org_id = ${orgId} AND wakeup_id IN (SELECT wakeup_id FROM m)`,
      )}),
      picked AS (SELECT m.message_id, c.seq,
          COUNT(c.seq) OVER (PARTITION BY m.message_id) AS total,
          ROW_NUMBER() OVER (PARTITION BY m.message_id ORDER BY c.seq) AS n
        FROM m LEFT JOIN logged c ON c.wakeup_id = m.wakeup_id AND c.actor_kind = 'agent' AND c.actor_id = m.agent_id
          AND ${visibleChange(sql, viewer)})
      SELECT message_id AS "messageId", seq, total FROM picked WHERE n <= ${AVALON_TURN_CHANGES_SHOWN}
      ORDER BY message_id, seq`;
  const seqs = picked.flatMap((one) => (one.seq === null ? [] : [one.seq]));
  const rows = new Map(
    (seqs.length === 0
      ? []
      : yield* sql<TurnRow>`SELECT c.actor_id AS "agentId", ${change.columns},
        (SELECT json_group_object(json_extract(f.value, '$.to'),
            COALESCE(pp.display_name, aa.display_name))
          FROM json_each(c.fields_json) f
          LEFT JOIN avalon_people pp ON pp.org_id = c.org_id
            AND json_extract(f.value, '$.to') LIKE 'person:%'
            AND pp.person_id = substr(json_extract(f.value, '$.to'), 8)
          LEFT JOIN avalon_agents aa ON aa.org_id = c.org_id
            AND json_extract(f.value, '$.to') LIKE 'agent:%'
            AND aa.agent_id = substr(json_extract(f.value, '$.to'), 7)
          WHERE json_extract(f.value, '$.field') IN ('owner', 'waitingOn')
            AND json_extract(f.value, '$.to') IS NOT NULL) AS "namesJson",
        (SELECT r.key FROM avalon_records r WHERE r.org_id = c.org_id AND r.key = ${toOf("project")}
          AND ${seenBy(sql, viewer)}) AS "filedUnder",
        (SELECT r.key FROM avalon_records r WHERE r.org_id = c.org_id AND r.register_id = 'clients'
          AND r.record_id = (SELECT x.party_id FROM avalon_records x WHERE x.org_id = c.org_id
            AND x.record_id = c.record_id AND x.register_id = 'contacts')
          AND ${seenBy(sql, viewer)}) AS "partyKey"
      FROM ${everyChange(sql, sql`org_id = ${orgId} AND seq IN ${sql.in(seqs)}`)} c
      LEFT JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
      LEFT JOIN avalon_docs d ON d.org_id = c.org_id AND d.record_id = c.record_id
      ${otherEnd(sql)}`
    ).map((row) => [row.seq, row] as const),
  );
  const dated = [...rows.values()].some((row) =>
    parseChanges(row.fieldsJson).some((one) => one.field === "due" || one.field === "date"),
  );
  const clock: TextClock = dated
    ? { zone: yield* ownerZone(orgId), locale: yield* textLocale(orgId) }
    : { zone: "UTC", locale: AVALON_TEXT_LOCALE };
  const undoable = viewer._tag === "ownerLevel";
  for (const { messageId, seq, total } of picked) {
    const receipt = receipts.get(messageId) ?? { count: total, items: [], more: 0 };
    const row = seq === null ? undefined : rows.get(seq);
    if (row !== undefined) {
      const made = changeOf(row);
      const item: AvalonTurnChange = {
        key: made.key,
        kind: kindOf(made.registerId),
        ...(row.partyKey === null ? {} : { party: row.partyKey }),
        title: made.title,
        what: whatOf(
          made,
          Option.getOrElse(decodeNames(row.namesJson ?? "{}"), () => ({})),
          row.filedUnder,
          clock,
        ),
        change: { agentId: AgentId.make(row.agentId), seq: made.seq },
        undoable: undoable && made.undo,
        undone: made.undone === true,
      };
      receipts.set(messageId, {
        ...receipt,
        items: [...receipt.items, item],
        more: receipt.count - receipt.items.length - 1,
      });
    } else receipts.set(messageId, receipt);
  }
  return receipts;
});
