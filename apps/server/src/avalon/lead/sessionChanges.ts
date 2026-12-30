import { ownerSessionAudience, ownerSessionWake } from "./sessionAudience.ts";
import type { AvalonAgentId, AvalonOrgId, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { docSensitiveNow } from "../docs/docRules.ts";
import { Memory } from "../memory/Memory.ts";
import { accessSql } from "../people/AvalonAccess.ts";
import { turnChat } from "./Audience.ts";
import { latestSpaceChangeSeq } from "../spaceEngine/brief/index.ts";
import { countSpaceChanges, recentChanges } from "../spaceEngine/history/recent.ts";
import { ensureNotesSchema } from "../spaceEngine/notes/store.ts";
import { EVERYTHING } from "../spaceEngine/waits/query.ts";
import { parseChanges } from "../work/recordRows.ts";
import {
  changeNoteLine,
  chatClock,
  SESSION_CHANGES_CAP,
  type ChangeNote,
  type StandingRuleChange,
} from "./LeadPrompt.ts";
import type { SessionDefinitions } from "./sessionDefinitions.ts";
import { cappedText, encoded } from "./quote.ts";

// A write stamped before the cursor can commit after it.
const CHANGE_TIME_MARGIN_MS = 5_000;
const CHANGE_ROWS_LIMIT = SESSION_CHANGES_CAP * 4 + 1;

class SessionChangesNotOwnerChat extends Schema.TaggedError<SessionChangesNotOwnerChat>()(
  "SessionChangesNotOwnerChat",
  {},
) {}

class SessionChangesSourceFailed extends Schema.TaggedError<SessionChangesSourceFailed>()(
  "SessionChangesSourceFailed",
  {
    source: Schema.String,
    cause: Schema.Defect(),
  },
) {}

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const isSessionChangesSourceFailed = Schema.is(SessionChangesSourceFailed);

const source = <A, E, R>(name: string, read: Effect.Effect<A, E, R>) =>
  read.pipe(
    Effect.catchCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
      const known = Cause.findErrorOption(cause);
      return Effect.fail(
        Option.isSome(known) && isSessionChangesSourceFailed(known.value)
          ? known.value
          : new SessionChangesSourceFailed({ source: name, cause }),
      );
    }),
  );

export interface Cursor {
  readonly changeSeq: number;
  readonly spaceSeq: number;
  readonly at: number;
  readonly memoryHead: string | null;
  readonly chatSeq: number;
  readonly chatId: string | null;
  readonly chatChangeSeq: number;
  readonly chatVersions: ReadonlyArray<{
    readonly id: string;
    readonly seq: number;
    readonly changeSeq: number;
  }>;
}

export interface OverflowGroup {
  readonly list: string;
  readonly who: string;
  readonly count: number;
  readonly source?: "memory" | "chat" | "pulse" | "definition";
}

const CHAT_CURSOR_LIMIT = 1_000;

export const readCursor = Effect.fn("AvalonSessionChanges.cursor")(function* (
  orgId: AvalonOrgId,
  chatId: string | null,
  memoryHead: string | null,
  agentId?: AvalonAgentId,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* Clock.currentTimeMillis;
  const spaceSeq = yield* latestSpaceChangeSeq(orgId);
  const [docs] = yield* sql<{ seq: number | null }>`SELECT MAX(seq) AS seq FROM avalon_doc_changes
    WHERE org_id = ${orgId}`;
  const chatVersions = yield* sql<Cursor["chatVersions"][number]>`
    SELECT c.chat_id AS id, c.last_seq AS seq, c.change_seq AS "changeSeq" FROM avalon_chats c
    WHERE c.org_id = ${orgId} AND (c.chat_id = ${chatId} OR EXISTS (
      SELECT 1 FROM avalon_chat_members m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
        AND m.agent_id = ${agentId ?? null} AND m.left_at IS NULL))
    ORDER BY c.chat_id LIMIT ${CHAT_CURSOR_LIMIT + 1}`;
  if (chatVersions.length > CHAT_CURSOR_LIMIT)
    return yield* new SessionChangesSourceFailed({
      source: "chat cursor",
      cause: "Too many chats",
    });
  const chat = chatVersions.find(({ id }) => id === chatId);
  return {
    changeSeq: docs?.seq ?? 0,
    spaceSeq,
    at,
    memoryHead,
    chatId,
    chatSeq: chat?.seq ?? 0,
    chatChangeSeq: chat?.changeSeq ?? 0,
    chatVersions,
  } satisfies Cursor;
});

