import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { MemoryItemHead } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { keyRequestSql, typedSql } from "../chat/keySent.ts";
import { historyFloor, visibleToPeople } from "../chat/sharing.ts";
import { endedBy } from "../memory/frontMatter.ts";
import * as Memory from "../memory/Memory.ts";
import { CHAT_SOURCE, readableSources } from "../memory/quoteAccess.ts";
import { reaching } from "../memory/sensitivity.ts";
import { docSeenBy } from "../docs/access.ts";
import { parseVia } from "../spaceEngine/history/describe.ts";
import { ensureNotesSchema } from "../spaceEngine/notes/store.ts";
import { findSpaceRecordsWithUrl, systemWho, whoFor } from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { AVALON_OWNER_LEVEL, viewerOfPeople } from "../work/teamView.ts";
import { CHAT_ANSWER_TAGS, effectiveAudience, peopleBehind, turnChat } from "./Audience.ts";
import {
  storedWebFileFinder,
  storedWebMemoryReader,
  writtenByEarlierCleanTurn,
} from "./outsideLabels.ts";

type Turn = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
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

/**
 * An address a Space record or a person's note on one holds, as every one of `people` may read it
 * (the owner when undefined). A value counts only when a person wrote it, or an earlier turn that
 * had read nothing from outside; one a feed, an import or a coding agent wrote never does.
 */
const spaceAddress = Effect.fnUntraced(function* (
  turn: Turn,
  host: string,
  matchText: StoredAddressMatcher["matchText"],
  people: ReadonlyArray<string> | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const viewers =
    people === undefined
      ? [systemWho()]
      : yield* Effect.forEach(people, (person) => whoFor(turn.orgId, person));
  const cleanWriter = Effect.fnUntraced(function* (via: string) {
    const by = parseVia(via);
    if (by.kind === "direct") return "person" as const;
    if (by.kind !== "turn") return undefined;
    const [clean] = yield* sql`SELECT 1 FROM (SELECT ${by.wakeupId} AS wakeup_id) w
      WHERE ${writtenByEarlierCleanTurn(sql, turn, "w.wakeup_id")}`;
    return clean === undefined ? undefined : ("turn" as const);
  });
  for (const { id, cKind } of yield* findSpaceRecordsWithUrl(turn.orgId, host)) {
    const rows = yield* Effect.forEach(viewers, (who) => store.record(turn.orgId, who, id));
    const [first] = rows;
    if (first === undefined || rows.some((row) => row === undefined)) continue;
    const history = (yield* store.history(turn.orgId, systemWho(), id)) ?? [];
    for (const { name } of Object.values(cKind.fields)) {
      const texts = [first.cells[name]]
        .flat()
        .filter(
          (text): text is string =>
            typeof text === "string" &&
            text.toLowerCase().includes(host) &&
            rows.every((row) => [row?.cells[name]].flat().includes(text)),
        );
      if (texts.length === 0) continue;
      const wrote = history.findLast((change) => name in change.became);
      const writer = wrote === undefined ? undefined : yield* cleanWriter(wrote.via);
      if (writer === undefined) continue;
      for (const text of texts) {
        const found = matchText(text, writer === "person");
        if (found !== undefined) return found;
      }
    }
  }
  yield* ensureNotesSchema();
  const notes = yield* sql<{ recordId: string; body: string }>`
    SELECT record_id AS "recordId", body FROM avalon_engine_record_notes
    WHERE org_id = ${turn.orgId} AND removed_at IS NULL AND author_kind = 'person'
      AND instr(lower(body), ${host}) > 0
    ORDER BY created_at DESC`;
  for (const note of notes) {
    const found = matchText(note.body, true);
    if (found === undefined) continue;
    const seen = yield* Effect.forEach(viewers, (who) =>
      store.record(turn.orgId, who, note.recordId),
    );
    if (seen.every((row) => row !== undefined)) return found;
  }
  return undefined;
});

