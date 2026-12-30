import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineTransferCheck,
  AvalonEngineTransferUndoInput,
} from "@t3tools/contracts/avalonEngineTransfer";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { archivedKind } from "../build/whole.ts";
import { knows } from "../engine.ts";
import { outlinesFor } from "../service/compose.ts";
import { isPausedFor } from "../service/lists.ts";
import { rightsOf } from "../service/rights.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { SOME_STAY, toldOf } from "../service/told.ts";
import { kindWords } from "../service/words.ts";
import type { AddedRecord, Stayed, Written } from "../types.ts";

/**
 * What each import added and what its undo left, kept beside the requests they were. The records
 * an import added are the answer it was given; an undo's answer is the records it left, and why.
 */
const ADDED = "transfer-meta:";
const UNDONE = "transfer-undo:";
/** An import from when it is asked for until its records are in: one still here was lost. */
const STARTED = "transfer-started:";
const LOST_MS = 7 * 24 * 60 * 60_000;
const PAGE = 20;

type Added = {
  readonly space: string;
  readonly kind: string;
  /** What the kind was called then, should it be gone from the Space since. */
  readonly kindLabel: string;
  /** How many of the records are of other kinds, added beside these. */
  readonly beside?: AvalonEngineTransferCheck["beside"];
  readonly file: string | null;
  readonly by: string;
  readonly added: number;
  readonly skipped: number;
};
type Undone = {
  readonly by: string;
  readonly removed: number;
  readonly left: number;
  /** How many of those left whoever undid it couldn't open. Only an owner may read what it adds to. */
  readonly unseen?: number;
};

type Started = Pick<Added, "space" | "kind" | "by"> & { readonly file: string };

const SAY: Readonly<Record<Stayed["why"], string>> = {
  locked: "It is locked.",
  changed: "Someone changed it since the import.",
  linked: "Another record links to it.",
  rule: "A rule in this Space needs it.",
  "not allowed": "You can't remove this one.",
};

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const notFound = new AvalonChatError({ reason: "not_found", message: "You can't open this." });
const notAllowed = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const json = (value: unknown) => JSON.stringify(value);
const addedIn = (text: string) => JSON.parse(text) as Added;
const undoneIn = (text: string) => JSON.parse(text) as Undone;
const recordsIn = (text: string) => JSON.parse(text) as ReadonlyArray<AddedRecord>;

/** How many of what was added are the kind asked for, and how many stand beside them. */
export const besideIn = (added: number, beside: Added["beside"]) =>
  beside === undefined
    ? { added }
    : { added: added - beside.reduce((all, one) => all + one.count, 0), beside };

export const importStarted = Effect.fn("SpaceTransfer.started")(function* (
  asker: SpaceAsker,
  batch: string,
  about: Omit<Started, "by">,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* Clock.currentTimeMillis;
  const started: Started = { ...about, by: asker.person.personId };
  yield* sql`DELETE FROM avalon_engine_requests WHERE org_id = ${asker.orgId}
    AND request_id >= ${STARTED} AND request_id < ${`${STARTED.slice(0, -1)};`}
    AND at < ${at - LOST_MS}`;
  yield* sql`INSERT INTO avalon_engine_requests (org_id, request_id, asked, seq, wrote, at)
    VALUES (${asker.orgId}, ${STARTED + batch}, ${json(started)}, 0, '[]', ${at})
    ON CONFLICT (org_id, request_id) DO UPDATE SET at = excluded.at`;
});

