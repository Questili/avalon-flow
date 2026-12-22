import type { ClientSurface } from "@t3tools/contracts";
import { compareSemverVersions, parseSemver } from "@t3tools/shared/semver";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS } from "./durations.ts";

type Surface = Exclude<ClientSurface, "cli"> | "unknown";

export const seen = Effect.fn("AvalonClientBuilds.seen")(function* (input: {
  readonly sessionId: string;
  readonly surface: Surface;
  readonly build: string;
  readonly os?: string;
  readonly avalonLevel?: number;
  readonly personId?: string;
  readonly at: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const os = input.os ?? null;
  const avalonLevel = input.avalonLevel ?? null;
  const personId = input.personId ?? null;
  yield* sql`INSERT INTO avalon_client_builds
    (session_id, surface, build, os, avalon_level, person_id, first_seen_at, last_seen_at)
    VALUES (${input.sessionId}, ${input.surface}, ${input.build}, ${os}, ${avalonLevel}, ${personId},
      ${input.at}, ${input.at})
    ON CONFLICT (session_id) DO UPDATE SET
      surface = excluded.surface, build = excluded.build, os = excluded.os,
      avalon_level = excluded.avalon_level, person_id = excluded.person_id,
      last_seen_at = excluded.last_seen_at`;
  yield* sql`DELETE FROM avalon_client_builds WHERE last_seen_at < ${input.at - 90 * DAY_MS}`;
});

export const olderThan = Effect.fn("AvalonClientBuilds.olderThan")(function* ({
  surface,
  build,
  withinDays = 30,
}: {
  readonly surface: Surface;
  readonly build: string;
  readonly withinDays?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const cutoff = (yield* Clock.currentTimeMillis) - withinDays * DAY_MS;
  const rows = yield* sql<{ build: string }>`SELECT build FROM avalon_client_builds
    WHERE surface = ${surface} AND last_seen_at >= ${cutoff}`;
  const validFloor = parseSemver(build) !== null;
  let older = false;
  let oldest: string | null = null;
  for (const row of rows) {
    // Unversioned clients block removal but don't have a version to rank.
    if (parseSemver(row.build) === null) {
      older = true;
      continue;
    }
    if (!validFloor || compareSemverVersions(row.build, build) < 0) older = true;
    if (oldest === null || compareSemverVersions(row.build, oldest) < 0) oldest = row.build;
  }
  return { older, sessions: rows.length, oldest };
});

/** Whether a phone seen in the window runs below `level`; one from before levels counts as below. */
export const belowLevel = Effect.fn("AvalonClientBuilds.belowLevel")(function* ({
  level,
  withinDays = 30,
}: {
  readonly level: number;
  readonly withinDays?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const cutoff = (yield* Clock.currentTimeMillis) - withinDays * DAY_MS;
  const rows = yield* sql<{
    avalon_level: number | null;
  }>`SELECT avalon_level FROM avalon_client_builds
    WHERE surface = 'mobile' AND last_seen_at >= ${cutoff}`;
  return {
    below: rows.some((row) => row.avalon_level === null || row.avalon_level < level),
    sessions: rows.length,
  };
});

/** Phones seen in the window, newest first, each named as Avalon resolved it. No session id leaves. */
export const phones = Effect.fn("AvalonClientBuilds.phones")(function* ({
  orgId,
  withinDays = 30,
}: {
  readonly orgId: string;
  readonly withinDays?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const cutoff = (yield* Clock.currentTimeMillis) - withinDays * DAY_MS;
  return yield* sql<{
    person: string | null;
    os: string | null;
    build: string;
    avalon_level: number | null;
    last_seen_at: number;
  }>`SELECT p.display_name AS person, c.os, c.build, c.avalon_level, c.last_seen_at
    FROM avalon_client_builds c
    LEFT JOIN avalon_people p ON p.org_id = ${orgId} AND p.person_id = c.person_id
    WHERE c.surface = 'mobile' AND c.last_seen_at >= ${cutoff}
    ORDER BY c.last_seen_at DESC, c.session_id`;
});
