// oxlint-disable effecttsgo/node-builtin-import -- self-contained migration hashes deterministic ids without importing app code.
import * as NodeCrypto from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const KEY_SENT_STORED = "send:key:";

const shortHash = (value: string, length: number) =>
  NodeCrypto.createHash("sha256").update(value).digest("hex").slice(0, length);

type CommentRow = {
  readonly orgId: string;
  readonly commentId: string;
  readonly recordId: string;
  readonly seq: number;
  readonly authorKind: string;
  readonly authorId: string;
  readonly body: string;
  readonly filesJson: string;
  readonly createdAt: number;
  readonly codingAgentKey: string | null;
  readonly taskTitle: string;
  readonly ownerKind: "person" | "agent";
  readonly ownerId: string;
  readonly askedBy: string | null;
  readonly markedBy: string | null;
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

type SkipCounts = {
  unknownPerson: number;
  missingAgent: number;
  unexpectedAuthorKind: number;
  soloDeferred: number;
};

/** Self-contained copy of work-record visibility at K270 so future app changes cannot alter it. */
const personSeesWorkRecordSql = Effect.fn("K270_TaskDiscussChats.personSeesWork")(function* (
  orgId: string,
  personId: string,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.record_id = ${recordId} AND r.register_id = 'work'
      AND (
        EXISTS (
          SELECT 1 FROM avalon_people p
          WHERE p.org_id = r.org_id AND p.person_id = ${personId}
            AND COALESCE(p.access, CASE WHEN EXISTS (
              SELECT 1 FROM avalon_leads al
              JOIN avalon_agents aa ON aa.org_id = al.org_id AND aa.agent_id = al.agent_id
              WHERE al.org_id = p.org_id AND aa.owner_person_id = p.person_id
            ) THEN 'owner' ELSE 'member' END) IN ('owner', 'co_owner')
        )
        OR (
          NOT (
            r.category = 'obligation' AND EXISTS (
              SELECT 1 FROM avalon_record_links dl
              JOIN avalon_records d ON d.org_id = dl.org_id AND d.record_id = dl.target
              WHERE dl.org_id = r.org_id AND dl.record_id = r.record_id
                AND dl.kind = 'record' AND d.register_id = 'deals'
                AND (d.sensitive = 1 OR EXISTS (
                  SELECT 1 FROM avalon_company_shell sh, json_each(sh.shell_json) j
                  WHERE sh.org_id = r.org_id
                    AND json_extract(j.value, '$.id') IN ('deals', 'clients')
                    AND json_extract(j.value, '$.on') = 0
                ))
            )
          )
          AND (
            (r.owner_kind = 'person' AND r.owner_id = ${personId})
            OR EXISTS (SELECT 1 FROM json_each(r.fields_json, '$.attendees') a WHERE a.value = 'person:' || ${personId})
            OR EXISTS (SELECT 1 FROM json_each(r.fields_json, '$.alsoOn') o WHERE o.value = 'person:' || ${personId})
            OR r.marked_by_person_id = ${personId}
            OR (r.sensitive = 0 AND ((r.created_by_kind = 'person' AND r.created_by_id = ${personId})
              OR r.assigned_by_person_id = ${personId}))
          )
        )
        OR (
          r.sensitive = 0
          AND NOT (
            r.category = 'obligation' AND EXISTS (
              SELECT 1 FROM avalon_record_links dl
              JOIN avalon_records d ON d.org_id = dl.org_id AND d.record_id = dl.target
              WHERE dl.org_id = r.org_id AND dl.record_id = r.record_id
                AND dl.kind = 'record' AND d.register_id = 'deals'
                AND (d.sensitive = 1 OR EXISTS (
                  SELECT 1 FROM avalon_company_shell sh, json_each(sh.shell_json) j
                  WHERE sh.org_id = r.org_id
                    AND json_extract(j.value, '$.id') IN ('deals', 'clients')
                    AND json_extract(j.value, '$.on') = 0
                ))
            )
          )
          AND (
            r.team_shared = 1
            OR EXISTS (
              SELECT 1 FROM avalon_records mp, json_each(mp.fields_json, '$.members') m
              WHERE mp.org_id = r.org_id AND mp.register_id = 'projects'
                AND mp.record_id = r.project_id AND m.value = 'person:' || ${personId}
            )
          )
        )
        OR (
          r.sensitive = 0 AND EXISTS (
            SELECT 1 FROM avalon_records lp
            WHERE lp.org_id = r.org_id AND lp.register_id = 'projects'
              AND lp.owner_kind = 'person' AND lp.owner_id = ${personId}
              AND lp.record_id = r.project_id
          )
        )
      )
    LIMIT 1`;
  return rows.length > 0;
});

const migrateCommentsIntoChat = Effect.fn("K270_TaskDiscussChats.migrateTask")(function* (
  comments: ReadonlyArray<CommentRow>,
  options: {
    readonly markAllMembersRead: boolean;
    readonly skipped: SkipCounts;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const first = comments[0]!;
  const last = comments[comments.length - 1]!;
  const { orgId, recordId } = first;
  const firstAtIso = iso(first.createdAt);
  const lastAtIso = iso(last.createdAt);

  const orgExists = yield* sql`SELECT 1 FROM avalon_orgs WHERE org_id = ${orgId} LIMIT 1`;
  if (orgExists.length === 0) return;

  const [existingChat] = yield* sql<{ chatId: string }>`SELECT chat_id AS "chatId"
      FROM avalon_chats WHERE org_id = ${orgId} AND task_record_id = ${recordId} LIMIT 1`;

  // Gather task people + comment authors to evaluate who can see the task TODAY.
  const commentAuthors = new Set<string>();
  const candidatePeople = new Set<string>();
  if (first.ownerKind === "person") candidatePeople.add(first.ownerId);
  if (first.askedBy !== null) candidatePeople.add(first.askedBy);
  if (first.markedBy !== null) candidatePeople.add(first.markedBy);
  for (const personId of parseAlsoOnPeople(first.taskFieldsJson)) candidatePeople.add(personId);
  for (const comment of comments) {
    if (comment.authorKind === "person") {
      candidatePeople.add(comment.authorId);
      commentAuthors.add(comment.authorId);
    }
  }

  const peopleRows =
    candidatePeople.size === 0
      ? []
      : yield* sql<{ personId: string; removedAt: unknown; access: string | null }>`SELECT
            person_id AS "personId", removed_at AS "removedAt", access
          FROM avalon_people
          WHERE org_id = ${orgId} AND person_id IN ${sql.in([...candidatePeople])}
          ORDER BY person_id`;

  const visibleActivePeople: Array<{
    readonly personId: string;
    readonly ownerLevel: boolean;
  }> = [];
  const visibleActiveSet = new Set<string>();
  for (const person of peopleRows) {
    if (person.removedAt !== null) continue;
    const isOwnerLevel = person.access === "owner" || person.access === "co_owner";
    const sees = isOwnerLevel || (yield* personSeesWorkRecordSql(orgId, person.personId, recordId));
    if (sees) {
      visibleActivePeople.push({ personId: person.personId, ownerLevel: isOwnerLevel });
      visibleActiveSet.add(person.personId);
    }
  }

  // Preserved K270 behavior: never create a one-member group chat inside K270 itself; K275
  // migrates the remaining deferred tasks into their own task chats.
  if (existingChat === undefined && visibleActivePeople.length < 2) {
    options.skipped.soloDeferred += comments.length;
    return;
  }

  const chatId = existingChat?.chatId ?? `task-chat-${shortHash(`${orgId}:${recordId}`, 24)}`;
  if (existingChat === undefined) {
    const title = first.taskTitle.trim().slice(0, 120) || "Task discussion";
    yield* sql`INSERT INTO avalon_chats (
        chat_id, org_id, kind, title, team_id, direct_key, last_seq, last_message_at,
        created_at, archived_at, lead_agent_id, default_answerer, shared_at, shared_from_seq, task_record_id
      ) VALUES (
        ${chatId}, ${orgId}, 'team_group', ${title}, NULL, NULL, 0, ${lastAtIso},
        ${firstAtIso}, NULL, NULL, 0, ${first.createdAt}, 1, ${recordId}
      ) ON CONFLICT DO NOTHING`;
  }

  // Only one owner member is allowed per chat (AvalonChatRepository constraint).
  const [existingOwner] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
    FROM avalon_chat_members
    WHERE org_id = ${orgId} AND chat_id = ${chatId} AND role = 'owner'
    LIMIT 1`;
  const chatOwnerId =
    existingOwner !== undefined
      ? null
      : (visibleActivePeople.find((p) => p.ownerLevel)?.personId ?? null);

  const personMemberId = new Map<string, { readonly memberId: string; readonly role: string }>();
  const activeMemberIds: Array<{ readonly personId: string; readonly memberId: string }> = [];

  for (const person of peopleRows) {
    const isVisibleActive = visibleActiveSet.has(person.personId);
    const isAuthor = commentAuthors.has(person.personId);
    if (!isVisibleActive && !isAuthor) continue;
    const role = isVisibleActive && person.personId === chatOwnerId ? "owner" : "member";
    const leftAt = isVisibleActive ? null : firstAtIso;
    const memberId = `tcm-${shortHash(`${orgId}:${chatId}:p:${person.personId}`, 24)}`;
    yield* sql`INSERT INTO avalon_chat_members (
        org_id, chat_id, member_id, role, joined_at, left_at, muted_until,
        principal_kind, person_id, agent_id, joined_seq
      ) VALUES (
        ${orgId}, ${chatId}, ${memberId}, ${role}, ${firstAtIso}, ${leftAt}, NULL,
        'person', ${person.personId}, NULL, 0
      ) ON CONFLICT DO NOTHING`;
    const [actual] = yield* sql<{
      memberId: string;
      role: string;
      leftAt: string | null;
    }>`SELECT member_id AS "memberId", role, left_at AS "leftAt"
      FROM avalon_chat_members
      WHERE org_id = ${orgId} AND chat_id = ${chatId}
        AND principal_kind = 'person' AND person_id = ${person.personId}
      LIMIT 1`;
    if (actual !== undefined) {
      personMemberId.set(person.personId, actual);
      if (actual.leftAt === null) {
        activeMemberIds.push({ personId: person.personId, memberId: actual.memberId });
      }
    }
  }

  if (existingChat !== undefined) {
    const preExisting = yield* sql<{ personId: string; memberId: string }>`SELECT
        person_id AS "personId", member_id AS "memberId"
      FROM avalon_chat_members
      WHERE org_id = ${orgId} AND chat_id = ${chatId}
        AND principal_kind = 'person' AND left_at IS NULL AND person_id IS NOT NULL`;
    const seen = new Set(activeMemberIds.map((m) => m.memberId));
    for (const row of preExisting) {
      if (!seen.has(row.memberId)) {
        seen.add(row.memberId);
        activeMemberIds.push(row);
      }
    }
  }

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
      FROM avalon_agents
      WHERE org_id = ${orgId} AND agent_id IN ${sql.in(agentIds)}`;
    for (const agent of agents) {
      const memberId = `tcm-${shortHash(`${orgId}:${chatId}:a:${agent.agentId}`, 24)}`;
      yield* sql`INSERT INTO avalon_chat_members (
          org_id, chat_id, member_id, role, joined_at, left_at, muted_until,
          principal_kind, person_id, agent_id, joined_seq
        ) VALUES (
          ${orgId}, ${chatId}, ${memberId}, 'member', ${firstAtIso}, ${firstAtIso}, NULL,
          'agent', NULL, ${agent.agentId}, 0
        ) ON CONFLICT DO NOTHING`;
      const [actual] = yield* sql<{ memberId: string }>`SELECT member_id AS "memberId"
        FROM avalon_chat_members
        WHERE org_id = ${orgId} AND chat_id = ${chatId}
          AND principal_kind = 'agent' AND agent_id = ${agent.agentId}
        LIMIT 1`;
      const [thread] = yield* sql<{ threadId: string }>`SELECT thread_id AS "threadId"
        FROM avalon_agent_threads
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
    FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
  let nextSeq = seqRow?.maxSeq ?? 0;
  let latestMessageAt: string | null = null;
  let insertedCount = 0;

  for (const comment of comments) {
    const messageId = `migrated-cmt-${shortHash(`${orgId}:${comment.commentId}`, 24)}`;
    const exists = yield* sql`SELECT 1 FROM avalon_messages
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
      if (member === undefined) {
        options.skipped.unknownPerson += 1;
        continue;
      }
      nextSeq += 1;
      yield* sql`INSERT INTO avalon_messages (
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
      insertedCount += 1;
    } else if (comment.authorKind === "agent") {
      const agent = agentInfo.get(comment.authorId);
      if (agent === undefined) {
        options.skipped.missingAgent += 1;
        continue;
      }
      nextSeq += 1;
      yield* sql`INSERT INTO avalon_messages (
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
      insertedCount += 1;
    } else {
      options.skipped.unexpectedAuthorKind += 1;
      continue;
    }

    if (latestMessageAt === null || createdAtIso > latestMessageAt) {
      latestMessageAt = createdAtIso;
    }

    for (const file of attachments) {
      if (typeof file.id === "string" && file.id.length > 0) {
        yield* sql`INSERT INTO avalon_message_attachments (
            attachment_id, org_id, chat_id, message_id
          ) VALUES (
            ${file.id}, ${orgId}, ${chatId}, ${messageId}
          ) ON CONFLICT DO NOTHING`;
      }
    }
  }

  if (nextSeq > 0) {
    const readAtIso = latestMessageAt ?? lastAtIso;
    yield* sql`UPDATE avalon_chats
      SET last_seq = MAX(last_seq, ${nextSeq}),
          last_message_at = CASE
            WHEN last_message_at IS NULL THEN ${readAtIso}
            WHEN ${readAtIso} > last_message_at THEN ${readAtIso}
            ELSE last_message_at
          END
      WHERE org_id = ${orgId} AND chat_id = ${chatId}`;

    if (insertedCount > 0 && options.markAllMembersRead) {
      for (const member of activeMemberIds) {
        yield* sql`INSERT INTO avalon_read_state (
            org_id, chat_id, member_id, last_read_seq, answered_seq, updated_at
          ) VALUES (
            ${orgId}, ${chatId}, ${member.memberId}, ${nextSeq}, ${nextSeq}, ${readAtIso}
          ) ON CONFLICT (chat_id, member_id) DO NOTHING`;
      }
    }
  }
});

export const migrateTaskCommentsToChats = Effect.fn("K270_TaskDiscussChats.migrate")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const chatColumns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_chats)`;
  if (!chatColumns.some(({ name }) => name === "task_record_id"))
    yield* sql`ALTER TABLE avalon_chats ADD COLUMN task_record_id TEXT`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_avalon_chats_task
    ON avalon_chats (org_id, task_record_id) WHERE task_record_id IS NOT NULL`;

  const hasCommentsTable = yield* sql`SELECT 1 FROM sqlite_master
    WHERE type = 'table' AND name = 'avalon_record_comments'`;
  if (hasCommentsTable.length === 0) return;

  const commentColumns = yield* sql<{ name: string }>`PRAGMA table_info(avalon_record_comments)`;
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
      r.marked_by_person_id AS "markedBy",
      r.fields_json AS "taskFieldsJson"
    FROM avalon_record_comments c
    JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
    WHERE r.register_id = 'work'
      AND c.removed_at IS NULL
      AND c.comment_id NOT GLOB 'pnote_*'
    ORDER BY c.org_id ASC, c.record_id ASC, c.created_at ASC, c.seq ASC`;

  const byTask = new Map<string, Array<CommentRow>>();
  for (const row of rows) {
    const key = `${row.orgId}\u0000${row.recordId}`;
    const list = byTask.get(key) ?? [];
    list.push(row);
    byTask.set(key, list);
  }

  const skipped: SkipCounts = {
    unknownPerson: 0,
    missingAgent: 0,
    unexpectedAuthorKind: 0,
    soloDeferred: 0,
  };

  for (const comments of byTask.values()) {
    yield* migrateCommentsIntoChat(comments, { markAllMembersRead: true, skipped });
  }

  if (skipped.unknownPerson + skipped.missingAgent + skipped.unexpectedAuthorKind > 0) {
    yield* Effect.logWarning("K270 skipped comments with missing or unknown authors", skipped);
  }
  if (skipped.soloDeferred > 0) {
    yield* Effect.logInfo(
      "K270 deferred comments on one-person tasks until a teammate joins Discuss",
      {
        soloDeferred: skipped.soloDeferred,
      },
    );
  }
});

export default migrateTaskCommentsToChats();
