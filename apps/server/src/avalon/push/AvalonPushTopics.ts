import {
  AvalonChatId,
  type AvalonMessageId,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { avalonComputerNoticeId, avalonNoticesOnlyChat } from "@t3tools/contracts/avalonHostCare";
import {
  AVALON_PUSH_KEPT_MS,
  type AvalonPushTopic,
  type AvalonPushToken,
  type AvalonPushWithdrawn,
} from "@t3tools/contracts/avalonPush";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatRepository, unreadMessagesFor } from "../chat/AvalonChatRepository.ts";
import { shortHash } from "../shortHash.ts";
import { readableMemberForPerson } from "../chat/memberAccess.ts";
import { memberReads } from "../chat/sharing.ts";
import { unreadBell } from "../bell/bell.ts";

export const chatTopic = (chatId: AvalonChatId) => `c:${chatId}` as AvalonPushTopic;
export const cardTopic = (widgetId: AvalonWidgetId) => `w:${widgetId}` as AvalonPushTopic;
export const questionTopic = (questionId: string) => `q:${questionId}` as AvalonPushTopic;
export const bellTopic = (ring: number) => `b:${ring}` as AvalonPushTopic;
export const troubleTopic = (cause: string) => `t:${cause}` as AvalonPushTopic;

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

export const avalonPushGroup = (
  environmentId: string,
  orgId: AvalonOrgId,
  topic: AvalonPushTopic,
  chatId: AvalonChatId | undefined,
  source: AvalonMessageId | undefined,
  account: boolean,
) => {
  const group = account
    ? "account"
    : topic.startsWith("t:") ||
        (source !== undefined && avalonComputerNoticeId(source)) ||
        (chatId !== undefined && avalonNoticesOnlyChat({ chatId }))
      ? "computer"
      : chatId === undefined
        ? "bell"
        : `chat/${encodeURIComponent(chatId)}`;
  return `${STORED_ID.prefix}${encodeURIComponent(environmentId)}/${encodeURIComponent(orgId)}/${group}`;
};

export type AvalonPushSentRow = {
  readonly personId: AvalonPersonId;
  readonly topic: AvalonPushTopic;
  /** The last push's version of the topic for this person. */
  readonly version: number;
  readonly chatId: AvalonChatId | null;
  readonly messageId: AvalonMessageId | null;
  /** A chat's banner: the newest message position it covers. */
  readonly seq: number | null;
  readonly sourceRevision: number | null;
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
  /** Topics of these kinds, such as `b`. */
  readonly kinds?: ReadonlyArray<string>;
  readonly personId?: AvalonPersonId;
};

const ROW = `person_id AS "personId", topic, version, chat_id AS "chatId", message_id AS "messageId",
  seq, source_revision AS "sourceRevision", sent_at AS "sentAt", withdrawn_at AS "withdrawnAt"`;
const PRUNE_BATCH = 5_000;
const PRUNE_BATCHES = 20;

// Only outstanding deliveries need a cursor. Pre-upgrade reservations have no cursor and
// must never replay. An acknowledgment of an older version cannot finish a newer attempt.
const pending = (personId: AvalonPersonId, topic: AvalonPushTopic) =>
  `push:${shortHash(JSON.stringify([personId, topic]), 32)}`;

