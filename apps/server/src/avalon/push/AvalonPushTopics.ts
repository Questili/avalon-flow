import {
  AVALON_PUSH_KEPT_MS,
  AvalonChatId,
  type AvalonMessageId,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonPushTopic,
  type AvalonPushWithdrawn,
  type AvalonRecordKey,
  type AvalonWidgetId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { shortHash } from "../shortHash.ts";
import { withLinks } from "../chat/messageLinks.ts";
import { readableMemberForPerson } from "../chat/memberAccess.ts";
import { memberReads, readableBy } from "../chat/sharing.ts";
import { factsStand } from "../pulse/factState.ts";
import { aboutOf, noteAbout } from "./pushAbout.ts";
import { canHearRecord } from "../work/recordSight.ts";

export const chatTopic = (chatId: AvalonChatId) => `c:${chatId}` as AvalonPushTopic;
export const cardTopic = (widgetId: AvalonWidgetId) => `w:${widgetId}` as AvalonPushTopic;
export const questionTopic = (questionId: string) => `q:${questionId}` as AvalonPushTopic;
export const taskTopic = (key: AvalonRecordKey | string) => `r:${key}` as AvalonPushTopic;
export const noticeTopic = (messageId: AvalonMessageId) => `f:${messageId}` as AvalonPushTopic;
export const troubleTopic = (cause: string) => `t:${cause}` as AvalonPushTopic;
/** Task news held through quiet hours, released as one banner: one per release. */
export const bundleTopic = (holdIds: ReadonlyArray<string>) =>
  `b:${shortHash([...holdIds].toSorted().join("\u0000"), 32)}` as AvalonPushTopic;
export const uniqueTopic = (id: string) => `u:${id}` as AvalonPushTopic;

/**
 * `apns-collapse-id` and Android's `tag` for a topic: a newer push with it replaces the shown one.
 * Of this host and company only: two hosts' `kin-default` never replace each other's. 38 bytes,
 * within APNs' 64, and apart from the per-message ids older builds are sent.
 */
export const avalonTopicCollapseId = (
  environmentId: string,
  orgId: AvalonOrgId,
  topic: AvalonPushTopic,
) => `${STORED_ID.prefix}t:${shortHash(`${environmentId}\u0000${orgId}\u0000${topic}`, 32)}`;

export type AvalonPushSentRow = {
  readonly personId: AvalonPersonId;
  readonly topic: AvalonPushTopic;
  /** The last push's version of the topic for this person. */
  readonly version: number;
  readonly chatId: AvalonChatId | null;
  readonly messageId: AvalonMessageId | null;
  /** A chat's banner: the newest message position it covers. */
  readonly seq: number | null;
  readonly sentAt: number;
  readonly withdrawnAt: number | null;
};

/** Which live rows a commit may have settled: any that matches one of these, for anyone or one person. */
export type AvalonPushSettled = {
  readonly topics?: ReadonlyArray<AvalonPushTopic>;
  /** Pushes that came from these messages. */
  readonly messageIds?: ReadonlyArray<AvalonMessageId>;
  /** Pushes that came from this chat. */
  readonly chatId?: AvalonChatId;
  /** Topics of these kinds, such as `f`. */
  readonly kinds?: ReadonlyArray<string>;
  /** Notices and bundles about any of these (`task:<record key>`, `fact:<fact key>`). */
  readonly keys?: ReadonlyArray<string>;
  readonly personId?: AvalonPersonId;
};

const ROW = `person_id AS "personId", topic, version, chat_id AS "chatId", message_id AS "messageId",
  seq, sent_at AS "sentAt", withdrawn_at AS "withdrawnAt"`;
const PRUNE_BATCH = 5_000;
const PRUNE_BATCHES = 20;

/** The topic store, read and written in the caller's services. */
export const makeAvalonPushTopics = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* AvalonChatRepository;
  const provide = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    Effect.provideService(effect, SqlClient.SqlClient, sql);

  /**
   * `personId` is about to be sent a push about `topic`: its next version, which stands until
   * settled. Taken before the send, so the push can carry it.
   */
  const reserve = Effect.fn("AvalonPushTopics.reserve")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
    readonly topic: AvalonPushTopic;
    readonly chatId: AvalonChatId | undefined;
    readonly messageId: AvalonMessageId | undefined;
    readonly seq?: number | undefined;
    /** What it is about (`task:` keys); Avalon's notice of several tasks finds its own. */
    readonly about?: ReadonlyArray<string> | undefined;
  }) {
    const now = yield* Clock.currentTimeMillis;
    const about =
      input.about ??
      (input.topic.startsWith("f:") && input.messageId !== undefined
        ? (yield* noticeTasks(input.orgId, input.personId, input.messageId)).map(
            (key) => `task:${key}`,
          )
        : []);
    yield* provide(noteAbout(input.orgId, input.topic, about));
    const [row] = yield* sql<{ version: number }>`INSERT INTO avalon_push_sent (org_id, person_id,
        topic, version, chat_id, message_id, seq, sent_at)
      VALUES (${input.orgId}, ${input.personId}, ${input.topic}, 1, ${input.chatId ?? null},
        ${input.messageId ?? null}, ${input.seq ?? null}, ${now})
      ON CONFLICT (org_id, person_id, topic) DO UPDATE SET version = avalon_push_sent.version + 1,
        sent_at = excluded.sent_at, chat_id = excluded.chat_id, message_id = excluded.message_id,
        seq = excluded.seq, withdrawn_at = NULL
      RETURNING version`;
    return row?.version ?? 1;
  });

  const memberOf = (orgId: AvalonOrgId, personId: AvalonPersonId, chatId: AvalonChatId) =>
    readableMemberForPerson(orgId, personId, chatId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.map((member) => (Option.isSome(member) ? member.value.memberId : undefined)),
    );

  /** Open decisions stay actionable after their source message is read. */
  const sourceVisible = Effect.fn("AvalonPushTopics.sourceVisible")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    chatId: AvalonChatId,
    messageId: AvalonMessageId,
    requireUnread: boolean,
  ) {
    const memberId = yield* memberOf(orgId, personId, chatId);
    if (memberId === undefined) return false;
    const [row] = yield* sql<{ one: number }>`SELECT 1 AS one FROM avalon_messages m
      JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
      WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId} AND m.message_id = ${messageId}
        AND m.status = 'posted' AND m.seq > c.cleared_seq
        ${
          requireUnread
            ? sql`AND m.seq > COALESCE((SELECT r.last_read_seq FROM avalon_read_state r
          WHERE r.org_id = m.org_id AND r.chat_id = m.chat_id AND r.member_id = ${memberId}), 0)`
            : sql``
        }`;
    return row !== undefined && (yield* memberReads(sql, { orgId, memberId, messageId }));
  });

  /** A task they hold or were told of: still open, theirs to see, and not handed on since. */
  const taskStands = Effect.fn("AvalonPushTopics.taskStands")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    key: string,
    since: number,
  ) {
    const [record] = yield* sql<{
      recordId: string;
      ownerKind: string;
      ownerId: string;
      assignedAt: number | null;
    }>`SELECT record_id AS "recordId", owner_kind AS "ownerKind", owner_id AS "ownerId",
        assigned_at AS "assignedAt"
      FROM avalon_records WHERE org_id = ${orgId} AND key = ${key}
        AND state NOT IN ('done', 'dropped')
      ORDER BY record_id LIMIT 1`;
    if (record === undefined) return false;
    const handedOn =
      !(record.ownerKind === "person" && record.ownerId === personId) &&
      record.assignedAt !== null &&
      record.assignedAt >= since;
    return !handedOn && (yield* provide(canHearRecord(orgId, personId, record.recordId)));
  });

  const keysOf = (orgId: AvalonOrgId, ref: string, prefix: string) =>
    provide(aboutOf(orgId, ref, prefix));

  /** A notice of pulse facts stands while one of them does, as the pulse tells holders. */
  const factsOk = Effect.fn("AvalonPushTopics.factsOk")(function* (
    orgId: AvalonOrgId,
    row: AvalonPushSentRow,
  ) {
    if (row.messageId === null) return true;
    const facts = yield* keysOf(orgId, row.messageId, "fact:");
    return (
      facts.length === 0 ||
      (yield* provide(factsStand(orgId, row.personId, facts, yield* Clock.currentTimeMillis)))
    );
  });

  /** Whether any task in `ref`'s keys still stands for them. */
  const anyTaskStands = Effect.fn("AvalonPushTopics.anyTaskStands")(function* (
    orgId: AvalonOrgId,
    row: AvalonPushSentRow,
  ) {
    for (const key of yield* keysOf(orgId, row.topic, "task:"))
      if (yield* taskStands(orgId, row.personId, key, row.sentAt)) return true;
    return false;
  });

  /** The tasks Avalon's notice names for its reader (`subjectFor`'s read). */
  const noticeTasks = Effect.fn("AvalonPushTopics.noticeTasks")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    messageId: AvalonMessageId,
  ) {
    const message = yield* chats.getMessage({ orgId, messageId });
    if (Option.isNone(message)) return [];
    const [listed] = yield* provide(
      withLinks(orgId, { _tag: "person", personId }, [{ ...message.value, kind: "text" }]),
    );
    return (listed?.links ?? []).flatMap(({ to }) =>
      to._tag === "record" && to.kind === "task" ? [to.key] : [],
    );
  });

  /**
   * Whether the topic of `row` still needs its person, from the rows as they are now. A notice
   * (`r:` `f:` `t:`) from a chat message is settled once read; a card or question once
   * decided, read or not.
   */
  const stands = Effect.fn("AvalonPushTopics.stands")(function* (
    orgId: AvalonOrgId,
    row: AvalonPushSentRow,
  ) {
    const { personId } = row;
    const kind = row.topic.slice(0, 1);
    const id = row.topic.slice(2);
    const fromMessage = row.chatId !== null && row.messageId !== null;
    const notRead = () =>
      row.chatId === null || row.messageId === null
        ? Effect.succeed(true)
        : sourceVisible(orgId, personId, row.chatId, row.messageId, true);
    switch (kind) {
      // About the messages it covers, not the chat: one of them still unread for them.
      case "c": {
        const chatId = AvalonChatId.make(id);
        const memberId = yield* memberOf(orgId, personId, chatId);
        if (memberId === undefined) return false;
        const [left] = yield* sql`SELECT 1 FROM avalon_messages m
          JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
          WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId} AND m.status = 'posted'
            AND m.seq <= ${row.seq ?? Number.MAX_SAFE_INTEGER} AND m.seq > c.cleared_seq
            AND m.seq > COALESCE((SELECT r.last_read_seq FROM avalon_read_state r
              WHERE r.org_id = m.org_id AND r.chat_id = m.chat_id AND r.member_id = ${memberId}), 0)
          LIMIT 1`;
        return left !== undefined;
      }
      case "w": {
        const [card] = yield* sql<{ chatId: AvalonChatId; awaiting: string }>`SELECT w.chat_id AS
            "chatId", w.awaiting_json AS awaiting FROM avalon_widgets w
          JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
            AND m.status = 'posted'
          WHERE w.org_id = ${orgId} AND w.widget_id = ${id} AND w.closed_at IS NULL`;
        return (
          card !== undefined &&
          awaits(card.awaiting, personId) &&
          (yield* memberOf(orgId, personId, card.chatId)) !== undefined
        );
      }
      case "q": {
        const cards = yield* sql<{ chatId: AvalonChatId; awaiting: string }>`SELECT w.chat_id AS
            "chatId", w.awaiting_json AS awaiting
          FROM avalon_questions q JOIN avalon_widgets w ON w.org_id = q.org_id
            AND (w.widget_id = q.widget_id OR w.widget_id = q.raise_widget_id)
            AND w.closed_at IS NULL
          WHERE q.org_id = ${orgId} AND q.question_id = ${id} AND q.state = 'open'
          ORDER BY w.widget_id`;
        for (const card of cards)
          if (
            awaits(card.awaiting, personId) &&
            (yield* memberOf(orgId, personId, card.chatId)) !== undefined
          )
            return true;
        return false;
      }
      case "a":
        return false;
      case "t": {
        const [open] = yield* sql`SELECT 1 FROM avalon_troubles
          WHERE org_id = ${orgId} AND cause = ${id} AND closed_at IS NULL`;
        return open !== undefined && (yield* notRead());
      }
      case "r":
        return (
          (yield* notRead()) &&
          (yield* taskStands(orgId, personId, id, row.sentAt)) &&
          (yield* factsOk(orgId, row))
        );
      case "f":
        return (
          fromMessage &&
          (yield* notRead()) &&
          (yield* anyTaskStands(orgId, row)) &&
          (yield* factsOk(orgId, row))
        );
      case "b":
        return yield* anyTaskStands(orgId, row);
      // Nothing settles it but the person: the phone drops it when it is opened.
      default:
        return true;
    }
  });

  /** Live rows a commit may have settled, oldest first. */
  const live = Effect.fn("AvalonPushTopics.live")(function* (
    orgId: AvalonOrgId,
    settled: AvalonPushSettled,
  ) {
    const any = [
      ...(settled.topics !== undefined && settled.topics.length > 0
        ? [sql`topic IN ${sql.in(settled.topics)}`]
        : []),
      ...(settled.messageIds !== undefined && settled.messageIds.length > 0
        ? [sql`message_id IN ${sql.in(settled.messageIds)}`]
        : []),
      ...(settled.chatId === undefined ? [] : [sql`chat_id = ${settled.chatId}`]),
      ...(settled.kinds ?? []).map((kind) => sql`substr(topic, 1, 2) = ${`${kind}:`}`),
      ...(settled.keys !== undefined && settled.keys.length > 0
        ? [
            sql`topic IN (SELECT ref FROM avalon_push_about WHERE org_id = ${orgId}
              AND key IN ${sql.in(settled.keys)})`,
            sql`message_id IN (SELECT ref FROM avalon_push_about WHERE org_id = ${orgId}
              AND key IN ${sql.in(settled.keys)})`,
          ]
        : []),
    ];
    if (any.length === 0) return [];
    return yield* sql<AvalonPushSentRow>`SELECT ${sql.literal(ROW)} FROM avalon_push_sent
      WHERE org_id = ${orgId} AND withdrawn_at IS NULL AND (${sql.or(any)})
        ${settled.personId === undefined ? sql`` : sql`AND person_id = ${settled.personId}`}
      ORDER BY sent_at, person_id, topic`;
  });

  /** Marks the topic withdrawn for them at `row`'s version, once: true when this call did. */
  const withdraw = Effect.fn("AvalonPushTopics.withdraw")(function* (
    orgId: AvalonOrgId,
    row: AvalonPushSentRow,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const moved = yield* sql`UPDATE avalon_push_sent SET withdrawn_at = ${now}
      WHERE org_id = ${orgId} AND person_id = ${row.personId} AND topic = ${row.topic}
        AND version = ${row.version} AND withdrawn_at IS NULL
      RETURNING topic`;
    return moved.length > 0;
  });

  /**
   * Of the topics a phone still shows, those the host sent `personId` that are settled now. A
   * topic it never sent them, or no longer remembers, is not theirs to ask about.
   */
  const settledOf = Effect.fn("AvalonPushTopics.settledOf")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    topics: ReadonlyArray<AvalonPushTopic>,
  ) {
    const asked = [...new Set(topics)];
    if (asked.length === 0) return { remove: [], unknown: [] };
    const rows = yield* sql<AvalonPushSentRow>`SELECT ${sql.literal(ROW)} FROM avalon_push_sent
      WHERE org_id = ${orgId} AND person_id = ${personId} AND topic IN ${sql.in(asked)}
      ORDER BY topic`;
    const remove: Array<AvalonPushWithdrawn> = [];
    for (const row of rows)
      if (row.withdrawnAt !== null || !(yield* stands(orgId, row)))
        remove.push({ topic: row.topic, version: row.version });
    const known = new Set(rows.map((row) => row.topic));
    return { remove, unknown: asked.filter((topic) => !known.has(topic)) };
  });

  /** Live rows after `after`, oldest first, across orgs: the recovery pass's next page. */
  const due = Effect.fn("AvalonPushTopics.due")(function* (
    after: { readonly sentAt: number; readonly rowid: number } | undefined,
    limit: number,
  ) {
    // Scheduler maintenance over every org's live rows, bounded by `limit` (`recover`).
    return yield* sql<AvalonPushSentRow & { readonly orgId: AvalonOrgId; readonly rowid: number }>`
      SELECT org_id AS "orgId", rowid, ${sql.literal(ROW)} FROM avalon_push_sent
      WHERE withdrawn_at IS NULL ${
        after === undefined
          ? sql``
          : sql`AND (sent_at > ${after.sentAt} OR (sent_at = ${after.sentAt} AND rowid > ${after.rowid}))`
      }
      ORDER BY sent_at, rowid LIMIT ${limit}`;
  });

  /** Their unread count in `chatId`, 0 when they are not in it. */
  const unreadIn = Effect.fn("AvalonPushTopics.unreadIn")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    chatId: AvalonChatId,
  ) {
    const memberId = yield* memberOf(orgId, personId, chatId);
    return memberId === undefined ? 0 : yield* chats.unreadCount({ orgId, chatId, memberId });
  });

  const firstUnreadIn = Effect.fn("AvalonPushTopics.firstUnreadIn")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    chatId: AvalonChatId,
  ) {
    const memberId = yield* memberOf(orgId, personId, chatId);
    if (memberId === undefined) return undefined;
    // The same unread gates as the chat badge, so a hidden or settled card cannot anchor the recap.
    const [first] = yield* sql<{ messageId: AvalonMessageId }>`SELECT
      avalon_messages.message_id AS "messageId" FROM avalon_messages
      JOIN avalon_chats c ON c.org_id = avalon_messages.org_id AND c.chat_id = avalon_messages.chat_id
      WHERE avalon_messages.org_id = ${orgId} AND avalon_messages.chat_id = ${chatId}
        AND avalon_messages.status = 'posted' AND avalon_messages.silent = 0
        AND avalon_messages.seq > c.cleared_seq
        AND (avalon_messages.author_member_id IS NULL OR avalon_messages.author_member_id != ${memberId})
        AND ${readableBy(sql, orgId, memberId)}
        AND avalon_messages.seq > COALESCE((SELECT last_read_seq FROM avalon_read_state
          WHERE org_id = ${orgId} AND chat_id = ${chatId} AND member_id = ${memberId}), 0)
        AND NOT (avalon_messages.body = '' AND EXISTS (SELECT 1 FROM avalon_widgets w
          WHERE w.org_id = avalon_messages.org_id AND w.message_id = avalon_messages.message_id
            AND w.closed_at IS NOT NULL))
        AND NOT (avalon_messages.author_kind = 'system' AND EXISTS (SELECT 1 FROM avalon_waiting n
          WHERE n.org_id = avalon_messages.org_id AND n.message_id = avalon_messages.message_id
            AND n.widget_id IS NULL AND n.resolved_at IS NOT NULL))
      ORDER BY avalon_messages.seq LIMIT 1`;
    return first?.messageId;
  });

  return {
    sourceVisible,
    reserve,
    stands,
    live,
    withdraw,
    settledOf,
    unreadIn,
    firstUnreadIn,
    due,
  };
});

