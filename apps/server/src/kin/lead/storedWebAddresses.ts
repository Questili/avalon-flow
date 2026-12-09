import type { KinAgentId, KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { historyFloor, visibleToPeople } from "../chat/sharing.ts";
import { endedBy } from "../memory/frontMatter.ts";
import * as Memory from "../memory/Memory.ts";
import { reaching } from "../memory/sensitivity.ts";
import { listDef, sensitiveKeys } from "../work/registers.ts";
import { KIN_OWNER_LEVEL, seenBy, viewerOfPeople } from "../work/teamView.ts";
import { CHAT_ANSWER_TAGS, effectiveAudience, peopleBehind, turnChat } from "./Audience.ts";
import { storedWebFileFinder, storedWebMemoryReader } from "./outsideLabels.ts";

type Turn = {
  readonly orgId: KinOrgId;
  readonly agentId: KinAgentId;
  readonly wakeupId: string;
};

interface StoredAddressMatcher {
  readonly host: string;
  readonly matchText: (text: string, allowBare: boolean) => string | undefined;
  readonly splitMessage: (body: string) => {
    readonly typedText: string;
    readonly quotedText: string;
  };
}

const parseFieldsJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const collectFieldStrings = (
  value: unknown,
  out: Array<string>,
  skipKeys?: ReadonlySet<string>,
  depth = 0,
): void => {
  if (depth > 6 || value === null || value === undefined) return;
  if (typeof value === "string") {
    if (value !== "") out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectFieldStrings(item, out, undefined, depth + 1);
    return;
  }
  if (typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (skipKeys?.has(key)) continue;
      collectFieldStrings(entry, out, undefined, depth + 1);
    }
  }
};

/**
 * Checks whether an address matching `matcher` appears verbatim in the company's own stored
 * material that `turn` can read: earlier chat messages in chats it reads, client/deal/work
 * records and links, notes/comments/touches, docs, files, and memory.
 */
