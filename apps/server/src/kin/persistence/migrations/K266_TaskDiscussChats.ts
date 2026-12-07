import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KEY_SENT_STORED } from "../../chat/keySent.ts";
import { shortHash } from "../../shortHash.ts";

type CommentRow = {
  readonly orgId: string;
  readonly commentId: string;
  readonly recordId: string;
  readonly seq: number;
  readonly authorKind: "person" | "agent";
  readonly authorId: string;
  readonly body: string;
  readonly filesJson: string;
  readonly createdAt: number;
  readonly codingAgentKey: string | null;
  readonly taskTitle: string;
  readonly ownerKind: "person" | "agent";
  readonly ownerId: string;
  readonly askedBy: string | null;
  readonly taskFieldsJson: string;
};

type StoredAttachment = {
  readonly id?: unknown;
};

const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const parseAlsoOnPeople = (fieldsJson: string): ReadonlyArray<string> => {
  try {
    const parsed = JSON.parse(fieldsJson) as { readonly alsoOn?: unknown };
    if (!Array.isArray(parsed.alsoOn)) return [];
    return parsed.alsoOn.flatMap((entry) =>
      typeof entry === "string" && entry.startsWith("person:")
        ? [entry.slice("person:".length)]
        : [],
    );
  } catch {
    return [];
  }
};

const encodeAttachmentsJson = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(Schema.Unknown)),
);

const parseAttachments = (filesJson: string): ReadonlyArray<StoredAttachment> => {
  try {
    const parsed = JSON.parse(filesJson) as unknown;
    return Array.isArray(parsed) ? (parsed as ReadonlyArray<StoredAttachment>) : [];
  } catch {
    return [];
  }
};

