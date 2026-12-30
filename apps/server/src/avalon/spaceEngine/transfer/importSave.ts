import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineTransferApplyInput } from "@t3tools/contracts/avalonEngineTransfer";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { sha256Hex } from "../../shortHash.ts";
import { releaseImportFile } from "../../work/importUploads.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { countryBeforeAmounts } from "../service/companyFacts.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { toldOf } from "../service/told.ts";
import { quietLate } from "../waits/quiet.ts";
import { addedSince, besideIn, lastImport, readBatch, rememberBatch } from "./batches.ts";
import { type ImportInput, planImport } from "./importPlan.ts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

export const IMPORT_CHANGED =
  "Something here changed since you checked. Check again before importing.";
export const IMPORT_UNSETTLED = "Some rows still need a fix or a choice before importing.";

export const batchOf = (personId: string, requestId: string) =>
  `imp-${sha256Hex(`${personId}:${requestId}`).slice(0, 24)}`;

type Ready = {
  readonly batch: string;
  /** The last import there was when this one was looked through. */
  readonly after: number;
  readonly plan: Effect.Success<ReturnType<typeof planImport>>;
  readonly ahead: Effect.Success<ReturnType<SpaceAsker["store"]["ahead"]>>;
};

/**
 * Everything of an import that takes long, outside any transaction: the check again, held to what
 * the person saw, and what its rules read. `applied` when this request was already done.
 */
export const readyImport = Effect.fn("SpaceTransfer.ready")(function* (
  asker: SpaceAsker,
  input: ImportInput & Pick<AvalonEngineTransferApplyInput, "fingerprint" | "requestId">,
) {
  const batch = batchOf(asker.person.personId, input.requestId);
  // The answer to a request that was already done, when its first answer never arrived.
  const before = yield* readBatch(asker, batch);
  if (before !== undefined)
    return {
      applied: {
        batch,
        space: before.space,
        kind: before.kind,
        kindLabel: before.kindLabel,
        ...besideIn(before.added, before.beside),
        skipped: before.skipped,
        seq: before.seq,
        ids: toldOf(before.records).map((one) => one.id),
        repeat: true,
      },
    };
  const { fingerprint, requestId: _, ...asked } = input;
  const after = yield* lastImport(asker);
  const plan = yield* planImport(asker, asked, true);
  if (plan.check.fingerprint !== fingerprint) return yield* invalid(IMPORT_CHANGED);
  if (!plan.check.ready) return yield* invalid(IMPORT_UNSETTLED);
  const { c } = yield* asker.store.company(asker.org);
  yield* countryBeforeAmounts(asker.orgId, c, plan.commands);
  const ahead = yield* asker.store.ahead(asker.org, asker.who, plan.commands, plan.numbers);
  return { batch, after, plan, ahead } satisfies Ready;
});

/** Writes a ready import, all or none. What is late already in it is old news: nobody is reminded. */
export const saveImport = Effect.fn("SpaceTransfer.save")(function* (
  asker: SpaceAsker,
  { batch, after, plan, ahead }: Ready,
) {
  const sql = yield* SqlClient.SqlClient;
  const { check, commands, numbers, fileName, upload, kindLabel } = plan;
  const done = yield* sql.withTransaction(
    Effect.gen(function* () {
      // The same file may have come in meanwhile, and names alone tell the two apart: only a check does.
      const kinds = new Set([check.kind, ...(check.beside ?? []).map((one) => one.kind)]);
      if (yield* addedSince(asker, after, kinds)) return yield* invalid(IMPORT_CHANGED);
      const outcome = yield* asker.store.act(asker.org, asker.who, {
        requestId: `transfer:${batch}`,
        via: `import:${batch}`,
        commands,
        ahead,
        numbers,
      });
      if ("ask" in outcome)
        return yield* invalid("A record like one of these was just added. Check again first.");
      if ("no" in outcome) return yield* invalid(outcome.no);
      yield* rememberBatch(asker, batch, outcome.seq, outcome.wrote, {
        space: check.space,
        kind: check.kind,
        kindLabel,
        ...(check.beside === undefined ? {} : { beside: check.beside }),
        file: fileName,
        skipped: check.skippedCount,
      });
      const now = yield* Clock.currentTimeMillis;
      const zone = yield* ownerZone(asker.orgId);
      yield* quietLate({
        orgId: asker.orgId,
        now,
        zone,
        moment: timeIn(now, zone).slice(0, 16),
        by: "import",
        records: new Set(outcome.wrote.map((one) => one.id)),
      });
      return outcome;
    }),
  );
  if (upload !== undefined) yield* releaseImportFile(upload);
  const wrote = toldOf(done.wrote);
  return {
    batch,
    space: check.space,
    kind: check.kind,
    kindLabel,
    ...besideIn(wrote.length, check.beside),
    skipped: check.skippedCount,
    seq: done.seq,
    ids: wrote.map((one) => one.id),
    repeat: false,
  };
});

export const applyImport = Effect.fn("SpaceTransfer.apply")(function* (
  asker: SpaceAsker,
  input: Parameters<typeof readyImport>[1],
) {
  const ready = yield* readyImport(asker, input);
  return "applied" in ready ? ready.applied : yield* saveImport(asker, ready);
});
