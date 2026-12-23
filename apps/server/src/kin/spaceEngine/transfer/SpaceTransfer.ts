import {
  KinChatError,
  type KinEngineTransferApplied,
  type KinEngineTransferApplyInput,
  type KinEngineTransferCheck,
  type KinEngineTransferCheckInput,
  type KinEngineTransferExport,
  type KinEngineTransferExportInput,
  type KinEngineTransferFit,
  type KinEngineTransferFitInput,
  type KinEngineTransferRunsInput,
  type KinEngineTransferRunsPage,
  type KinEngineTransferUndoInput,
  type KinEngineTransferUndone,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { SpaceEngine } from "../service/SpaceEngine.ts";
import { SpaceViews } from "../views/SpaceViews.ts";
import { exportTransfer } from "./exportCsv.ts";
import { bestPlaces } from "./fit.ts";
import { planImport } from "./importPlan.ts";
import { applyImport } from "./importSave.ts";
import { listTransferRuns, undoTransferBatch } from "./batches.ts";
import { settledAs } from "../settled.ts";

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
    readonly fit: (
      people: People,
      input: KinEngineTransferFitInput,
    ) => Answer<KinEngineTransferFit>;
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

const settled = settledAs("Space transfer failed");

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const views = yield* SpaceViews;
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);

  const check = Effect.fn("SpaceTransfer.check")(
    function* (people: People, input: KinEngineTransferCheckInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return (yield* planImport(asker, input, true)).check;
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

  const fit = Effect.fn("SpaceTransfer.fit")(
    function* (people: People, input: KinEngineTransferFitInput) {
      const asker = yield* engine.asker(people, input.orgId);
      const bytes = Buffer.from(input.data, "base64");
      return { best: yield* bestPlaces(asker, { name: input.name, bytes }) };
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

  return SpaceTransfer.of({ check, apply, fit, runs, undo, exportCsv });
});

export const layer = Layer.effect(SpaceTransfer, make);
