import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonHostStatusArea, type AvalonHostStatusRow } from "@t3tools/contracts/avalonHostCare";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { iso } from "../dayText.ts";

type Area = AvalonHostStatusRow["area"];
type State = AvalonHostStatusRow["state"];
type Observation = Pick<AvalonHostStatusRow, "state" | "sentence" | "action">;

const ok = (sentence: string) => ({ state: "ok", sentence, action: null }) as const;

const healthy = {
  memory_online: ok("No problem has been reported with the online copy of memory."),
  memory_writes: ok("No problem has been reported saving memory."),
  memory_nightly: ok("No problem has been reported with the nightly memory update."),
  backup: ok("The last good backup is recent."),
  disk_space: ok("Avalon Flow has reported no problem with disk space."),
  last_restart: ok("Avalon Flow started."),
  provider_plan: ok("No observed AI account plan needs attention."),
  agents: ok("Avalon Flow has reported no problem running agents."),
  connections: ok("No connection has reported a sign-in problem."),
} satisfies Record<Area, Observation>;

export const healthyStatus = (area: Area): Observation => healthy[area];

export const record = Effect.fn("AvalonHostStatus.record")(function* (
  orgId: AvalonOrgId,
  area: Area,
  observation: Observation,
  options: {
    readonly source?: string;
    readonly episode?: string;
    readonly at?: number;
    readonly expiresAt?: number;
    readonly keepAttention?: true;
  } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const at = options.at ?? (yield* Clock.currentTimeMillis);
  const [row] = yield* sql<{ toldAt: number | null }>`INSERT INTO avalon_host_status
    (org_id, area, source, state, episode, since_at, checked_at, expires_at, sentence, action)
    VALUES (${orgId}, ${area}, ${options.source ?? ""}, ${observation.state}, ${options.episode ?? ""},
      ${at}, ${at}, ${options.expiresAt ?? null}, ${observation.sentence}, ${observation.action})
    ON CONFLICT (org_id, area, source) DO UPDATE SET
      state = excluded.state, episode = excluded.episode, checked_at = excluded.checked_at,
      expires_at = excluded.expires_at, sentence = excluded.sentence, action = excluded.action,
      told_at = CASE
        WHEN avalon_host_status.state = excluded.state
          AND avalon_host_status.episode = excluded.episode
        THEN avalon_host_status.told_at END,
      since_at = CASE
        WHEN avalon_host_status.state = excluded.state
          AND avalon_host_status.episode = excluded.episode
          AND (avalon_host_status.expires_at IS NULL OR avalon_host_status.expires_at > excluded.checked_at)
        THEN avalon_host_status.since_at ELSE excluded.since_at END
    WHERE avalon_host_status.checked_at <= excluded.checked_at
      AND (NOT ${options.keepAttention ?? false} OR avalon_host_status.state <> 'needs_attention')
      AND (excluded.expires_at IS NULL
        OR avalon_host_status.expires_at IS NOT excluded.expires_at
        OR avalon_host_status.state IS NOT excluded.state
        OR avalon_host_status.sentence IS NOT excluded.sentence)
    RETURNING told_at AS "toldAt"`;
  return row;
});

export const clear = Effect.fn("AvalonHostStatus.clear")(function* (
  orgId: AvalonOrgId,
  ...[area, episode]: [Exclude<Area, "last_restart">] | ["last_restart", string]
) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* Clock.currentTimeMillis;
  const cleared =
    yield* sql`UPDATE avalon_host_status SET state = 'ok', sentence = ${healthy[area].sentence},
      since_at = ${at}, checked_at = ${at}, action = NULL, told_at = NULL
    WHERE org_id = ${orgId} AND area = ${area} AND source = '' AND state <> 'ok'
      AND episode = COALESCE(${episode ?? null}, episode)
    RETURNING area`;
  return cleared.length > 0;
});

export const markTold = Effect.fn("AvalonHostStatus.markTold")(function* (
  orgId: AvalonOrgId,
  area: Area,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* Clock.currentTimeMillis;
  yield* sql`UPDATE avalon_host_status SET told_at = ${at}
    WHERE org_id = ${orgId} AND area = ${area} AND source = ''`;
});

type StoredRow = Observation & {
  readonly area: Area;
  readonly sinceAt: number;
  readonly checkedAt: number;
  readonly expiresAt: number | null;
  readonly episode: string | null;
};

export const list = Effect.fn("AvalonHostStatus.list")(function* (
  orgId: AvalonOrgId,
  startedAt: number,
  live: ReadonlyArray<Omit<StoredRow, "expiresAt" | "checkedAt" | "episode">>,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  // Only the area's own row ('' source) carries the episode Mark as handled clears.
  const observed = yield* sql<StoredRow>`SELECT area, state, sentence, action,
    since_at AS "sinceAt", checked_at AS "checkedAt", expires_at AS "expiresAt",
    CASE WHEN source = '' THEN episode END AS episode FROM avalon_host_status
    WHERE org_id = ${orgId} ORDER BY area, source`;
  const rows = [
    ...live.map((row) => ({ ...row, checkedAt: now, expiresAt: null, episode: null })),
    ...observed.map((row) =>
      row.expiresAt !== null && row.expiresAt <= now
        ? { ...row, ...healthy[row.area], sinceAt: row.expiresAt, checkedAt: row.expiresAt }
        : row,
    ),
  ];
  const severity: Record<State, number> = { ok: 0, needs_attention: 1, failing: 2 };
  rows.sort(
    (a, b) =>
      severity[b.state] - severity[a.state] ||
      Number(b.action !== null) - Number(a.action !== null) ||
      b.sinceAt - a.sinceAt,
  );
  return AvalonHostStatusArea.literals.map((area): AvalonHostStatusRow => {
    const row = rows.find((one) => one.area === area);
    const { state, sentence, action } = row ?? healthy[area];
    const episode =
      area === "last_restart" && state === "needs_attention" ? row?.episode : undefined;
    return {
      area,
      state,
      sentence,
      action,
      since: iso(row?.sinceAt ?? startedAt),
      checkedAt: iso(row?.checkedAt ?? now),
      ...(episode ? { episode } : {}),
    };
  });
});