export const captureChatCursor = Effect.fn("AvalonSessionChanges.captureChatCursor")(function* (
  turn: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly wakeupId: AvalonWakeupId;
  },
  cursor: Pick<Cursor, "chatId" | "chatSeq" | "chatChangeSeq">,
) {
  const sql = yield* SqlClient.SqlClient;
  const held = yield* sql<{ seq: number; changeSeq: number; edited: number }>`
    SELECT m.seq, m.change_seq AS "changeSeq",
      (m.edited_at IS NOT NULL OR m.deleted_at IS NOT NULL OR m.withdrawn_json IS NOT NULL) AS edited
    FROM avalon_messages m
    WHERE m.org_id = ${turn.orgId} AND m.chat_id = ${cursor.chatId}
      AND (m.posting_wakeup_id = ${turn.wakeupId}
        OR m.message_id IN (SELECT json_extract(e.json, '$.messageId') FROM avalon_events e
          WHERE e.org_id = m.org_id AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}
            AND e.tag IN ('chat.message', 'widget.action') AND json_extract(e.json, '$.chatId') = m.chat_id))
    ORDER BY m.change_seq LIMIT ${CHANGE_ROWS_LIMIT}`;
  if (held.length === CHANGE_ROWS_LIMIT)
    return yield* new SessionChangesSourceFailed({
      source: "chat capture",
      cause: "Too many held messages",
    });
  return {
    chatSeq: held.reduce((seq, message) => Math.max(seq, message.seq), 0),
    chatChangeSeq: cursor.chatChangeSeq,
    heldChatChanges: held
      .filter(({ edited, changeSeq }) => edited === 0 && changeSeq > cursor.chatChangeSeq)
      .map(({ changeSeq }) => changeSeq),
  };
});

interface Input {
  readonly ownerWakeupId?: string;
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly chatId: string;
  readonly definitions?: {
    readonly before: SessionDefinitions;
    readonly after: SessionDefinitions;
    readonly standingCount: number;
  };
  readonly sessionWakeupIds: ReadonlyArray<AvalonWakeupId>;
  readonly from: Cursor;
  readonly to: Cursor;
  readonly now: number;
  readonly zone: string;
}

interface Line {
  readonly at: number;
  readonly list: string;
  readonly who: string;
  readonly source?: OverflowGroup["source"];
  readonly text?: string | undefined;
  readonly count?: number;
}

interface Speaker {
  readonly actorKind: string | null;
  readonly actorId: string | null;
  readonly person: string | null;
  readonly access: string | null;
  readonly agent: string | null;
}

const speakerColumns = (sql: SqlClient.SqlClient) => sql`
  p.display_name AS person, ${sql.literal(accessSql("p"))} AS access, a.display_name AS agent`;

// Words under eval: change them only with the carry cases.
const whoOf = (row: Speaker, agentId: AvalonAgentId, via?: string, chat?: string | null) => {
  if (via === "worker") return "your task";
  if (row.actorKind === "agent")
    return row.actorId === agentId
      ? chat === undefined
        ? "you"
        : `you, in ${cappedText(chat ?? "another chat", 120)}`
      : `${cappedText(row.agent ?? "unknown", 120)} (agent)`;
  if (row.actorKind !== "person") return "Avalon Flow";
  const name = cappedText(row.person ?? "someone", 120);
  return row.access === "owner"
    ? `${name} (owner)`
    : row.access === "co_owner"
      ? `${name} (co-owner)`
      : name;
};

const outsideWords = (subject: string, when: string, coding: boolean) =>
  `${subject}: changed from outside content${coding ? " (a coding agent)" : ""}, ${when}; its words aren't shown here`;
