import {
  KinChatError,
  type KinEngineTransferApplied,
  type KinEngineTransferApplyInput,
  type KinEngineTransferCheck,
  type KinEngineTransferCheckInput,
  type KinEngineTransferExport,
  type KinEngineTransferExportInput,
  type KinEngineTransferRunsInput,
  type KinEngineTransferRunsPage,
  type KinEngineTransferUndoInput,
  type KinEngineTransferUndone,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { SpaceEngine } from "../service/SpaceEngine.ts";
import { SpaceViews } from "../views/SpaceViews.ts";
import { exportTransfer } from "./exportCsv.ts";
import { applyImport, planImport } from "./importPlan.ts";
import { listTransferRuns, undoTransferBatch } from "./batches.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, KinChatError>;

export class SpaceTransfer extends Context.Service<
  SpaceTransfer,
  {
    readonly check: (
      people: People,
      input: KinEngineTransferCheckInput,
    ) => Answer<KinEngineTransferCheck>;
    readonly apply: (
      people: People,
      input: KinEngineTransferApplyInput,
    ) => Answer<KinEngineTransferApplied>;
    readonly runs: (
      people: People,
      input: KinEngineTransferRunsInput,
    ) => Answer<KinEngineTransferRunsPage>;
    readonly undo: (
      people: People,
      input: KinEngineTransferUndoInput,
    ) => Answer<KinEngineTransferUndone>;
    readonly exportCsv: (
      people: People,
      input: KinEngineTransferExportInput,
    ) => Answer<KinEngineTransferExport>;
  }
>()("t3/kin/spaceEngine/transfer/SpaceTransfer") {}

const isChatError = Schema.is(KinChatError);
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "This didn't finish. Try again.",
});

const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Space transfer failed", { error: String(error) }),
    ),
    Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
  );

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const views = yield* SpaceViews;
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);

  const check = Effect.fn("SpaceTransfer.check")(
    function* (people: People, input: KinEngineTransferCheckInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return (yield* planImport(asker, input)).check;
    },
    settled,
    withSql,
  );

  const apply = Effect.fn("SpaceTransfer.apply")(
    function* (people: People, input: KinEngineTransferApplyInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return yield* applyImport(asker, input);
    },
    settled,
    withSql,
  );

  const runs = Effect.fn("SpaceTransfer.runs")(
    function* (people: People, input: KinEngineTransferRunsInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return yield* listTransferRuns(asker, input);
    },
    settled,
    withSql,
  );

  const undo = Effect.fn("SpaceTransfer.undo")(
    function* (people: People, input: KinEngineTransferUndoInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return yield* undoTransferBatch(asker, input);
    },
    settled,
    withSql,
  );

  const exportCsv = Effect.fn("SpaceTransfer.export")(
    function* (people: People, input: KinEngineTransferExportInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return yield* exportTransfer(asker, input, views.query);
    },
    settled,
    withSql,
  );

  return SpaceTransfer.of({ check, apply, runs, undo, exportCsv });
});

export const layer = Layer.effect(SpaceTransfer, make);
