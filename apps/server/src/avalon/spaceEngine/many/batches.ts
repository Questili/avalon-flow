import {
  AvalonChatError,
  type AvalonEngineManyChange,
  type AvalonEngineManyUndone,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { kindOfId } from "../engine.ts";
import { planUndo } from "../history/describe.ts";
import { isPausedFor } from "../service/lists.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { SOME_STAY } from "../service/told.ts";
import { openViewer, type Held } from "../store/viewer.ts";
import type { AddedRecord, Change, Cmd, Raw, Refusal, Stayed, Written } from "../types.ts";
import type { Unit } from "./sift.ts";
import { commandsOf, staysFor, type Picked } from "./units.ts";

/** What each change to many wrote, and what its undo answered, kept beside the requests they were. */
const DONE = "many-meta:";
const UNDONE = "many-undo:";

type Done = {
  readonly did: AvalonEngineManyChange["_tag"];
  readonly by: string;
  /** How many records were asked to change. `wrote` also holds what came of it. */
  readonly changes: number;
  readonly undo: boolean;
};

const json = (value: unknown) => JSON.stringify(value);
const doneIn = (text: string) => JSON.parse(text) as Done;
const recordsIn = (text: string) => JSON.parse(text) as ReadonlyArray<AddedRecord>;
const undoneIn = (text: string) => JSON.parse(text) as AvalonEngineManyUndone;
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const notFound = new AvalonChatError({ reason: "not_found", message: "There is nothing to undo." });

const WHY: Readonly<Record<Stayed["why"], string>> = {
  locked: "It belongs to something that is locked now.",
  changed: "Someone changed it since.",
  linked: "Something it links to is gone.",
  rule: "A rule in this Space keeps it as it is.",
  "not allowed": "You don't have permission to put it back.",
};
const stay = (no: string): Refusal => ({ no, rule: "undo", step: 0 });

/** Writes a change to many down, in the transaction that made it. */
export const rememberMany = Effect.fn("SpaceMany.remember")(function* (
  asker: SpaceAsker,
  batch: string,
  seq: number,
  wrote: ReadonlyArray<Written>,
  about: Omit<Done, "by">,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* Clock.currentTimeMillis;
  const done: Done = { ...about, by: asker.person.personId };
  yield* sql`INSERT INTO avalon_engine_requests (org_id, request_id, asked, seq, wrote, at)
    VALUES (${asker.orgId}, ${DONE + batch}, ${json(done)}, ${seq},
      ${json(wrote.map(({ id, rev, unseen }) => ({ id, rev, unseen })))}, ${at})`;
});

export const readMany = Effect.fn("SpaceMany.read")(function* (asker: SpaceAsker, batch: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ asked: string; seq: number; wrote: string }>`SELECT asked, seq, wrote
    FROM avalon_engine_requests WHERE org_id = ${asker.orgId} AND request_id = ${DONE + batch}`;
  const done = row && doneIn(row.asked);
  return done?.by === asker.person.personId
    ? { ...done, seq: row!.seq, records: recordsIn(row!.wrote) }
    : undefined;
});
type Batch = NonNullable<Effect.Success<ReturnType<typeof readMany>>>;

/** What the batch did to each record that is still here, as its reader may know it. */
const changesOf = Effect.fn("SpaceMany.changesOf")(function* (
  asker: SpaceAsker,
  batch: string,
  records: Batch["records"],
) {
  const sql = yield* SqlClient.SqlClient;
  const company = yield* asker.store.company(asker.org);
  const viewer = yield* openViewer(asker, company);
  const held = new Map<string, Held>();
  for (const [kind, some] of Map.groupBy(records, (one) => kindOfId(one.id)))
    for (const one of yield* viewer.rows(kind, { ids: some.map(({ id }) => id) }))
      held.set(one.row.id, one);
  const idAt = new Map([...held].map(([id, one]) => [one.rid, id]));
  const rows = yield* sql<
    Omit<Change, "id" | "was" | "became"> & { rid: number; was: string; became: string }
  >`SELECT seq, at, by_id AS "by", via, op, rid, was, became FROM avalon_engine_changes
    WHERE org_id = ${asker.orgId} AND via = ${`many:${batch}`}
      AND rid IN (SELECT value FROM json_each(${json([...idAt.keys()])})) ORDER BY seq`;
  const changes = new Map<string, Change>();
  for (const { rid, was, became, ...change } of rows) {
    const id = idAt.get(rid)!;
    const { row } = held.get(id)!;
    const ever = viewer.catalog.get(row.kind)!.ever;
    const readable = (text: string) =>
      Object.fromEntries(
        Object.entries(JSON.parse(text) as Record<string, Raw>).flatMap(([key, value]) => {
          const name = key === "stage" ? key : ever.get(Number(key))?.name;
          return name !== undefined && (asker.who.owner || name in row.cells)
            ? [[name, value]]
            : [];
        }),
      );
    changes.set(id, { ...change, id, was: readable(was), became: readable(became) });
  }
  return { company, held, changes };
});

