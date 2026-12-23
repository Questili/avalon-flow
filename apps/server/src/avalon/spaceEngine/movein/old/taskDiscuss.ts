import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  AVALON_CODING_AGENT_UNNAMED,
  AVALON_TASK_DISCUSSION_DETAIL_PREVIEW_MAX,
  AVALON_TASK_DISCUSSION_PREVIEW_MAX,
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  type AvalonOrgId,
  AvalonPersonId,
  type AvalonTaskDiscussion,
  type AvalonTaskDiscussionMember,
  type AvalonWorkActor,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { isKeySent } from "../../../chat/keySent.ts";
import { readableFrom, taskViewerFloor, visibleToPeople } from "../../../chat/sharing.ts";
import { isOwnerLevelSql } from "../../../people/AvalonAccess.ts";
import {
  canPersonSeeRecord,
  recordParticipantIds,
  resolveRecordForViewer,
  whoFor,
  type ViewedRecord,
} from "../../service/chatRefs.ts";

const isAvalonChatError = Schema.is(AvalonChatError);

const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "This didn't load. Try again.",
});

const workFailure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError((err) => (isAvalonChatError(err) ? err : unavailable)));

/** Active people who belong to a Space record (named in any person/people field or creator) and can open it. */
const recordPeopleIds = Effect.fn("AvalonRecordDiscuss.peopleIds")(function* (
  orgId: AvalonOrgId,
  rec: ViewedRecord,
  extra: ReadonlyArray<AvalonPersonId> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const candidates = new Set<string>(recordParticipantIds(rec.cKind, rec.row));
  const [maker] = yield* sql<{ madeBy: string }>`SELECT made_by AS "madeBy" FROM avalon_engine_ids
    WHERE org_id = ${orgId} AND id = ${rec.id} LIMIT 1`.pipe(workFailure);
  if (maker !== undefined) candidates.add(maker.madeBy);
  for (const personId of extra) candidates.add(personId);
  if (candidates.size === 0)
    return [] as ReadonlyArray<{
      readonly personId: AvalonPersonId;
      readonly displayName: string;
      readonly ownerLevel: boolean;
    }>;
  const active = yield* sql<{
    personId: string;
    displayName: string;
    ownerLevel: number;
  }>`SELECT person_id AS "personId", display_name AS "displayName",
      CASE WHEN ${sql.literal(isOwnerLevelSql("avalon_people"))} THEN 1 ELSE 0 END AS "ownerLevel"
    FROM avalon_people
    WHERE org_id = ${orgId} AND removed_at IS NULL
      AND person_id IN ${sql.in([...candidates])}
    ORDER BY display_name, person_id`.pipe(workFailure);
  const visible: Array<{
    readonly personId: AvalonPersonId;
    readonly displayName: string;
    readonly ownerLevel: boolean;
  }> = [];
  for (const person of active) {
    const pid = AvalonPersonId.make(person.personId);
    const sees =
      person.ownerLevel === 1 || (yield* canPersonSeeRecord(orgId, pid, rec.id).pipe(workFailure));
    if (sees) {
      visible.push({
        personId: pid,
        displayName: person.displayName,
        ownerLevel: person.ownerLevel === 1,
      });
    }
  }
  return visible;
});

const notStatusLineSql = (sql: SqlClient.SqlClient) =>
  sql`NOT (avalon_messages.body = '' AND EXISTS (SELECT 1 FROM avalon_widgets w
    WHERE w.org_id = avalon_messages.org_id AND w.chat_id = avalon_messages.chat_id
      AND w.message_id = avalon_messages.message_id AND w.closed_at IS NOT NULL))
    AND NOT (avalon_messages.author_kind = 'system' AND EXISTS (SELECT 1 FROM avalon_waiting n
      WHERE n.org_id = avalon_messages.org_id AND n.message_id = avalon_messages.message_id
        AND n.widget_id IS NULL AND n.resolved_at IS NOT NULL))`;

