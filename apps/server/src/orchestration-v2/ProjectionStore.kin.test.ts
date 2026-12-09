import { assert, describe, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";

import { runMigrations } from "../persistence/Migrations.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const makeTestLayer = () => {
  const sqliteLayer = NodeSqliteClient.layer({ filename: ":memory:" });
  return Layer.mergeAll(
    sqliteLayer,
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(sqliteLayer)),
  );
};

const traceSqlStatements = () => {
  const statements: Array<string> = [];
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);
      const end = span.end.bind(span);
      span.end = (endTime, exit) => {
        end(endTime, exit);
        const query = span.attributes.get("db.query.text");
        if (typeof query === "string") {
          statements.push(query);
        }
      };
      return span;
    },
  });
  return { statements, tracer };
};

interface SeedThreadRow {
  readonly threadId: string;
  readonly projectId: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly archivedAt?: string | null;
  readonly deletedAt?: string | null;
  readonly payloadJson: string;
}

const insertThreadRow = (row: SeedThreadRow) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id,
        project_id,
        title,
        default_provider,
        runtime_mode,
        interaction_mode,
        active_provider_thread_id,
        created_at,
        updated_at,
        archived_at,
        deleted_at,
        payload_json
      ) VALUES (
        ${row.threadId},
        ${row.projectId},
        ${row.title},
        'test-driver',
        'full-access',
        'default',
        NULL,
        ${row.updatedAt},
        ${row.updatedAt},
        ${row.archivedAt ?? null},
        ${row.deletedAt ?? null},
        ${row.payloadJson}
      )
    `;
  });

const jsonOpcodeNames = (
  rows: ReadonlyArray<{ readonly opcode: string; readonly p4: string | null }>,
) =>
  rows
    .filter(
      (row) =>
        (row.opcode === "Function" || row.opcode === "PureFunc") &&
        typeof row.p4 === "string" &&
        /^json_(?:valid|extract)\b/.test(row.p4),
    )
    .map((row) => row.p4);

describe("ProjectionStore.listActiveShellIndex covering index (Migration 134)", () => {
  it.effect(
    "scans orchestration_v2_projection_threads_active_shell_idx without a temp sort or json_valid/json_extract opcodes",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const store = yield* ProjectionStore.ProjectionStoreV2;

        yield* runMigrations({ toMigrationInclusive: 133 });

        const trace = traceSqlStatements();
        yield* store.listActiveShellIndex().pipe(Effect.withTracer(trace.tracer));
        const query = trace.statements.find((statement) =>
          statement.includes("FROM orchestration_v2_projection_threads t"),
        );
        assert.isDefined(query);

        const beforeOpcodes = yield* sql.unsafe<{
          readonly opcode: string;
          readonly p4: string | null;
        }>(`EXPLAIN ${query}`);
        assert.isAbove(
          jsonOpcodeNames(beforeOpcodes).length,
          0,
          "expected Migration 133 to emit json_valid/json_extract opcodes for delegatedFrom",
        );

        yield* runMigrations();

        const plan = (yield* sql.unsafe<{ readonly detail: string }>(`EXPLAIN QUERY PLAN ${query}`))
          .map((row) => row.detail)
          .join("\n");
        assert.include(plan, "orchestration_v2_projection_threads_active_shell_idx");
        assert.notInclude(plan, "USE TEMP B-TREE");

        const afterOpcodes = yield* sql.unsafe<{
          readonly opcode: string;
          readonly p4: string | null;
        }>(`EXPLAIN ${query}`);
        assert.deepStrictEqual(jsonOpcodeNames(afterOpcodes), []);
      }).pipe(Effect.provide(makeTestLayer())),
  );

  it.effect(
    "returns identical rows before and after Migration 134 for delegated, non-delegated, and malformed payloads",
    () =>
      Effect.gen(function* () {
        const store = yield* ProjectionStore.ProjectionStoreV2;

        yield* runMigrations({ toMigrationInclusive: 133 });

        const seedRows: ReadonlyArray<SeedThreadRow> = [
          {
            threadId: "thread-root-1",
            projectId: "project-1",
            title: "Root thread",
            updatedAt: "2026-12-01T00:00:01.000Z",
            payloadJson: JSON.stringify({
              id: "thread-root-1",
              projectId: "project-1",
              lineage: {
                relationshipToParent: null,
                parentThreadId: null,
                rootThreadId: "thread-root-1",
                sideChat: false,
              },
              settledOverride: "active",
              settledAt: null,
              pinnedAt: "2026-12-01T00:00:00.000Z",
              pinOrderKey: "a0",
              snoozedUntil: "2026-12-09T00:00:00.000Z",
            }),
          },
          {
            threadId: "thread-delegated-1",
            projectId: "project-1",
            title: "Delegated child",
            updatedAt: "2026-12-01T00:00:02.000Z",
            payloadJson: JSON.stringify({
              id: "thread-delegated-1",
              projectId: "project-1",
              lineage: {
                relationshipToParent: "subagent",
                parentThreadId: "thread-root-1",
                rootThreadId: "thread-root-1",
                sideChat: false,
              },
              delegatedFrom: {
                environmentId: "env-remote-1",
                threadId: "thread-origin-1",
                title: "Origin task",
              },
              settledOverride: "settled",
              settledAt: "2026-12-01T00:00:02.000Z",
              pinnedAt: null,
              pinOrderKey: null,
              snoozedUntil: null,
            }),
          },
          {
            threadId: "thread-delegated-untitled",
            projectId: "project-1",
            title: "Delegated without title",
            updatedAt: "2026-12-01T00:00:03.000Z",
            payloadJson: JSON.stringify({
              id: "thread-delegated-untitled",
              projectId: "project-1",
              lineage: {
                relationshipToParent: "fork",
                parentThreadId: "thread-root-1",
                rootThreadId: "thread-root-1",
                sideChat: true,
              },
              delegatedFrom: {
                environmentId: "env-remote-2",
                threadId: "thread-origin-2",
              },
            }),
          },
          {
            threadId: "thread-archived-1",
            projectId: "project-1",
            title: "Archived thread",
            updatedAt: "2026-12-01T00:00:05.000Z",
            archivedAt: "2026-12-01T00:00:05.000Z",
            payloadJson: JSON.stringify({ id: "thread-archived-1" }),
          },
          {
            threadId: "thread-deleted-1",
            projectId: "project-1",
            title: "Deleted thread",
            updatedAt: "2026-12-01T00:00:06.000Z",
            deletedAt: "2026-12-01T00:00:06.000Z",
            payloadJson: JSON.stringify({ id: "thread-deleted-1" }),
          },
        ];

        for (const row of seedRows) {
          yield* insertThreadRow(row);
        }

        const before = yield* store.listActiveShellIndex();
        assert.deepStrictEqual(
          before.map((entry) => entry.id),
          ["thread-root-1", "thread-delegated-1", "thread-delegated-untitled"],
        );
        assert.deepStrictEqual(before[1]?.delegatedFrom, {
          environmentId: "env-remote-1",
          threadId: "thread-origin-1",
          title: "Origin task",
        });
        assert.deepStrictEqual(before[2]?.delegatedFrom, {
          environmentId: "env-remote-2",
          threadId: "thread-origin-2",
          title: "",
        });

        yield* runMigrations();

        const after = yield* store.listActiveShellIndex();
        assert.deepStrictEqual(after, before);

        // An active row with malformed JSON must not fail index maintenance or SQLite JSON reads;
        // both before and after Migration 134, json_valid guards return NULL for all indexed fields.
        yield* insertThreadRow({
          threadId: "thread-malformed-1",
          projectId: "project-1",
          title: "Malformed payload",
          updatedAt: "2026-12-01T00:00:04.000Z",
          payloadJson: "{malformed-json",
        });
        const sql = yield* SqlClient.SqlClient;
        const malformedRows = yield* sql<{
          readonly thread_id: string;
          readonly delegated_from_environment_id: string | null;
          readonly delegated_from_thread_id: string | null;
          readonly delegated_from_title: string | null;
        }>`
          SELECT
            t.thread_id,
            CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.delegatedFrom.environmentId') END AS delegated_from_environment_id,
            CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.delegatedFrom.threadId') END AS delegated_from_thread_id,
            CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.delegatedFrom.title') END AS delegated_from_title
          FROM orchestration_v2_projection_threads t
          WHERE t.deleted_at IS NULL
            AND t.archived_at IS NULL
            AND t.thread_id = 'thread-malformed-1'
        `;
        assert.deepStrictEqual(malformedRows, [
          {
            thread_id: "thread-malformed-1",
            delegated_from_environment_id: null,
            delegated_from_thread_id: null,
            delegated_from_title: null,
          },
        ]);
      }).pipe(Effect.provide(makeTestLayer())),
  );
});