/** Once a file is in, earlier tries at it that were lost are old news. */
export const importLanded = Effect.fn("SpaceTransfer.landed")(function* (
  asker: SpaceAsker,
  { file, kind, space }: Omit<Started, "by">,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM avalon_engine_requests WHERE org_id = ${asker.orgId}
    AND request_id >= ${STARTED} AND request_id < ${`${STARTED.slice(0, -1)};`}
    AND json_extract(asked, '$.by') = ${asker.person.personId}
    AND json_extract(asked, '$.space') = ${space} AND json_extract(asked, '$.kind') = ${kind}
    AND json_extract(asked, '$.file') = ${file}`;
});

/** This person's own imports that were asked for and never came in, newest first. */
export const unfinishedImports = Effect.fn("SpaceTransfer.unfinished")(function* (
  asker: SpaceAsker,
  input: { readonly space: string; readonly kind?: string | undefined },
) {
  const sql = yield* SqlClient.SqlClient;
  const since = (yield* Clock.currentTimeMillis) - LOST_MS;
  return yield* sql<{ batch: string; file: string }>`SELECT
      substr(s.request_id, ${STARTED.length + 1}) AS batch, json_extract(s.asked, '$.file') AS file
    FROM avalon_engine_requests s WHERE ${sql.and([
      sql`s.org_id = ${asker.orgId} AND s.at >= ${since}`,
      sql`s.request_id >= ${STARTED} AND s.request_id < ${`${STARTED.slice(0, -1)};`}`,
      sql`json_extract(s.asked, '$.by') = ${asker.person.personId}`,
      sql`json_extract(s.asked, '$.space') = ${input.space}`,
      ...(input.kind === undefined ? [] : [sql`json_extract(s.asked, '$.kind') = ${input.kind}`]),
      sql`NOT EXISTS (SELECT 1 FROM avalon_engine_requests m WHERE m.org_id = s.org_id
        AND m.request_id = ${ADDED} || substr(s.request_id, ${STARTED.length + 1}))`,
    ])}
    ORDER BY s.at DESC, s.request_id DESC LIMIT ${PAGE}`;
});

/** Writes an import down. Called in the transaction that adds its records. */
export const rememberBatch = Effect.fn("SpaceTransfer.remember")(function* (
  asker: SpaceAsker,
  batch: string,
  seq: number,
  wrote: ReadonlyArray<Written>,
  about: Omit<Added, "by" | "added">,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* Clock.currentTimeMillis;
  const added: Added = { ...about, by: asker.person.personId, added: toldOf(wrote).length };
  yield* sql`INSERT INTO avalon_engine_requests (org_id, request_id, asked, seq, wrote, at)
    VALUES (${asker.orgId}, ${ADDED + batch}, ${json(added)}, ${seq},
      ${json(wrote.map(({ id, rev, unseen }) => ({ id, rev, unseen })))}, ${at})`;
});

export const readBatch = Effect.fn("SpaceTransfer.batch")(function* (
  asker: SpaceAsker,
  batch: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ asked: string; seq: number; wrote: string }>`SELECT asked, seq, wrote
    FROM avalon_engine_requests WHERE org_id = ${asker.orgId} AND request_id = ${ADDED + batch}`;
  return (
    row && {
      ...addedIn(row.asked),
      seq: row.seq,
      records: recordsIn(row.wrote),
    }
  );
});

/** How far the company's imports had come: what `addedSince` counts from. */
export const lastImport = Effect.fn("SpaceTransfer.lastImport")(function* (asker: SpaceAsker) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
    FROM avalon_engine_requests WHERE org_id = ${asker.orgId}
      AND request_id >= ${ADDED} AND request_id < ${`${ADDED.slice(0, -1)};`}`;
  return row!.seq;
});

/** Whether another import has added any of these kinds since then. */
export const addedSince = Effect.fn("SpaceTransfer.addedSince")(function* (
  asker: SpaceAsker,
  seq: number,
  kinds: ReadonlySet<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ asked: string }>`SELECT asked FROM avalon_engine_requests
    WHERE org_id = ${asker.orgId} AND seq > ${seq}
      AND request_id >= ${ADDED} AND request_id < ${`${ADDED.slice(0, -1)};`}`;
  return rows.some((row) => {
    const { kind, beside = [] } = addedIn(row.asked);
    return [kind, ...beside.map((one) => one.kind)].some((one) => kinds.has(one));
  });
});

