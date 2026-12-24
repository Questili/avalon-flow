// oxlint-disable effecttsgo/node-builtin-import -- names a list of leftovers by its content.
import * as NodeCrypto from "node:crypto";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import type { AvalonOrgId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { runMigrations } from "../../../persistence/Migrations.ts";
import type { PersistenceSqlError } from "../../../persistence/Errors.ts";
import type { ClearAllChatsError } from "../../chat/clearAllChats.ts";
import * as AvalonEventQueue from "../../lead/AvalonEventQueue.ts";
import { runAvalonMigrations } from "../../persistence/AvalonMigrations.ts";
import * as AvalonRecords from "./old/AvalonRecords.ts";
import { bringOver, momentIn, type Brought, type BroughtOver } from "../compare/bringOver.ts";
import { leftovers, type LeftOut, type Topic } from "../compare/left.ts";
import { todaysFigures } from "../compare/figures.ts";
import { EVERYONE } from "../store/held.ts";
import { membersOf, openedBy, type RoleGiven } from "../compare/members.ts";
import { readyNote } from "../build/goesBy.ts";
import { starterSources } from "../starters/starters.ts";
import { compile, type C, type Def } from "../lang.ts";
import { alikeText } from "../reader.ts";
import {
  alikeColumn,
  alikeFields,
  columnOf,
  fitTables,
  tableOf,
  toColumn,
  type Catalog,
} from "../store/catalog.ts";
import type { Source } from "../types.ts";
import { yaml } from "../yaml.ts";
import { ensureKeysTable, normalizeKey } from "../search/keys.ts";
import {
  backupDiffers,
  backupsBeside,
  copyDatabase,
  defaultBackupPath,
  isFull,
  MAKE_ROOM,
  rehearsalPath,
  removeDatabase,
  removeUnusedBackup,
  withBackup,
} from "./backup.ts";
import { insertMany } from "./bulk.ts";
import { todaysFiles } from "./files.ts";
import { type OldHistory, planHistory, writeHistory } from "./history.ts";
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
import { carryDocLinks, carryNotes, leftBeside } from "./notes.ts";
import { startQuietly } from "./quiet.ts";
import {
  closeOldLists,
  ensureMoveinTable,
  hasMoveinTable,
  readMoveinRecord,
  type MoveinRecord,
} from "./schema.ts";
import { comparePowers, todaysPowers } from "./powers.ts";
import { readBack } from "./readBack.ts";
import { readOld } from "./readOld.ts";
import { readNames } from "./readRest.ts";
import { compareSight } from "./sight.ts";
import { verifyTransfer, type VerificationReport } from "./verify.ts";

export type Transferred = {
  readonly status: "transferred";
  readonly orgId: string;
  readonly dryRun: boolean;
  readonly backupPath?: string | undefined;
  /** Copies left by runs that were cut off, which nobody else would think of. */
  readonly earlierBackups: ReadonlyArray<string>;
  readonly movedAt: number;
  readonly definition: number;
  readonly spaces: ReadonlyArray<string>;
  /** Spaces made from the company's own lists: only owners can open them at first. */
  readonly ownSpaces: ReadonlyArray<string>;
  /** What people call each list, by its kind. */
  readonly called: Readonly<Record<string, string>>;
  readonly counts: Readonly<Record<string, number>>;
  readonly totalRecords: number;
  readonly historyEntries: number;
  readonly lateAlready: number;
  readonly rolesAssigned: number;
  readonly repointed: Pick<Repointed, "columns" | "inside">;
  readonly leftOut: ReadonlyArray<LeftOut>;
  /** How long a rehearsal took, copy included: the real move does the same with the server stopped. */
  readonly tookMs?: number | undefined;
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

/** For a refusal that is about the move and not about the company. */
export const NEEDS_A_FIX =
  "Nothing you change in the app puts this right: the move itself needs a fix. Go on with the version you use today, and send these lines to whoever looks after Avalon Flow for you.";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const compiled = (sources: ReadonlyArray<Source>) =>
  compile(sources.map((source) => yaml(source.body) as unknown as Def));

/** Every record, its links in order and its words for search. */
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
  const { orgId, catalog } = input;
  const moment = momentIn(input.zone);
  const byKind = Map.groupBy(input.records, (rec) => rec.kind);
  for (const kind of byKind.keys())
    if (!catalog.has(kind))
      return yield* new MoveinError({ message: `No Space has the kind "${kind}".` });
  // Records link both ways, so links are held to their records once, when all of it is there.
  yield* sql`PRAGMA defer_foreign_keys = ON`;
  yield* insertMany(
    "avalon_engine_ids",
    ["org_id", "kind", "id", "made_at", "made_by"],
    input.records.map((rec) => [
      orgId,
      catalog.get(rec.kind)!.kind,
      rec.id,
      rec.from.addedAt,
      rec.from.addedBy ?? "",
    ]),
  );
  const rids = new Map(
    (yield* sql<{ id: string; rid: number }>`SELECT id, rid FROM avalon_engine_ids
      WHERE org_id = ${orgId}`).map((one) => [one.id, one.rid]),
  );
  const links: Array<ReadonlyArray<string | number>> = [];
  const words: Array<{ readonly at: ReadonlyArray<string | number>; readonly text: string }> = [];
  for (const [kind, records] of byKind) {
    const table = catalog.get(kind)!;
    const fields = input.c.kinds[kind]!.fields;
    const columns = [...table.live.values()];
    const compared = alikeFields(input.c.kinds[kind]!);
    const alike = columns.filter((column) => compared.has(column.name));
    const rows = records.map((rec) => {
      const rid = rids.get(rec.id)!;
      const changedAt = moment(rec.from.changedAt);
      for (const column of columns) {
        const value = rec.cells[column.name] ?? null;
        if (column.holds === "links" && Array.isArray(value))
          for (const [place, id] of [...new Set(value)].entries())
            links.push([orgId, rid, column.field, rids.get(id)!, place]);
        const type = fields[column.name]!.ty.t;
        if (type !== "text" && type !== "texts") continue;
        const text = Array.isArray(value) ? value.join("\n") : (value as string | null);
        if (text !== null && text !== "")
          words.push({ at: [orgId, rid, table.kind, column.field], text });
      }
      return [
        rid,
        input.revs.get(rec.id)!,
        rec.stage,
        rec.currency ?? input.home,
        rec.from.addedBy ?? "",
        moment(rec.from.addedAt),
        changedAt,
        moment(rec.since ?? rec.from.addedAt),
        rec.before,
        rec.anchorDay,
        rec.repeated ? 1 : null,
        rec.reversed ? changedAt : null,
        ...columns.map((column) => {
          const held = toColumn(column, rec.cells[column.name], rids);
          return typeof held === "bigint" ? Number(held) : held;
        }),
        ...alike.map(({ name }) => {
          const text = rec.cells[name];
          return typeof text === "string" ? alikeText(text) : null;
        }),
      ];
    });
    yield* insertMany(
      tableOf(table.kind),
      [
        "rid",
        "rev",
        "stage",
        "cur",
        "added_by",
        "added_at",
        "changed_at",
        "stage_since",
        "prev_stage",
        "anchor_day",
        "repeated",
        "gone_at",
        ...columns.map((column) => columnOf(column.field)),
        ...alike.map((column) => alikeColumn(column.field)),
      ],
      rows,
    );
  }
  yield* insertMany(
    "avalon_engine_links",
    ["org_id", "from_rid", "field", "to_rid", "place"],
    links,
  );
  const [last] = yield* sql<{ id: number }>`SELECT COALESCE(MAX(word_id), 0) AS id
    FROM avalon_engine_words_of`;
  yield* insertMany(
    "avalon_engine_words_of",
    ["word_id", "org_id", "rid", "kind", "field"],
    words.map((one, n) => [last!.id + 1 + n, ...one.at]),
  );
  yield* insertMany(
    "avalon_engine_words",
    ["rowid", "t"],
    words.map((one, n) => [last!.id + 1 + n, one.text.normalize("NFC")]),
  );
  return rids;
});

