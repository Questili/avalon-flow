// oxlint-disable effecttsgo/node-builtin-import -- self-contained migration hashes deterministic ids without importing app code.
import * as NodeCrypto from "node:crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const KEY_SENT_STORED = "send:key:";

const shortHash = (value: string, length: number) =>
  NodeCrypto.createHash("sha256").update(value).digest("hex").slice(0, length);

const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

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
  readonly createdByKind: string;
  readonly createdById: string;
  readonly askedBy: string | null;
  readonly assignedBy: string | null;
  readonly markedBy: string | null;
  readonly sensitive: number;
  readonly teamShared: number;
  readonly projectId: string | null;
  readonly category: string | null;
  readonly taskFieldsJson: string;
};

type ParsedTaskFields = {
  readonly alsoOn: ReadonlySet<string>;
  readonly attendees: ReadonlySet<string>;
};

const parsePersonRefs = (raw: unknown): Set<string> => {
  const out = new Set<string>();
  if (!Array.isArray(raw)) return out;
  for (const entry of raw) {
    if (typeof entry === "string" && entry.startsWith("person:")) {
      out.add(entry.slice("person:".length));
    }
  }
  return out;
};

const parseTaskFields = (fieldsJson: string): ParsedTaskFields => {
  try {
    const parsed = JSON.parse(fieldsJson) as {
      readonly alsoOn?: unknown;
      readonly attendees?: unknown;
    };
    return {
      alsoOn: parsePersonRefs(parsed.alsoOn),
      attendees: parsePersonRefs(parsed.attendees),
    };
  } catch {
    return { alsoOn: new Set(), attendees: new Set() };
  }
};

const parseProjectMembers = (fieldsJson: string): Set<string> => {
  try {
    const parsed = JSON.parse(fieldsJson) as { readonly members?: unknown };
    return parsePersonRefs(parsed.members);
  } catch {
    return new Set();
  }
};

const encodeAttachmentsJson = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(Schema.Unknown)),
);

const parseAttachments = (filesJson: string): ReadonlyArray<{ readonly id?: unknown }> => {
  try {
    const parsed = JSON.parse(filesJson) as unknown;
    return Array.isArray(parsed) ? (parsed as ReadonlyArray<{ readonly id?: unknown }>) : [];
  } catch {
    return [];
  }
};

const chunkOf = <T>(
  items: ReadonlyArray<T>,
  size: number,
): ReadonlyArray<readonly [T, ...Array<T>]> => {
  const out: Array<readonly [T, ...Array<T>]> = [];
  for (let i = 0; i < items.length; i += size) {
    const [head, ...rest] = items.slice(i, i + size);
    if (head !== undefined) out.push([head, ...rest]);
  }
  return out;
};

/**
 * Moves standing work comments that K270 left deferred (one-person tasks and tasks with no
 * active task-people left) into the task's own linked discussion chat so nobody loses sight of
 * notes or files after upgrade. Safe to run repeatedly; leaves avalon_record_comments untouched.
 */
