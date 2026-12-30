import * as NodeServices from "@effect/platform-node/NodeServices";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as VcsProcess from "../../../vcs/VcsProcess.ts";
import { parseFrontMatter } from "../../memory/frontMatter.ts";
import { accessSql } from "../../people/AvalonAccess.ts";
import {
  personalSetter,
  privateDirectChatSql,
  recordPersonalSetup,
} from "../../scheduled/personal.ts";

interface Candidate {
  readonly orgId: string;
  readonly itemId: string;
  readonly personId: string;
  readonly agentId: string;
  readonly chatId: string;
  readonly sourceEvent: string | null;
}

interface Reminder extends Candidate {
  readonly recordedAt: string | null;
}

const committedSource = Effect.fn("K264.committedReminderSource")(function* (
  sql: SqlClient.SqlClient,
  dbFile: string,
  row: Reminder,
) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const orgDirectory = encodeURIComponent(row.orgId);
  if (
    !orgDirectory ||
    orgDirectory === "." ||
    orgDirectory === ".." ||
    row.itemId.includes("/") ||
    row.itemId.includes("\\") ||
    row.itemId.includes("\0")
  )
    return;
  const base = path.join(path.dirname(dbFile), "kin");
  const org = path.join(base, orgDirectory);
  const repo = path.join(org, "memory");
  for (const directory of [base, org, repo]) {
    const stat = yield* fs.lstat(directory).pipe(Effect.orElseSucceed(() => undefined));
    if (stat?.type !== "Directory") return;
  }
  const heads = yield* sql<{ head: string }>`SELECT DISTINCT h.head FROM avalon_memory_heads h
    WHERE h.org_id = ${row.orgId} AND (h.branch = 'main' OR EXISTS (
      SELECT 1 FROM avalon_agents a WHERE a.org_id = h.org_id AND a.role = 'lead'
        AND a.retired_at IS NULL AND h.branch = 'kin/shadow/' || a.agent_id))
    ORDER BY h.head`;
  // K262's armed snapshot had no source event. Read the committed blob, never the checkout.
  const file = `deferrals/${row.itemId}.md`;
  const sources = new Set<string>();
  for (const { head } of heads) {
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) continue;
    const vcs = yield* VcsProcess.VcsProcess;
    const text = yield* vcs
      .run({
        operation: "K264.committedReminderSource",
        command: "git",
        cwd: repo,
        args: ["cat-file", "blob", `${head}:${file}`],
        allowNonZeroExit: false,
      })
      .pipe(
        Effect.map((result) => result.stdout),
        Effect.orElseSucceed(() => undefined),
      );
    if (text === undefined) continue;
    const parsed = yield* parseFrontMatter(AvalonOrgId.make(row.orgId), file, text).pipe(
      Effect.orElseSucceed(() => undefined),
    );
    const item = parsed?.frontMatter;
    if (
      item?.id === row.itemId &&
      item.kind === "deferral" &&
      item.status === "open" &&
      item.invalid_at === null &&
      item.superseded_by === null &&
      (item.on_due ?? "remind") === "remind" &&
      item.trust === "member" &&
      item.for_chat !== true &&
      item.chat === row.chatId &&
      item.recorded_at === row.recordedAt &&
      item.source_event !== undefined
    )
      sources.add(item.source_event);
  }
  // If committed branches disagree, don't invent provenance.
  if (sources.size === 1) return sources.values().next().value;
});

const humanSource = (sql: SqlClient.SqlClient, row: Candidate, source: string) =>
  sql<{ wakeupId: string | null }>`SELECT e.wakeup_id AS "wakeupId" FROM avalon_events e
    WHERE e.org_id = ${row.orgId} AND e.event_id = ${source} AND e.agent_id = ${row.agentId}
      AND json_valid(e.json) AND json_extract(e.json, '$.provenance._tag') = 'human'
      AND json_extract(e.json, '$.provenance.personId') = ${row.personId}`;