/** The topic store, read and written in the caller's services. */
export const makeAvalonPushTopics = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* AvalonChatRepository;
  const provide = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    Effect.provideService(effect, SqlClient.SqlClient, sql);

  const acknowledge = Effect.fn("AvalonPushTopics.acknowledge")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    topic: AvalonPushTopic,
    version: number,
  ) {
    yield* sql`DELETE FROM avalon_cursor WHERE org_id = ${orgId}
      AND consumer = ${pending(personId, topic)} AND after_sequence = ${version}`;
  });

  const previous = Effect.fn("AvalonPushTopics.previous")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    topic: AvalonPushTopic,
  ) {
    const [row] = yield* sql<AvalonPushSentRow & { pending: number }>`SELECT ${sql.literal(ROW)},
      EXISTS (SELECT 1 FROM avalon_cursor WHERE org_id = ${orgId}
        AND consumer = ${pending(personId, topic)} AND after_sequence = version) AS pending
      FROM avalon_push_sent WHERE org_id = ${orgId} AND person_id = ${personId} AND topic = ${topic}`;
    return row;
  });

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
    readonly sourceRevision?: number | undefined;
    /** Quiet correction of this exact live banner, possibly to an earlier unread message. */
    readonly expectedVersion?: number | undefined;
  }) {
    const now = yield* Clock.currentTimeMillis;
    const { orgId, personId, topic, expectedVersion } = input;
    // A correction may neither recreate a pruned row nor overtake a newer push or withdrawal.
    const replacing =
      expectedVersion === undefined
        ? sql`1`
        : sql`EXISTS (
      SELECT 1 FROM avalon_push_sent WHERE org_id = ${orgId} AND person_id = ${personId}
        AND topic = ${topic} AND version = ${expectedVersion} AND withdrawn_at IS NULL)`;
    const [row] = yield* sql<{ version: number }>`INSERT INTO avalon_push_sent (org_id, person_id,
        topic, version, chat_id, message_id, seq, source_revision, sent_at)
      SELECT ${orgId}, ${personId}, ${topic}, 1, ${input.chatId ?? null},
        ${input.messageId ?? null}, ${input.seq ?? null}, ${input.sourceRevision ?? null}, ${now}
      WHERE ${replacing}
      ON CONFLICT (org_id, person_id, topic) DO UPDATE SET version = avalon_push_sent.version + 1,
        sent_at = excluded.sent_at, chat_id = excluded.chat_id, message_id = excluded.message_id,
        seq = excluded.seq, source_revision = excluded.source_revision, withdrawn_at = NULL
      WHERE (${expectedVersion ?? null} IS NOT NULL OR excluded.topic NOT LIKE 'c:%'
          OR avalon_push_sent.seq IS NULL OR excluded.seq >= avalon_push_sent.seq)
        AND (${expectedVersion ?? null} IS NOT NULL OR avalon_push_sent.withdrawn_at IS NOT NULL
          OR avalon_push_sent.message_id IS NOT excluded.message_id
          OR avalon_push_sent.source_revision IS NOT excluded.source_revision)
        AND (excluded.topic NOT LIKE 'b:%' OR ${expectedVersion ?? null} IS NOT NULL)
        AND (excluded.topic LIKE 'b:%' OR avalon_push_sent.message_id IS NOT excluded.message_id
          OR avalon_push_sent.source_revision IS NULL
          OR excluded.source_revision >= avalon_push_sent.source_revision)
      RETURNING version`;
    if (row !== undefined)
      yield* sql`INSERT INTO avalon_cursor (org_id, consumer, after_sequence)
        VALUES (${orgId}, ${pending(personId, topic)}, ${row.version})
        ON CONFLICT (org_id, consumer) DO UPDATE SET after_sequence = excluded.after_sequence`;
    return row?.version;
  }, sql.withTransaction);

  const badgeFor = Effect.fn("AvalonPushTopics.badgeFor")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
  ) {
    const bell = yield* provide(unreadBell(orgId, personId));
    return (yield* chats.unreadTotal({ orgId, personId })) + bell.length;
  });

  // Keep slow badge reads out of SQLite's write transaction, but order a person's
  // snapshots from the start of each read through the atomic version bump.
  const badgeLocks = yield* RcMap.make({ lookup: (_key: string) => Semaphore.make(1) });
  const badgeSnapshot = Effect.fn("AvalonPushTopics.badgeSnapshot")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
  ) {
    const lock = yield* RcMap.get(badgeLocks, `${orgId}\u0000${personId}`);
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const badge = yield* badgeFor(orgId, personId);
        const [row] = yield* sql<{ badgeVersion: number }>`INSERT INTO avalon_push_rings
          (org_id, person_id, rang_at, badge_version) VALUES (${orgId}, ${personId}, 0, 1)
          ON CONFLICT (org_id, person_id) DO UPDATE SET badge_version = badge_version + 1
          RETURNING badge_version AS "badgeVersion"`;
        return { badge, badgeVersion: row!.badgeVersion };
      }),
    );
  }, Effect.scoped);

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

  /**
   * Whether they have yet to read `messageId`, its card too as it is now: one put to them again, or
   * changed, since they last read the chat is unread.
   */
  const unseen = Effect.fn("AvalonPushTopics.unseen")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    chatId: AvalonChatId,
    messageId: AvalonMessageId,
    widgetId: AvalonWidgetId | undefined,
  ) {
    if (yield* sourceVisible(orgId, personId, chatId, messageId, true)) return true;
    if (widgetId === undefined) return false;
    const memberId = yield* memberOf(orgId, personId, chatId);
    const [changed] = yield* sql`SELECT 1 FROM avalon_widgets w
      JOIN avalon_read_state r ON r.org_id = w.org_id AND r.chat_id = w.chat_id
      WHERE w.org_id = ${orgId} AND w.widget_id = ${widgetId} AND w.closed_at IS NULL
        AND r.member_id = ${memberId ?? null} AND w.updated_at > r.updated_at`;
    return changed !== undefined;
  });

  /**
   * Whether the topic of `row` still needs its person, from the rows as they are now. A notice
   * (`t:`) from a chat message is settled once read; a card or question once
   * decided, read or not.
   */
  const stands = Effect.fn("AvalonPushTopics.stands")(function* (
    orgId: AvalonOrgId,
    row: AvalonPushSentRow,
  ) {
    const { personId } = row;
    const kind = row.topic.slice(0, 1);
    const id = row.topic.slice(2);
    const notRead = () =>
      row.chatId === null || row.messageId === null
        ? Effect.succeed(true)
        : sourceVisible(orgId, personId, row.chatId, row.messageId, true);
    switch (kind) {
      // About the messages it covers, not the chat: one of them still unread for them.
      case "c": {
        const chatId = AvalonChatId.make(id);
        // Computer notices share a chat topic but do not count toward its unread badge.
        if (
          row.messageId !== null &&
          row.chatId === chatId &&
          (avalonComputerNoticeId(row.messageId) || avalonNoticesOnlyChat({ chatId }))
        )
          return yield* notRead();
        const memberId = yield* memberOf(orgId, personId, chatId);
        if (memberId === undefined) return false;
        const [left] = yield* sql`SELECT 1 FROM avalon_messages
          WHERE ${unreadMessagesFor(sql, { orgId, chatId, memberId }, row.seq)} LIMIT 1`;
        return left !== undefined;
      }
      case "w":
      case "q": {
        const now = yield* Clock.currentTimeMillis;
        // The underlying decision can finish before its widget closes (AvalonOpen.settledWaiting).
        const target =
          kind === "w"
            ? sql`w.widget_id = ${id}`
            : sql`w.widget_id IN (
          SELECT widget_id FROM avalon_questions WHERE org_id = ${orgId} AND question_id = ${id} AND state = 'open'
          UNION ALL
          SELECT raise_widget_id FROM avalon_questions WHERE org_id = ${orgId} AND question_id = ${id} AND state = 'open')`;
        const cards = yield* sql<{
          chatId: AvalonChatId;
          messageId: AvalonMessageId;
          awaiting: string;
        }>`SELECT w.chat_id AS "chatId", w.message_id AS "messageId", w.awaiting_json AS awaiting
          FROM avalon_widgets w
          WHERE w.org_id = ${orgId} AND ${target} AND w.closed_at IS NULL AND w.type <> 'approval'
            AND (${row.messageId} IS NULL OR w.message_id = ${row.messageId})
            AND NOT EXISTS (SELECT 1 FROM avalon_connection_asks ca WHERE ca.org_id = w.org_id
              AND ca.widget_id = w.widget_id AND ca.state <> 'open')
            AND NOT EXISTS (SELECT 1 FROM avalon_asks a WHERE a.org_id = w.org_id
              AND a.widget_id = w.widget_id AND (a.ending IS NOT NULL OR a.expires_at <= ${now}))
            AND COALESCE((SELECT MAX(q.state = 'open') FROM avalon_questions q WHERE q.org_id = w.org_id
              AND (q.widget_id = w.widget_id OR q.raise_widget_id = w.widget_id)), 1)
          ORDER BY w.widget_id`;
        for (const card of cards) {
          if (!awaits(card.awaiting, personId)) continue;
          if (yield* sourceVisible(orgId, personId, card.chatId, card.messageId, false))
            return true;
        }
        return false;
      }
      case "a":
        return false;
      case "t": {
        const [open] = yield* sql`SELECT 1 FROM avalon_troubles
          WHERE org_id = ${orgId} AND cause = ${id} AND closed_at IS NULL`;
        return open !== undefined && (yield* notRead());
      }
      // One of the things it told is unread and still so.
      case "b":
        return (yield* provide(unreadBell(orgId, personId, Number(id)))).length > 0;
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
    if (moved.length > 0) yield* acknowledge(orgId, row.personId, row.topic, row.version);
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
    if (asked.length === 0) return { remove: [], unknown: [], current: [] };
    const rows = yield* sql<AvalonPushSentRow>`SELECT ${sql.literal(ROW)} FROM avalon_push_sent
      WHERE org_id = ${orgId} AND person_id = ${personId} AND topic IN ${sql.in(asked)}
      ORDER BY topic`;
    const remove: Array<AvalonPushWithdrawn> = [];
    const current: Array<AvalonPushWithdrawn> = [];
    for (const row of rows) {
      const list = row.withdrawnAt === null && (yield* stands(orgId, row)) ? current : remove;
      list.push({ topic: row.topic, version: row.version });
    }
    const known = new Set(rows.map((row) => row.topic));
    return { remove, current, unknown: asked.filter((topic) => !known.has(topic)) };
  });

  // A commit can outlive the hub event, the turn holding a card, or the fork that was to
  // reserve its first version. Page the source journals newest first, not the delivery log.
  const sources = Effect.fn("AvalonPushTopics.sources")(function* (
    before: { message?: number; bell?: number },
    limit: number,
  ) {
    const since = (yield* Clock.currentTimeMillis) - AVALON_PUSH_KEPT_MS;
    const cutoff = DateTime.formatIso(DateTime.makeUnsafe(since));
    const messages = yield* sql<{
      rowid: number;
      orgId: AvalonOrgId;
      messageId: AvalonMessageId;
      widgetId: AvalonWidgetId | null;
      active: number;
      createdAt: string;
    }>`WITH page AS MATERIALIZED (
      SELECT rowid AS position, org_id, chat_id, message_id, posting_wakeup_id, source_wakeup_id, created_at,
        status, silent, kind FROM avalon_messages
      ${before.message === undefined ? sql`` : sql`WHERE rowid < ${before.message}`}
      ORDER BY rowid DESC LIMIT ${limit})
      SELECT m.position AS rowid, m.org_id AS "orgId", m.message_id AS "messageId",
        m.created_at AS "createdAt", w.widget_id AS "widgetId",
        (m.status = 'posted' AND m.kind <> 'widget_action' AND m.silent = 0 AND
          m.created_at >= ${cutoff} AND (w.widget_id IS NULL OR
          (w.closed_at IS NULL AND w.awaiting_json <> '[]' AND w.type <> 'approval'
            AND NOT EXISTS (SELECT 1 FROM avalon_wakeups k WHERE k.org_id = m.org_id
              AND k.wakeup_id = COALESCE(m.posting_wakeup_id, m.source_wakeup_id)
              AND k.status = 'running')))) AS active
      FROM page m LEFT JOIN avalon_widgets w ON w.org_id = m.org_id AND w.chat_id = m.chat_id AND w.message_id = m.message_id
      ORDER BY m.position DESC`;
    const bells = yield* sql<{
      seq: number;
      orgId: AvalonOrgId;
      personId: AvalonPersonId;
      ring: number | null;
      at: number;
    }>`SELECT seq, COALESCE((SELECT last.at FROM avalon_bell last
          WHERE last.org_id = b.org_id AND last.person_id = b.person_id AND last.seq = b.ring), b.at) AS at,
        org_id AS "orgId", person_id AS "personId",
        CASE WHEN replaced = 0 AND read_at IS NULL AND ring > 0 AND at >= ${since} THEN ring END AS ring
       FROM avalon_bell b ${before.bell === undefined ? sql`` : sql`WHERE seq < ${before.bell}`}
       ORDER BY seq DESC LIMIT ${limit}`;
    const last = messages.at(-1);
    return {
      messages: messages.filter((item) => item.active === 1),
      bells: [
        ...new Map(
          bells.filter((item) => item.ring !== null).map((item) => [item.ring, item]),
        ).values(),
      ],
      before: {
        ...(last && messages.length >= limit && last.createdAt >= cutoff
          ? { message: last.rowid }
          : {}),
        ...(bells.length === limit ? { bell: bells.at(-1)!.seq } : {}),
      },
    };
  });

  const alreadyHandled = Effect.fn("AvalonPushTopics.alreadyHandled")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    source: AvalonMessageId | undefined,
    at: number,
  ) {
    // Before legacy Bell deliveries reserved a topic, only Bell had neither a message
    // nor a chat. Attribute such an outcome only until the next ring for this reader.
    const matches =
      source !== undefined
        ? sql`message_id = ${source}`
        : sql`message_id IS NULL AND chat_id IS NULL AND at >= ${at}
          AND at < COALESCE((SELECT MIN(b.at) FROM avalon_bell b
            WHERE b.org_id = ${orgId} AND b.person_id = ${personId} AND b.ring = b.seq
              AND b.at > ${at}), ${Number.MAX_SAFE_INTEGER})`;
    const [outcome] = yield* sql`SELECT 1 FROM avalon_push_outcomes
      WHERE org_id = ${orgId} AND person_id = ${personId} AND ${matches}
        AND (outcome IN ('sent','quiet') OR (outcome = 'badge' AND reason <> 'at_computer')
          OR reason IN ('covered_by_message','no_device','read_at_computer'))
      LIMIT 1`;
    return outcome !== undefined;
  });

  const registeredAt = Effect.fn("AvalonPushTopics.registeredAt")(function* (
    orgId: AvalonOrgId,
    people: ReadonlyArray<AvalonPersonId>,
    at: number,
  ) {
    if (people.length === 0) return new Map<AvalonPushToken, AvalonPersonId>();
    const rows = yield* sql<{ token: AvalonPushToken; personId: AvalonPersonId }>`
      SELECT token, person_id AS "personId" FROM avalon_push_devices
      WHERE org_id = ${orgId} AND person_id IN ${sql.in(people)}
        AND withdraws = 1 AND created_at <= ${at}`;
    return new Map(rows.map((row) => [row.token, row.personId]));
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

  const unreadSince = Effect.fn("AvalonPushTopics.unreadSince")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    chatId: AvalonChatId,
    seq: number,
  ) {
    const [read] = yield* sql`SELECT 1 FROM avalon_chat_members m
      JOIN avalon_read_state r USING (org_id, chat_id, member_id)
      WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId} AND m.person_id = ${personId}
        AND r.last_read_seq >= ${seq}`;
    return read === undefined;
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

  const unreadAnchor = Effect.fn("AvalonPushTopics.unreadAnchor")(function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    chatId: AvalonChatId,
    restate?: { readonly through: number | null },
  ) {
    const memberId = yield* memberOf(orgId, personId, chatId);
    if (memberId === undefined) return undefined;
    const [anchor] = yield* sql<{ messageId: AvalonMessageId }>`SELECT message_id AS "messageId"
      FROM avalon_messages
      WHERE ${unreadMessagesFor(sql, { orgId, chatId, memberId }, restate?.through)}
      ${restate === undefined ? sql`ORDER BY seq` : sql`AND kind = 'text' ORDER BY seq DESC`} LIMIT 1`;
    return anchor?.messageId;
  });

  return {
    sourceVisible,
    unseen,
    reserve,
    acknowledge,
    previous,
    sources,
    alreadyHandled,
    registeredAt,
    stands,
    live,
    withdraw,
    settledOf,
    unreadSince,
    unreadIn,
    unreadAnchor,
    badgeFor,
    badgeSnapshot,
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
    const gone = yield* sql.withTransaction(
      Effect.gen(function* () {
        const rows = yield* sql<{
          orgId: AvalonOrgId;
          personId: AvalonPersonId;
          topic: AvalonPushTopic;
        }>`DELETE FROM avalon_push_sent WHERE rowid IN (
        SELECT rowid FROM avalon_push_sent WHERE sent_at < ${before} ORDER BY sent_at LIMIT ${PRUNE_BATCH})
      RETURNING org_id AS "orgId", person_id AS "personId", topic`;
        const cursors = new Map<AvalonOrgId, string[]>();
        for (const row of rows) {
          const keys = cursors.get(row.orgId) ?? [];
          keys.push(pending(row.personId, row.topic));
          cursors.set(row.orgId, keys);
        }
        for (const [orgId, keys] of cursors)
          yield* sql`DELETE FROM avalon_cursor WHERE org_id = ${orgId} AND consumer IN ${sql.in(keys)}`;
        return rows;
      }),
    );
    if (gone.length < PRUNE_BATCH) return;
  }
});
