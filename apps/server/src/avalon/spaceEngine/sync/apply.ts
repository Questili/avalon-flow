import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { outsideSource } from "../../lead/OutsideContent.ts";
import type { Cmd, SpaceStore } from "../types.ts";
import { addressOf, idOf, type Row } from "./answer.ts";
import { syncVia } from "./road.ts";
import {
  keepRows,
  keptBy,
  type Known,
  knownRows,
  type Last,
  othersHere,
  stillStands,
  type Sync,
} from "./rows.ts";
import { type Reading, readRow, serviceWho, toldOf, unsaidBy } from "./values.ts";

/** Records written in one go: the lock everybody writes under is given back between two. */
const AT_ONCE = 250;
/** Rows that couldn't be kept and say the same again are tried again, this many of them at a time. */
const TRIED_AGAIN = 500;

const inParts = <A>(all: ReadonlyArray<A>) =>
  Array.from({ length: Math.ceil(all.length / AT_ONCE) }, (_, at) =>
    all.slice(at * AT_ONCE, (at + 1) * AT_ONCE),
  );

type Unit = { readonly extId: string; readonly cmd: Cmd; readonly kept: Omit<Known, "extId"> };
export type Applied =
  | {
      readonly _tag: "done";
      readonly last: Last;
      readonly idless: number;
      /** Something it listed is here. Until then the next read is the first one again. */
      readonly filled: boolean;
    }
  /** Somebody paused, changed or ended it meanwhile: what was written so far stands. */
  | { readonly _tag: "stopped" };

/**
 * Brings a kind in step with everything its service listed. Each part is one transaction with what is
 * known of its rows, so wherever this ends the next read goes on from there. Nothing that is the same
 * is written, and only a `whole` list says what is gone.
 */
