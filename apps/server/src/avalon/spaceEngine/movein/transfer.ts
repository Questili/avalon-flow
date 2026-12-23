// oxlint-disable effecttsgo/node-builtin-import -- names a list of leftovers by its content.
import * as NodeCrypto from "node:crypto";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import type { AvalonOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { parse } from "yaml";

import * as AvalonEventQueue from "../../lead/AvalonEventQueue.ts";
import * as AvalonRecords from "../../work/AvalonRecords.ts";
import { bringOver, momentIn, type Brought, type LeftOut } from "../compare/bringOver.ts";
import { compile, type C, type Def } from "../lang.ts";
import { starterSources } from "../starters/starters.ts";
import {
  columnOf,
  fitTables,
  tableOf,
  toColumn,
  type Catalog,
  type Column,
} from "../store/catalog.ts";
import type { Raw, Source } from "../types.ts";
import { ensureKeysTable, normalizeKey } from "../search/keys.ts";
import {
  backupDiffers,
  copyDatabase,
  defaultBackupPath,
  rehearsalPath,
  removeDatabase,
  withBackup,
} from "./backup.ts";
import { planHistory, writeHistory } from "./history.ts";
import {
  ensureKeptTables,
  keepRows,
  keptDiffers,
  rememberMoved,
  repoint,
  type Repointed,
} from "./keep.ts";
import { oldTables, unnamed } from "./ledger.ts";
import { carryMarks, outsideMarks } from "./marks.ts";
import { carryNotes, leftBeside } from "./notes.ts";
import { startQuietly } from "./quiet.ts";
import { ensureMoveinTable, readMoveinRecord, type MoveinRecord } from "./schema.ts";
import { type RoleGiven, verifyTransfer, type VerificationReport } from "./verify.ts";

/** Insertion order so parent rows exist before child foreign keys; nullable cross-cycles patch in pass 2. */
const KIND_ORDER = [
  "clients",
  "contacts",
  "projects",
  "milestones",
  "deals",
  "concerns",
  "tasks",
  "steps",
  "touches",
  "quotes",
  "quote_lines",
  "invoices",
  "lines",
  "credit_notes",
  "advances",
  "payments",
  "receipts",
  "expenses",
  "money_out",
  "subscriptions",
  "accounts",
  "statements",
  "bank_lines",
  "explanations",
] as const;

const orderOf = (kind: string) => {
  const index = (KIND_ORDER as ReadonlyArray<string>).indexOf(kind);
  return index === -1 ? KIND_ORDER.length : index;
};

/** Maps each starter role name to the Space that defines it. */
const starterRoleSpaces = (
  sources: ReadonlyArray<Source>,
): ReadonlyMap<string, ReadonlyArray<string>> => {
  const out = new Map<string, Array<string>>();
  for (const source of sources) {
    const def = parse(source.body) as Def;
    for (const role of Object.keys(def.roles ?? {})) {
      const list = out.get(role) ?? [];
      list.push(source.space);
      out.set(role, list);
    }
  }
  return out;
};

const memberRolesFor = (one: {
  readonly clients: number;
  readonly money: number;
  readonly books: number;
}): ReadonlyArray<string> => [
  "team",
  "task_worker",
  "payer",
  ...(one.clients === 1
    ? ["sales", "client_keeper", "touch_logger", "contact_editor", "deal_keeper"]
    : []),
  ...(one.clients === 1 && one.money === 1 ? ["deal_values"] : []),
  ...(one.money === 1 ? ["money_reader"] : []),
  ...(one.money === 1 && one.books === 1 ? ["books"] : []),
];

const fileWords = Effect.fn("SpaceMovein.fileWords")(function* (
  orgId: string,
  rid: number,
  kind: number,
  field: number,
  value: Raw,
) {
  const sql = yield* SqlClient.SqlClient;
  const text = Array.isArray(value) ? value.join("\n") : typeof value === "string" ? value : "";
  if (text === "") return;
  const [made] = yield* sql<{ id: number }>`INSERT INTO avalon_engine_words_of
      (org_id, rid, kind, field)
    VALUES (${orgId}, ${rid}, ${kind}, ${field}) RETURNING word_id AS id`;
  yield* sql`INSERT INTO avalon_engine_words (rowid, t) VALUES (${made!.id}, ${text.normalize("NFC")})`;
});

export type Transferred = {
  readonly status: "transferred";
  readonly orgId: string;
  readonly dryRun: boolean;
  readonly backupPath?: string | undefined;
  readonly movedAt: number;
  readonly definition: number;
  readonly spaces: ReadonlyArray<string>;
  /** Spaces made from the company's own lists: only owners can open them at first. */
  readonly ownSpaces: ReadonlyArray<string>;
  readonly counts: Readonly<Record<string, number>>;
  readonly totalRecords: number;
  readonly historyEntries: number;
  /** Old changes whose words don't come back to one exact value; the kept rows hold the words. */
  readonly wordsOnly: number;
  readonly notesWritten: number;
  readonly lateAlready: number;
  readonly rolesAssigned: number;
  readonly repointed: Pick<Repointed, "columns" | "inside">;
  readonly leftOut: ReadonlyArray<LeftOut>;
  /** Names exactly this list of what stays behind; the real move needs it when there is one. */
  readonly code: string;
  readonly verification: VerificationReport;
};
export type TransferResult =
  | {
      readonly status: "already_done";
      readonly existing: MoveinRecord;
      /** Old tables written to since the move: these are not in Spaces. */
      readonly changedSince: ReadonlyArray<string>;
    }
  | Transferred;

/** Undoes the one transaction when any check finds a difference. */
class MoveinMismatch extends Schema.TaggedError<MoveinMismatch>()("MoveinMismatch", {
  result: Schema.Unknown,
}) {}

export class MoveinError extends Schema.TaggedError<MoveinError>()("MoveinError", {
  message: Schema.String,
}) {}

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const compiled = (sources: ReadonlyArray<Source>) =>
  compile(sources.map((source) => parse(source.body) as Def));

const insertRecords = Effect.fn("SpaceMovein.insertRecords")(function* (input: {
  readonly orgId: string;
  readonly c: C;
  readonly catalog: Catalog;
  readonly records: ReadonlyArray<Brought>;
  readonly home: string;
  readonly zone: string;
  readonly revs: ReadonlyMap<string, number>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const moment = momentIn(input.zone);
  const sorted = [...input.records].toSorted((a, b) => orderOf(a.kind) - orderOf(b.kind));
  const rids = new Map<string, number>();

  // Pass 1: allocate rids in avalon_engine_ids first so forward references can be checked cleanly.
  for (const rec of sorted) {
    const table = input.catalog.get(rec.kind);
    if (table === undefined)
      return yield* new MoveinError({ message: `Starter Spaces have no kind "${rec.kind}".` });
    const [made] = yield* sql<{ rid: number }>`INSERT INTO avalon_engine_ids
        (org_id, kind, id, made_at, made_by)
      VALUES (${input.orgId}, ${table.kind}, ${rec.id}, ${rec.from.addedAt},
        ${rec.from.addedBy ?? ""}) RETURNING rid`;
    rids.set(rec.id, made!.rid);
  }

  // Pass 2: insert every row into its avalon_k_<N> table; defer links whose target table row isn't inserted yet.
  const inserted = new Set<string>();
  const deferredLinks: Array<{
    readonly tableKind: number;
    readonly rid: number;
    readonly column: Column;
    readonly targetId: string;
  }> = [];

  for (const rec of sorted) {
    const table = input.catalog.get(rec.kind)!;
    const rid = rids.get(rec.id)!;
    const kindDef = input.c.kinds[rec.kind]!;
    const addedAt = moment(rec.from.addedAt);
    const changedAt = moment(rec.from.changedAt);
    const stageSince = moment(rec.since ?? rec.from.addedAt);
    const goneAt = rec.reversed ? changedAt : null;

    const cells: Array<readonly [string, unknown]> = [
      ["rid", rid],
      ["rev", input.revs.get(rec.id)!],
      ["stage", rec.stage],
      ["cur", rec.currency ?? input.home],
      ["added_by", rec.from.addedBy ?? ""],
      ["added_at", addedAt],
      ["changed_at", changedAt],
      ["stage_since", stageSince],
      ["gone_at", goneAt],
    ];
    for (const column of table.live.values()) {
      const value = rec.cells[column.name] ?? null;
      if (column.holds === "link" && typeof value === "string" && !inserted.has(value)) {
        cells.push([columnOf(column.field), null]);
        deferredLinks.push({ tableKind: table.kind, rid, column, targetId: value });
      } else {
        cells.push([columnOf(column.field), toColumn(column, value, rids)]);
      }
    }
    yield* sql.unsafe(
      `INSERT INTO ${tableOf(table.kind)} (${cells.map(([name]) => name).join(", ")})
       VALUES (${cells.map(() => "?").join(", ")})`,
      cells.map(([, value]) => value),
    );
    inserted.add(rec.id);

    for (const column of table.live.values()) {
      const value = rec.cells[column.name] ?? null;
      if (column.holds === "links" && Array.isArray(value) && value.length > 0) {
        const to = [...new Set(value)].flatMap((id) => rids.get(id) ?? []);
        if (to.length > 0)
          yield* sql`INSERT INTO avalon_engine_links (org_id, from_rid, field, to_rid, place)
            SELECT ${input.orgId}, ${rid}, ${column.field}, value, key
            FROM json_each(${encodeJson(to)})`;
      }
      const fieldType = kindDef.fields[column.name]?.ty.t;
      if (fieldType === "text" || fieldType === "texts")
        yield* fileWords(input.orgId, rid, table.kind, column.field, value);
    }
  }

  // Pass 3: wire deferred cyclic links (e.g., clients.campaign -> projects, projects.deal -> deals).
  for (const link of deferredLinks) {
    const targetRid = rids.get(link.targetId);
    if (targetRid === undefined)
      return yield* new MoveinError({
        message: `Link target "${link.targetId}" was not found during transfer.`,
      });
    yield* sql.unsafe(
      `UPDATE ${tableOf(link.tableKind)} SET ${columnOf(link.column.field)} = ? WHERE rid = ?`,
      [targetRid, link.rid],
    );
  }

  return rids;
});

/** The roles that let each member see and do in Spaces what they could before. Owners need none. */
const giveRoles = Effect.fn("SpaceMovein.giveRoles")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly by: string;
  readonly now: number;
  readonly definition: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, by, now } = input;
  const spacesOf = starterRoleSpaces(starterSources());
  const members = yield* sql<{
    id: string;
    clients: number;
    money: number;
    books: number;
  }>`SELECT p.person_id AS id, p.sees_clients AS clients, p.sees_money AS money,
      EXISTS (SELECT 1 FROM avalon_handovers h WHERE h.org_id = p.org_id
        AND h.person_id = p.person_id AND h.thing = 'books') AS books
    FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND p.access = 'member'
    ORDER BY p.person_id`;
  const given: Array<RoleGiven> = [];
  for (const member of members) {
    const mine = memberRolesFor(member).flatMap((role) =>
      (spacesOf.get(role) ?? []).map((space) => ({ person: member.id, space, role })),
    );
    for (const { person, space, role } of mine)
      yield* sql`INSERT INTO avalon_engine_roles (org_id, space, person, role, by_id, at)
        VALUES (${orgId}, ${space}, ${person}, ${role}, ${by}, ${now})`;
    for (const [space, held] of Map.groupBy(mine, (one) => one.space))
      yield* sql`INSERT INTO avalon_engine_changes (org_id, at, by_id, via, op, definition, became)
        VALUES (${orgId}, ${now}, ${by}, 'movein', 'roles', ${input.definition},
          ${encodeJson({ did: "roles", space, person: member.id, gave: held.map((one) => one.role), took: [] })})`;
    given.push(...mine);
  }
  return given;
});