/** Writes the roles the sight check worked out: what lets each member read what they could before. */
const giveRoles = Effect.fn("SpaceMovein.giveRoles")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly by: string;
  readonly now: number;
  readonly definition: number;
  readonly roles: ReadonlyArray<RoleGiven>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, by, now } = input;
  for (const { person, space, role } of input.roles)
    yield* sql`INSERT INTO avalon_engine_roles (org_id, space, person, role, by_id, at)
      VALUES (${orgId}, ${space}, ${person ?? EVERYONE}, ${role}, ${by}, ${now})`;
  for (const held of Map.groupBy(
    input.roles,
    (one) => `${one.person ?? ""} ${one.space}`,
  ).values()) {
    const { person, space } = held[0]!;
    yield* sql`INSERT INTO avalon_engine_changes (org_id, at, by_id, via, op, definition, became)
      VALUES (${orgId}, ${now}, ${by}, 'movein', 'roles', ${input.definition},
        ${encodeJson({ did: "roles", space, person, gave: held.map((one) => one.role), took: [] })})`;
  }
});

const count = (rows: ReadonlyArray<{ readonly kind: string }>) => {
  const out: Record<string, number> = {};
  for (const { kind } of rows) out[kind] = (out[kind] ?? 0) + 1;
  return out;
};
/** Each of these invoices will owe another amount than today, so a yes is to these and no others. */
const OWES_ANOTHER: ReadonlySet<Topic> = new Set<Topic>([
  "paid_short",
  "paid_over",
  "credit_differs",
]);
/**
 * What the owner says yes to. The company goes on working between the rehearsal and the move, so one
 * more thing of a kind already agreed to changes nothing. Something new to do first, a new kind of
 * thing, another invoice that will owe a different amount, or anybody reading or changing more or
 * less than was said does.
 */
