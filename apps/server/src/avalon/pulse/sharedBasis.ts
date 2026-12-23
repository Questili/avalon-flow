import type {
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRefreshes,
  AvalonShell as Shell,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { ownerLevelPeople } from "../people/AvalonAccess.ts";
import * as AvalonShell from "../shell/AvalonShell.ts";
import { SpaceRecords } from "../spaceEngine/service/SpaceRecords.ts";
import { AvalonRecords, type MoveRow } from "../work/AvalonRecords.ts";
import { owedInvoices, ownerZone } from "../work/recordRows.ts";
import { placeMoves } from "../work/workMoves.ts";
import { storedRows, type StoredRow } from "./factState.ts";
import { asideRecords, liveHolds, type Hold } from "./holds.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import type { SensedFact } from "./senses/shared.ts";

/** The last Space change, or 0 when it can't be read. */
const lastSpaceChange = Effect.fnUntraced(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ seq: number | null }>`SELECT MAX(seq) AS seq
    FROM avalon_engine_changes WHERE org_id = ${orgId}`.pipe(
    Effect.map(([row]) => row?.seq ?? 0),
    Effect.orElseSucceed(() => 0),
  );
});

/** Ticks each time a record or role in any Space changes after this is run. */
export const spaceMoves = Effect.fn("AvalonPulse.spaceMoves")(function* (orgId: AvalonOrgId) {
  const records = yield* Effect.serviceOption(SpaceRecords);
  if (Option.isNone(records)) return Stream.empty;
  const after = yield* lastSpaceChange(orgId);
  return records.value.changes(orgId, after).pipe(
    Stream.map(() => undefined),
    Stream.catch(() => Stream.empty),
  );
});

/** Same-tick sharing window across concurrent subscribers for identical `(seq, tickId, topics)`. */
const SHARED_TTL_MS = 2_000;