export const listTransferRuns = Effect.fn("SpaceTransfer.runs")(function* (
  asker: SpaceAsker,
  input: {
    readonly space: string;
    readonly kind?: string | undefined;
    readonly before?: string | undefined;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const company = yield* asker.store.company(asker.org);
  const outline = outlinesFor(company).find((one) => one.space === input.space);
  if (outline === undefined) return yield* notFound;
  const rights = rightsOf(company.c, asker.who);
  const kinds = outline.kinds.filter((kind) => rights.opens(kind));
  if (kinds.length === 0) return yield* notFound;
  const [, at, last] = /^(\d+):(.+)$/.exec(input.before ?? "") ?? [];
  // Owners see every import into the Space; anyone else only their own, of kinds they still open.
  const rows = yield* sql<{
    batch: string;
    asked: string;
    at: number;
    undone: string | null;
    undoneAt: number | null;
  }>`SELECT substr(m.request_id, ${ADDED.length + 1}) AS batch, m.asked, m.at, u.asked AS undone,
      u.at AS "undoneAt"
    FROM avalon_engine_requests m LEFT JOIN avalon_engine_requests u ON u.org_id = m.org_id
      AND u.request_id = ${UNDONE} || substr(m.request_id, ${ADDED.length + 1})
    WHERE ${sql.and([
      sql`m.org_id = ${asker.orgId}`,
      sql`m.request_id >= ${ADDED} AND m.request_id < ${`${ADDED.slice(0, -1)};`}`,
      sql`json_extract(m.asked, '$.space') = ${input.space}`,
      ...(input.kind === undefined ? [] : [sql`json_extract(m.asked, '$.kind') = ${input.kind}`]),
      ...(asker.who.owner
        ? []
        : [
            sql`json_extract(m.asked, '$.by') = ${asker.person.personId}`,
            sql`json_extract(m.asked, '$.kind') IN (SELECT value FROM json_each(${json(kinds)}))`,
          ]),
      ...(at === undefined || last === undefined
        ? []
        : [
            sql`(m.at < ${Number(at)} OR (m.at = ${Number(at)} AND m.request_id < ${ADDED + last}))`,
          ]),
    ])}
    ORDER BY m.at DESC, m.request_id DESC LIMIT ${PAGE + 1}`;
  const shown = rows.slice(0, PAGE).map((row) => ({
    batch: row.batch,
    at: row.at,
    added: addedIn(row.asked),
    undone: row.undone === null ? null : undoneIn(row.undone),
    undoneAt: row.undoneAt ?? 0,
  }));
  const names = yield* asker.people([
    ...new Set(shown.flatMap((run) => [run.added.by, ...(run.undone ? [run.undone.by] : [])])),
  ]);
  const nameOf = (id: string) => names.get(id) ?? "Someone";
  const end = shown.at(-1);
  return {
    runs: shown.map(({ batch, at: when, added, undone, undoneAt }) => {
      const def = company.c.kinds[added.kind];
      return {
        batch,
        space: added.space,
        kind: added.kind,
        kindLabel: def ? kindWords(added.kind, def.d as { words?: unknown }).many : added.kindLabel,
        file: added.file,
        by: added.by,
        byName: nameOf(added.by),
        at: when,
        ...besideIn(added.added, added.beside),
        undone: undone && {
          at: undoneAt,
          by: undone.by,
          byName: nameOf(undone.by),
          ...undoneTo(asker, undone),
        },
      };
    }),
    ...(rows.length > PAGE && end ? { next: `${end.at}:${end.batch}` } : {}),
  };
});

/** An owner's Undo may have left what the one who imported it can't open, so they get no number of it. */
const undoneTo = (asker: SpaceAsker, { by, removed, left, unseen }: Undone) => {
  const mine = by === asker.person.personId;
  if (asker.who.owner || (unseen === undefined && (mine || left === 0))) return { removed, left };
  return { removed: 0, left: mine ? left - (unseen ?? 0) : 0, stayed: SOME_STAY };
};

/** The last imports this person made that something is left of, newest first. */
export const lastBatches = Effect.fn("SpaceTransfer.last")(function* (
  asker: SpaceAsker,
  count: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    batch: string;
  }>`SELECT substr(m.request_id, ${ADDED.length + 1}) AS batch
    FROM avalon_engine_requests m LEFT JOIN avalon_engine_requests u ON u.org_id = m.org_id
      AND u.request_id = ${UNDONE} || substr(m.request_id, ${ADDED.length + 1})
    WHERE m.org_id = ${asker.orgId}
      AND m.request_id >= ${ADDED} AND m.request_id < ${`${ADDED.slice(0, -1)};`}
      AND json_extract(m.asked, '$.by') = ${asker.person.personId}
      AND (u.asked IS NULL OR json_extract(u.asked, '$.left') > 0)
    ORDER BY m.at DESC, m.seq DESC LIMIT ${count}`;
  return rows.map((row) => row.batch);
});