export const codeOf = (left: ReadonlyArray<LeftOut>) =>
  left.length === 0
    ? ""
    : NodeCrypto.createHash("sha256")
        .update(
          encodeJson(
            left
              .map((one) => [
                one.topic,
                one.group === "first" || one.group === "sight" || OWES_ANOTHER.has(one.topic)
                  ? one.ids.toSorted()
                  : [],
              ])
              .toSorted((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
          ),
        )
        .digest("hex")
        .slice(0, 8);

/**
 * The database as this version keeps it. The move does this itself, so the version in use today can
 * go on until the company is over, and still opens its database when the move stops.
 */
const upToDate = Effect.fn("SpaceMovein.upToDate")(function* () {
  yield* runMigrations().pipe(
    Effect.andThen(runAvalonMigrations()),
    Effect.catchTags({
      MigrationError: (error) =>
        new MoveinError({
          message: `This version can't read this database, so nothing was moved: ${error.message}`,
        }),
    }),
  );
});

/** The company has moved already; says whether anything was written to the old tables since. */
const alreadyDone = Effect.fn("SpaceMovein.alreadyDone")(function* (
  orgId: AvalonOrgId,
  existing: MoveinRecord,
) {
  const { wrong } = yield* keptDiffers(orgId, yield* oldTables());
  return { status: "already_done", existing, changedSince: wrong } satisfies TransferResult;
});

/** What people knew by a name of its own and will find under its number, or under who and what it is for. */
const renamedIn = Effect.fn("SpaceMovein.renamed")(function* (
  orgId: AvalonOrgId,
  c: C,
  brought: BroughtOver,
) {
  const sql = yield* SqlClient.SqlClient;
  const called = new Map(
    (yield* sql<{ id: string; title: string }>`SELECT record_id AS id, trim(title) AS title
      FROM avalon_records WHERE org_id = ${orgId} AND trim(title) <> ''`).map((one) => [
      one.id,
      one.title,
    ]),
  );
  const renamed = leftovers();
  for (const rec of brought.records) {
    const kind = c.kinds[rec.kind]!;
    const [title] = kind.title;
    if (title === undefined || kind.fields[title]?.d.type !== "serial") continue;
    const was = called.get(rec.from.recordId);
    if (was === undefined || brought.idOf.get(rec.from.recordId) !== rec.id) continue;
    const now = rec.cells[title];
    if (now !== was)
      renamed.leave(
        "renamed",
        rec.id,
        `${was}: ${typeof now === "string" ? now : "no number yet"}`,
      );
  }
  return renamed.all();
});

/** For tests: damages the move at one place, to prove that the checks notice. */
export type Mistake = {
  readonly brought?: (brought: BroughtOver) => void;
  readonly history?: (history: OldHistory) => void;
  readonly roles?: ReadonlyArray<RoleGiven>;
  readonly leftOut?: (left: Array<LeftOut>) => void;
  /** Once everything is written, before any of it is read back. */
  readonly written?: Effect.Effect<unknown, SqlError, SqlClient.SqlClient>;
};

/** The company, and the owner the move is written down under. */
export type Whose = { readonly orgId: AvalonOrgId; readonly by: string };

type AskWhose = Effect.Effect<
  Whose,
  MoveinError | ClearAllChatsError | PersistenceSqlError | SqlError,
  SqlClient.SqlClient
>;

type Move = {
  /** Asked once the database has today's names: one from before the rename has no such tables yet. */
  readonly whose: AskWhose;
  readonly dryRun: boolean;
  readonly backupPath?: string | undefined;
  readonly earlierBackups?: ReadonlyArray<string> | undefined;
  /** The code of the leftovers the owner agreed to leave. */
  readonly agreed?: string | undefined;
  /** For tests: runs after everything is written and checked, before it is committed. */
  readonly beforeCommit?: Effect.Effect<void, MoveinError> | undefined;
  readonly mistake?: Mistake | undefined;
};

/** The whole move and its whole check in one transaction: all of it is there, or none of it. */
const moveInOne = Effect.fn("SpaceMovein.moveInOne")(function* (input: Move) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  if (input.backupPath !== undefined) {
    const { wrong } = yield* backupDiffers();
    if (wrong.length > 0)
      return yield* new MoveinError({
        message: `The backup isn't the database as it is now, so nothing was moved:\n${wrong.join("\n")}`,
      });
  }
  // After the backup, which the version in use today has to open, and undone with all the rest.
  yield* upToDate();
  const { orgId, by } = yield* input.whose;
  const tables = yield* oldTables();
  const strange = unnamed(tables);
  if (strange.length > 0)
    return yield* new MoveinError({
      message: `This database holds something the move doesn't know, so nothing was moved:\n${strange.join("\n")}\n${NEEDS_A_FIX}`,
    });
  const [unscoped] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_records
    WHERE org_id = ${orgId} AND scope_id IS NULL`;
  if (unscoped!.n > 0)
    return yield* new MoveinError({
      message: `${unscoped!.n} old entries don't say yet who may open them, so nothing was moved. The version you use today writes that down when it starts. Restart it, give it a minute, then rehearse again.`,
    });
  const started = yield* sql<{ what: string }>`SELECT 'Space ' || space AS what
      FROM avalon_engine_spaces WHERE org_id = ${orgId}
    UNION ALL SELECT 'record ' || id FROM avalon_engine_ids WHERE org_id = ${orgId} LIMIT 5`;
  if (started.length > 0)
    return yield* new MoveinError({
      message: `This company has Spaces already (${started.map((one) => one.what).join(", ")}), made after the update and before the move, so nothing was moved. Go back to the backup taken before the update: it has your lists and none of these Spaces. Move from there, then make them again.`,
    });
  const foreignKeysBefore = (yield* sql`PRAGMA foreign_key_check`).length;

  yield* ensureMoveinTable();
  yield* ensureKeptTables();
  yield* ensureKeysTable();

  const { mistake } = input;
  const members = yield* membersOf(orgId);
  const opened = yield* openedBy(orgId, members);
  // Read before anything is written: these services read tables the move changes ids in.
  const today = yield* todaysFigures(orgId, now);
  const powers = yield* todaysPowers(orgId, members, opened);
  const files = yield* todaysFiles(orgId, members);
  const brought = yield* bringOver(orgId, opened);
  mistake?.brought?.(brought);
  const { sources } = brought;
  const { c, problems } = compiled(sources);
  if (problems.length > 0)
    return yield* new MoveinError({
      message: `The Spaces don't fit together, so nothing was moved: ${problems[0]!.place}: ${problems[0]!.message}`,
    });

  // Before anything is written: the move goes on to change ids in tables this reads.
  const old = yield* readOld(orgId, c, opened);

  const [company] = yield* sql<{ definition: number }>`INSERT INTO avalon_engine_companies
      (org_id, definition) VALUES (${orgId}, 1)
    ON CONFLICT (org_id) DO UPDATE SET definition = definition + 1 RETURNING definition`;
  const { definition } = company!;
  yield* keepRows(orgId, tables);
  const catalog = yield* fitTables(orgId, c, {
    by,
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
  mistake?.history?.(history);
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
  const marked = yield* carryMarks(orgId, brought, marks, c);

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
  yield* insertMany(
    "avalon_engine_keys",
    ["org_id", "key", "rid"],
    brought.records.flatMap((rec) =>
      rec.from.key !== null && brought.idOf.get(rec.from.recordId) === rec.id
        ? [[orgId, normalizeKey(rec.from.key), rids.get(rec.id)!]]
        : [],
    ),
  );
  const names = yield* readNames(orgId, tables);
  const repointed = yield* repoint(orgId, tables);
  yield* carryNotes(orgId);
  yield* carryDocLinks(orgId);

  const counts = count(brought.records);
  const numbers = new Map(Object.entries(brought.serialCounters));
  for (const rec of brought.records)
    numbers.set(
      rec.kind,
      Math.max(numbers.get(rec.kind) ?? 0, Number(rec.id.slice(rec.kind.length + 1))),
    );
  for (const [name, n] of numbers)
    yield* sql`INSERT INTO avalon_engine_counters (org_id, name, n) VALUES (${orgId}, ${name}, ${n})
      ON CONFLICT (org_id, name) DO UPDATE SET n = MAX(n, excluded.n)`;

  for (const source of sources) {
    const began = starterSources().find((one) => one.space === source.space);
    yield* sql`INSERT INTO avalon_engine_versions
        (org_id, space, version, body, check_id, by_id, why, at)
      VALUES (${orgId}, ${source.space}, ${source.version}, ${source.body}, 'movein', ${by},
        'Moved from the old lists', ${now})`;
    yield* sql`INSERT INTO avalon_engine_spaces (org_id, space, live, paused)
      VALUES (${orgId}, ${source.space}, ${source.version},
        ${brought.paused.includes(source.space) ? 1 : 0})`;
    yield* sql`INSERT INTO avalon_engine_changes (org_id, at, by_id, via, op, definition, became)
      VALUES (${orgId}, ${now}, ${by}, 'movein', 'publish', ${definition},
        ${encodeJson({
          did: "published",
          space: source.space,
          version: source.version,
          said: ["Moved from the old lists."],
          ...(began === undefined ? {} : { ready: readyNote(source.body, { text: began.body }) }),
        })})`;
  }
  const moment = momentIn(brought.zone)(now);
  const back = yield* readBack({ orgId, c, catalog, old });
  const sight = yield* compareSight({ orgId, c, catalog, old, back, moment, members, opened });
  const roles = [...sight.roles, ...(mistake?.roles ?? [])];
  yield* giveRoles({ orgId, by, now, definition, roles });
  const lateAlready = yield* startQuietly({
    orgId,
    now,
    zone: brought.zone,
    moment,
  });

  const leftOut: Array<LeftOut> = [
    ...brought.leftOut,
    ...history.lost,
    ...(yield* leftBeside(orgId, now)),
    ...sight.less,
    ...comparePowers({ c, old, back, members, today: powers, now: sight.now }).told,
  ];
  mistake?.leftOut?.(leftOut);
  if (mistake?.written !== undefined) yield* mistake.written;
  const verification = yield* verifyTransfer({
    orgId,
    ownerId: by,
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
    leftOut,
    old,
    names,
    members,
    opened,
    today,
    powers,
    files,
  });
  leftOut.push(...verification.seen, ...(yield* renamedIn(orgId, c, brought)));
  const code = codeOf(leftOut);
  const result: Transferred = {
    status: "transferred",
    orgId,
    dryRun: input.dryRun,
    backupPath: input.backupPath,
    earlierBackups: input.earlierBackups ?? [],
    movedAt: now,
    definition,
    spaces: sources.map((one) => one.space),
    ownSpaces: brought.ownSpaces,
    called: Object.fromEntries(
      Object.values(c.kinds).flatMap(({ name, d }) =>
        d.words?.many === undefined ? [] : [[name, String(d.words.many)]],
      ),
    ),
    counts,
    totalRecords: brought.records.length,
    historyEntries: history.entries.length,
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
      message: `The list of what comes over differently isn't the one somebody said yes to, so nothing was moved. Rehearse again, read the list, then add --agreed with the code it prints.`,
    });
  yield* sql`INSERT INTO avalon_engine_movein (org_id, moved_at, moved_by, definition, counts_json)
    VALUES (${orgId}, ${now}, ${by}, ${definition}, ${encodeJson(counts)})`;
  yield* closeOldLists();
  if (input.beforeCommit !== undefined) yield* input.beforeCommit;
  return result;
});

