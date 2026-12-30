import { expect, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { AvalonWorkspace } from "../gendocs/workspace.ts";
import { runAvalonMigrations } from "../persistence/AvalonMigrations.ts";
import { readSessionDefinitions } from "./sessionDefinitions.ts";

it.effect("refuses to build session definitions when the owner zone read fails", () =>
  Effect.gen(function* () {
    yield* runAvalonMigrations();
    const sql = yield* SqlClient.SqlClient;
    const orgId = AvalonOrgId.make("fixture");
    yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES (${orgId}, 'Fixture', '2026-12-05')`;
    const read = readSessionDefinitions(orgId, "");
    expect(yield* read).toHaveProperty("zone");
    yield* sql`DROP TABLE avalon_trigger_settings`;
    expect(SqlError.isSqlError(yield* read.pipe(Effect.flip))).toBe(true);
  }).pipe(
    Effect.provide(
      Layer.merge(
        NodeSqliteClient.layer({ filename: ":memory:" }),
        Layer.mock(AvalonWorkspace)({ recipes: () => Effect.succeed([]) }),
      ),
    ),
  ),
);