/** The import, if this person may take it back now. */
const undoable = Effect.fn("SpaceTransfer.undoable")(function* (asker: SpaceAsker, id: string) {
  const batch = yield* readBatch(asker, id);
  if (batch === undefined) return yield* notFound;
  const company = yield* asker.store.company(asker.org);
  if (!asker.who.owner) {
    if (!knows(company.c, asker.who, batch.kind)) return yield* notFound;
    if (batch.by !== asker.person.personId)
      return yield* notAllowed("Only an owner or the person who imported this can undo it.");
  }
  const kind = company.c.kinds[batch.kind];
  if (kind === undefined)
    return yield* invalid(
      archivedKind(yield* asker.store.kept(asker.org), batch.kind) ??
        "This Space changed and no longer has what was imported.",
    );
  const paused = isPausedFor(company, asker.who, batch.kind);
  if (paused !== undefined)
    return yield* invalid(`${paused} is paused, so this can't be undone right now.`);
  const records: ReadonlyArray<AddedRecord> = asker.who.owner
    ? batch.records
    : toldOf(batch.records);
  return {
    batch: { ...batch, records: records.map((one) => ({ ...one, of: batch.kind })) },
    kind,
    /** It also wrote what whoever asked was never told of, which nothing here takes back. */
    untold: records.length < batch.records.length,
  };
});

const keptOf = Effect.fnUntraced(function* (
  asker: SpaceAsker,
  stayed: ReadonlyArray<Stayed>,
  untitled: string,
) {
  const titles = yield* asker.store.titles(
    asker.org,
    asker.who,
    stayed.map((one) => one.id),
  );
  return stayed.map(({ id, why }) => ({
    id,
    title: titles.get(id) || untitled,
    reason: SAY[why],
  }));
});

/** Records added beside an import, as they were on the day they were added. */
const asAdded = (ids: ReadonlyArray<string>): ReadonlyArray<AddedRecord> =>
  ids.map((id) => ({ id, rev: 1 }));

/** Takes back what was added beside these imports, before the imports themselves. */
export const undoBeside = Effect.fn("SpaceTransfer.undoBeside")(function* (
  asker: SpaceAsker,
  batches: ReadonlyArray<string>,
  also: ReadonlyArray<string>,
) {
  const all = yield* Effect.forEach(batches, (batch) => undoable(asker, batch));
  const known = new Set(all.flatMap(({ batch }) => batch.records.map((one) => one.id)));
  const { records } = yield* withOwnChanges(asker, asAdded(also.filter((id) => !known.has(id))));
  return yield* asker.store.takeBack(asker.org, asker.who, { via: "import-undo:also", records });
});

/**
 * These records with what this person alone changed on them since, which goes too when they take
 * them back. One someone else touched, or that moved a step, is left as it was added: it stays.
 */
const withOwnChanges = Effect.fn("SpaceTransfer.withOwnChanges")(function* (
  asker: SpaceAsker,
  records: ReadonlyArray<AddedRecord>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; rev: number }>`SELECT i.id, MAX(c.rev) AS rev
    FROM json_each(${json(records)}) a
    JOIN avalon_engine_ids i ON i.org_id = ${asker.orgId} AND i.id = json_extract(a.value, '$.id')
    JOIN avalon_engine_changes c ON c.org_id = i.org_id AND c.rid = i.rid
      AND c.rev > json_extract(a.value, '$.rev')
    GROUP BY i.id
    HAVING SUM(c.by_id IS NOT ${asker.person.personId}
      OR json_type(c.became, '$.stage') IS NOT NULL) = 0`;
  const own = new Map(rows.map((row) => [row.id, row.rev]));
  return { own, records: records.map((one) => ({ ...one, rev: own.get(one.id) ?? one.rev })) };
});