const count = (rows: ReadonlyArray<{ readonly kind: string }>) => {
  const out: Record<string, number> = {};
  for (const { kind } of rows) out[kind] = (out[kind] ?? 0) + 1;
  return out;
};
const codeOf = (left: ReadonlyArray<LeftOut>) =>
  left.length === 0
    ? ""
    : NodeCrypto.createHash("sha256").update(encodeJson(left)).digest("hex").slice(0, 8);

/** The company has moved already; says whether anything was written to the old tables since. */
const alreadyDone = Effect.fn("SpaceMovein.alreadyDone")(function* (
  orgId: AvalonOrgId,
  existing: MoveinRecord,
) {
  const { wrong } = yield* keptDiffers(orgId, yield* oldTables());
  return { status: "already_done", existing, changedSince: wrong } satisfies TransferResult;
});

type Move = {
  readonly orgId: AvalonOrgId;
  readonly by: string;
  readonly dryRun: boolean;
  readonly backupPath?: string | undefined;
  /** The code of the leftovers the owner agreed to leave. */
  readonly agreed?: string | undefined;
  /** For tests: runs after everything is written and checked, before it is committed. */
  readonly beforeCommit?: Effect.Effect<void, MoveinError> | undefined;
};

/** The whole move and its whole check in one transaction: all of it is there, or none of it. */
const moveInOne = Effect.fn("SpaceMovein.moveInOne")(function* (input: Move) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId } = input;
  const existing = yield* readMoveinRecord(orgId);
  if (existing !== undefined) return yield* alreadyDone(orgId, existing);
  const now = yield* Clock.currentTimeMillis;

  if (input.backupPath !== undefined) {
    const { wrong } = yield* backupDiffers();
    if (wrong.length > 0)
      return yield* new MoveinError({
        message: `The backup isn't the database as it is now, so nothing was moved:\n${wrong.join("\n")}`,
      });
  }
  const tables = yield* oldTables();
  const strange = unnamed(tables);
  if (strange.length > 0)
    return yield* new MoveinError({
      message: `This database holds something the move doesn't know, so nothing was moved:\n${strange.join("\n")}`,
    });
  const started = yield* sql<{ what: string }>`SELECT 'Space ' || space AS what
      FROM avalon_engine_spaces WHERE org_id = ${orgId}
    UNION ALL SELECT 'record ' || id FROM avalon_engine_ids WHERE org_id = ${orgId} LIMIT 5`;
  if (started.length > 0)
    return yield* new MoveinError({
      message: `This company has Spaces already (${started.map((one) => one.what).join(", ")}). The move is for a company with none, so nothing was moved.`,
    });
  const foreignKeysBefore = (yield* sql`PRAGMA foreign_key_check`).length;

  yield* ensureMoveinTable();
  yield* ensureKeptTables();
  yield* ensureKeysTable();

  const brought = yield* bringOver(orgId, { whole: true });
  const sources = [...starterSources(), ...brought.ownSpaces];
  const { c, problems } = compiled(sources);
  if (problems.length > 0)
    return yield* new MoveinError({
      message: `The Spaces don't fit together, so nothing was moved: ${problems[0]!.place}: ${problems[0]!.message}`,
    });

  const [company] = yield* sql<{ definition: number }>`INSERT INTO avalon_engine_companies
      (org_id, definition) VALUES (${orgId}, 1)
    ON CONFLICT (org_id) DO UPDATE SET definition = definition + 1 RETURNING definition`;
  const { definition } = company!;
  yield* keepRows(orgId, tables);
  const catalog = yield* fitTables(orgId, c, {
    by: input.by,
    moment: momentIn(brought.zone)(now),
    definition,
  });
  for (const code of new Set([
    brought.home,
    ...brought.records.flatMap((rec) => rec.currency ?? []),
  ]))
    yield* sql`INSERT INTO avalon_engine_currencies (org_id, code) VALUES (${orgId}, ${code})
      ON CONFLICT DO NOTHING`;

  const marks = yield* outsideMarks(orgId);
  const history = yield* planHistory({ orgId, c, catalog, brought, marks });
  const rids = yield* insertRecords({
    orgId,
    c,
    catalog,
    records: brought.records,
    home: brought.home,
    zone: brought.zone,
    revs: history.revs,
  });
  yield* writeHistory({ orgId, definition, catalog, rids, history });
  const marked = yield* carryMarks(orgId, brought, marks);

  // A statement stays the app's own row under its own id; its record is made from it.
  const statements = new Set(
    brought.records.flatMap((rec) => (rec.kind === "statements" ? [rec.id] : [])),
  );
  yield* rememberMoved(
    orgId,
    new Map(
      [...brought.idOf].flatMap(([old, id]) =>
        statements.has(id) ? [] : [[old, rids.get(id)!] as const],
      ),
    ),
  );
  for (const rec of brought.records)
    if (rec.from.key !== null && brought.idOf.get(rec.from.recordId) === rec.id)
      yield* sql`INSERT INTO avalon_engine_keys (org_id, key, rid)
        VALUES (${orgId}, ${normalizeKey(rec.from.key)}, ${rids.get(rec.id)!})`;
  const repointed = yield* repoint(orgId, tables);
  yield* carryNotes({ orgId, by: input.by, now, brought });

  const counts = count(brought.records);
  const numbers = new Map(Object.entries(brought.serialCounters ?? {}));
  for (const rec of brought.records)
    numbers.set(
      rec.kind,
      Math.max(numbers.get(rec.kind) ?? 0, Number(rec.id.slice(rec.kind.length + 1))),
    );
  for (const [name, n] of numbers)
    yield* sql`INSERT INTO avalon_engine_counters (org_id, name, n) VALUES (${orgId}, ${name}, ${n})
      ON CONFLICT (org_id, name) DO UPDATE SET n = MAX(n, excluded.n)`;

  for (const source of sources) {
    yield* sql`INSERT INTO avalon_engine_versions
        (org_id, space, version, body, check_id, by_id, why, at)
      VALUES (${orgId}, ${source.space}, ${source.version}, ${source.body}, 'movein', ${input.by},
        'Moved from the old lists', ${now})`;
    yield* sql`INSERT INTO avalon_engine_spaces (org_id, space, live, paused)
      VALUES (${orgId}, ${source.space}, ${source.version}, 0)`;
    yield* sql`INSERT INTO avalon_engine_changes (org_id, at, by_id, via, op, definition, became)
      VALUES (${orgId}, ${now}, ${input.by}, 'movein', 'publish', ${definition},
        ${encodeJson({ did: "published", space: source.space, version: source.version, said: ["Moved from the old lists."] })})`;
  }
  const roles = yield* giveRoles({ orgId, by: input.by, now, definition });
  const lateAlready = yield* startQuietly({
    orgId,
    now,
    zone: brought.zone,
    moment: momentIn(brought.zone)(now),
  });

  const leftOut = [...brought.leftOut, ...(yield* leftBeside(orgId))];
  const code = codeOf(leftOut);
  const verification = yield* verifyTransfer({
    orgId,
    ownerId: input.by,
    now,
    c,
    catalog,
    brought,
    tables,
    repointed,
    history,
    marked,
    roles,
    foreignKeysBefore,
  });
  const result: Transferred = {
    status: "transferred",
    orgId,
    dryRun: input.dryRun,
    backupPath: input.backupPath,
    movedAt: now,
    definition,
    spaces: sources.map((one) => one.space),
    ownSpaces: brought.ownSpaces.map((one) => one.space),
    counts,
    totalRecords: brought.records.length,
    historyEntries: history.entries.length,
    wordsOnly: history.wordsOnly,
    notesWritten: brought.told.size,
    lateAlready,
    rolesAssigned: roles.length,
    repointed: { columns: repointed.columns, inside: repointed.inside },
    leftOut,
    code,
    verification,
  };
  if (!verification.ok) return yield* new MoveinMismatch({ result });
  if (!input.dryRun && code !== "" && input.agreed !== code)
    return yield* new MoveinError({
      message: `${leftOut.length} kinds of things would stay behind, and nobody said yes to exactly these. Rehearse, read the list, then add --agreed with the code it prints. Nothing was moved.`,
    });
  yield* sql`INSERT INTO avalon_engine_movein (org_id, moved_at, moved_by, definition, counts_json)
    VALUES (${orgId}, ${now}, ${input.by}, ${definition}, ${encodeJson(counts)})`;
  if (input.beforeCommit !== undefined) yield* input.beforeCommit;
  return result;
});