/** A doc version a person wrote by hand: a section they edited, or an agent's character on its page. */
const handWrittenSql = (v: string) =>
  `(${v}.actor_kind = 'person' AND NOT ${keyRequestSql(`${v}.origin_key`)}
    AND (${v}.origin_key LIKE 'person-edit:%' OR ${v}.origin_key LIKE '${STORED_ID.characterSet}%'))`;

/**
 * The address a memory note's quote names, when the cited message's own typed words name it too: a
 * quote can be cut short of the address they wrote. Everyone in `readers` must be able to open
 * that message, as for showing a quote (`readableSources`).
 */
const quotedAddress = Effect.fnUntraced(function* (
  orgId: AvalonOrgId,
  head: MemoryItemHead,
  { matchText, splitMessage }: StoredAddressMatcher,
  readers: ReadonlyArray<string>,
) {
  const found = matchText(splitMessage(head.quote ?? "").typedText, true);
  const messageId = CHAT_SOURCE.exec(head.source)?.[2];
  if (found === undefined || messageId === undefined || readers.length === 0) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [said] = yield* sql<{ body: string }>`SELECT m.body FROM avalon_messages m
    WHERE m.org_id = ${orgId} AND m.message_id = ${messageId} AND m.status = 'posted'
      AND m.kind = 'text' AND ${sql.literal(typedSql("m"))}`;
  if (said === undefined || matchText(splitMessage(said.body).typedText, true) === undefined)
    return undefined;
  for (const person of readers)
    if (!(yield* readableSources(orgId, person, [head.source])).has(head.source)) return undefined;
  return found;
});

/**
 * Checks whether an address matching `matcher` appears verbatim in the company's own stored
 * material that `turn` can read: earlier chat messages in chats it reads, Space records and
 * the notes on them, docs, files, and memory.
 */
