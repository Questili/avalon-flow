import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as Sqlite from "../persistence/Sqlite.ts";
import * as ClientBuilds from "./clientBuilds.ts";
import { runAvalonMigrations } from "./persistence/AvalonMigrations.ts";

it.effect("a session seen twice keeps its first time and its latest build", () =>
  Effect.gen(function* () {
    yield* runAvalonMigrations();
    const sql = yield* SqlClient.SqlClient;
    yield* ClientBuilds.seen({
      sessionId: "session-a",
      surface: "unknown",
      build: "unknown",
      at: 100,
    });
    yield* ClientBuilds.seen({
      sessionId: "session-a",
      surface: "desktop",
      build: "v1.2.3+42",
      at: 200,
    });
    assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_client_builds`, [
      {
        session_id: "session-a",
        surface: "desktop",
        build: "v1.2.3+42",
        first_seen_at: 100,
        last_seen_at: 200,
        os: null,
        avalon_level: null,
        person_id: null,
      },
    ]);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