const runMove = Effect.fn("SpaceMovein.run")(function* (input: Move) {
  const sql = yield* SqlClient.SqlClient;
  // Has no effect once a transaction has begun.
  yield* sql`PRAGMA foreign_keys = ON`;
  return yield* sql.withTransaction(moveInOne(input)).pipe(
    Effect.catchTags({
      MoveinMismatch: (failed) => Effect.succeed(failed.result as Transferred),
    }),
  );
});

/** Does the whole move on a copy beside the database, says how it went, and removes the copy. */
export const rehearseTransfer = Effect.fn("SpaceMovein.rehearse")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly by: string;
  readonly dbPath: string;
}) {
  const existing = yield* readMoveinRecord(input.orgId);
  if (existing !== undefined) return yield* alreadyDone(input.orgId, existing);
  const copy = rehearsalPath(input.dbPath);
  // One that was stopped left its copy, with the whole company in it.
  yield* Effect.sync(() => removeDatabase(copy));
  return yield* Effect.gen(function* () {
    yield* copyDatabase(input.dbPath, copy);
    return yield* runMove({ orgId: input.orgId, by: input.by, dryRun: true }).pipe(
      Effect.provide(
        Layer.fresh(
          AvalonRecords.layer.pipe(
            Layer.provideMerge(AvalonEventQueue.layer),
            Layer.provideMerge(NodeSqliteClient.layer({ filename: copy })),
          ),
        ),
      ),
    );
  }).pipe(Effect.ensuring(Effect.sync(() => removeDatabase(copy))));
});

/**
 * The move itself: a backup that is whole on disk, then one transaction that first holds the
 * database against that backup. Stopped anywhere, the database is as it was.
 */
export const applyTransfer = Effect.fn("SpaceMovein.apply")(function* (
  input: Omit<Move, "dryRun" | "backupPath"> & {
    readonly dbPath: string;
    readonly backupPath?: string | undefined;
  },
) {
  const { dbPath, ...move } = input;
  const existing = yield* readMoveinRecord(input.orgId);
  if (existing !== undefined) return yield* alreadyDone(input.orgId, existing);
  // A rehearsal stopped partway left the whole company beside the database.
  yield* Effect.sync(() => removeDatabase(rehearsalPath(dbPath)));
  const now = yield* Clock.currentTimeMillis;
  const backupPath = yield* copyDatabase(
    dbPath,
    input.backupPath ?? defaultBackupPath(dbPath, now),
  );
  return yield* withBackup(backupPath, runMove({ ...move, dryRun: false, backupPath }));
});