/**
 * What stopped the database, in words for whoever runs the move, which is undone. The whole cause is
 * read: a full disk makes SQLite roll back by itself, and the rollback after it fails as well.
 */
const inWords = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  work.pipe(
    Effect.catchCause((cause): Effect.Effect<never, E | MoveinError> => {
      const said = Cause.pretty(cause);
      const why = isFull(said)
        ? `The disk is full or can't be written to, so nothing was moved. ${MAKE_ROOM}`
        : /database is locked/i.test(said)
          ? `Something else is writing to this database, so nothing was moved. Stop it, then run this again.`
          : undefined;
      return why === undefined
        ? Effect.failCause(cause)
        : Effect.fail(new MoveinError({ message: why }));
    }),
  );

const runMove = Effect.fn("SpaceMovein.run")(function* (input: Move) {
  const sql = yield* SqlClient.SqlClient;
  // Has no effect once a transaction has begun.
  yield* sql`PRAGMA foreign_keys = ON`;
  // The whole company is read many times over; the usual two megabytes send each read to the disk.
  yield* sql`PRAGMA cache_size = -262144`;
  yield* sql`PRAGMA temp_store = MEMORY`;
  return yield* sql.withTransaction(moveInOne(input)).pipe(
    Effect.catchTags({
      MoveinMismatch: (failed) => Effect.succeed(failed.result as Transferred),
    }),
  );
});