const editedChatWords = (title: string, count: number) =>
  `${title}: ${count} message${count === 1 ? "" : "s"} edited or withdrawn`;
const sensitiveWords = (subject: string, when: string, who: string) =>
  `${subject}: changed by ${who}, ${when}; a sensitive entry, not shown here`;

const fieldWords = (field: string, from: string | null, to: string | null) =>
  field === "body" || field === "notes"
    ? `${field} edited`
    : field === "version"
      ? `edited, version ${from ?? "none"} → ${to ?? "cleared"}`
      : `${cappedText(field, 80)} → ${to === null ? "cleared" : encoded(cappedText(to, 160))}`;

/** What changed in Spaces since, but for what this session's own turns did. */
const spaceChanges = Effect.fn("AvalonSessionChanges.spaces")(function* (input: Input) {
  const stretch = {
    orgId: input.orgId,
    after: input.from.spaceSeq,
    upTo: input.to.spaceSeq,
    except: input.sessionWakeupIds,
  };
  const { items } = yield* recentChanges({
    ...stretch,
    who: EVERYTHING,
    limit: CHANGE_ROWS_LIMIT,
  });
  const lines = items.toReversed().map(({ entry, spaceName, outside }): Line => {
    const when = chatClock(entry.at, input.now, input.zone);
    const who =
      entry.who === null
        ? "Avalon Flow"
        : entry.who.id === input.agentId
          ? "you, in another chat"
          : `${cappedText(entry.who.name, 120)}${entry.via?.kind === "agent" ? " (agent)" : ""}`;
    const list = cappedText(spaceName, 120);
    const title = encoded(cappedText(entry.record.title, 160));
    const words =
      entry.changes.length === 0
        ? entry.op === "add"
          ? "created"
          : entry.op === "reverse"
            ? "reversed"
            : "changed"
        : entry.changes
            .map((one) =>
              one.long ? `${one.label} edited` : fieldWords(one.label, one.from, one.to),
            )
            .join(", ");
    return {
      at: entry.at,
      list,
      who: outside ? "outside content" : who,
      text: outside
        ? outsideWords(`${entry.record.id} (${list})`, when, false)
        : `${entry.record.id} ${title} (${list}): ${entry.op === "add" ? "created" : words} by ${who}, ${when}`,
    };
  });
  const rest = (yield* countSpaceChanges(stretch)) - items.length;
  return rest <= 0
    ? lines
    : [
        { at: lines[0]?.at ?? input.to.at, list: "Spaces", who: "various authors", count: rest },
        ...lines,
      ];
});