export const findStoredWebAddress = Effect.fn("AvalonOutsideContent.findStoredWebAddress")(
  function* (
    turn: Turn,
    matcher: StoredAddressMatcher,
    wakingMessageIds: ReadonlySet<string>,
  ): Effect.fn.Return<string | undefined, SqlError.SqlError, SqlClient.SqlClient> {
    const sql = yield* SqlClient.SqlClient;
    const { host, matchText, splitMessage } = matcher;
    const audience = yield* effectiveAudience(turn);
    const ownerOnly = audience === "owner_only";
    const behind = yield* peopleBehind(turn);
    const people = [...new Set([...(behind?.readers ?? []), ...(behind?.askers ?? [])])];
    const sharedBlocked =
      !ownerOnly && (behind === undefined || people.every((person) => behind.level.has(person)));

    const earlierClean = (column: string) => writtenByEarlierCleanTurn(sql, turn, column);

    // 1. Earlier chat messages this turn can read: a person's own typed text (`typedSql`; a card
    // tap's words are the agent's) or an agent message an earlier clean turn posted and nobody
    // edited since (an edit names no turn). System cards/notices never count.
    const typedText = sql.literal(`(${typedSql("m")} AND m.kind = 'text')`);
    const cleanChatMessage = sql`
    COALESCE(m.posting_wakeup_id, '') <> ${turn.wakeupId}
    AND COALESCE(m.source_wakeup_id, '') <> ${turn.wakeupId}
    AND (
      ${typedText}
      OR (
        m.author_kind = 'agent'
        AND m.edited_at IS NULL
        AND ${earlierClean("m.posting_wakeup_id")}
      )
    )`;
    const chatMessages = ownerOnly
      ? yield* sql<{ messageId: string; typed: number; body: string }>`
        SELECT m.message_id AS "messageId",
          CASE WHEN ${typedText} THEN 1 ELSE 0 END AS typed,
          m.body
        FROM avalon_messages m
        WHERE m.org_id = ${turn.orgId} AND m.status = 'posted'
          AND instr(lower(m.body), ${host}) > 0
          AND ${cleanChatMessage}
          AND (
            EXISTS (
              SELECT 1 FROM avalon_chat_members cm
              WHERE cm.org_id = m.org_id AND cm.chat_id = m.chat_id
                AND cm.principal_kind = 'agent' AND cm.agent_id = ${turn.agentId}
                AND cm.left_at IS NULL AND m.seq >= COALESCE(cm.joined_seq, 0)
            )
            OR EXISTS (
              SELECT 1 FROM avalon_events e
              WHERE e.org_id = m.org_id AND e.agent_id = ${turn.agentId}
                AND e.wakeup_id = ${turn.wakeupId}
                AND e.tag IN ${sql.in(CHAT_ANSWER_TAGS)}
                AND json_extract(e.json, '$.chatId') = m.chat_id
            )
          )
        ORDER BY m.seq DESC`
      : yield* sql<{ messageId: string; typed: number; body: string }>`
        SELECT m.message_id AS "messageId",
          CASE WHEN ${typedText} THEN 1 ELSE 0 END AS typed,
          m.body
        FROM avalon_messages m
        WHERE m.org_id = ${turn.orgId} AND m.status = 'posted'
          AND instr(lower(m.body), ${host}) > 0
          AND ${cleanChatMessage}
          AND EXISTS (
            SELECT 1 FROM avalon_events e
            WHERE e.org_id = m.org_id AND e.agent_id = ${turn.agentId}
              AND e.wakeup_id = ${turn.wakeupId}
              AND e.tag IN ${sql.in(CHAT_ANSWER_TAGS)}
              AND json_extract(e.json, '$.chatId') = m.chat_id
          )
          AND m.seq >= ${historyFloor(sql, sql`m.org_id`, sql`m.chat_id`)}
          AND ${visibleToPeople(sql, "m")}
          AND NOT EXISTS (
            SELECT 1 FROM avalon_chat_members cm
            WHERE cm.org_id = m.org_id AND cm.chat_id = m.chat_id
              AND cm.principal_kind = 'agent' AND cm.agent_id = ${turn.agentId}
              AND cm.left_at IS NULL AND m.seq < COALESCE(cm.joined_seq, 0)
          )
        ORDER BY m.seq DESC`;
    for (const row of chatMessages) {
      if (wakingMessageIds.has(row.messageId)) continue;
      if (row.typed === 1) {
        const split = splitMessage(row.body);
        const found = matchText(split.typedText, true) ?? matchText(split.quotedText, false);
        if (found !== undefined) return found;
      } else {
        const found = matchText(row.body, false);
        if (found !== undefined) return found;
      }
    }

    // 2. Records in Spaces and the notes on them, then docs.
    if (!sharedBlocked) {
      const viewer = ownerOnly ? AVALON_OWNER_LEVEL : viewerOfPeople(people);
      const fromSpaces = yield* spaceAddress(
        turn,
        host,
        matchText,
        ownerOnly ? undefined : people,
      ).pipe(
        Effect.catchTags({
          PersistenceSqlError: (cause) =>
            Effect.logWarning("Avalon couldn't look for a web address in Spaces", cause).pipe(
              Effect.as(undefined),
            ),
        }),
      );
      if (fromSpaces !== undefined) return fromSpaces;

      const docVersions = yield* sql<{ recordId: string; body: string }>`
      SELECT v.record_id AS "recordId", v.body
      FROM avalon_doc_versions v
      JOIN avalon_docs r ON r.org_id = v.org_id AND r.record_id = v.record_id
      WHERE v.org_id = ${turn.orgId}
        AND v.outside_source IS NULL
        AND COALESCE(v.wakeup_id, '') <> ${turn.wakeupId}
        AND (
          (v.actor_kind = 'person' AND NOT ${sql.literal(keyRequestSql("v.origin_key"))})
          OR (v.actor_kind = 'agent' AND ${earlierClean("v.wakeup_id")})
        )
        AND instr(lower(v.body), ${host}) > 0
        AND ${docSeenBy(sql, viewer)}`;
      const judged = new Set<string>();
      for (const row of docVersions) {
        const link = matchText(row.body, false);
        if (link !== undefined) return link;
        const bare = matchText(row.body, true);
        if (bare === undefined || judged.has(row.recordId)) continue;
        judged.add(row.recordId);
        // Saved by hand, a version still carries what was there: whoever first put it in wrote it.
        const versions = yield* sql<{ body: string; byHand: number }>`SELECT v.body,
            CASE WHEN ${sql.literal(handWrittenSql("v"))} THEN 1 ELSE 0 END AS "byHand"
          FROM avalon_doc_versions v WHERE v.org_id = ${turn.orgId}
            AND v.record_id = ${row.recordId} AND instr(lower(v.body), ${host}) > 0
          ORDER BY v.version`;
        if (versions.find(({ body }) => matchText(body, true) !== undefined)?.byHand === 1)
          return bare;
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
            (text, allowBare = true) => matchText(text, allowBare),
          )
          .pipe(Effect.orElseSucceed(() => undefined));
        if (fromFiles !== undefined) return fromFiles;
      }
    }

    // 4. Memory items this turn can read (excluding outside-labelled, external/key-sent, and
    // current-turn or outside-read-turn items).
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
      SELECT item_id AS "itemId" FROM avalon_memory_labels
      WHERE org_id = ${turn.orgId} AND outside_source IS NOT NULL`;
      const outsideMemoryIds = new Set(outsideMemoryRows.map((row) => row.itemId));
      const sourceEvents = rawMemoryItems.flatMap(({ head }) =>
        head.source_event === undefined ? [] : [head.source_event],
      );
      const blockedSourceEvents = new Set<string>();
      if (sourceEvents.length > 0) {
        const taintedEvents = yield* sql<{ eventId: string }>`
        SELECT e.event_id AS "eventId"
        FROM avalon_events e
        WHERE e.org_id = ${turn.orgId} AND e.event_id IN ${sql.in(sourceEvents)}
          AND (
            e.wakeup_id = ${turn.wakeupId}
            OR EXISTS (
              SELECT 1 FROM avalon_event_outside o
              WHERE o.org_id = e.org_id AND o.event_id = e.event_id
            )
            OR (e.wakeup_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM avalon_wakeup_outside_reads w
              WHERE w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
            ))
          )`;
        for (const row of taintedEvents) blockedSourceEvents.add(row.eventId);
      }
      const now = yield* Clock.currentTimeMillis;
      const active = rawMemoryItems.filter(
        ({ head }) =>
          head.superseded_by === null &&
          !endedBy(head, now) &&
          head.trust !== "external" &&
          !outsideMemoryIds.has(head.id) &&
          (head.source_event === undefined || !blockedSourceEvents.has(head.source_event)),
      );
      const visibleItems = ownerOnly
        ? active
        : yield* reaching(turn.orgId, audience, active).pipe(Effect.orElseSucceed(() => []));
      const readers = people.length > 0 ? people : behind === undefined ? [] : [behind.owner];
      for (const { head, body } of visibleItems) {
        // An agent words a note, whoever's trust it carries. Only what it quotes is a person's.
        for (const text of [
          head.title,
          head.what ?? "",
          head.asker_wrote ?? "",
          ...head.links,
          body,
        ]) {
          const found = matchText(text, false);
          if (found !== undefined) return found;
        }
        const quoted = yield* quotedAddress(turn.orgId, head, matcher, readers).pipe(
          Effect.catchTags({
            PersistenceSqlError: (cause) =>
              Effect.logWarning("Avalon couldn't check a memory note's quote", cause).pipe(
                Effect.as(undefined),
              ),
          }),
        );
        if (quoted !== undefined) return quoted;
      }
    }

    return undefined;
  },
);