/** What taking these imports back, with records added beside them, would remove and leave now. Changes nothing. */
export const previewUndo = Effect.fn("SpaceTransfer.previewUndo")(function* (
  asker: SpaceAsker,
  ids: ReadonlyArray<string>,
  also: ReadonlyArray<string> = [],
) {
  const all = yield* Effect.forEach(ids, (id) => undoable(asker, id));
  const added = all.flatMap(({ batch }) => batch.records);
  const known = new Set(added.map((one) => one.id));
  const { own, records } = yield* withOwnChanges(asker, [
    ...asAdded(also.filter((id) => !known.has(id))),
    ...added,
  ]);
  const took = yield* asker.store.takeBack(asker.org, asker.who, {
    via: "dry",
    records,
    dry: true,
  });
  if ("no" in took) return yield* invalid(took.no);
  return {
    gone: took.gone,
    /** How many of them this person changed since. */
    changed: took.gone.filter((id) => own.has(id)).length,
    hidden: took.hidden,
    /** Whether any of it stays where this person can't open it. */
    unseen: took.hidden > 0 || all.some(({ untold }) => untold),
    kept: yield* keptOf(asker, took.stayed, "One"),
    links: [...new Set(took.stayed.flatMap((one) => one.from ?? []))],
    kinds: [...new Set(all.map(({ batch }) => batch.kind))],
    files: [...new Set(all.flatMap(({ batch }) => batch.file ?? []))],
  };
});

/**
 * Takes an import back through the engine: each record that can still go goes, the others stay with
 * their reason. Asked again, it takes what can go by then, so nothing it left is left for good.
 */
export const undoTransferBatch = Effect.fn("SpaceTransfer.undo")(function* (
  asker: SpaceAsker,
  input: AvalonEngineTransferUndoInput,
  /** They were told that what they changed since goes too. */
  told = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const { batch, kind, untold } = yield* undoable(asker, input.batch);
  const answer = yield* sql.withTransaction(
    Effect.gen(function* () {
      const took = yield* asker.store.takeBack(asker.org, asker.who, {
        via: `import-undo:${input.batch}`,
        records: told ? (yield* withOwnChanges(asker, batch.records)).records : batch.records,
      });
      if ("no" in took) return yield* invalid(took.no);
      const left = took.stayed.length + took.hidden;
      // Whoever brought it in reads this too, so it counts only what they were told came in.
      const theirs = new Set(toldOf(batch.records).map((one) => one.id));
      const stays = took.stayed.filter((one) => theirs.has(one.id)).length + took.hidden;
      const undone: Undone = {
        by: asker.person.personId,
        removed: theirs.size - stays,
        left: stays,
        ...(untold || took.hidden > 0 ? { unseen: took.hidden } : {}),
      };
      const at = yield* Clock.currentTimeMillis;
      // One that took nothing more leaves what an earlier undo wrote down as it was.
      if (took.gone.length > 0 || left > 0)
        yield* sql`INSERT INTO avalon_engine_requests (org_id, request_id, asked, seq, wrote, at)
          VALUES (${asker.orgId}, ${UNDONE + input.batch}, ${json(undone)}, ${batch.seq}, '[]', ${at})
          ON CONFLICT (org_id, request_id) DO UPDATE SET asked = excluded.asked, at = excluded.at
            WHERE ${took.gone.length > 0 ? 1 : 0}`;
      return { ...took, unseen: undone.unseen !== undefined };
    }),
  );
  const { one, many } = kindWords(batch.kind, kind.d as { words?: unknown });
  return {
    batch: input.batch,
    space: batch.space,
    kind: batch.kind,
    kindLabel: many,
    removed: answer.unseen ? 0 : answer.gone.length,
    left: answer.stayed.length,
    ...(answer.unseen ? { stayed: SOME_STAY } : {}),
    kept: yield* keptOf(asker, answer.stayed, one),
  };
});