const previewLine = (body: string, maxLen: number): string => {
  const flat = body.replaceAll(/\s+/g, " ").trim();
  if (flat.length <= maxLen) return flat;
  return `${flat.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
};

/** Batch-builds discussion summaries for any list of Space records. */
export const taskDiscussionSummaries = Effect.fn("AvalonTaskDiscuss.summaries")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  rows: ReadonlyArray<{ readonly recordId: string }>,
  options: { readonly includeEmpty: boolean },
) {
  const result = new Map<string, AvalonTaskDiscussion>();
  if (rows.length === 0) return result;
  const sql = yield* SqlClient.SqlClient;
  const recordIds = rows.map((r) => r.recordId);

  const chats = yield* sql<{
    chatId: string;
    recordId: string;
  }>`SELECT chat_id AS "chatId", task_record_id AS "recordId"
    FROM avalon_chats
    WHERE org_id = ${orgId} AND task_record_id IN ${sql.in(recordIds)}
      AND archived_at IS NULL`;

  const chatByRecord = new Map(chats.map((c) => [c.recordId, AvalonChatId.make(c.chatId)]));
  const chatIds = chats.map((c) => c.chatId);

  const unreadByChat = new Map<string, number>();
  const lastByChat = new Map<string, NonNullable<AvalonTaskDiscussion["lastMessage"]>>();
  const membersByChat = new Map<string, Array<AvalonTaskDiscussionMember>>();
  const maxPreviewLen = options.includeEmpty
    ? AVALON_TASK_DISCUSSION_DETAIL_PREVIEW_MAX
    : AVALON_TASK_DISCUSSION_PREVIEW_MAX;

  if (chatIds.length > 0) {
    const unreads = yield* sql<{ chatId: string; count: number }>`SELECT m.chat_id AS "chatId",
        COUNT(avalon_messages.message_id) AS count
      FROM avalon_chat_members m
      LEFT JOIN avalon_messages ON avalon_messages.org_id = m.org_id AND avalon_messages.chat_id = m.chat_id
        AND avalon_messages.status = 'posted' AND avalon_messages.silent = 0
        AND ${notStatusLineSql(sql)}
        AND (avalon_messages.author_member_id IS NULL OR avalon_messages.author_member_id != m.member_id)
        AND ${readableFrom(sql, orgId, sql`COALESCE(m.joined_seq, 0)`)}
        AND avalon_messages.seq > COALESCE((
          SELECT r.last_read_seq FROM avalon_read_state r
          WHERE r.org_id = m.org_id AND r.chat_id = m.chat_id AND r.member_id = m.member_id
        ), 0)
      WHERE m.org_id = ${orgId} AND m.person_id = ${personId} AND m.principal_kind = 'person'
        AND m.left_at IS NULL AND m.chat_id IN ${sql.in(chatIds)}
      GROUP BY m.chat_id`;
    for (const u of unreads) unreadByChat.set(u.chatId, u.count);

    if (options.includeEmpty) {
      const memberRows = yield* sql<{
        chatId: string;
        principalKind: "person" | "agent";
        personId: string | null;
        agentId: string | null;
        name: string | null;
      }>`SELECT m.chat_id AS "chatId", m.principal_kind AS "principalKind",
          m.person_id AS "personId", m.agent_id AS "agentId",
          COALESCE(p.display_name, a.display_name) AS name
        FROM avalon_chat_members m
        LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
        LEFT JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
        WHERE m.org_id = ${orgId} AND m.chat_id IN ${sql.in(chatIds)} AND m.left_at IS NULL
        ORDER BY m.joined_at ASC, m.member_id ASC`;
      for (const m of memberRows) {
        const principal: AvalonWorkPrincipal | null =
          m.principalKind === "person" && m.personId !== null
            ? { _tag: "person", personId: AvalonPersonId.make(m.personId) }
            : m.principalKind === "agent" && m.agentId !== null
              ? { _tag: "agent", agentId: AvalonAgentId.make(m.agentId) }
              : null;
        if (principal === null) continue;
        const list = membersByChat.get(m.chatId) ?? [];
        list.push({
          principal,
          name: (m.name?.trim() ||
            (m.principalKind === "agent"
              ? "Agent"
              : "Teammate")) as AvalonTaskDiscussionMember["name"],
        });
        membersByChat.set(m.chatId, list);
      }
    }

    const latestRows = yield* sql<{
      chatId: string;
      body: string;
      authorKind: "human" | "agent" | "system";
      authorPersonId: string | null;
      authorAgentId: string | null;
      authorName: string | null;
      createdAt: string;
      attachmentsJson: string | null;
      clientMessageId: string | null;
      keyLabel: string | null;
    }>`SELECT m.chat_id AS "chatId", m.body, m.author_kind AS "authorKind",
        m.author_person_id AS "authorPersonId", m.author_agent_id AS "authorAgentId",
        COALESCE(p.display_name, a.display_name, 'Avalon Flow') AS "authorName",
        m.created_at AS "createdAt", m.attachments_json AS "attachmentsJson",
        m.client_message_id AS "clientMessageId",
        (SELECT k.label FROM avalon_tasks_keys k
          WHERE k.org_id = m.org_id
            AND m.client_message_id LIKE 'send:key:' || k.session_id || ':%'
          LIMIT 1) AS "keyLabel"
      FROM avalon_messages m
      LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.author_person_id
      LEFT JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.author_agent_id
      WHERE m.org_id = ${orgId} AND m.chat_id IN ${sql.in(chatIds)}
        AND m.status = 'posted' AND m.kind = 'text'
        AND ${visibleToPeople(sql, "m")}
        AND m.seq = (
          SELECT MAX(m2.seq) FROM avalon_messages m2
          WHERE m2.org_id = m.org_id AND m2.chat_id = m.chat_id
            AND m2.status = 'posted' AND m2.kind = 'text'
            AND ${visibleToPeople(sql, "m2")}
            AND m2.seq >= ${taskViewerFloor(sql, sql`m2.org_id`, sql`m2.chat_id`, personId)}
        )`;
    const decodeAttachmentNames = Schema.decodeUnknownOption(
      Schema.fromJsonString(Schema.Array(Schema.Struct({ name: Schema.optional(Schema.String) }))),
    );
    for (const msg of latestRows) {
      let attachmentCount = 0;
      let attachmentName: string | undefined;
      if (msg.attachmentsJson !== null) {
        const parsed = decodeAttachmentNames(msg.attachmentsJson);
        if (Option.isSome(parsed)) {
          attachmentCount = parsed.value.length;
          const firstName = parsed.value[0]?.name?.trim();
          if (firstName !== undefined && firstName.length > 0) {
            attachmentName = firstName;
          }
        }
      }
      const author: AvalonWorkActor =
        msg.authorKind === "human" && msg.authorPersonId !== null
          ? { _tag: "person", personId: AvalonPersonId.make(msg.authorPersonId) }
          : msg.authorKind === "agent" && msg.authorAgentId !== null
            ? { _tag: "agent", agentId: AvalonAgentId.make(msg.authorAgentId) }
            : { _tag: "system" };
      const codingAgent = isKeySent(msg.clientMessageId)
        ? msg.authorPersonId === personId
          ? msg.keyLabel?.trim() || "Coding agent"
          : AVALON_CODING_AGENT_UNNAMED
        : undefined;
      lastByChat.set(msg.chatId, {
        body: previewLine(msg.body, maxPreviewLen),
        author,
        authorName: (msg.authorName?.trim() || "Avalon Flow") as NonNullable<
          AvalonTaskDiscussion["lastMessage"]
        >["authorName"],
        at: msg.createdAt as NonNullable<AvalonTaskDiscussion["lastMessage"]>["at"],
        attachmentCount,
        ...(attachmentName === undefined
          ? {}
          : {
              attachmentName: attachmentName as NonNullable<
                NonNullable<AvalonTaskDiscussion["lastMessage"]>["attachmentName"]
              >,
            }),
        ...(codingAgent === undefined ? {} : { codingAgent }),
      });
    }
  }

  const who = options.includeEmpty ? yield* whoFor(orgId, personId) : undefined;
  for (const row of rows) {
    const chatId = chatByRecord.get(row.recordId) ?? null;
    if (chatId === null) {
      if (!options.includeEmpty || who === undefined) continue;
      const rec = yield* resolveRecordForViewer(orgId, who, row.recordId);
      const people = rec === undefined ? [] : yield* recordPeopleIds(orgId, rec);
      result.set(row.recordId, {
        chatId: null,
        unread: 0,
        lastMessage: null,
        members: people.map((p) => ({
          principal: { _tag: "person" as const, personId: p.personId },
          name: p.displayName as AvalonTaskDiscussionMember["name"],
        })),
      });
      continue;
    }
    result.set(row.recordId, {
      chatId,
      unread: unreadByChat.get(chatId) ?? 0,
      lastMessage: lastByChat.get(chatId) ?? null,
      ...(options.includeEmpty ? { members: membersByChat.get(chatId) ?? [] } : {}),
    });
  }
  return result;
});