export const migrateTaskCommentsToChats = Effect.fn("K266_TaskDiscussChats.migrate")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const chatColumns = yield* sql<{ name: string }>`PRAGMA table_info(kin_chats)`;
  if (!chatColumns.some(({ name }) => name === "task_record_id"))
    yield* sql`ALTER TABLE kin_chats ADD COLUMN task_record_id TEXT`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_kin_chats_task
    ON kin_chats (org_id, task_record_id) WHERE task_record_id IS NOT NULL`;

  const hasCommentsTable = yield* sql`SELECT 1 FROM sqlite_master
    WHERE type = 'table' AND name = 'kin_record_comments'`;
  if (hasCommentsTable.length === 0) return;

  const commentColumns = yield* sql<{ name: string }>`PRAGMA table_info(kin_record_comments)`;
  const hasCodingKey = commentColumns.some(({ name }) => name === "coding_agent_key");
  const rows = yield* sql<CommentRow>`SELECT
      c.org_id AS "orgId",
      c.comment_id AS "commentId",
      c.record_id AS "recordId",
      c.seq AS seq,
      c.author_kind AS "authorKind",
      c.author_id AS "authorId",
      c.body AS body,
      c.files_json AS "filesJson",
      c.created_at AS "createdAt",
      ${hasCodingKey ? sql`c.coding_agent_key` : sql`NULL`} AS "codingAgentKey",
      r.title AS "taskTitle",
      r.owner_kind AS "ownerKind",
      r.owner_id AS "ownerId",
      COALESCE(r.asked_by_person_id,
        CASE WHEN r.created_by_kind = 'person' THEN r.created_by_id END,
        r.assigned_by_person_id) AS "askedBy",
      r.fields_json AS "taskFieldsJson"
    FROM kin_record_comments c
    JOIN kin_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
    WHERE r.register_id = 'work'
      AND c.removed_at IS NULL
      AND c.comment_id NOT LIKE 'pnote_%'
    ORDER BY c.org_id ASC, c.record_id ASC, c.created_at ASC, c.seq ASC`;

  const byTask = new Map<string, Array<CommentRow>>();
  for (const row of rows) {
    const key = `${row.orgId}\u0000${row.recordId}`;
    const list = byTask.get(key) ?? [];
    list.push(row);
    byTask.set(key, list);
  }

  for (const comments of byTask.values()) {
    const first = comments[0]!;
    const last = comments[comments.length - 1]!;
    const { orgId, recordId } = first;
    const firstAtIso = iso(first.createdAt);
    const lastAtIso = iso(last.createdAt);

    // Ensure the org exists (defensive for unusual fixtures).
    const orgExists = yield* sql`SELECT 1 FROM kin_orgs WHERE org_id = ${orgId} LIMIT 1`;
    if (orgExists.length === 0) continue;

    // Look up or create the task's linked group chat.
    const [existingChat] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId"
      FROM kin_chats WHERE org_id = ${orgId} AND task_record_id = ${recordId} LIMIT 1`;
    const chatId = existingChat?.chatId ?? `task-chat-${shortHash(`${orgId}:${recordId}`, 24)}`;

    if (existingChat === undefined) {
      const title = first.taskTitle.trim().slice(0, 120) || "Task discussion";
      yield* sql`INSERT INTO kin_chats (
          chat_id, org_id, kind, title, team_id, direct_key, last_seq, last_message_at,
          created_at, archived_at, lead_agent_id, shared_at, shared_from_seq, task_record_id
        ) VALUES (
          ${chatId}, ${orgId}, 'team_group', ${title}, NULL, NULL, 0, ${lastAtIso},
          ${firstAtIso}, NULL, NULL, ${first.createdAt}, 1, ${recordId}
        ) ON CONFLICT DO NOTHING`;
    }

    // Gather people on the task plus comment authors so all FKs hold and active task people are in the chat.
    const candidatePeople = new Set<string>();
    if (first.ownerKind === "person") candidatePeople.add(first.ownerId);
    if (first.askedBy !== null) candidatePeople.add(first.askedBy);
    for (const personId of parseAlsoOnPeople(first.taskFieldsJson)) candidatePeople.add(personId);
    for (const comment of comments) {
      if (comment.authorKind === "person") candidatePeople.add(comment.authorId);
    }

    const peopleRows =
      candidatePeople.size === 0
        ? []
        : yield* sql<{ personId: string; removedAt: unknown; access: string | null }>`SELECT
              person_id AS "personId", removed_at AS "removedAt", access
            FROM kin_people
            WHERE org_id = ${orgId} AND person_id IN ${sql.in([...candidatePeople])}
            ORDER BY person_id`;

    const knownPeople = new Map(peopleRows.map((p) => [p.personId, p]));
    const activePeople = peopleRows.filter((p) => p.removedAt === null);

    const [existingOwner] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
      FROM kin_chat_members
      WHERE org_id = ${orgId} AND chat_id = ${chatId} AND role = 'owner'
      LIMIT 1`;
    const chatOwnerId =
      existingOwner !== undefined
        ? null
        : (activePeople.find((p) => p.access === "owner" || p.access === "co_owner")?.personId ??
          activePeople[0]?.personId ??
          peopleRows[0]?.personId ??
          null);

    const personMemberId = new Map<string, { readonly memberId: string; readonly role: string }>();
    for (const person of peopleRows) {
      const role =
        person.access === "owner" || person.access === "co_owner" || person.personId === chatOwnerId
          ? "owner"
          : "member";
      const leftAt = person.removedAt === null ? null : firstAtIso;
      const memberId = `tcm-${shortHash(`${orgId}:${chatId}:p:${person.personId}`, 24)}`;
      yield* sql`INSERT INTO kin_chat_members (
          org_id, chat_id, member_id, role, joined_at, left_at, muted_until,
          principal_kind, person_id, agent_id, joined_seq
        ) VALUES (
          ${orgId}, ${chatId}, ${memberId}, ${role}, ${firstAtIso}, ${leftAt}, NULL,
          'person', ${person.personId}, NULL, 0
        ) ON CONFLICT DO NOTHING`;
      const [actual] = yield* sql<{ memberId: string; role: string }>`SELECT
          member_id AS "memberId", role
        FROM kin_chat_members
        WHERE org_id = ${orgId} AND chat_id = ${chatId}
          AND principal_kind = 'person' AND person_id = ${person.personId}
        LIMIT 1`;
      if (actual !== undefined) personMemberId.set(person.personId, actual);
    }

    // Collect any agent comment authors; keep them left_at != null so no default agent stays active.
    const agentIds = [
      ...new Set(comments.filter((c) => c.authorKind === "agent").map((c) => c.authorId)),
    ];
    const agentInfo = new Map<
      string,
      { readonly memberId: string; readonly ownerPersonId: string; readonly threadId: string }
    >();
    if (agentIds.length > 0) {
      const agents = yield* sql<{ agentId: string; ownerPersonId: string }>`SELECT
          agent_id AS "agentId", owner_person_id AS "ownerPersonId"
        FROM kin_agents
        WHERE org_id = ${orgId} AND agent_id IN ${sql.in(agentIds)}`;
      for (const agent of agents) {
        const memberId = `tcm-${shortHash(`${orgId}:${chatId}:a:${agent.agentId}`, 24)}`;
        yield* sql`INSERT INTO kin_chat_members (
            org_id, chat_id, member_id, role, joined_at, left_at, muted_until,
            principal_kind, person_id, agent_id, joined_seq
          ) VALUES (
            ${orgId}, ${chatId}, ${memberId}, 'member', ${firstAtIso}, ${firstAtIso}, NULL,
            'agent', NULL, ${agent.agentId}, 0
          ) ON CONFLICT DO NOTHING`;
        const [actual] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
          FROM kin_chat_members
          WHERE org_id = ${orgId} AND chat_id = ${chatId}
            AND principal_kind = 'agent' AND agent_id = ${agent.agentId}
          LIMIT 1`;
        const [thread] = yield* sql<{ threadId: string }>`SELECT thread_id AS "threadId"
          FROM kin_agent_threads
          WHERE org_id = ${orgId} AND agent_id = ${agent.agentId}
          ORDER BY started_at DESC LIMIT 1`;
        if (actual !== undefined) {
          agentInfo.set(agent.agentId, {
            memberId: actual.memberId,
            ownerPersonId: agent.ownerPersonId,
            threadId: thread?.threadId ?? `migrated-agent-thread-${agent.agentId}`,
          });
        }
      }
    }

    const [seqRow] = yield* sql<{ maxSeq: number }>`SELECT
        COALESCE(MAX(seq), 0) AS "maxSeq"
      FROM kin_messages WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
    let nextSeq = seqRow?.maxSeq ?? 0;
    let latestMessageAt: string | null = null;

    for (const comment of comments) {
      const messageId = `migrated-cmt-${shortHash(`${orgId}:${comment.commentId}`, 24)}`;
      const exists = yield* sql`SELECT 1 FROM kin_messages
        WHERE org_id = ${orgId} AND message_id = ${messageId} LIMIT 1`;
      if (exists.length > 0) continue;

      const createdAtIso = iso(comment.createdAt);
      const attachments = parseAttachments(comment.filesJson);
      const attachmentsJson = attachments.length > 0 ? encodeAttachmentsJson(attachments) : null;
      const clientMessageId =
        comment.codingAgentKey !== null
          ? `${KEY_SENT_STORED}${comment.codingAgentKey}:${shortHash(comment.commentId, 24)}`
          : `send:migrated-cmt:${comment.commentId}`;

      if (comment.authorKind === "person") {
        const member = personMemberId.get(comment.authorId);
        if (member === undefined || !knownPeople.has(comment.authorId)) continue;
        nextSeq += 1;
        yield* sql`INSERT INTO kin_messages (
            message_id, org_id, chat_id, seq, author_kind, author_person_id,
            author_agent_id, author_owner_person_id, author_thread_id, author_member_id,
            author_role, kind, body, intent, mentions_json, reply_to, widget_id,
            floor_run_id, status, sent_by, client_message_id, created_at, edited_at,
            attachments_json, silent
          ) VALUES (
            ${messageId}, ${orgId}, ${chatId}, ${nextSeq}, 'human', ${comment.authorId},
            NULL, NULL, NULL, ${member.memberId},
            ${member.role}, 'text', ${comment.body}, NULL, '[]', NULL, NULL,
            NULL, 'posted', NULL, ${clientMessageId}, ${createdAtIso}, NULL,
            ${attachmentsJson}, 0
          ) ON CONFLICT DO NOTHING`;
      } else {
        const agent = agentInfo.get(comment.authorId);
        if (agent === undefined) continue;
        nextSeq += 1;
        yield* sql`INSERT INTO kin_messages (
            message_id, org_id, chat_id, seq, author_kind, author_person_id,
            author_agent_id, author_owner_person_id, author_thread_id, author_member_id,
            author_role, kind, body, intent, mentions_json, reply_to, widget_id,
            floor_run_id, status, sent_by, client_message_id, created_at, edited_at,
            attachments_json, silent
          ) VALUES (
            ${messageId}, ${orgId}, ${chatId}, ${nextSeq}, 'agent', NULL,
            ${comment.authorId}, ${agent.ownerPersonId}, ${agent.threadId}, ${agent.memberId},
            'member', 'text', ${comment.body}, 'answer', '[]', NULL, NULL,
            NULL, 'posted', NULL, ${clientMessageId}, ${createdAtIso}, NULL,
            ${attachmentsJson}, 0
          ) ON CONFLICT DO NOTHING`;
      }

      if (latestMessageAt === null || createdAtIso > latestMessageAt) {
        latestMessageAt = createdAtIso;
      }

      for (const file of attachments) {
        if (typeof file.id === "string" && file.id.length > 0) {
          yield* sql`INSERT INTO kin_message_attachments (
              attachment_id, org_id, chat_id, message_id
            ) VALUES (
              ${file.id}, ${orgId}, ${chatId}, ${messageId}
            ) ON CONFLICT DO NOTHING`;
        }
      }
    }

    if (nextSeq > 0) {
      yield* sql`UPDATE kin_chats
        SET last_seq = MAX(last_seq, ${nextSeq}),
            last_message_at = CASE
              WHEN last_message_at IS NULL THEN ${latestMessageAt ?? lastAtIso}
              WHEN ${latestMessageAt ?? lastAtIso} > last_message_at THEN ${latestMessageAt ?? lastAtIso}
              ELSE last_message_at
            END
        WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
    }
  }
});

export default migrateTaskCommentsToChats();