const bind = Effect.fn("K264.bind")(function* (
  sql: SqlClient.SqlClient,
  row: Candidate,
  kind: "schedule" | "deferral",
  source: string,
  sourceWakeupId: string | null,
) {
  if ((yield* personalSetter(sql, row.orgId, row.itemId, kind, source)) !== undefined) return;
  const [setup] = yield* sql<{ wakeupId: string }>`SELECT c.wakeup_id AS "wakeupId"
    FROM avalon_lead_tool_calls c
    JOIN avalon_wakeups w ON w.org_id = c.org_id AND w.wakeup_id = c.wakeup_id
    WHERE c.org_id = ${row.orgId} AND c.call_key = ${`setup:${row.itemId}`} AND c.request_hash = ${kind}
      AND w.agent_id = ${row.agentId} ORDER BY w.started_at DESC, w.wakeup_id LIMIT 1`;
  const wakeupId = setup?.wakeupId ?? sourceWakeupId;
  if (wakeupId !== null)
    yield* recordPersonalSetup(
      sql,
      { orgId: AvalonOrgId.make(row.orgId), wakeupId },
      row.itemId,
      kind,
      source,
      row.personId,
    );
});

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [nativeTable] =
    yield* sql`SELECT 1 FROM sqlite_schema WHERE name = 'scheduled_tasks' AND type = 'table'`;
  if (nativeTable !== undefined) {
    const schedules = yield* sql<Candidate>`SELECT s.org_id AS "orgId", s.schedule_id AS "itemId",
      s.said_by AS "personId", s.agent_id AS "agentId", s.chat_id AS "chatId", s.source_event AS "sourceEvent"
      FROM avalon_schedules s JOIN scheduled_tasks t ON t.task_id = s.task_id
      JOIN avalon_people setter ON setter.org_id = s.org_id AND setter.person_id = s.said_by
      WHERE s.deleted_at IS NULL AND s.check_in = 0 AND s.audience = 'owner_only'
        AND ${sql.literal(accessSql("setter"))} = 'member'
        AND NOT (json_extract(t.schedule_json, '$.type') = 'once' AND t.next_run_at IS NULL AND t.last_run_at IS NOT NULL)
        AND ${privateDirectChatSql(sql, sql`s.org_id`, sql`s.chat_id`, sql`s.said_by`, sql`s.agent_id`)}`;
    for (const row of schedules) {
      if (row.sourceEvent === null) continue;
      const [event] = yield* humanSource(sql, row, row.sourceEvent);
      if (event !== undefined) yield* bind(sql, row, "schedule", row.sourceEvent, event.wakeupId);
    }
  }
  const reminders = yield* sql<Reminder>`WITH candidates AS (
    SELECT m.org_id AS "orgId", m.item_id AS "itemId", m.owner_person_id AS "personId",
      substr(c.direct_key, length(m.owner_person_id) + 2) AS "agentId", c.chat_id AS "chatId",
      json_extract(d.snapshot_json, '$.source.sourceEvent') AS "sourceEvent",
      json_extract(d.snapshot_json, '$.recordedAt') AS "recordedAt"
    FROM avalon_deferral_runs d
    JOIN avalon_scheduled_memory m ON m.org_id = d.org_id AND m.item_id = d.item_id
      AND m.id = 'deferral:' || d.item_id || ':due'
    JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
    JOIN avalon_people setter ON setter.org_id = m.org_id AND setter.person_id = m.owner_person_id
    WHERE d.state IN ('armed', 'snoozed') AND d.on_due = 'remind' AND json_valid(d.snapshot_json)
      AND ${sql.literal(accessSql("setter"))} = 'member'
      AND NOT EXISTS (SELECT 1 FROM avalon_scheduled_control x WHERE x.org_id = m.org_id
        AND x.id = m.id AND x.deleted_at IS NOT NULL)
  ) SELECT r.* FROM candidates r
    WHERE ${privateDirectChatSql(sql, sql`r.orgId`, sql`r.chatId`, sql`r.personId`, sql`r.agentId`)}`;
  if (reminders.length === 0) return;
  const [db] = yield* sql<{
    file: string;
  }>`SELECT file FROM pragma_database_list WHERE name = 'main'`;
  for (const row of reminders) {
    const source =
      row.sourceEvent ??
      (db?.file
        ? yield* committedSource(sql, db.file, row).pipe(
            Effect.provide(VcsProcess.layer.pipe(Layer.provideMerge(NodeServices.layer))),
          )
        : undefined);
    if (source === undefined) continue;
    // Legacy group requests were allowed when set. Keep them only when delivery is
    // to the setter's private direct chat, as required by the candidate query above.
    const [event] = yield* humanSource(sql, row, source);
    if (event === undefined) continue;
    yield* bind(sql, row, "deferral", source, event.wakeupId);
    yield* sql`UPDATE avalon_deferral_runs SET snapshot_json = json_set(snapshot_json, '$.source',
        json_object('chat', ${row.chatId}, 'sourceEvent', ${source}))
      WHERE org_id = ${row.orgId} AND item_id = ${row.itemId}
        AND json_extract(snapshot_json, '$.source.sourceEvent') IS NOT ${source}`;
  }
});