const docChanges = Effect.fn("AvalonSessionChanges.docs")(function* (input: Input) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, agentId, from, to, sessionWakeupIds } = input;
  const own =
    sessionWakeupIds.length === 0
      ? sql`0`
      : sql`(c.actor_kind = 'agent' AND c.actor_id IS ${agentId} AND c.wakeup_id IS NOT NULL
          AND c.wakeup_id IN ${sql.in(sessionWakeupIds)})`;
  const rows = yield* sql<
    Speaker & {
      key: string;
      title: string;
      at: number;
      kind: string;
      fields: string;
      via: string;
      chat: string | null;
      sensitive: number;
      coding: number;
      outside: number;
      total: number;
    }
  >`SELECT r.key, r.title, c.at, c.kind, c.fields_json AS fields, c.via, h.title AS chat,
      c.actor_kind AS "actorKind", c.actor_id AS "actorId", ${speakerColumns(sql)},
      ${docSensitiveNow(sql)} AS sensitive, c.coding_agent_key IS NOT NULL AS coding,
      EXISTS (SELECT 1 FROM avalon_doc_changes d LEFT JOIN avalon_event_outside o ON o.org_id = d.org_id
          AND o.event_id = 'record-change:' || d.record_id || ':' || d.seq
        WHERE d.org_id = c.org_id AND d.record_id = c.record_id AND d.seq <= c.seq
          AND (d.coding_agent_key IS NOT NULL OR d.via = 'github' OR o.event_id IS NOT NULL)) AS outside,
      COUNT(*) OVER () AS total
    FROM avalon_doc_changes c JOIN avalon_docs r USING (org_id, record_id)
    LEFT JOIN avalon_people p ON p.org_id = c.org_id AND c.actor_kind = 'person' AND p.person_id = c.actor_id
    LEFT JOIN avalon_agents a ON a.org_id = c.org_id AND c.actor_kind = 'agent' AND a.agent_id = c.actor_id
    LEFT JOIN avalon_chats h ON h.org_id = c.org_id AND h.chat_id = c.chat_id
    WHERE c.org_id = ${orgId} AND c.seq > ${from.changeSeq} AND c.seq <= ${to.changeSeq} AND NOT ${own}
    ORDER BY c.seq DESC LIMIT ${CHANGE_ROWS_LIMIT}`;
  const lines = rows.toReversed().map((row): Line => {
    const who = whoOf(row, agentId, row.via, row.chat);
    const when = chatClock(row.at, input.now, input.zone);
    const words = parseChanges(row.fields).map((one) => fieldWords(one.field, one.from, one.to));
    return {
      at: row.at,
      list: "Docs",
      who: row.outside === 1 ? "outside content" : who,
      text:
        row.outside === 1
          ? outsideWords(`${row.key} (Docs)`, when, row.coding === 1)
          : row.sensitive === 1
            ? sensitiveWords(`${row.key} (Docs)`, when, who)
            : `${row.key} ${encoded(cappedText(row.title, 160))} (Docs): ${row.kind === "created" || words.length === 0 ? row.kind : words.join(", ")} by ${who}, ${when}`,
    };
  });
  return withRemainder(lines, rows, "Docs");
});

/** Notes added to or taken off records and docs. Their words stay where they were written. */
const noteChanges = Effect.fn("AvalonSessionChanges.notes")(function* (input: Input) {
  yield* ensureNotesSchema();
  const sql = yield* SqlClient.SqlClient;
  const { orgId, agentId, from, to } = input;
  const lower = from.at - CHANGE_TIME_MARGIN_MS;
  const rows = yield* sql<
    Speaker & { on: string; at: number; activity: string; coding: number; total: number }
  >`WITH notes AS (
      SELECT i.id AS name, n.author_kind, n.author_id, n.coding_agent_key, n.created_at,
        n.removed_at, n.removed_by_kind, n.removed_by_id
      FROM avalon_engine_record_notes n JOIN avalon_engine_ids i ON i.org_id = n.org_id AND i.id = n.record_id
      WHERE n.org_id = ${orgId}
      UNION ALL
      SELECT d.key, n.author_kind, n.author_id, n.coding_agent_key, n.created_at,
        n.removed_at, n.removed_by_kind, n.removed_by_id
      FROM avalon_doc_comments n JOIN avalon_docs d USING (org_id, record_id) WHERE n.org_id = ${orgId}
    ), activity AS (
      SELECT name, created_at AS at, author_kind AS kind, author_id AS id, coding_agent_key,
        'note added' AS activity FROM notes WHERE created_at > ${lower} AND created_at <= ${to.at}
      UNION ALL
      SELECT name, removed_at, removed_by_kind, removed_by_id, coding_agent_key, 'note removed'
      FROM notes WHERE removed_at > ${lower} AND removed_at <= ${to.at}
    )
    SELECT c.name AS "on", c.at, c.activity, c.kind AS "actorKind", c.id AS "actorId",
      ${speakerColumns(sql)}, c.coding_agent_key IS NOT NULL AS coding, COUNT(*) OVER () AS total
    FROM activity c
    LEFT JOIN avalon_people p ON p.org_id = ${orgId} AND c.kind = 'person' AND p.person_id = c.id
    LEFT JOIN avalon_agents a ON a.org_id = ${orgId} AND c.kind = 'agent' AND a.agent_id = c.id
    ORDER BY c.at DESC, c.name, c.activity LIMIT ${CHANGE_ROWS_LIMIT}`;
  const lines = rows.toReversed().map((row): Line => {
    const who = whoOf(row, agentId);
    const when = chatClock(row.at, input.now, input.zone);
    return {
      at: row.at,
      list: "Notes",
      who: row.coding === 1 ? "outside content" : who,
      text:
        row.coding === 1
          ? outsideWords(row.on, when, true)
          : `${row.on}: ${row.activity} by ${who}, ${when}`,
    };
  });
  return withRemainder(lines, rows, "Notes");
});

