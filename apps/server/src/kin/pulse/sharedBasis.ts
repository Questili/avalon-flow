import type { KinChatError, KinOrgId, KinPersonId, KinRefreshes } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { KinRefreshHub } from "../chat/KinRefreshHub.ts";
import { ownerLevelPeople } from "../people/KinAccess.ts";
import { SpaceRecords } from "../spaceEngine/service/SpaceRecords.ts";
import { storedRows, type StoredRow } from "./factState.ts";
import { liveHolds, type Hold } from "./holds.ts";
import * as KinPulse from "./KinPulse.ts";
import type { SensedFact } from "./senses/shared.ts";

/** The last Space change, or 0 when it can't be read. */
const lastSpaceChange = Effect.fnUntraced(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ seq: number | null }>`SELECT MAX(seq) AS seq
    FROM kin_engine_changes WHERE org_id = ${orgId}`.pipe(
    Effect.map(([row]) => row?.seq ?? 0),
    Effect.orElseSucceed(() => 0),
  );
});

/** Ticks each time a record or role in any Space changes after this is run. */
export const spaceMoves = Effect.fn("KinPulse.spaceMoves")(function* (orgId: KinOrgId) {
  const records = yield* Effect.serviceOption(SpaceRecords);
  if (Option.isNone(records)) return Stream.empty;
  const after = yield* lastSpaceChange(orgId);
  return records.value.changes(orgId, after).pipe(
    Stream.map(() => undefined),
    Stream.catch(() => Stream.empty),
  );
});

/** How long subscribers waking on the same change share one read. */
const SHARED_TTL_MS = 2_000;

/** Names what a read stands on: every topic's revision, without JSON. */
export const basisKeyOf = (topics: KinRefreshes | null): string =>
  topics === null
    ? "null"
    : Object.entries(topics)
        .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => `${k}=${v}`)
        .join(",");

export type PulseReadResult = Effect.Success<ReturnType<typeof KinPulse.read>>;

export interface SharedPulseBasis {
  readonly at: number;
  readonly holds: ReadonlyArray<Hold>;
  readonly ownerLevel: ReadonlySet<string>;
  readonly sense: (reused?: {
    readonly at: number;
    readonly facts: ReadonlyArray<SensedFact>;
  }) => Effect.Effect<
    {
      readonly sensed: ReadonlyArray<SensedFact>;
      readonly stored: ReadonlyMap<string, StoredRow>;
    },
    KinChatError | SqlError.SqlError
  >;
  readonly pulseRead: (input: {
    readonly personId: KinPersonId;
    readonly ownerLevel: boolean;
    readonly includeHandled: boolean;
    readonly excludeOverflow: boolean;
    readonly limit: number | "all";
    readonly reusedTick?:
      | { readonly at: number; readonly facts: ReadonlyArray<SensedFact> }
      | undefined;
  }) => Effect.Effect<PulseReadResult, KinChatError | SqlError.SqlError>;
}

type CacheEntry = {
  readonly key: string;
  readonly at: number;
  readonly basis: Effect.Effect<SharedPulseBasis, SqlError.SqlError>;
};

const basisByServer = new WeakMap<object, Map<KinOrgId, CacheEntry>>();

const buildBasis = Effect.fn("KinPulse.sharedBasis")(function* (input: {
  readonly orgId: KinOrgId;
  readonly at: number;
}) {
  const { orgId, at } = input;
  const sql = yield* SqlClient.SqlClient;
  const provideReadOnly = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    effect.pipe(NodeSqliteClient.readOnly, Effect.provideService(SqlClient.SqlClient, sql));
  const holds = yield* liveHolds(orgId, at).pipe(NodeSqliteClient.readOnly);
  const ownerLevel = yield* ownerLevelPeople(orgId).pipe(NodeSqliteClient.readOnly);
  // Space per-viewer synchronous SQLite work across event-loop ticks so subscribers waking together
  // from a shared `Effect.cached` Deferred do not run back-to-back in one libuv `check` phase.
  const viewerTurn = yield* Semaphore.make(1);
  const spaced = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    viewerTurn.withPermits(1)(KinPulse.yieldToLoop.pipe(Effect.andThen(effect)));

  const senseFreshOnce = yield* Effect.cached(
    provideReadOnly(
      Effect.gen(function* () {
        const sensed = yield* KinPulse.sense(orgId, at, true);
        const stored = yield* storedRows(
          orgId,
          sensed.map((fact) => fact.key),
        );
        return { sensed, stored };
      }),
    ),
  );
  const senseReusedByTick = new Map<
    number,
    Effect.Effect<
      {
        readonly sensed: ReadonlyArray<SensedFact>;
        readonly stored: ReadonlyMap<string, StoredRow>;
      },
      KinChatError | SqlError.SqlError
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
              return { sensed: reused.facts, stored };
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
    Effect.Effect<PulseReadResult, KinChatError | SqlError.SqlError>
  >();
  const pulseRead: SharedPulseBasis["pulseRead"] = Effect.fn("KinPulse.sharedBasis.pulseRead")(
    function* (req) {
      const readKey = `${req.ownerLevel ? "o" : "m"}:${req.personId}:${req.includeHandled ? 1 : 0}:${req.excludeOverflow ? 1 : 0}:${req.limit}:${req.reusedTick?.at ?? "fresh"}`;
      let cached = pulseReadByViewer.get(readKey);
      if (cached === undefined) {
        cached = yield* Effect.cached(
          provideReadOnly(
            Effect.gen(function* () {
              const { sensed, stored } = yield* sense(req.reusedTick);
              return yield* spaced(
                KinPulse.read({
                  orgId,
                  at: req.reusedTick?.at ?? at,
                  holds,
                  viewer: req.ownerLevel
                    ? { _tag: "owner" }
                    : { _tag: "people", people: [req.personId] },
                  sensed,
                  ownerLevel,
                  stored,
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

  return { at, holds, ownerLevel, sense, pulseRead } satisfies SharedPulseBasis;
});

/**
 * Org-wide Pulse and Open read basis shared across every subscriber waking on the same `(seq, topics)`
 * tick and Space change within `SHARED_TTL_MS`. Keyed weakly by the server's `KinRefreshHub`.
 */
export const getSharedPulseBasis = Effect.fn("KinPulse.getSharedBasis")(function* (input: {
  readonly orgId: KinOrgId;
  readonly key: string;
  readonly at: number;
}) {
  const server = yield* KinRefreshHub;
  const sql = yield* SqlClient.SqlClient;
  let byOrg = basisByServer.get(server);
  if (byOrg === undefined) {
    byOrg = new Map();
    basisByServer.set(server, byOrg);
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