/**
 * Takes one change to many back in one step. A record somebody changed since, or that a rule keeps
 * where it is, stays and is told; the rest go back together. Asked again, it gives the same answer.
 */
export const undoMany = Effect.fn("SpaceMany.undoBatch")(function* (
  asker: SpaceAsker,
  batch: string,
) {
  const done = yield* readMany(asker, batch);
  if (done === undefined) return yield* notFound;
  // Worked out before anyone has to wait for it. If something changes meanwhile, it is again.
  const planned =
    done.did === "remove"
      ? undefined
      : yield* NodeSqliteClient.readOnly(wayBack(asker, batch, done));
  return yield* undoNow(asker, batch, done, planned);
});

const undoNow = Effect.fn("SpaceMany.undoNow")(
  function* (
    asker: SpaceAsker,
    batch: string,
    done: Batch,
    planned: Effect.Success<ReturnType<typeof wayBack>> | undefined,
  ) {
    const sql = yield* SqlClient.SqlClient;
    const [before] = yield* sql<{ asked: string }>`SELECT asked FROM avalon_engine_requests
    WHERE org_id = ${asker.orgId} AND request_id = ${UNDONE + batch}`;
    if (before !== undefined) return undoneIn(before.asked);
    const { c, ...company } = yield* asker.store.company(asker.org);
    const paused = done.records
      .map((one) => isPausedFor({ c, ...company }, asker.who, kindOfId(one.id)))
      .find((name) => name !== undefined);
    if (paused !== undefined)
      return yield* invalid(`${paused} is paused, so this can't be undone right now.`);
    const via = `undo:many:${batch}`;

    const answer =
      planned === undefined
        ? yield* bringBack(asker, `${via}:back`, done)
        : yield* changeBack(asker, batch, via, done, planned);
    const undone: AvalonEngineManyUndone = {
      changes: answer.unseen ? 0 : answer.changes,
      stays: yield* named(asker, staysFor(c, answer.stays)),
      ...(answer.unseen ? { stayed: SOME_STAY } : {}),
    };
    // One that changed nothing can be asked again, once what stood in the way is gone.
    if (answer.changes > 0) {
      const at = yield* Clock.currentTimeMillis;
      yield* sql`INSERT INTO avalon_engine_requests (org_id, request_id, asked, seq, wrote, at)
      VALUES (${asker.orgId}, ${UNDONE + batch}, ${json(undone)}, ${done.seq}, '[]', ${at})`;
    }
    return undone;
  },
  (effect) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(effect)),
);

const pickedOf = (id: string): Picked => ({ id, kind: kindOfId(id), title: "", rev: 0 });

const named = Effect.fnUntraced(function* (
  asker: SpaceAsker,
  stays: AvalonEngineManyUndone["stays"],
) {
  const titles = yield* asker.store.titles(
    asker.org,
    asker.who,
    stays.flatMap((group) => group.records.map((one) => one.id)),
  );
  return stays.map((group) => ({
    ...group,
    records: group.records.map((one) => ({ ...one, title: titles.get(one.id) ?? "" })),
  }));
});

const bringBack = Effect.fn("SpaceMany.bringBack")(function* (
  asker: SpaceAsker,
  via: string,
  done: Batch,
) {
  const back = yield* asker.store.putBack(asker.org, asker.who, { via, records: done.records });
  if ("no" in back) return yield* invalid(back.no);
  return {
    // Parts come with what they belong to, and only those asked for were counted going.
    changes: Math.min(done.changes, back.gone.length),
    stays: back.stayed.map(({ id, why }) => ({ one: pickedOf(id), no: stay(WHY[why]) })),
    unseen: back.hidden > 0,
  };
});

