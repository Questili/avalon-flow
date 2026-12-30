import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineTransferApplied,
  AvalonEngineTransferApplyInput,
  AvalonEngineTransferCheck,
  AvalonEngineTransferCheckInput,
  AvalonEngineTransferExport,
  AvalonEngineTransferExportInput,
  AvalonEngineTransferFit,
  AvalonEngineTransferFitInput,
  AvalonEngineTransferRunsInput,
  AvalonEngineTransferRunsPage,
  AvalonEngineTransferUndoInput,
  AvalonEngineTransferUndone,
} from "@t3tools/contracts/avalonEngineTransfer";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { sha256Hex } from "../../shortHash.ts";
import { heldImportFile, holdImportFile } from "../../work/importUploads.ts";
import { SpaceEngine, type SpaceAsker } from "../service/SpaceEngine.ts";
import { SpaceViews } from "../views/SpaceViews.ts";
import { exportTransfer } from "./exportCsv.ts";
import { bestPlaces } from "./fit.ts";
import { PASTED, planImport } from "./importPlan.ts";
import { applyImport, batchOf } from "./importSave.ts";
import {
  importLanded,
  importStarted,
  listTransferRuns,
  undoTransferBatch,
  unfinishedImports,
} from "./batches.ts";
import { settledAs } from "../settled.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, AvalonChatError>;

export class SpaceTransfer extends Context.Service<
  SpaceTransfer,
  {
    readonly check: (
      people: People,
      input: AvalonEngineTransferCheckInput,
    ) => Answer<AvalonEngineTransferCheck>;
    readonly apply: (
      people: People,
      input: AvalonEngineTransferApplyInput,
    ) => Answer<AvalonEngineTransferApplied>;
    readonly fit: (
      people: People,
      input: AvalonEngineTransferFitInput,
    ) => Answer<AvalonEngineTransferFit>;
    readonly runs: (
      people: People,
      input: AvalonEngineTransferRunsInput,
    ) => Answer<AvalonEngineTransferRunsPage>;
    readonly undo: (
      people: People,
      input: AvalonEngineTransferUndoInput,
    ) => Answer<AvalonEngineTransferUndone>;
    readonly exportCsv: (
      people: People,
      input: AvalonEngineTransferExportInput,
    ) => Answer<AvalonEngineTransferExport>;
  }
>()("t3/avalon/spaceEngine/transfer/SpaceTransfer") {}

interface Running extends Pick<AvalonEngineTransferApplyInput, "orgId" | "space" | "kind"> {
  readonly personId: string;
  readonly batch: string;
  readonly file: string | null;
  readonly fiber: Fiber.Fiber<AvalonEngineTransferApplied, AvalonChatError>;
}