/** Deterministic cache key for `(workSeq, tickId, topics)` without JSON serialization. */
export const basisKeyOf = (workSeq: number, topics: AvalonRefreshes | null, tickId = 0): string => {
  if (topics === null) return `${workSeq}:${tickId}|null`;
  const parts = Object.entries(topics)
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`);
  return `${workSeq}:${tickId}|${parts.join(",")}`;
};

/** The reminder count and open rows omit snoozed work. A separate waiting card still counts. */
export const computeAttentionTasks = Effect.fn("AvalonPulsePeople.attentionTasks")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  ownerLevel: boolean,
  at: number,
  holds: ReadonlyArray<Hold>,
  preloaded?: {
    readonly moveRows?: ReadonlyArray<MoveRow> | undefined;
    readonly heldZone?: string | undefined;
  },
) {
  const { placed, cards } = yield* placeMoves({
    orgId,
    personId,
    ownerLevel,
    filter: { at, ...(ownerLevel ? {} : { team: personId }) },
    at,
    preloaded,
  });
  const needs = placed.filter((one) => one.group === "needsYou" && one.under === null);
  const aside = yield* asideRecords({
    orgId,
    personId,
    holds,
    recordIds: needs.map((one) => one.row.recordId),
  });
  return {
    counted: needs.filter(({ row }) => !aside.has(row.recordId) || cards.has(row.recordId)),
    cards,
  };
});

export type AttentionTasksResult = Effect.Success<ReturnType<typeof computeAttentionTasks>>;
export type PulseReadResult = Effect.Success<ReturnType<typeof AvalonPulse.read>>;
type OwedInvoicesResult = Effect.Success<ReturnType<typeof owedInvoices>>;

export interface SharedPulseBasis {
  readonly at: number;
  readonly shell: Shell;
  readonly onDeals: ReadonlySet<string>;
  readonly holds: ReadonlyArray<Hold>;
  readonly ownerLevel: ReadonlySet<string>;
  readonly heldZone: string;
  readonly sense: (reused?: {
    readonly at: number;
    readonly facts: ReadonlyArray<SensedFact>;
  }) => Effect.Effect<
    {
      readonly sensed: ReadonlyArray<SensedFact>;
      readonly stored: ReadonlyMap<string, StoredRow>;
      readonly eligibleWorkIds: ReadonlySet<string>;
    },
    AvalonChatError | SqlError.SqlError
  >;
  readonly pulseRead: (input: {
    readonly personId: AvalonPersonId;
    readonly ownerLevel: boolean;
    readonly includeHandled: boolean;
    readonly excludeOverflow: boolean;
    readonly limit: number;
    readonly teamSeq?: number | undefined;
    readonly reusedTick?:
      | { readonly at: number; readonly facts: ReadonlyArray<SensedFact> }
      | undefined;
  }) => Effect.Effect<PulseReadResult, AvalonChatError | SqlError.SqlError>;
  readonly ownerMoveRows: () => Effect.Effect<
    ReadonlyArray<MoveRow>,
    Effect.Error<ReturnType<AvalonRecords["Service"]["moveRows"]>>
  >;
  readonly ownerOwed: () => Effect.Effect<OwedInvoicesResult, SqlError.SqlError>;
  readonly attention: (
    personId: AvalonPersonId,
    ownerLevel: boolean,
    teamSeq?: number,
  ) => Effect.Effect<AttentionTasksResult, Effect.Error<ReturnType<typeof computeAttentionTasks>>>;
}

type CacheEntry = {
  readonly key: string;
  readonly at: number;
  readonly basis: Effect.Effect<SharedPulseBasis, SqlError.SqlError>;
};

const basisByServer = new WeakMap<object, Map<AvalonOrgId, CacheEntry>>();

const buildBasis = Effect.fn("AvalonPulse.sharedBasis")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly at: number;
}) {
  const { orgId, at } = input;
  const sql = yield* SqlClient.SqlClient;
  const records = yield* AvalonRecords;
  const provideReadOnly = <A, E>(
    effect: Effect.Effect<A, E, SqlClient.SqlClient | AvalonRecords>,
  ) =>
    effect.pipe(
      NodeSqliteClient.readOnly,
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(AvalonRecords, records),
    );
  const shell = yield* AvalonShell.getForDisplay(orgId).pipe(NodeSqliteClient.readOnly);
  const onDeals = yield* AvalonPulse.promisesOnDeals(orgId, shell).pipe(NodeSqliteClient.readOnly);
  const holds = yield* liveHolds(orgId, at).pipe(NodeSqliteClient.readOnly);
  const ownerLevel = yield* ownerLevelPeople(orgId).pipe(NodeSqliteClient.readOnly);
  const heldZone = yield* ownerZone(orgId).pipe(NodeSqliteClient.readOnly);
  // Space per-viewer synchronous SQLite work across event-loop ticks so subscribers waking together
  // from a shared `Effect.cached` Deferred do not run back-to-back in one libuv `check` phase.
  const viewerTurn = yield* Semaphore.make(1);
  const spaced = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    viewerTurn.withPermits(1)(AvalonPulse.yieldToLoop.pipe(Effect.andThen(effect)));

  const eligibleWorkIdsOf = Effect.fn("AvalonPulse.sharedBasis.eligibleWorkIds")(function* (
    sensed: ReadonlyArray<SensedFact>,
  ) {
    const candidateIds = [
      ...new Set(
        sensed.flatMap((fact) =>
          fact.family === "work" && !fact.sensitive && fact.subject.recordId !== undefined
            ? [fact.subject.recordId]
            : [],
        ),
      ),
    ];
    const eligible = new Set<string>();
    for (let start = 0; start < candidateIds.length; start += 500)
      for (const row of yield* sql<{ recordId: string }>`SELECT r.record_id AS "recordId"
        FROM avalon_records r WHERE r.org_id = ${orgId}
          AND r.record_id IN ${sql.in(candidateIds.slice(start, start + 500))}
          AND r.register_id IN ('work', 'milestones')`)
        eligible.add(row.recordId);
    return eligible as ReadonlySet<string>;
  });

  const senseFreshOnce = yield* Effect.cached(
    provideReadOnly(
      Effect.gen(function* () {
        const sensed = yield* AvalonPulse.sense(orgId, at, true);
        const stored = yield* storedRows(
          orgId,
          sensed.map((fact) => fact.key),
        );
        const eligibleWorkIds = yield* eligibleWorkIdsOf(sensed);
        return { sensed, stored, eligibleWorkIds };
      }),
    ),
  );
  const senseReusedByTick = new Map<
    number,
    Effect.Effect<
      {
        readonly sensed: ReadonlyArray<SensedFact>;
        readonly stored: ReadonlyMap<string, StoredRow>;
        readonly eligibleWorkIds: ReadonlySet<string>;
      },
      AvalonChatError | SqlError.SqlError
    >
  >();
  const sense: SharedPulseBasis["sense"] = (reused) => {
    if (reused === undefined) return senseFreshOnce;
    return Effect.gen(function* () {
      let cached = senseReusedByTick.get(reused.at);
      if (cached === undefined) {
        cached = yield* Effect.cached(
          provideReadOnly(
            Effect.gen(function* () {
              const stored = yield* storedRows(
                orgId,
                reused.facts.map((fact) => fact.key),
              );
              const eligibleWorkIds = yield* eligibleWorkIdsOf(reused.facts);
              return { sensed: reused.facts, stored, eligibleWorkIds };
            }),
          ),
        );
        senseReusedByTick.set(reused.at, cached);
      }
      return yield* cached;
    });
  };

  const pulseReadByViewer = new Map<
    string,
    Effect.Effect<PulseReadResult, AvalonChatError | SqlError.SqlError>
  >();
  const pulseRead: SharedPulseBasis["pulseRead"] = Effect.fn("AvalonPulse.sharedBasis.pulseRead")(
    function* (req) {
      const readKey = `${req.ownerLevel ? "o" : "m"}:${req.personId}:${req.teamSeq ?? 0}:${req.includeHandled ? 1 : 0}:${req.excludeOverflow ? 1 : 0}:${req.limit}:${req.reusedTick?.at ?? "fresh"}`;
      let cached = pulseReadByViewer.get(readKey);
      if (cached === undefined) {
        cached = yield* Effect.cached(
          provideReadOnly(
            Effect.gen(function* () {
              const { sensed, stored, eligibleWorkIds } = yield* sense(req.reusedTick);
              return yield* spaced(
                AvalonPulse.read({
                  orgId,
                  at: req.reusedTick?.at ?? at,
                  holds,
                  viewer: req.ownerLevel
                    ? { _tag: "owner" }
                    : { _tag: "people", people: [req.personId] },
                  sensed,
                  shell,
                  onDeals,
                  ownerLevel,
                  stored,
                  eligibleWorkIds,
                  personId: req.personId,
                  includeHandled: req.includeHandled,
                  excludeOverflow: req.excludeOverflow,
                  limit: req.limit,
                }),
              );
            }),
          ),
        );
        pulseReadByViewer.set(readKey, cached);
      }
      return yield* cached;
    },
  );

  const ownerMoveRowsOnce = yield* Effect.cached(
    provideReadOnly(records.moveRows(orgId, { open: true, at })),
  );

  const ownerOwedOnce = yield* Effect.cached(provideReadOnly(owedInvoices({ orgId, now: at })));

  const attentionByViewer = new Map<
    string,
    Effect.Effect<AttentionTasksResult, Effect.Error<ReturnType<typeof computeAttentionTasks>>>
  >();
  const attention = Effect.fn("AvalonPulse.sharedBasis.attention")(function* (
    personId: AvalonPersonId,
    isOwnerLevel: boolean,
    teamSeq = 0,
  ) {
    const viewerKey = `${isOwnerLevel ? "o" : "m"}:${personId}:${teamSeq}`;
    let cached = attentionByViewer.get(viewerKey);
    if (cached === undefined) {
      cached = yield* Effect.cached(
        provideReadOnly(
          Effect.gen(function* () {
            const moveRows = isOwnerLevel ? yield* ownerMoveRowsOnce : undefined;
            return yield* spaced(
              computeAttentionTasks(orgId, personId, isOwnerLevel, at, holds, {
                moveRows,
                heldZone,
              }),
            );
          }),
        ),
      );
      attentionByViewer.set(viewerKey, cached);
    }
    return yield* cached;
  });

  return {
    at,
    shell,
    onDeals,
    holds,
    ownerLevel,
    heldZone,
    sense,
    pulseRead,
    ownerMoveRows: () => ownerMoveRowsOnce,
    ownerOwed: () => ownerOwedOnce,
    attention,
  } satisfies SharedPulseBasis;
});

/**
 * Org-wide Pulse and Open read basis shared across every subscriber waking on the same `(seq, topics)`
 * tick and Space change within `SHARED_TTL_MS`. Keyed weakly by `AvalonRecords`, matching `moneyStream.ts` and `workStream.ts`.
 */
export const getSharedPulseBasis = Effect.fn("AvalonPulse.getSharedBasis")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly key: string;
  readonly at: number;
}) {
  const records = yield* AvalonRecords;
  const sql = yield* SqlClient.SqlClient;
  let byOrg = basisByServer.get(records);
  if (byOrg === undefined) {
    byOrg = new Map();
    basisByServer.set(records, byOrg);
  }
  const key = `${input.key}|${yield* lastSpaceChange(input.orgId)}`;
  const existing = byOrg.get(input.orgId);
  if (
    existing !== undefined &&
    existing.key === key &&
    input.at >= existing.at &&
    input.at - existing.at <= SHARED_TTL_MS &&
    Math.floor(input.at / 60_000) === Math.floor(existing.at / 60_000)
  ) {
    return yield* existing.basis;
  }
  const entryRef: { current?: CacheEntry } = {};
  const built = yield* Effect.cached(
    buildBasis(input).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(AvalonRecords, records),
      Effect.onError(() =>
        Effect.sync(() => {
          if (byOrg.get(input.orgId) === entryRef.current) byOrg.delete(input.orgId);
        }),
      ),
    ),
  );
  const entry: CacheEntry = { key, at: input.at, basis: built };
  entryRef.current = entry;
  byOrg.set(input.orgId, entry);
  return yield* built;
});