export const applyRows = Effect.fn("SpaceSync.apply")(function* (
  store: SpaceStore,
  sync: Sync,
  reading: Reading,
  listed: ReadonlyArray<Row>,
  whole: boolean,
): Effect.fn.Return<Applied, SqlError.SqlError, SqlClient.SqlClient> {
  const sql = yield* SqlClient.SqlClient;
  const { orgId: org, syncId, label, plan } = sync;
  const who = serviceWho(syncId);
  const isFirst = sync.filledAt === null;
  const outside = outsideSource(sync.connectionId, [{ k: "service", label, tool: plan.tool }]);
  const read = SecureRandom.uuidV4Unsafe();
  let part = 0;
  const last = { added: 0, changed: 0, gone: 0, back: 0 };
  let isStopped = false;
  /** One part, all of it or none, while it is still wanted. */
  const inOne = Effect.fnUntraced(function* <A>(
    work: Effect.Effect<A, SqlError.SqlError, SqlClient.SqlClient>,
  ) {
    const done = yield* sql.withTransaction(
      Effect.gen(function* () {
        if (!(yield* stillStands(sync))) return undefined;
        return { value: yield* work };
      }),
    );
    if (done === undefined) isStopped = true;
    yield* Effect.yieldNow;
    return done?.value;
  });

  // The last word on a row counts: a list that moved while it was read may name one twice.
  const rows = new Map<string, Row>();
  let idless = 0;
  for (const row of listed) {
    const extId = idOf(row, plan.id);
    if (extId === undefined) idless += 1;
    else rows.set(extId, row);
  }
  const known = yield* knownRows(sync);

  // What people had here goes first: one of them may have a name or number that a row needs.
  if (isFirst && rows.size > 0)
    for (const ids of inParts(yield* othersHere(org, plan.kind, syncId))) {
      yield* inOne(
        Effect.gen(function* () {
          const went = yield* store.takeBack(org, who, {
            via: syncVia("sync-away", syncId, label),
            records: ids.map((id) => ({ id, rev: 0 })),
            feeding: true,
          });
          if ("no" in went) return;
          const gone = new Set(went.gone);
          yield* keepRows(
            sync,
            ids.flatMap((id) =>
              gone.has(id)
                ? [{ extId: id, recordId: id, url: null, told: "", gone: 1, no: null }]
                : [],
            ),
            1,
          );
        }),
      );
      if (isStopped) return { _tag: "stopped" };
    }

  const returned = [...known.values()].filter(
    (one) => one.gone === 1 && one.recordId !== null && rows.has(one.extId),
  );
  for (const some of inParts(returned)) {
    yield* inOne(
      Effect.gen(function* () {
        const came = yield* store.putBack(org, who, {
          via: syncVia("sync-back", syncId, label),
          records: some.map((one) => ({ id: one.recordId!, rev: 0 })),
          feeding: true,
        });
        const here = new Set("gone" in came ? came.gone : []);
        const now = some.map((one): Known =>
          here.has(one.recordId!)
            ? { ...one, gone: 0, told: "", no: null }
            : { ...one, no: "It is listed again, and couldn't be brought back here." },
        );
        for (const one of now) known.set(one.extId, one);
        last.back += here.size;
        yield* keepRows(sync, now);
      }),
    );
    if (isStopped) return { _tag: "stopped" };
  }

  const adds: Array<Unit> = [];
  const edits: Array<Unit> = [];
  const moved: Array<Known> = [];
  let again = 0;
  for (const [extId, row] of rows) {
    const was = known.get(extId);
    const told = toldOf(reading, row);
    const url = (plan.url === undefined ? undefined : addressOf(row[plan.url])) ?? null;
    if (was?.gone === 1) continue;
    const isRefused = was !== undefined && was.recordId === null;
    if (was?.told === told && !(isRefused && (again += 1) <= TRIED_AGAIN)) {
      if (was.url !== url) moved.push({ ...was, url });
      continue;
    }
    const kept = readRow(reading, row);
    const no = kept.no ?? null;
    if (was === undefined || was.recordId === null) {
      adds.push({
        extId,
        cmd: {
          do: "add",
          kind: plan.kind,
          as: `r${adds.length}`,
          with: { ...unsaidBy(reading.kind, kept.with), ...kept.with },
        },
        kept: { recordId: null, url, told, gone: 0, no },
      });
      continue;
    }
    const { currency: _, ...fields } = kept.with;
    edits.push({
      extId,
      cmd: { do: "edit", id: was.recordId, with: fields },
      kept: { recordId: was.recordId, url, told, gone: 0, no },
    });
  }

  const road = syncVia(isFirst ? "sync-first" : "sync", syncId, label);
  /** Writes what goes and keeps of each what is known. Undefined when not all of it goes. */
  const write = (units: ReadonlyArray<Unit>, others: ReadonlyArray<Known>) =>
    inOne(
      Effect.gen(function* () {
        const made = new Map<string, string>();
        if (units.length > 0) {
          const done = yield* store.act(org, who, {
            requestId: `${read}:${(part += 1)}`,
            via: road,
            outside,
            commands: units.map((one) => one.cmd),
            feeding: true,
          });
          if (!("ok" in done)) return false;
          for (const one of done.wrote) if (one.as !== undefined) made.set(one.as, one.id);
        }
        yield* keepRows(sync, [
          ...units.map(({ extId, cmd, kept }): Known => ({
            extId,
            ...kept,
            recordId: kept.recordId ?? (cmd.do === "add" ? (made.get(cmd.as!) ?? null) : null),
          })),
          ...others,
        ]);
        return true;
      }),
    );
  /** Those the engine takes, those that change nothing, and why each of the others stays out. */
  const sifted = Effect.fnUntraced(function* (units: ReadonlyArray<Unit>) {
    const { goes, same, stays } = yield* store.sift(org, who, {
      units: units.map((one) => [one.cmd]),
      feeding: true,
    });
    const going = goes.map((at) => units[at]!);
    const others = [
      ...same.map((at): Known => ({ extId: units[at]!.extId, ...units[at]!.kept })),
      ...stays.map(({ at, no }): Known => {
        const { extId, kept } = units[at]!;
        const field = no.field && reading.fields.get(no.field)?.label;
        const why = kept.no ?? (field ? `${field}: ${no.no}` : no.no);
        // One that is here as it was before is tried again at the next read.
        return { extId, ...kept, told: kept.recordId === null ? kept.told : "", no: why };
      }),
    ];
    if ((yield* write(going, others)) === true) return going.length;
    return 0;
  });
  for (const units of inParts(adds)) {
    const done = yield* write(units, []);
    if (isStopped) return { _tag: "stopped" };
    last.added += done === true ? units.length : yield* sifted(units);
    if (isStopped) return { _tag: "stopped" };
  }

  // Nothing took the place of what people had, so it comes back before this read ends.
  const stands = isFirst ? yield* keptBy(sync) : undefined;
  const filled = stands === undefined || stands.brought.length > 0;
  for (const ids of inParts(filled ? [] : stands.away)) {
    yield* inOne(
      Effect.gen(function* () {
        const came = yield* store.putBack(org, who, {
          via: syncVia("sync-back", syncId, label),
          records: ids.map((id) => ({ id, rev: 0 })),
          feeding: true,
        });
        if ("no" in came) return;
        yield* sql`DELETE FROM avalon_engine_sync_rows WHERE org_id = ${org}
          AND sync_id = ${syncId} AND was_here = 1 AND record_id IN ${sql.in(ids)}`;
      }),
    );
    if (isStopped) return { _tag: "stopped" };
  }

  for (const units of inParts(edits)) {
    last.changed += yield* sifted(units);
    if (isStopped) return { _tag: "stopped" };
  }
  for (const some of inParts(moved)) {
    yield* inOne(keepRows(sync, some));
    if (isStopped) return { _tag: "stopped" };
  }

  if (!whole || idless > 0) return { _tag: "done", last, idless, filled };
  const unlisted = [...known.values()].filter((one) => !rows.has(one.extId));
  for (const some of inParts(unlisted.filter((one) => one.gone === 0 || one.recordId === null))) {
    yield* inOne(
      Effect.gen(function* () {
        const ids = some.flatMap((one) => one.recordId ?? []);
        if (ids.length > 0) {
          const went = yield* store.takeBack(org, who, {
            via: syncVia("sync", syncId, label),
            records: ids.map((id) => ({ id, rev: 0 })),
            feeding: true,
          });
          if ("no" in went) return;
          last.gone += ids.length;
        }
        yield* keepRows(
          sync,
          some.flatMap((one): ReadonlyArray<Known> =>
            one.recordId === null ? [] : [{ ...one, gone: 1, told: "", no: null }],
          ),
        );
        // One that never became a record leaves nothing behind.
        const never = some.flatMap((one) => (one.recordId === null ? [one.extId] : []));
        if (never.length > 0)
          yield* sql`DELETE FROM avalon_engine_sync_rows WHERE org_id = ${org}
            AND sync_id = ${syncId} AND was_here = 0 AND record_id IS NULL
            AND ext_id IN ${sql.in(never)}`;
      }),
    );
    if (isStopped) return { _tag: "stopped" };
  }
  return { _tag: "done", last, idless, filled };
});