const withRemainder = (
  lines: Line[],
  rows: ReadonlyArray<{ at: number; total: number }>,
  list: string,
) => {
  const row = rows[0];
  if (row !== undefined && row.total > rows.length)
    lines.unshift({ at: row.at, list, who: "various authors", count: row.total - rows.length });
  return lines;
};

const memoryChanges = Effect.fn("AvalonSessionChanges.memory")(function* (input: Input) {
  const { orgId, agentId, from, to } = input;
  if (from.memoryHead === to.memoryHead || from.memoryHead === null || to.memoryHead === null)
    return [];
  const memory = yield* Memory;
  // `kin(`: commits from before the rename.
  const own = new Set(
    input.sessionWakeupIds.flatMap((id) =>
      ["avalon", "kin"].map((writer) => `${writer}(${agentId}): wake-up ${id}`),
    ),
  );
  if (memory.changedItems === undefined)
    return yield* new SessionChangesSourceFailed({ source: "memory", cause: "No history reader" });
  const { items, overflow } = yield* memory.changedItems(orgId, from.memoryHead, to.memoryHead, {
    limit: SESSION_CHANGES_CAP + 1,
    excludeSubjects: own,
  });
  const sql = yield* SqlClient.SqlClient;
  const chats = new Map<string, string>();
  const lines: Line[] = [];
  let missing = 0;
  for (const { path, at, subject, coding, head } of items) {
    if (head === undefined) {
      missing++;
      continue;
    }
    const when = chatClock(at, input.now, input.zone);
    let who = /: owner /.test(subject) ? "the owner in Memory" : "Avalon Flow";
    const writer = /^(?:avalon|kin)\(([^)]+)\): wake-up (\S+)$/.exec(subject);
    if (writer?.[1] === agentId && writer[2] !== undefined) {
      const ownTurn = writer[2];
      if (!chats.has(ownTurn)) {
        const origin = yield* turnChat({ orgId, agentId, wakeupId: ownTurn });
        const [chat] = yield* sql<{ title: string | null }>`SELECT title FROM avalon_chats
          WHERE org_id = ${orgId} AND chat_id = ${origin?.chatId ?? null} LIMIT 1`;
        chats.set(ownTurn, cappedText(chat?.title ?? "another chat", 120));
      }
      who = `you, in ${chats.get(ownTurn)}`;
    } else if (writer?.[1] !== undefined) {
      const [other] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_agents
        WHERE org_id = ${orgId} AND agent_id = ${writer[1]} LIMIT 1`;
      if (other !== undefined) who = `${cappedText(other.name, 120)} (agent)`;
    }
    const outside = coding || head.trust === "external";
    const text = outside
      ? outsideWords(`${head.id} (Memory)`, when, coding)
      : head.sensitive
        ? sensitiveWords(`${head.id} (Memory)`, when, who)
        : `memory ${encoded(head.title, true)} (${cappedText(path, 160)}): edited by ${who}, ${when}`;
    lines.push({
      at,
      text,
      who: outside ? "outside content" : who,
      list: "Memory",
      source: "memory",
    });
  }
  if (overflow + missing > 0)
    lines.push({ at: to.at, who: "", list: "Memory", source: "memory", count: overflow + missing });
  return lines;
});

const overflowKey = ({ source, list, who }: Line) => JSON.stringify([source, list, who]);

const chatChanges = Effect.fn("AvalonSessionChanges.chats")(function* (input: Input) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, agentId, chatId, from, to } = input;
  const before = yield* encodeJson(from.chatVersions);
  const after = yield* encodeJson(to.chatVersions);
  const versions = sql`
    SELECT json_extract(next.value, '$.id') AS id,
      COALESCE(json_extract(prior.value, '$.seq'), 0) AS beforeSeq,
      COALESCE(json_extract(prior.value, '$.changeSeq'), 0) AS beforeChange,
      json_extract(next.value, '$.changeSeq') AS afterChange
    FROM json_each(${after}) next
    LEFT JOIN json_each(${before}) prior
      ON json_extract(prior.value, '$.id') = json_extract(next.value, '$.id')
  `;
  const messages = yield* sql<
    Speaker & { title: string | null; chatId: string; at: string; count: number }
  >`WITH versions AS (${versions})
    SELECT c.title, c.chat_id AS "chatId", m.author_kind AS "actorKind",
      COALESCE(m.author_person_id, m.author_agent_id) AS "actorId",
      ${speakerColumns(sql)}, MAX(m.created_at) AS at, COUNT(*) AS count
    FROM versions v JOIN avalon_chats c ON c.org_id = ${orgId} AND c.chat_id = v.id
    JOIN avalon_messages m USING (org_id, chat_id)
    LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.author_person_id
    LEFT JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.author_agent_id
    WHERE c.chat_id <> ${chatId} AND m.author_agent_id IS NOT ${agentId} AND m.status = 'posted'
      AND m.change_seq > v.beforeChange AND m.change_seq <= v.afterChange AND m.seq > v.beforeSeq
    GROUP BY c.chat_id, m.author_kind, "actorId" ORDER BY c.chat_id, MIN(m.seq)
    LIMIT ${CHANGE_ROWS_LIMIT}`;
  if (messages.length === CHANGE_ROWS_LIMIT)
    return yield* new SessionChangesSourceFailed({
      source: "chats",
      cause: "Too many chat authors",
    });
  const chats = new Map<string, { title: string; at: number; count: number; names: Set<string> }>();
  for (const row of messages) {
    const chat = chats.get(row.chatId) ?? {
      title: cappedText(row.title ?? "Direct chat", 120),
      at: 0,
      count: 0,
      names: new Set(),
    };
    chat.at = Math.max(chat.at, Date.parse(row.at));
    chat.count += row.count;
    chat.names.add(
      whoOf({ ...row, actorKind: row.actorKind === "human" ? "person" : row.actorKind }, agentId),
    );
    chats.set(row.chatId, chat);
  }
  const names = new Intl.ListFormat("en");
  const lines: Line[] = Array.from(chats.values(), ({ title, at, count, names: authors }) => ({
    at,
    list: "Chats",
    source: "chat",
    who: "",
    text: `${title}: ${count} new message${count === 1 ? "" : "s"} from ${names.format(authors)}`,
  }));
  const edited = yield* sql<{ title: string | null; at: string; count: number }>`
    WITH versions AS (${versions})
    SELECT c.title, MAX(COALESCE(json_extract(m.withdrawn_json, '$.at'), m.deleted_at, m.edited_at, m.created_at)) AS at,
      COUNT(*) AS count
    FROM versions v JOIN avalon_chats c ON c.org_id = ${orgId} AND c.chat_id = v.id
    JOIN avalon_messages m USING (org_id, chat_id)
    WHERE m.change_seq > v.beforeChange AND m.change_seq <= v.afterChange
      AND (m.edited_at IS NOT NULL OR m.deleted_at IS NOT NULL OR m.withdrawn_json IS NOT NULL
        OR (m.seq <= v.beforeSeq AND m.message_id GLOB 'bills:*'))
    GROUP BY c.chat_id ORDER BY at DESC, c.chat_id LIMIT ${CHAT_CURSOR_LIMIT}`;
  for (const row of edited) {
    const title = cappedText(row.title ?? "Direct chat", 120);
    const at = Date.parse(row.at);
    lines.push({
      at: Number.isFinite(at) ? at : to.at,
      list: "Chats",
      source: "chat",
      who: "",
      text: editedChatWords(title, row.count),
    });
  }
  return lines;
});

const pulseChanges = Effect.fn("AvalonSessionChanges.pulse")(function* (input: Input) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, agentId, from, to } = input;
  const lines: Line[] = [];
  const lower = from.at - CHANGE_TIME_MARGIN_MS;
  const pulse = yield* sql<
    Speaker & {
      at: number;
      seen: number;
      cleared: number;
      handled: number;
    }
  >`WITH facts AS (
    SELECT CASE WHEN f.first_seen_at > ${lower} AND f.first_seen_at <= ${to.at} THEN f.first_seen_at END AS seen,
      CASE WHEN f.cleared_at > ${lower} AND f.cleared_at <= ${to.at} THEN f.cleared_at END AS cleared,
      CASE WHEN f.handled_at > ${lower} AND f.handled_at <= ${to.at} THEN f.handled_at END AS handled,
      f.handled_by_kind, f.handled_by_id
    FROM avalon_pulse_facts f WHERE f.org_id = ${orgId}
  ), grouped AS (
    SELECT MAX(MAX(COALESCE(seen, 0), COALESCE(cleared, 0), COALESCE(handled, 0))) AS at,
      COUNT(seen) AS seen, COUNT(cleared) AS cleared, COUNT(handled) AS handled,
      CASE WHEN handled IS NOT NULL THEN handled_by_kind END AS actor_kind,
      CASE WHEN handled IS NOT NULL THEN handled_by_id END AS actor_id
    FROM facts WHERE seen IS NOT NULL OR cleared IS NOT NULL OR handled IS NOT NULL
    GROUP BY actor_kind, actor_id
  )
  SELECT g.at, g.seen, g.cleared, g.handled, g.actor_kind AS "actorKind", g.actor_id AS "actorId",
    ${speakerColumns(sql)}
  FROM grouped g
  LEFT JOIN avalon_people p ON p.org_id = ${orgId} AND g.actor_kind = 'person' AND p.person_id = g.actor_id
  LEFT JOIN avalon_agents a ON a.org_id = ${orgId} AND g.actor_kind = 'agent' AND a.agent_id = g.actor_id
  ORDER BY g.actor_kind, g.actor_id LIMIT ${CHANGE_ROWS_LIMIT}`;
  if (pulse.length === CHANGE_ROWS_LIMIT)
    return yield* new SessionChangesSourceFailed({
      source: "pulse",
      cause: "Too many pulse handlers",
    });
  if (pulse.length === 0) return lines;
  const at = Math.max(...pulse.map((row) => row.at));
  const seen = pulse.reduce((count, row) => count + row.seen, 0);
  const cleared = pulse.reduce((count, row) => count + row.cleared, 0);
  const handlers = new Map<string, number>();
  for (const row of pulse) {
    if (row.handled === 0) continue;
    const who = whoOf(row, agentId);
    handlers.set(who, (handlers.get(who) ?? 0) + row.handled);
  }
  const parts = [
    ...(seen === 0 ? [] : [`${seen} new signal${seen === 1 ? "" : "s"}`]),
    ...(cleared === 0 ? [] : [`${cleared} cleared`]),
    ...Array.from(handlers, ([who, count]) => `${count} handled by ${who}`),
  ];
  return [
    { at, list: "Pulse", source: "pulse" as const, who: "", text: `Pulse: ${parts.join(", ")}` },
  ];
});

export function standingRuleChanges(
  was: string | undefined,
  current: string | undefined,
  stamp: { readonly at: number } | undefined,
): ReadonlyArray<StandingRuleChange> {
  if (was === undefined || current === undefined || was === current) return [];
  // rules.md is the owner's one stored rulebook, not a table of independently keyed rules.
  const source = { subject: { kind: "standing", key: "rules.md" } as const, ...stamp };
  return [
    was === ""
      ? { ...source, change: "added", is: current }
      : current === ""
        ? { ...source, change: "withdrawn", was }
        : { ...source, change: "changed", was, is: current },
  ];
}

const definitionChanges = (before: SessionDefinitions, after: SessionDefinitions) => {
  const notes: ChangeNote[] = [];
  if (before.zone !== after.zone)
    notes.push({ subject: { kind: "zone" }, change: "changed", was: before.zone, is: after.zone });

  const previous = new Map(before.recipes.map((row) => [row.key, row]));
  const current = new Map(after.recipes.map((row) => [row.key, row]));
  for (const [key, row] of current) {
    const prior = previous.get(key);
    const subject = { kind: "recipe", name: row.name } as const;
    const stamp =
      prior === undefined || prior.revision !== row.revision || prior.at !== row.at
        ? {
            ...(row.at === undefined ? {} : { at: row.at }),
            ...(row.who === undefined ? {} : { who: row.who }),
          }
        : {};
    if (prior === undefined) notes.push({ subject, ...stamp, change: "added", is: row.value });
    else if (
      prior.value !== row.value ||
      prior.name !== row.name ||
      prior.revision !== row.revision
    ) {
      const value = (one: typeof row) => {
        if (prior.name !== row.name) return `${one.name}; ${one.value}`;
        if (prior.value !== row.value || one.revision === undefined) return one.value;
        return `${one.value}; revision ${String(one.revision).slice(0, 12)}`;
      };
      notes.push({ subject, ...stamp, change: "changed", was: value(prior), is: value(row) });
    }
  }
  for (const [key, row] of previous)
    if (!current.has(key))
      notes.push({
        subject: { kind: "recipe", name: row.name },
        change: "withdrawn",
        was: row.value,
      });
  return notes;
};

export const sessionChanges = Effect.fn("AvalonSessionChanges.since")(function* (input: Input) {
  const sql = yield* SqlClient.SqlClient;
  const [owner] = yield* source(
    "owner chat",
    sql`SELECT 1 FROM avalon_leads
    WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId} AND owner_chat_id = ${input.chatId}
    LIMIT 1`,
  );
  if (owner === undefined) {
    const scope =
      input.ownerWakeupId === undefined
        ? undefined
        : yield* ownerSessionAudience(input, input.chatId);
    if (
      scope === undefined ||
      input.ownerWakeupId === undefined ||
      !(yield* ownerSessionWake({ ...input, wakeupId: input.ownerWakeupId }, input.chatId, scope))
    )
      return yield* new SessionChangesNotOwnerChat({});
  }
  const notes =
    input.definitions === undefined
      ? []
      : definitionChanges(input.definitions.before, input.definitions.after);
  const ordinary = [
    ...(yield* source("spaces", spaceChanges(input))),
    ...(yield* source("docs", docChanges(input))),
    ...(yield* source("notes", noteChanges(input))),
    ...(yield* source("memory", memoryChanges(input))),
    ...(yield* source("chats", chatChanges(input))),
    ...(yield* source("pulse", pulseChanges(input))),
  ];
  const definitionLines = notes.map((note) => ({
    at: note.at ?? input.now,
    list: note.subject.kind === "zone" ? "Time zone" : `${note.subject.kind}s`,
    source: "definition" as const,
    who: "",
    text: changeNoteLine(note, input.now, input.zone),
  }));
  const lines: ReadonlyArray<Line> = [...ordinary, ...definitionLines].sort((a, b) => a.at - b.at);
  const slots = SESSION_CHANGES_CAP - (input.definitions?.standingCount ?? 0);
  const shown = slots === 0 ? [] : lines.filter((line) => line.text !== undefined).slice(-slots);
  const kept = new Set(shown);
  const overflow = new Map<string, OverflowGroup>();
  for (const line of lines) {
    if (kept.has(line)) continue;
    const { list, who, source } = line;
    const key = overflowKey(line);
    overflow.set(key, {
      list,
      who,
      count: (overflow.get(key)?.count ?? 0) + (line.count ?? 1),
      ...(source === undefined ? {} : { source }),
    });
  }
  return {
    lines: shown.flatMap((line) => line.text ?? []),
    overflow: [...overflow.values()],
    shown: shown.length,
    total: lines.reduce((count, line) => count + (line.count ?? 1), 0),
  };
});