/** Whether this database's company has moved. Only one with today's names can have. */
const movedAlready = Effect.fn("SpaceMovein.movedAlready")(function* (whose: AskWhose) {
  if (!(yield* hasMoveinTable())) return undefined;
  const { orgId } = yield* whose;
  const existing = yield* readMoveinRecord(orgId);
  return existing === undefined ? undefined : yield* alreadyDone(orgId, existing);
});

/** Does the whole move on a copy beside the database, says how it went, and removes the copy. */
export const rehearseTransfer = Effect.fn("SpaceMovein.rehearse")(function* (input: {
  readonly whose: AskWhose;
  readonly dbPath: string;
  readonly mistake?: Mistake | undefined;
}) {
  const existing = yield* movedAlready(input.whose);
  if (existing !== undefined) return existing;
  const begun = yield* Clock.currentTimeMillis;
  const copy = rehearsalPath(input.dbPath);
  // One that was stopped left its copy, with the whole company in it.
  yield* Effect.sync(() => removeDatabase(copy));
  const work = Effect.gen(function* () {
    yield* copyDatabase(input.dbPath, copy);
    return yield* runMove({
      whose: input.whose,
      dryRun: true,
      earlierBackups: backupsBeside(input.dbPath),
      mistake: input.mistake,
    }).pipe(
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
  const result = yield* inWords(work);
  return { ...result, tookMs: (yield* Clock.currentTimeMillis) - begun };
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
  const existing = yield* movedAlready(input.whose);
  if (existing !== undefined) return existing;
  // A rehearsal stopped partway left the whole company beside the database.
  yield* Effect.sync(() => removeDatabase(rehearsalPath(dbPath)));
  const now = yield* Clock.currentTimeMillis;
  const earlierBackups = backupsBeside(dbPath);
  const backupPath = yield* copyDatabase(
    dbPath,
    input.backupPath ?? defaultBackupPath(dbPath, now),
  );
  const result = yield* inWords(
    withBackup(backupPath, runMove({ ...move, dryRun: false, backupPath, earlierBackups })),
  ).pipe(
    // Where the database is as it was, a whole copy of it beside it only takes up room.
    Effect.onError(() => Effect.sync(() => removeUnusedBackup(dbPath, backupPath))),
  );
  if (result.verification.ok) return result;
  yield* Effect.sync(() => removeUnusedBackup(dbPath, backupPath));
  return { ...result, backupPath: undefined };
});
