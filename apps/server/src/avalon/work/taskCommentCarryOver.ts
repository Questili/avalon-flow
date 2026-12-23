import { type AvalonChatId, type AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KEY_SENT_STORED } from "../chat/keySent.ts";
import { shortHash } from "../shortHash.ts";
import {
  canPersonSeeRecord,
  recordParticipantIds,
  resolveRecordForViewer,
  systemWho,
} from "../spaceEngine/service/chatRefs.ts";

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
};

type StoredAttachment = { readonly id?: unknown };

const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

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

/**
 * Moves any standing comments on a Space record into its newly created discussion chat.
 * Reads membership and visibility from the live Space engine; safe to call repeatedly.
 */
export const migrateTaskCommentsForRecord = Effect.fn("AvalonTaskCommentCarryOver.migrateRecord")(
  function* (orgId: AvalonOrgId, recordId: string, chatId: AvalonChatId) {
    const sql = yield* SqlClient.SqlClient;
    const hasEngineNotes = yield* sql`SELECT 1 FROM sqlite_master
      WHERE type = 'table' AND name = 'avalon_engine_record_notes'`;
    const hasLegacyNotes = yield* sql`SELECT 1 FROM sqlite_master
      WHERE type = 'table' AND name = 'avalon_record_comments'`;
    if (hasEngineNotes.length === 0 && hasLegacyNotes.length === 0) return;

    const comments: Array<CommentRow> = [];
    if (hasEngineNotes.length > 0) {
      const engineRows = yield* sql<CommentRow>`SELECT
          n.org_id AS "orgId",
          n.note_id AS "commentId",
          n.record_id AS "recordId",
          n.seq AS seq,
          n.author_kind AS "authorKind",
          n.author_id AS "authorId",
          n.body AS body,
          n.files_json AS "filesJson",
          n.created_at AS "createdAt",
          NULL AS "codingAgentKey"
        FROM avalon_engine_record_notes n
        WHERE n.org_id = ${orgId} AND n.record_id = ${recordId}
          AND n.removed_at IS NULL
        ORDER BY n.created_at ASC, n.seq ASC`;
      comments.push(...engineRows);
    }
    if (comments.length === 0 && hasLegacyNotes.length > 0) {
      const commentColumns = yield* sql<{
        name: string;
      }>`PRAGMA table_info(avalon_record_comments)`;
      const hasCodingKey = commentColumns.some(({ name }) => name === "coding_agent_key");
      const legacyRows = yield* sql<CommentRow>`SELECT
          c.org_id AS "orgId",
          c.comment_id AS "commentId",
          c.record_id AS "recordId",
          c.seq AS seq,
          c.author_kind AS "authorKind",
          c.author_id AS "authorId",
          c.body AS body,
          c.files_json AS "filesJson",
          c.created_at AS "createdAt",
          ${hasCodingKey ? sql`c.coding_agent_key` : sql`NULL`} AS "codingAgentKey"
        FROM avalon_record_comments c
        WHERE c.org_id = ${orgId} AND c.record_id = ${recordId}
          AND c.removed_at IS NULL
          AND c.comment_id NOT GLOB 'pnote_*'
        ORDER BY c.created_at ASC, c.seq ASC`;
      comments.push(...legacyRows);
    }
    if (comments.length === 0) return;

    const first = comments[0]!;
    const last = comments[comments.length - 1]!;
    const firstAtIso = iso(first.createdAt);
    const lastAtIso = iso(last.createdAt);

    const viewed = yield* resolveRecordForViewer(orgId, systemWho(), recordId);
    const commentAuthors = new Set<string>();
    const candidatePeople = new Set<string>();
    if (viewed !== undefined) {
      for (const id of recordParticipantIds(viewed.cKind, viewed.row)) candidatePeople.add(id);
    }
    const [maker] = yield* sql<{ madeBy: string }>`SELECT made_by AS "madeBy" FROM avalon_engine_ids
      WHERE org_id = ${orgId} AND id = ${recordId} LIMIT 1`;
    if (maker !== undefined) candidatePeople.add(maker.madeBy);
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
      const sees =
        isOwnerLevel ||
        (yield* canPersonSeeRecord(orgId, AvalonPersonId.make(person.personId), recordId));
      if (sees) {
        visibleActivePeople.push({ personId: person.personId, ownerLevel: isOwnerLevel });
        visibleActiveSet.add(person.personId);
      }
    }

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

    const preExisting = yield* sql<{ personId: string; memberId: string }>`SELECT
        person_id AS "personId", member_id AS "memberId"
      FROM avalon_chat_members
      WHERE org_id = ${orgId} AND chat_id = ${chatId}
        AND principal_kind = 'person' AND left_at IS NULL AND person_id IS NOT NULL`;
    const seenActive = new Set(activeMemberIds.map((m) => m.memberId));
    for (const row of preExisting) {
      if (!seenActive.has(row.memberId)) {
        seenActive.add(row.memberId);
        activeMemberIds.push(row);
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
    let skipped = 0;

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
          skipped += 1;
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
          skipped += 1;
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
        skipped += 1;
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

      if (insertedCount > 0) {
        for (const member of activeMemberIds) {
          yield* sql`INSERT INTO avalon_read_state (
              org_id, chat_id, member_id, last_read_seq, answered_seq, updated_at
            ) VALUES (
              ${orgId}, ${chatId}, ${member.memberId}, ${nextSeq}, ${nextSeq}, ${readAtIso}
            ) ON CONFLICT (chat_id, member_id) DO NOTHING`;
        }
      }
    }

    if (skipped > 0) {
      yield* Effect.logWarning("Avalon skipped unmappable deferred record comments", {
        orgId,
        recordId,
        skipped,
      });
    }
  },
);