const settled = settledAs("Space transfer failed");
/** Failed imports whose answers are kept to try again: the oldest goes first. */
const KEPT = 50;

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const views = yield* SpaceViews;
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);

  const check = Effect.fn("SpaceTransfer.check")(
    function* (people: People, input: AvalonEngineTransferCheckInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return (yield* planImport(asker, input, true)).check;
    },
    settled,
    withSql,
  );

  // An import belongs to the host, not to the page that asked: closing it, or a phone losing its
  // connection, leaves it going, and asking for it again waits for the one under way.
  const scope = yield* Effect.scope;
  const running = new Map<string, Running>();
  // What to check again of an import that failed, for as long as its file is held here.
  const again = new Map<string, AvalonEngineTransferCheckInput>();
  const keep = Effect.fnUntraced(function* (
    { orgId, person: { personId } }: SpaceAsker,
    batch: string,
    file: string,
    { fingerprint: _, requestId: __, source, ...asked }: AvalonEngineTransferApplyInput,
  ) {
    let upload = "upload" in source ? source.upload : undefined;
    if (upload === undefined) {
      const bytes =
        source._tag === "paste"
          ? new TextEncoder().encode(source.text)
          : Buffer.from("data" in source ? source.data : "", "base64");
      upload = yield* holdImportFile(orgId, personId, bytes, sha256Hex(bytes));
    }
    again.set(batch, {
      ...asked,
      source: {
        _tag: "upload",
        name: file,
        upload,
        ...("numberColumns" in source ? { numberColumns: source.numberColumns } : {}),
      },
    });
    for (const old of [...again.keys()].slice(0, -KEPT)) again.delete(old);
  });
  const heldStill = Effect.fnUntraced(function* (asker: SpaceAsker, batch: string) {
    const input = again.get(batch);
    if (input === undefined || input.source._tag !== "upload") return undefined;
    const bytes = yield* heldImportFile(asker.orgId, asker.person.personId, input.source.upload);
    if (typeof bytes !== "string") return input;
    again.delete(batch);
    return undefined;
  });
  const apply = Effect.fn("SpaceTransfer.apply")(function* (
    people: People,
    input: AvalonEngineTransferApplyInput,
  ) {
    const asker = yield* engine.asker(people, input.orgId).pipe(settled, withSql);
    const { personId } = asker.person;
    const { kind, orgId, source, space } = input;
    const file = "name" in source ? (source.name ?? null) : null;
    const batch = batchOf(personId, input.requestId);
    const about = { space, kind, file: file ?? PASTED };
    // Written down first, so one cut off at any moment after this is known.
    yield* importStarted(asker, batch, about).pipe(settled, withSql);
    const key = `${orgId}\0${personId}\0${input.requestId}`;
    const already = running.get(key);
    if (already !== undefined) return yield* Fiber.join(already.fiber);
    const fiber = yield* applyImport(asker, input).pipe(
      Effect.tap(() => importLanded(asker, about)),
      Effect.tapError(() => keep(asker, batch, about.file, input)),
      settled,
      withSql,
      Effect.ensuring(Effect.sync(() => running.delete(key))),
      Effect.forkIn(scope),
    );
    running.set(key, { orgId, personId, batch, space, kind, file, fiber });
    return yield* Fiber.join(fiber);
  });

  const fit = Effect.fn("SpaceTransfer.fit")(
    function* (people: People, input: AvalonEngineTransferFitInput) {
      const asker = yield* engine.asker(people, input.orgId);
      const bytes = Buffer.from(input.data, "base64");
      return { best: yield* bestPlaces(asker, { name: input.name, bytes }) };
    },
    settled,
    withSql,
  );

  const runs = Effect.fn("SpaceTransfer.runs")(
    function* (people: People, input: AvalonEngineTransferRunsInput) {
      const asker = yield* engine.asker(people, input.orgId);
      const page = yield* listTransferRuns(asker, input);
      const unfinished = input.before === undefined ? yield* unfinishedImports(asker, input) : [];
      const own = [...running.values()].filter(
        (one) =>
          one.orgId === input.orgId &&
          one.personId === asker.person.personId &&
          one.space === input.space &&
          (input.kind === undefined || one.kind === input.kind),
      );
      const lost = yield* Effect.forEach(
        unfinished.filter(({ batch }) => !own.some((one) => one.batch === batch)),
        ({ batch, file }) =>
          Effect.map(heldStill(asker, batch), (input) => ({
            batch,
            file,
            ...(input === undefined ? {} : { again: input }),
          })),
      );
      return {
        ...page,
        ...(own.length === 0 ? {} : { running: [...new Set(own.map((one) => one.file))] }),
        ...(lost.length === 0 ? {} : { lost }),
      };
    },
    settled,
    withSql,
  );

  const undo = Effect.fn("SpaceTransfer.undo")(
    function* (people: People, input: AvalonEngineTransferUndoInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return yield* undoTransferBatch(asker, input);
    },
    settled,
    withSql,
  );

  const exportCsv = Effect.fn("SpaceTransfer.export")(
    function* (people: People, input: AvalonEngineTransferExportInput) {
      const asker = yield* engine.asker(people, input.orgId);
      return yield* exportTransfer(asker, input, views.query);
    },
    settled,
    withSql,
  );

  return SpaceTransfer.of({ check, apply, fit, runs, undo, exportCsv });
});

export const layer = Layer.effect(SpaceTransfer, make);