/** What putting these back comes to, one by one. Reads only. */
const wayBack = Effect.fn("SpaceMany.wayBack")(function* (
  asker: SpaceAsker,
  batch: string,
  done: Batch,
) {
  const { seq } = yield* asker.store.company(asker.org);
  const { company, held, changes } = yield* changesOf(asker, batch, done.records);
  const { c } = company;
  const stays: Array<{ readonly one: Picked; readonly no: Refusal }> = [];
  const units: Array<Unit> = [];
  const about: Array<Picked> = [];
  /** What a move made goes first, and with the record it was made from. */
  const madeFrom = new Map<string, ReadonlyArray<Extract<Cmd, { readonly do: "reverse" }>>>();
  const revs = new Map(done.records.map((one) => [one.id, one.rev]));
  /** What a move made and somebody changed since. */
  const moved = new Set<string>();
  let hidden = false;
  for (const change of changes.values()) {
    if (change.op !== "add") continue;
    const { row } = held.get(change.id)!;
    if (row.rev !== revs.get(change.id)) moved.add(change.id);
    for (const maker of Object.values(c.kinds))
      for (const makes of Object.values(maker.makes)) {
        const from = makes.kind === row.kind && makes.link ? row.cells[makes.link] : undefined;
        if (typeof from === "string" && changes.has(from) && kindOfId(from) === maker.name)
          madeFrom.set(from, [...(madeFrom.get(from) ?? []), { do: "reverse", id: change.id }]);
      }
  }
  for (const { id, rev, unseen } of done.records) {
    const change = changes.get(id);
    const row = held.get(id)?.row;
    // Never counted or given a reason: that would tell how many there are.
    if (row === undefined && !asker.who.owner) hidden = true;
    if (change?.op === "add" || (row === undefined && (unseen || !asker.who.owner))) continue;
    const one = pickedOf(id);
    if (change === undefined || row === undefined)
      stays.push({ one, no: stay("You can't open it any more.") });
    else if (row.rev !== rev) stays.push({ one, no: stay(WHY.changed) });
    else {
      const made = madeFrom.get(id) ?? [];
      // A step that only added something left nothing of its own to put back.
      const onlyAdded = made.length > 0 && Object.keys(change.was).length === 0;
      const plan = onlyAdded
        ? { ok: true as const, commands: [] }
        : planUndo({ c, who: asker.who, row, latest: change, nowMs: change.at });
      if (made.some((one) => moved.has(one.id))) stays.push({ one, no: stay(WHY.changed) });
      else if (!plan.ok) stays.push({ one, no: stay(plan.say) });
      else {
        units.push([...made, ...plan.commands]);
        about.push({ ...one, rev });
      }
    }
  }
  const sifted = yield* asker.store.sift(asker.org, asker.who, { units });
  for (const { at, no } of sifted.stays) stays.push({ one: about[at]!, no });
  const commands = commandsOf(units, sifted.goes);
  const ahead =
    commands.length === 0 ? undefined : yield* asker.store.ahead(asker.org, asker.who, commands);
  return { seq, stays, sifted, commands, ahead, unseen: hidden };
});

const changeBack = Effect.fn("SpaceMany.changeBack")(function* (
  asker: SpaceAsker,
  batch: string,
  via: string,
  done: Batch,
  before: Effect.Success<ReturnType<typeof wayBack>>,
) {
  const { seq } = yield* asker.store.company(asker.org);
  const { stays, sifted, commands, ahead, unseen } =
    seq === before.seq ? before : yield* wayBack(asker, batch, done);
  if (commands.length > 0) {
    const outcome = yield* asker.store.act(asker.org, asker.who, {
      requestId: `undo:${batch}`,
      via,
      commands,
      ahead,
    });
    if ("ask" in outcome) return yield* invalid("A similar record already exists.");
    if ("no" in outcome) return yield* invalid(outcome.no);
  }
  return { changes: sifted.goes.length + sifted.same.length, stays, unseen };
});