export const findStoredWebAddress = Effect.fn("KinOutsideContent.findStoredWebAddress")(function* (
  turn: Turn,
  matcher: StoredAddressMatcher,
  wakingMessageIds: ReadonlySet<string>,
): Effect.fn.Return<string | undefined, SqlError, SqlClient.SqlClient> {
  const sql = yield* SqlClient.SqlClient;
  const { host, matchText, splitMessage } = matcher;
  const audience = yield* effectiveAudience(turn);
  const ownerOnly = audience === "owner_only";
  const behind = yield* peopleBehind(turn);
  const people = [...new Set([...(behind?.readers ?? []), ...(behind?.askers ?? [])])];
  const sharedBlocked =
    !ownerOnly && (behind === undefined || people.every((person) => behind.level.has(person)));

  // 1. Earlier chat messages in chats this turn can read (excluding anything posted in this turn
  // or by an outside-read agent turn, so outside text cannot launder a new URL through chat).
  const cleanChatMessage = sql`
    COALESCE(m.posting_wakeup_id, '') <> ${turn.wakeupId}
    AND COALESCE(m.source_wakeup_id, '') <> ${turn.wakeupId}
    AND (
      m.author_kind <> 'agent'
      OR m.posting_wakeup_id IS NULL
      OR NOT EXISTS (
        SELECT 1 FROM kin_wakeup_outside_reads o
        WHERE o.org_id = m.org_id AND o.wakeup_id = m.posting_wakeup_id
      )
    )`;
  const chatMessages = ownerOnly
    ? yield* sql<{ messageId: string; authorKind: string; body: string }>`
        SELECT m.message_id AS "messageId", m.author_kind AS "authorKind", m.body
        FROM kin_messages m
        WHERE m.org_id = ${turn.orgId} AND m.status = 'posted'
          AND instr(lower(m.body), ${host}) > 0
          AND ${cleanChatMessage}
          AND (
            EXISTS (
              SELECT 1 FROM kin_chat_members cm
              WHERE cm.org_id = m.org_id AND cm.chat_id = m.chat_id
                AND cm.principal_kind = 'agent' AND cm.agent_id = ${turn.agentId}
                AND cm.left_at IS NULL AND m.seq >= COALESCE(cm.joined_seq, 0)
            )
            OR EXISTS (
              SELECT 1 FROM kin_events e
              WHERE e.org_id = m.org_id AND e.agent_id = ${turn.agentId}
                AND e.wakeup_id = ${turn.wakeupId}
                AND e.tag IN ${sql.in(CHAT_ANSWER_TAGS)}
                AND json_extract(e.json, '$.chatId') = m.chat_id
            )
          )
        ORDER BY m.seq DESC`
    : yield* sql<{ messageId: string; authorKind: string; body: string }>`
        SELECT m.message_id AS "messageId", m.author_kind AS "authorKind", m.body
        FROM kin_messages m
        WHERE m.org_id = ${turn.orgId} AND m.status = 'posted'
          AND instr(lower(m.body), ${host}) > 0
          AND ${cleanChatMessage}
          AND EXISTS (
            SELECT 1 FROM kin_events e
            WHERE e.org_id = m.org_id AND e.agent_id = ${turn.agentId}
              AND e.wakeup_id = ${turn.wakeupId}
              AND e.tag IN ${sql.in(CHAT_ANSWER_TAGS)}
              AND json_extract(e.json, '$.chatId') = m.chat_id
          )
          AND m.seq >= ${historyFloor(sql, sql`m.org_id`, sql`m.chat_id`)}
          AND ${visibleToPeople(sql, "m")}
          AND NOT EXISTS (
            SELECT 1 FROM kin_chat_members cm
            WHERE cm.org_id = m.org_id AND cm.chat_id = m.chat_id
              AND cm.principal_kind = 'agent' AND cm.agent_id = ${turn.agentId}
              AND cm.left_at IS NULL AND m.seq < COALESCE(cm.joined_seq, 0)
          )
        ORDER BY m.seq DESC`;
  for (const row of chatMessages) {
    if (wakingMessageIds.has(row.messageId)) continue;
    if (row.authorKind === "human") {
      const split = splitMessage(row.body);
      const found = matchText(split.typedText, true) ?? matchText(split.quotedText, false);
      if (found !== undefined) return found;
    } else {
      const found = matchText(row.body, false);
      if (found !== undefined) return found;
    }
  }

  // 2. Records (clients, deals, projects, tasks, contacts, docs, lists), links, notes/comments, touches, docs.
  if (!sharedBlocked) {
    const viewer = ownerOnly ? KIN_OWNER_LEVEL : viewerOfPeople(people);
    const cleanRecord = sql`
      NOT EXISTS (
        SELECT 1 FROM kin_record_changes c
        JOIN kin_event_outside o
          ON o.org_id = c.org_id AND o.event_id = 'record-change:' || c.record_id || ':' || c.seq
        WHERE c.org_id = r.org_id AND c.record_id = r.record_id AND c.actor_kind = 'agent'
          AND c.seq > COALESCE(r.outside_cleared_seq, 0)
      )
      AND NOT EXISTS (
        SELECT 1 FROM kin_record_changes c
        WHERE c.org_id = r.org_id AND c.record_id = r.record_id AND c.wakeup_id = ${turn.wakeupId}
      )`;

    const recordLinks = yield* sql<{ target: string }>`
      SELECT l.target
      FROM kin_record_links l
      JOIN kin_records r ON r.org_id = l.org_id AND r.record_id = l.record_id
      WHERE l.org_id = ${turn.orgId} AND l.kind = 'url'
        AND instr(lower(l.target), ${host}) > 0
        AND ${seenBy(sql, viewer)}
        AND ${cleanRecord}`;
    for (const row of recordLinks) {
      const found = matchText(row.target, true);
      if (found !== undefined) return found;
    }

    const records = yield* sql<{
      registerId: string;
      title: string;
      notes: string;
      fieldsJson: string;
    }>`
      SELECT r.register_id AS "registerId", r.title, r.notes, r.fields_json AS "fieldsJson"
      FROM kin_records r
      WHERE r.org_id = ${turn.orgId}
        AND (
          instr(lower(r.title), ${host}) > 0
          OR instr(lower(r.notes), ${host}) > 0
          OR instr(lower(r.fields_json), ${host}) > 0
        )
        AND ${seenBy(sql, viewer)}
        AND ${cleanRecord}`;
    const hiddenByRegister = new Map<string, ReadonlySet<string> | null>();
    for (const row of records) {
      const fromText = matchText(row.title, true) ?? matchText(row.notes, true);
      if (fromText !== undefined) return fromText;
      if (row.fieldsJson.toLowerCase().includes(host)) {
        const parsed = parseFieldsJson(row.fieldsJson);
        if (Option.isNone(parsed)) continue;
        let hidden: ReadonlySet<string> | null | undefined;
        if (!ownerOnly) {
          hidden = hiddenByRegister.get(row.registerId);
          if (hidden === undefined) {
            const def = yield* listDef(turn.orgId, row.registerId);
            hidden = def === undefined ? null : new Set(sensitiveKeys(def));
            hiddenByRegister.set(row.registerId, hidden);
          }
          if (hidden === null) continue;
        }
        const strings: Array<string> = [];
        collectFieldStrings(parsed.value, strings, hidden ?? undefined);
        for (const value of strings) {
          const found = matchText(value, true);
          if (found !== undefined) return found;
        }
      }
    }

    const comments = yield* sql<{ body: string }>`
      SELECT c.body
      FROM kin_record_comments c
      JOIN kin_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
      WHERE c.org_id = ${turn.orgId} AND c.removed_at IS NULL
        AND c.outside_source IS NULL
        AND instr(lower(c.body), ${host}) > 0
        AND ${seenBy(sql, viewer)}`;
    for (const row of comments) {
      const found = matchText(row.body, true);
      if (found !== undefined) return found;
    }

    const touches = yield* sql<{ note: string }>`
      SELECT t.note
      FROM kin_client_touches t
      JOIN kin_records r ON r.org_id = t.org_id AND r.record_id = t.party_id
      WHERE t.org_id = ${turn.orgId} AND t.removed_at IS NULL
        AND (
          t.logged_by_kind = 'person'
          OR t.created_at < COALESCE(
            (SELECT w.started_at FROM kin_wakeups w WHERE w.org_id = t.org_id AND w.wakeup_id = ${turn.wakeupId}),
            0
          )
        )
        AND instr(lower(t.note), ${host}) > 0
        AND ${seenBy(sql, viewer)}`;
    for (const row of touches) {
      const found = matchText(row.note, true);
      if (found !== undefined) return found;
    }

    const docVersions = yield* sql<{ body: string }>`
      SELECT v.body
      FROM kin_doc_versions v
      JOIN kin_records r ON r.org_id = v.org_id AND r.record_id = v.record_id
      WHERE v.org_id = ${turn.orgId} AND r.register_id = 'docs'
        AND v.outside_source IS NULL
        AND COALESCE(v.wakeup_id, '') <> ${turn.wakeupId}
        AND instr(lower(v.body), ${host}) > 0
        AND ${seenBy(sql, viewer)}
        AND v.version = (
          SELECT MAX(w.version) FROM kin_doc_versions w
          WHERE w.org_id = v.org_id AND w.record_id = v.record_id
        )`;
    for (const row of docVersions) {
      const found = matchText(row.body, true);
      if (found !== undefined) return found;
    }

    // 3. Company files this turn can read.
    const fileFinder = yield* storedWebFileFinder;
    const filePeople =
      people.length > 0 ? people : ownerOnly && behind !== undefined ? [behind.owner] : [];
    if (fileFinder !== undefined && filePeople.length > 0) {
      const chat = yield* turnChat(turn);
      const fromFiles = yield* fileFinder
        .findWebAddress(
          turn.orgId,
          {
            _tag: "agent",
            agentId: turn.agentId,
            people: filePeople,
            wakeupId: turn.wakeupId,
            chatId: chat?.chatId,
          },
          host,
          (text) => matchText(text, true),
        )
        .pipe(Effect.orElseSucceed(() => undefined));
      if (fromFiles !== undefined) return fromFiles;
    }
  }

  // 4. Memory items this turn can read.
  const memoryOption = yield* Effect.serviceOption(Memory.Memory);
  const memoryReader = yield* storedWebMemoryReader;
  const rawMemoryItems = Option.isSome(memoryOption)
    ? ((yield* memoryOption.value.snapshotItems(turn.orgId)) ??
      (yield* memoryOption.value.items(turn.orgId).pipe(Effect.orElseSucceed(() => []))))
    : memoryReader !== undefined
      ? yield* memoryReader.currentItems(turn.orgId).pipe(Effect.orElseSucceed(() => []))
      : [];
  if (rawMemoryItems.length > 0) {
    const outsideMemoryRows = yield* sql<{ itemId: string }>`
      SELECT item_id AS "itemId" FROM kin_memory_labels
      WHERE org_id = ${turn.orgId} AND outside_source IS NOT NULL`;
    const outsideMemoryIds = new Set(outsideMemoryRows.map((row) => row.itemId));
    const now = yield* Clock.currentTimeMillis;
    const active = rawMemoryItems.filter(
      ({ head }) =>
        head.superseded_by === null && !endedBy(head, now) && !outsideMemoryIds.has(head.id),
    );
    const visibleItems = ownerOnly
      ? active
      : yield* reaching(turn.orgId, audience, active).pipe(Effect.orElseSucceed(() => []));
    for (const item of visibleItems) {
      const fields = [item.head.title, item.head.what ?? "", ...item.head.links, item.body];
      for (const text of fields) {
        const found = matchText(text, true);
        if (found !== undefined) return found;
      }
    }
  }

  return undefined;
});
