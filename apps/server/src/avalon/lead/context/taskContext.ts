import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { docSeenBy } from "../../docs/access.ts";
import { fieldList, parseFields } from "../../work/lists.ts";
import { stepsOf } from "../../work/recordRows.ts";
import { entriesShown } from "../../work/sensitiveReads.ts";
import { AVALON_OWNER_LEVEL, seenBy, viewerOfPeople } from "../../work/teamView.ts";
import { turnPeople } from "../Audience.ts";
import { markLabelledRecordsShown } from "../OutsideContent.ts";
import { quote } from "../quote.ts";
import {
  LEAD_CONTEXT_SCOPES,
  partEntry,
  readFailed,
  sharedPart,
  type LeadContextProvider,
} from "./types.ts";

export const taskContext: LeadContextProvider = {
  id: "chat.task",
  priority: 235,
  requiredScopes: [LEAD_CONTEXT_SCOPES.standard, LEAD_CONTEXT_SCOPES.liveTurn],
  entries: Effect.fnUntraced(function* (ctx) {
    const chat = ctx.laneChat;
    if (chat?.task === undefined || chat.archivedAt !== null || chat.chatId !== ctx.lane?.chatId)
      return [];
    const { sql, orgId, clip } = ctx;
    const block = yield* Effect.gen(function* () {
      const behind = ctx.ownerOnly ? undefined : yield* turnPeople(ctx.input);
      if (!ctx.ownerOnly && behind === undefined) return null;
      const viewer =
        behind === undefined || behind.people.length === 0
          ? AVALON_OWNER_LEVEL
          : viewerOfPeople(behind.people);
      const [task] = yield* sql<{
        recordId: string;
        key: string;
        title: string;
        state: string;
        holder: string;
        dueAt: number | null;
        brief: string;
        fieldsJson: string;
        stepsJson: string | null;
        projectId: string | null;
      }>`SELECT r.record_id AS "recordId", r.key, r.title, r.state,
          r.owner_kind || ':' || r.owner_id AS holder, r.due_at AS "dueAt", r.notes AS brief,
          r.fields_json AS "fieldsJson", r.steps_json AS "stepsJson", r.project_id AS "projectId"
        FROM avalon_records r JOIN avalon_chats c ON c.org_id = r.org_id AND c.task_record_id = r.record_id
        WHERE r.org_id = ${orgId} AND r.register_id = 'work' AND c.chat_id = ${chat.chatId}
          AND c.archived_at IS NULL AND ${seenBy(sql, viewer)}`;
      if (task === undefined) return null;
      const [project] =
        task.projectId === null
          ? []
          : yield* sql<{ key: string; title: string }>`
        SELECT r.key, r.title FROM avalon_records r WHERE r.org_id = ${orgId}
          AND r.record_id = ${task.projectId} AND r.register_id = 'projects' AND ${seenBy(sql, viewer)}`;
      const links = yield* sql<{ kind: string; target: string }>`
        SELECT kind, shown AS target FROM (
        SELECT l.kind, l.target, l.created_at, CASE WHEN l.kind = 'record' THEN COALESCE(
            (SELECT r.key FROM avalon_records r WHERE r.org_id = l.org_id AND r.record_id = l.target
              AND ${seenBy(sql, viewer)}),
            (SELECT r.key FROM avalon_docs r WHERE r.org_id = l.org_id AND r.record_id = l.target
              AND ${docSeenBy(sql, viewer)})) ELSE l.target END AS shown
        FROM avalon_record_links l
        WHERE l.org_id = ${orgId} AND l.record_id = ${task.recordId}
          AND l.kind IN ('pull_request','url','record'))
        WHERE shown IS NOT NULL ORDER BY created_at DESC, target LIMIT 6`;
      const keys = [
        task.key,
        ...(project ? [project.key] : []),
        ...links.flatMap((link) => (link.kind === "record" ? [link.target] : [])),
      ];
      yield* entriesShown({ orgId, wakeupId: ctx.input.wakeupId, keys, recordIds: [] });
      yield* markLabelledRecordsShown({ orgId, agentId: ctx.agentId }, { keys });
      return quote("Task context", {
        key: task.key,
        title: clip(task.title, 200),
        state: task.state,
        holder: task.holder,
        holderName: chat.task?.holderName,
        alsoOn: fieldList(parseFields(task.fieldsJson), "alsoOn").slice(0, 12),
        dueAt: task.dueAt === null ? null : DateTime.formatIso(DateTime.makeUnsafe(task.dueAt)),
        project: project && { key: project.key, title: clip(project.title, 120) },
        brief: clip(task.brief, 600),
        checklist: stepsOf({ registerId: "work", stepsJson: task.stepsJson })
          .slice(0, 10)
          .map(({ title, done }) => ({ title: clip(title, 100), done })),
        links: links.map(({ kind, target }) => ({ kind, target: clip(target, 180) })),
      });
    }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.catch(readFailed("Avalon task context unavailable")),
    );
    return block === null ? [] : [partEntry(sharedPart("message", block))];
  }),
};