export const migrateSoloTaskCommentsToChats = Effect.fn("K275_SoloTaskCommentsToChats.migrate")(
  function* () {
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
        r.created_by_kind AS "createdByKind",
        r.created_by_id AS "createdById",
        COALESCE(r.asked_by_person_id,
          CASE WHEN r.created_by_kind = 'person' THEN r.created_by_id END,
          r.assigned_by_person_id) AS "askedBy",
        r.assigned_by_person_id AS "assignedBy",
        r.marked_by_person_id AS "markedBy",
        r.sensitive AS sensitive,
        r.team_shared AS "teamShared",
        r.project_id AS "projectId",
        r.category AS category,
        r.fields_json AS "taskFieldsJson"
      FROM avalon_record_comments c
      JOIN avalon_orgs o ON o.org_id = c.org_id
      JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
      WHERE r.register_id = 'work'
        AND c.removed_at IS NULL
        AND c.comment_id NOT GLOB 'pnote_*'
        AND NOT EXISTS (
          SELECT 1 FROM avalon_chats ch
          WHERE ch.org_id = c.org_id AND ch.task_record_id = c.record_id
        )
      ORDER BY c.org_id ASC, c.record_id ASC, c.created_at ASC, c.seq ASC`;
    if (rows.length === 0) return;

    const byTask = new Map<string, Array<CommentRow & { readonly messageId: string }>>();
    const orgSet = new Set<string>();
    for (const row of rows) {
      const messageId = `migrated-cmt-${shortHash(`${row.orgId}:${row.commentId}`, 24)}`;
      orgSet.add(row.orgId);
      const key = `${row.orgId}\u0000${row.recordId}`;
      let list = byTask.get(key);
      if (list === undefined) {
        list = [];
        byTask.set(key, list);
      }
      list.push({ ...row, messageId });
    }
    if (byTask.size === 0) return;

    const orgIds = [...orgSet];

    // Pre-load people (with exact owner-level fallback when access is unset) per org.
    const peopleRows = yield* sql<{
      orgId: string;
      personId: string;
      removedAt: unknown;
      ownerLevel: number;
    }>`SELECT
        p.org_id AS "orgId",
        p.person_id AS "personId",
        p.removed_at AS "removedAt",
        CASE WHEN COALESCE(p.access, CASE WHEN EXISTS (
          SELECT 1 FROM avalon_leads al
          JOIN avalon_agents aa ON aa.org_id = al.org_id AND aa.agent_id = al.agent_id
          WHERE al.org_id = p.org_id AND aa.owner_person_id = p.person_id
        ) THEN 'owner' ELSE 'member' END) IN ('owner', 'co_owner') THEN 1 ELSE 0 END AS "ownerLevel"
      FROM avalon_people p
      WHERE p.org_id IN ${sql.in(orgIds)}
      ORDER BY p.org_id, p.person_id`;
    const peopleByOrg = new Map<
      string,
      Map<string, { readonly removed: boolean; readonly ownerLevel: boolean }>
    >();
    for (const p of peopleRows) {
      let map = peopleByOrg.get(p.orgId);
      if (map === undefined) {
        map = new Map();
        peopleByOrg.set(p.orgId, map);
      }
      map.set(p.personId, { removed: p.removedAt !== null, ownerLevel: p.ownerLevel === 1 });
    }

    // Pre-load agents and their latest thread per org.
    const agentRows = yield* sql<{
      orgId: string;
      agentId: string;
      ownerPersonId: string;
      threadId: string | null;
    }>`SELECT
        a.org_id AS "orgId",
        a.agent_id AS "agentId",
        a.owner_person_id AS "ownerPersonId",
        (SELECT t.thread_id FROM avalon_agent_threads t
          WHERE t.org_id = a.org_id AND t.agent_id = a.agent_id
          ORDER BY t.started_at DESC LIMIT 1) AS "threadId"
      FROM avalon_agents a
      WHERE a.org_id IN ${sql.in(orgIds)}`;
    const agentsByOrg = new Map<
      string,
      Map<string, { readonly ownerPersonId: string; readonly threadId: string }>
    >();
    for (const a of agentRows) {
      let map = agentsByOrg.get(a.orgId);
      if (map === undefined) {
        map = new Map();
        agentsByOrg.set(a.orgId, map);
      }
      map.set(a.agentId, {
        ownerPersonId: a.ownerPersonId,
        threadId: a.threadId ?? `migrated-agent-thread-${a.agentId}`,
      });
    }

    // Pre-load project leads & member lists for exact personSees evaluation on work records.
    const projectRows = yield* sql<{
      orgId: string;
      projectId: string;
      ownerKind: string;
      ownerId: string;
      fieldsJson: string;
    }>`SELECT
        org_id AS "orgId",
        record_id AS "projectId",
        owner_kind AS "ownerKind",
        owner_id AS "ownerId",
        fields_json AS "fieldsJson"
      FROM avalon_records
      WHERE org_id IN ${sql.in(orgIds)} AND register_id = 'projects'`;
    const projectInfo = new Map<
      string,
      { readonly leadPersonId: string | null; readonly members: ReadonlySet<string> }
    >();
    for (const proj of projectRows) {
      projectInfo.set(`${proj.orgId}\u0000${proj.projectId}`, {
        leadPersonId: proj.ownerKind === "person" ? proj.ownerId : null,
        members: parseProjectMembers(proj.fieldsJson),
      });
    }

    // Pre-load obligation tasks sitting on a private or hidden deal (inheritedSensitive for work).
    const hiddenObligationRows = yield* sql<{ orgId: string; recordId: string }>`SELECT DISTINCT
        dl.org_id AS "orgId", dl.record_id AS "recordId"
      FROM avalon_record_links dl
      JOIN avalon_records d ON d.org_id = dl.org_id AND d.record_id = dl.target
      WHERE dl.org_id IN ${sql.in(orgIds)}
        AND dl.kind = 'record'
        AND d.register_id = 'deals'
        AND (d.sensitive = 1 OR EXISTS (
          SELECT 1 FROM avalon_company_shell sh, json_each(sh.shell_json) j
          WHERE sh.org_id = dl.org_id
            AND json_extract(j.value, '$.id') IN ('deals', 'clients')
            AND json_extract(j.value, '$.on') = 0
        ))`;
    const hiddenObligations = new Set(
      hiddenObligationRows.map((row) => `${row.orgId}\u0000${row.recordId}`),
    );

    const personSeesWork = (
      row: CommentRow,
      fields: ParsedTaskFields,
      personId: string,
      info: { readonly removed: boolean; readonly ownerLevel: boolean },
    ): boolean => {
      if (info.removed) return false;
      if (info.ownerLevel) return true;
      const inheritedSensitive =
        row.category === "obligation" && hiddenObligations.has(`${row.orgId}\u0000${row.recordId}`);
      const sensitiveNow = row.sensitive === 1 || inheritedSensitive;
      if (
        !inheritedSensitive &&
        ((row.ownerKind === "person" && row.ownerId === personId) ||
          fields.attendees.has(personId) ||
          fields.alsoOn.has(personId) ||
          row.markedBy === personId ||
          (row.sensitive === 0 &&
            ((row.createdByKind === "person" && row.createdById === personId) ||
              row.assignedBy === personId)))
      ) {
        return true;
      }
      const proj =
        row.projectId === null ? undefined : projectInfo.get(`${row.orgId}\u0000${row.projectId}`);
      if (!sensitiveNow && (row.teamShared === 1 || proj?.members.has(personId) === true)) {
        return true;
      }
      if (row.sensitive === 0 && proj?.leadPersonId === personId) {
        return true;
      }
      return false;
    };

    const chatsToInsert: Array<Record<string, unknown>> = [];
    const membersToInsert: Array<Record<string, unknown>> = [];
    const messagesToInsert: Array<Record<string, unknown>> = [];
    const attachmentsToInsert: Array<Record<string, unknown>> = [];
    const readStatesToInsert: Array<Record<string, unknown>> = [];

    let skippedUnknownPerson = 0;
    let skippedMissingAgent = 0;
    let skippedUnexpectedAuthorKind = 0;

    for (const comments of byTask.values()) {
      const first = comments[0]!;
      const last = comments[comments.length - 1]!;
      const { orgId, recordId } = first;
      const orgPeople = peopleByOrg.get(orgId) ?? new Map();
      const orgAgents = agentsByOrg.get(orgId) ?? new Map();

      // Only create a chat if at least one comment has a resolvable author.
      let hasResolvable = false;
      for (const comment of comments) {
        if (comment.authorKind === "person" && orgPeople.has(comment.authorId)) {
          hasResolvable = true;
          break;
        }
        if (comment.authorKind === "agent" && orgAgents.has(comment.authorId)) {
          hasResolvable = true;
          break;
        }
      }
      if (!hasResolvable) {
        for (const comment of comments) {
          if (comment.authorKind === "person") skippedUnknownPerson += 1;
          else if (comment.authorKind === "agent") skippedMissingAgent += 1;
          else skippedUnexpectedAuthorKind += 1;
        }
        continue;
      }

      const fields = parseTaskFields(first.taskFieldsJson);
      const firstAtIso = iso(first.createdAt);
      const lastAtIso = iso(last.createdAt);

      const commentAuthors = new Set<string>();
      const candidatePeople = new Set<string>();
      if (first.ownerKind === "person") candidatePeople.add(first.ownerId);
      if (first.askedBy !== null) candidatePeople.add(first.askedBy);
      if (first.markedBy !== null) candidatePeople.add(first.markedBy);
      for (const pid of fields.alsoOn) candidatePeople.add(pid);
      for (const comment of comments) {
        if (comment.authorKind === "person") {
          candidatePeople.add(comment.authorId);
          commentAuthors.add(comment.authorId);
        }
      }

      const sortedCandidates = [...candidatePeople].filter((pid) => orgPeople.has(pid)).toSorted();
      const visibleActivePeople: Array<{
        readonly personId: string;
        readonly ownerLevel: boolean;
      }> = [];
      const visibleActiveSet = new Set<string>();
      for (const personId of sortedCandidates) {
        const info = orgPeople.get(personId)!;
        if (personSeesWork(first, fields, personId, info)) {
          visibleActivePeople.push({ personId, ownerLevel: info.ownerLevel });
          visibleActiveSet.add(personId);
        }
      }

      const chatId = `task-chat-${shortHash(`${orgId}:${recordId}`, 24)}`;
      const chatOwnerId = visibleActivePeople.find((p) => p.ownerLevel)?.personId ?? null;

      const personMemberId = new Map<
        string,
        { readonly memberId: string; readonly role: string }
      >();
      const activeMemberIds: Array<{ readonly personId: string; readonly memberId: string }> = [];
      const seenActiveMembers = new Set<string>();

      for (const personId of sortedCandidates) {
        const isVisibleActive = visibleActiveSet.has(personId);
        const isAuthor = commentAuthors.has(personId);
        if (!isVisibleActive && !isAuthor) continue;
        const role = isVisibleActive && personId === chatOwnerId ? "owner" : "member";
        const leftAt = isVisibleActive ? null : firstAtIso;
        const memberId = `tcm-${shortHash(`${orgId}:${chatId}:p:${personId}`, 24)}`;
        membersToInsert.push({
          org_id: orgId,
          chat_id: chatId,
          member_id: memberId,
          role,
          joined_at: firstAtIso,
          left_at: leftAt,
          muted_until: null,
          principal_kind: "person",
          person_id: personId,
          agent_id: null,
          joined_seq: 0,
        });
        personMemberId.set(personId, { memberId, role });
        if (leftAt === null && !seenActiveMembers.has(memberId)) {
          seenActiveMembers.add(memberId);
          activeMemberIds.push({ personId, memberId });
        }
      }

      const agentMemberInfo = new Map<
        string,
        { readonly memberId: string; readonly ownerPersonId: string; readonly threadId: string }
      >();
      const seenAgents = new Set<string>();
      for (const comment of comments) {
        if (comment.authorKind !== "agent" || seenAgents.has(comment.authorId)) continue;
        seenAgents.add(comment.authorId);
        const agent = orgAgents.get(comment.authorId);
        if (agent === undefined) continue;
        const memberId = `tcm-${shortHash(`${orgId}:${chatId}:a:${comment.authorId}`, 24)}`;
        membersToInsert.push({
          org_id: orgId,
          chat_id: chatId,
          member_id: memberId,
          role: "member",
          joined_at: firstAtIso,
          left_at: firstAtIso,
          muted_until: null,
          principal_kind: "agent",
          person_id: null,
          agent_id: comment.authorId,
          joined_seq: 0,
        });
        agentMemberInfo.set(comment.authorId, {
          memberId,
          ownerPersonId: agent.ownerPersonId,
          threadId: agent.threadId,
        });
      }

      let nextSeq = 0;
      let latestMessageAt: string | null = null;
      let insertedCount = 0;

      for (const comment of comments) {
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
            skippedUnknownPerson += 1;
            continue;
          }
          nextSeq += 1;
          messagesToInsert.push({
            message_id: comment.messageId,
            org_id: orgId,
            chat_id: chatId,
            seq: nextSeq,
            author_kind: "human",
            author_person_id: comment.authorId,
            author_agent_id: null,
            author_owner_person_id: null,
            author_thread_id: null,
            author_member_id: member.memberId,
            author_role: member.role,
            kind: "text",
            body: comment.body,
            intent: null,
            mentions_json: "[]",
            reply_to: null,
            widget_id: null,
            floor_run_id: null,
            status: "posted",
            sent_by: null,
            client_message_id: clientMessageId,
            created_at: createdAtIso,
            edited_at: null,
            attachments_json: attachmentsJson,
            silent: 0,
          });
          insertedCount += 1;
        } else if (comment.authorKind === "agent") {
          const agent = agentMemberInfo.get(comment.authorId);
          if (agent === undefined) {
            skippedMissingAgent += 1;
            continue;
          }
          nextSeq += 1;
          messagesToInsert.push({
            message_id: comment.messageId,
            org_id: orgId,
            chat_id: chatId,
            seq: nextSeq,
            author_kind: "agent",
            author_person_id: null,
            author_agent_id: comment.authorId,
            author_owner_person_id: agent.ownerPersonId,
            author_thread_id: agent.threadId,
            author_member_id: agent.memberId,
            author_role: "member",
            kind: "text",
            body: comment.body,
            intent: "answer",
            mentions_json: "[]",
            reply_to: null,
            widget_id: null,
            floor_run_id: null,
            status: "posted",
            sent_by: null,
            client_message_id: clientMessageId,
            created_at: createdAtIso,
            edited_at: null,
            attachments_json: attachmentsJson,
            silent: 0,
          });
          insertedCount += 1;
        } else {
          skippedUnexpectedAuthorKind += 1;
          continue;
        }

        if (latestMessageAt === null || createdAtIso > latestMessageAt) {
          latestMessageAt = createdAtIso;
        }

        for (const file of attachments) {
          if (typeof file.id === "string" && file.id.length > 0) {
            attachmentsToInsert.push({
              attachment_id: file.id,
              org_id: orgId,
              chat_id: chatId,
              message_id: comment.messageId,
            });
          }
        }
      }

      if (insertedCount === 0) continue;

      const readAtIso = latestMessageAt ?? lastAtIso;
      const title = first.taskTitle.trim().slice(0, 120) || "Task discussion";
      chatsToInsert.push({
        chat_id: chatId,
        org_id: orgId,
        kind: "team_group",
        title,
        team_id: null,
        direct_key: null,
        last_seq: nextSeq,
        last_message_at: readAtIso,
        created_at: firstAtIso,
        archived_at: null,
        lead_agent_id: null,
        default_answerer: 0,
        shared_at: first.createdAt,
        shared_from_seq: 1,
        task_record_id: recordId,
      });

      for (const member of activeMemberIds) {
        readStatesToInsert.push({
          org_id: orgId,
          chat_id: chatId,
          member_id: member.memberId,
          last_read_seq: nextSeq,
          answered_seq: nextSeq,
          updated_at: readAtIso,
        });
      }
    }

    for (const chunk of chunkOf(chatsToInsert, 200)) {
      yield* sql`INSERT INTO avalon_chats ${sql.insert(chunk)} ON CONFLICT DO NOTHING`;
    }
    for (const chunk of chunkOf(membersToInsert, 200)) {
      yield* sql`INSERT INTO avalon_chat_members ${sql.insert(chunk)} ON CONFLICT DO NOTHING`;
    }
    for (const chunk of chunkOf(messagesToInsert, 100)) {
      yield* sql`INSERT INTO avalon_messages ${sql.insert(chunk)} ON CONFLICT DO NOTHING`;
    }
    for (const chunk of chunkOf(attachmentsToInsert, 500)) {
      yield* sql`INSERT INTO avalon_message_attachments ${sql.insert(chunk)} ON CONFLICT DO NOTHING`;
    }
    for (const chunk of chunkOf(readStatesToInsert, 500)) {
      yield* sql`INSERT INTO avalon_read_state ${sql.insert(chunk)} ON CONFLICT (chat_id, member_id) DO NOTHING`;
    }

    if (skippedUnknownPerson + skippedMissingAgent + skippedUnexpectedAuthorKind > 0) {
      yield* Effect.logWarning("K275 skipped comments with missing or unknown authors", {
        unknownPerson: skippedUnknownPerson,
        missingAgent: skippedMissingAgent,
        unexpectedAuthorKind: skippedUnexpectedAuthorKind,
      });
    }
  },
);

export default migrateSoloTaskCommentsToChats();