const decodeIds = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));
const awaits = (awaitingJson: string, personId: AvalonPersonId) =>
  Option.match(decodeIds(awaitingJson), {
    onNone: () => false,
    onSome: (ids) => ids.includes(personId),
  });

/** Rows older than `AVALON_PUSH_KEPT_MS` go, a bounded batch at a time (`AvalonRetention`). */
export const prunePushSent = Effect.fn("AvalonPushTopics.prune")(function* (now: number) {
  const sql = yield* SqlClient.SqlClient;
  const before = now - AVALON_PUSH_KEPT_MS;
  for (let batch = 0; batch < PRUNE_BATCHES; batch++) {
    // Every org: a sweep by age, bounded by the batch size.
    const gone = yield* sql`DELETE FROM avalon_push_sent WHERE rowid IN (
        SELECT rowid FROM avalon_push_sent WHERE sent_at < ${before} ORDER BY sent_at LIMIT ${PRUNE_BATCH})
      RETURNING 1`;
    if (gone.length < PRUNE_BATCH) break;
  }
  for (let batch = 0; batch < PRUNE_BATCHES; batch++) {
    const gone = yield* sql`DELETE FROM avalon_push_about WHERE rowid IN (
        SELECT rowid FROM avalon_push_about WHERE at < ${before} LIMIT ${PRUNE_BATCH})
      RETURNING 1`;
    if (gone.length < PRUNE_BATCH) return;
  }
});
