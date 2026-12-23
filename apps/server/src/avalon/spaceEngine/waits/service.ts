import { AvalonChatError, AvalonOrgId, type AvalonEngineWaitsResult } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as Scheduler from "../../../scheduling/Scheduler.ts";
import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { AvalonPushSender } from "../../push/AvalonPushSenderService.ts";
import { validZone } from "../../triggers/quietHold.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { SpaceRecords } from "../service/SpaceRecords.ts";
import { readMySpaceWaits } from "./query.ts";
import { liveHolds } from "../../pulse/holds.ts";
import { sweepOrg, type SweepSummary } from "./sweep.ts";
import { settledAs } from "../settled.ts";
import { activePersonIn } from "../service/chatRefs.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, AvalonChatError>;

const SWEEP_EVERY_MS = 60_000;
/** While records keep changing, how long one sweep covers them. */
const SWEEP_REST_MS = 10_000;
const settled = settledAs("Space waits failed");

export class SpaceWaits extends Context.Service<
  SpaceWaits,
  {
    readonly waits: (people: People, orgId: AvalonOrgId) => Answer<AvalonEngineWaitsResult>;
    readonly sweep: (orgId: AvalonOrgId, nowOverride?: number) => Answer<SweepSummary>;
  }
>()("t3/avalon/spaceEngine/waits/service/SpaceWaits") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* SpaceRecords;
  const chats = yield* Effect.serviceOption(AvalonChatService);
  const push = yield* Effect.serviceOption(AvalonPushSender);
  const scheduler = yield* Effect.serviceOption(Scheduler.Scheduler);
  const gate = yield* Semaphore.make(1);

  const runWithEnv = <A, E>(
    effect: Effect.Effect<A, E, SqlClient.SqlClient>,
  ): Effect.Effect<A, E> => {
    let out: Effect.Effect<A, E> = effect.pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(SpaceRecords, store),
    );
    if (Option.isSome(chats)) out = Effect.provideService(out, AvalonChatService, chats.value);
    if (Option.isSome(push)) out = Effect.provideService(out, AvalonPushSender, push.value);
    return out;
  };

  const waits = Effect.fn("SpaceWaits.waits")(
    function* (people: People, orgId: AvalonOrgId) {
      const person = yield* activePersonIn(people, orgId);
      const owner = yield* ownerLevel(orgId, person.personId);
      const who = yield* store.who(orgId, { id: person.personId, owner });
      const [row] = yield* sql<{ zone: string | null }>`SELECT time_zone AS zone FROM avalon_people
        WHERE org_id = ${orgId} AND person_id = ${person.personId} LIMIT 1`;
      const zone = validZone(row?.zone) ?? (yield* ownerZone(orgId));
      const now = yield* Clock.currentTimeMillis;
      return yield* readMySpaceWaits({
        orgId,
        who,
        moment: timeIn(now, zone).slice(0, 16),
        holds: yield* liveHolds(orgId, now),
      });
    },
    settled,
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.provideService(SpaceRecords, store),
  );

  const sweep = Effect.fn("SpaceWaits.sweep")(function* (orgId: AvalonOrgId, nowOverride?: number) {
    return yield* gate.withPermit(runWithEnv(sweepOrg(orgId, nowOverride)));
  }, settled);

  if (Option.isSome(scheduler)) {
    const last = new Map<string, { readonly at: number; readonly seq: number }>();
    yield* scheduler.value.register(
      "avalon-space-waits",
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const orgs = yield* sql<{ orgId: string; seq: number | null }>`SELECT DISTINCT
            s.org_id AS "orgId",
            (SELECT MAX(c.seq) FROM avalon_engine_changes c WHERE c.org_id = s.org_id) AS seq
          FROM avalon_engine_spaces s
          WHERE s.paused = 0
          ORDER BY s.org_id`.pipe(NodeSqliteClient.readOnly);
        for (const { orgId, seq } of orgs) {
          const seen = last.get(orgId);
          const currentSeq = seq ?? 0;
          if (
            seen !== undefined &&
            now >= seen.at &&
            now - seen.at < (seen.seq === currentSeq ? SWEEP_EVERY_MS : SWEEP_REST_MS)
          )
            continue;
          const ok = yield* sweep(AvalonOrgId.make(orgId)).pipe(
            Effect.as(true),
            Effect.catch((error) =>
              Effect.logWarning("Space waits sweep failed", { orgId, error }).pipe(
                Effect.as(false),
              ),
            ),
          );
          if (ok) last.set(orgId, { at: now, seq: currentSeq });
        }
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.catch((cause) => Effect.logWarning("Space waits scan failed", { cause })),
      ),
    );
  }

  return SpaceWaits.of({ waits, sweep });
});

export const layer = Layer.effect(SpaceWaits, make);
