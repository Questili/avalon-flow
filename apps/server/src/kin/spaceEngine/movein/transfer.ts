// oxlint-disable effecttsgo/node-builtin-import -- temp copy management for rehearsal.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import type { KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { parse } from "yaml";

import * as KinEventQueue from "../../lead/KinEventQueue.ts";
import * as KinRecords from "../../work/KinRecords.ts";
import { bringOver, momentIn, type Brought, type LeftOut } from "../compare/bringOver.ts";
import { compile, type C, type Def } from "../lang.ts";
import { STARTERS, starterSources } from "../starters/starters.ts";
import {
  columnOf,
  fitTables,
  tableOf,
  toColumn,
  type Catalog,
  type Column,
} from "../store/catalog.ts";
import type { Raw, Source } from "../types.ts";
import { defaultBackupPath, snapshotDatabase, verifyBackup } from "./backup.ts";
import { carryHistory } from "./history.ts";
import {
  ensureMoveinTables,
  readMoveinRecord,
  SPACE_SCREEN_OF_KIND,
  type MoveinRecord,
} from "./schema.ts";
import { verifyTransfer, type VerificationReport } from "./verify.ts";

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
  const [made] = yield* sql<{ id: number }>`INSERT INTO kin_engine_words_of
      (org_id, rid, kind, field)
    VALUES (${orgId}, ${rid}, ${kind}, ${field}) RETURNING word_id AS id`;
  yield* sql`INSERT INTO kin_engine_words (rowid, t) VALUES (${made!.id}, ${text.normalize("NFC")})`;
});

export type TransferResult =
  | {
      readonly status: "already_done";
      readonly existing: MoveinRecord;
    }
  | {
      readonly status: "transferred";
      readonly orgId: string;
      readonly dryRun: boolean;
      readonly backupPath?: string | undefined;
      readonly movedAt: number;
      readonly movedBy: string;
      readonly definition: number;
      readonly spaces: ReadonlyArray<string>;
      readonly counts: Readonly<Record<string, number>>;
      readonly totalRecords: number;
      readonly historyEntries: number;
      readonly rolesAssigned: number;
      readonly leftOut: ReadonlyArray<LeftOut>;
      readonly verification: VerificationReport;
    };

/** Rolls back the single transfer transaction when verification catches any mismatch. */
export class MoveinMismatchError extends Schema.TaggedError<MoveinMismatchError>()(
  "MoveinMismatchError",
  {
    result: Schema.Unknown,
  },
) {}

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
}) {
  const sql = yield* SqlClient.SqlClient;
  const moment = momentIn(input.zone);
  const sorted = [...input.records].toSorted((a, b) => orderOf(a.kind) - orderOf(b.kind));
  const rids = new Map<string, number>();

  // Pass 1: allocate rids in kin_engine_ids first so forward references can be checked cleanly.
  for (const rec of sorted) {
    const table = input.catalog.get(rec.kind);
    if (table === undefined)
      return yield* new MoveinError({ message: `Starter Spaces have no kind "${rec.kind}".` });
    const [made] = yield* sql<{ rid: number }>`INSERT INTO kin_engine_ids
        (org_id, kind, id, made_at, made_by)
      VALUES (${input.orgId}, ${table.kind}, ${rec.id}, ${rec.from.addedAt},
        ${rec.from.addedBy ?? ""}) RETURNING rid`;
    rids.set(rec.id, made!.rid);
  }

  // Pass 2: insert every row into its kin_k_<N> table; defer links whose target table row isn't inserted yet.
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
    const stageSince = moment(rec.since ?? rec.from.changedAt);
    const goneAt = rec.reversed ? changedAt : null;

    const cells: Array<readonly [string, unknown]> = [
      ["rid", rid],
      ["rev", 1],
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
          yield* sql`INSERT INTO kin_engine_links (org_id, from_rid, field, to_rid, place)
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

/**
 * Executes the entire one-time transfer + verification inside ONE SQLite transaction.
 * Rolls back completely if any comparison or check fails, or if killed before commit.
 */
export const runTransferInTransaction = Effect.fn("SpaceMovein.runTransfer")(function* (input: {
  readonly orgId: KinOrgId;
  readonly by: string;
  readonly dryRun: boolean;
  readonly backupPath?: string | undefined;
  /** Test-only hook invoked inside the transaction right before COMMIT (to prove crash rollback). */
  readonly beforeCommit?: () => Effect.Effect<void, MoveinError>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;

  return yield* sql
    .withTransaction(
      Effect.gen(function* () {
        yield* sql`PRAGMA foreign_keys = ON`;
        const existing = yield* readMoveinRecord(input.orgId);
        if (existing !== undefined) {
          return { status: "already_done", existing } satisfies TransferResult;
        }
        yield* ensureMoveinTables();

        const brought = yield* bringOver(input.orgId, { carryHistory: true, includeBank: true });

        // Combine any existing non-starter live Spaces with the seven starter Spaces.
        const existingSpaces = yield* sql<Source>`SELECT s.space, v.version, v.body
          FROM kin_engine_spaces s JOIN kin_engine_versions v
            ON v.org_id = s.org_id AND v.space = s.space AND v.version = s.live
          WHERE s.org_id = ${input.orgId} ORDER BY s.space`;
        const starterSet = new Set<string>(STARTERS);
        const alreadyLiveStarter = existingSpaces.find((one) => starterSet.has(one.space));
        if (alreadyLiveStarter !== undefined) {
          return yield* new MoveinError({
            message: `Starter Space "${alreadyLiveStarter.space}" is already live in this company. Refusing to overwrite live Space records.`,
          });
        }
        const starters = starterSources();
        const sources = [...existingSpaces, ...starters];
        const { c, problems } = compiled(sources);
        if (problems.length > 0)
          return yield* new MoveinError({
            message: `Starter Spaces failed to compile: ${problems[0]!.message}`,
          });

        const [companyRow] = yield* sql<{ definition: number }>`INSERT INTO kin_engine_companies
            (org_id, definition) VALUES (${input.orgId}, 1)
          ON CONFLICT (org_id) DO UPDATE SET definition = definition + 1 RETURNING definition`;
        const definition = companyRow!.definition;

        const catalog = yield* fitTables(input.orgId, c);

        for (const source of starters) {
          yield* sql`INSERT INTO kin_engine_versions
              (org_id, space, version, body, check_id, by_id, why, at)
            VALUES (${input.orgId}, ${source.space}, ${source.version}, ${source.body},
              'movein-transfer', ${input.by}, 'One-time transfer into Spaces', ${now})`;
          yield* sql`INSERT INTO kin_engine_spaces (org_id, space, live, paused)
            VALUES (${input.orgId}, ${source.space}, ${source.version}, 0)`;
          yield* sql`INSERT INTO kin_engine_changes
              (org_id, at, by_id, via, op, definition, became)
            VALUES (${input.orgId}, ${now}, ${input.by}, 'movein', 'publish', ${definition},
              ${encodeJson({ did: "published", space: source.space, version: source.version, said: ["Moved existing company data into Spaces."] })})`;
        }

        // Write currencies, records, links, and FTS words.
        const currencies = new Set<string>([brought.home]);
        for (const rec of brought.records) if (rec.currency !== null) currencies.add(rec.currency);
        for (const code of currencies)
          yield* sql`INSERT INTO kin_engine_currencies (org_id, code) VALUES (${input.orgId}, ${code})
            ON CONFLICT DO NOTHING`;

        const rids = yield* insertRecords({
          orgId: input.orgId,
          c,
          catalog,
          records: brought.records,
          home: brought.home,
          zone: brought.zone,
        });

        // Set record-id counters per kind and serial counters so new records never reuse old ids/numbers.
        const counts: Record<string, number> = {};
        const maxIdByKind = new Map<string, number>();
        for (const rec of brought.records) {
          counts[rec.kind] = (counts[rec.kind] ?? 0) + 1;
          const n = Number(rec.id.slice(rec.id.indexOf(":") + 1)) || 0;
          if (n > (maxIdByKind.get(rec.kind) ?? 0)) maxIdByKind.set(rec.kind, n);
        }
        for (const [kind, n] of maxIdByKind)
          yield* sql`INSERT INTO kin_engine_counters (org_id, name, n)
            VALUES (${input.orgId}, ${kind}, ${n})
            ON CONFLICT (org_id, name) DO UPDATE SET n = MAX(n, excluded.n)`;
        for (const [name, n] of Object.entries(brought.serialCounters ?? {}))
          if (n > 0)
            yield* sql`INSERT INTO kin_engine_counters (org_id, name, n)
              VALUES (${input.orgId}, ${name}, ${n})
              ON CONFLICT (org_id, name) DO UPDATE SET n = MAX(n, excluded.n)`;

        // Carry roles for every active non-owner member so access matches old company exactly.
        const roleSpaces = starterRoleSpaces(starters);
        const members = yield* sql<{
          id: string;
          clients: number;
          money: number;
          books: number;
        }>`SELECT p.person_id AS id, p.sees_clients AS clients, p.sees_money AS money,
            EXISTS (SELECT 1 FROM kin_handovers h WHERE h.org_id = p.org_id
              AND h.person_id = p.person_id AND h.thing = 'books') AS books
          FROM kin_people p
          WHERE p.org_id = ${input.orgId} AND p.removed_at IS NULL AND p.access = 'member'
          ORDER BY p.person_id`;
        const expectedRoles: Array<{ person: string; space: string; role: string }> = [];
        for (const member of members) {
          const bySpace = new Map<string, Array<string>>();
          for (const role of memberRolesFor(member)) {
            for (const space of roleSpaces.get(role) ?? []) {
              yield* sql`INSERT INTO kin_engine_roles (org_id, space, person, role, by_id, at)
                VALUES (${input.orgId}, ${space}, ${member.id}, ${role}, ${input.by}, ${now})
                ON CONFLICT DO NOTHING`;
              expectedRoles.push({ person: member.id, space, role });
              const list = bySpace.get(space) ?? [];
              list.push(role);
              bySpace.set(space, list);
            }
          }
          for (const [space, gave] of bySpace)
            yield* sql`INSERT INTO kin_engine_changes
                (org_id, at, by_id, via, op, definition, became)
              VALUES (${input.orgId}, ${now}, ${input.by}, 'movein', 'roles', ${definition},
                ${encodeJson({ did: "roles", space, person: member.id, gave, took: [] })})`;
        }

        // Carry full history & who-did-it.
        const history = yield* carryHistory({
          orgId: input.orgId,
          definition,
          catalog,
          records: brought.records,
          rids,
          idOf: brought.idOf,
        });

        // Store the old-record -> new-Space link map so links in chats and cards open the right record.
        const registerByRecord = new Map(
          (yield* sql<{ id: string; register: string }>`SELECT record_id AS id,
              register_id AS register FROM kin_records WHERE org_id = ${input.orgId}`).map(
            (one) => [one.id, one.register],
          ),
        );
        const mappedSources = new Set<string>();
        for (const rec of brought.records) {
          if (brought.idOf.get(rec.from.recordId) !== rec.id) continue;
          if (mappedSources.has(rec.from.recordId)) continue;
          mappedSources.add(rec.from.recordId);
          const place = SPACE_SCREEN_OF_KIND[rec.kind] ?? { space: rec.kind, screen: "home" };
          yield* sql`INSERT INTO kin_engine_movein_links
              (org_id, old_record_id, old_key, old_register, space, screen, kind, engine_id, rid)
            VALUES (${input.orgId}, ${rec.from.recordId}, ${rec.from.key},
              ${registerByRecord.get(rec.from.recordId) ?? null},
              ${place.space}, ${place.screen}, ${rec.kind}, ${rec.id}, ${rids.get(rec.id)!})`;
        }

        // Run the full verification INSIDE the same transaction before committing.
        const verification = yield* verifyTransfer({
          orgId: input.orgId,
          ownerId: input.by,
          now,
          c,
          catalog,
          brought,
          rids,
          history,
          expectedRoles,
        });

        const result: TransferResult = {
          status: "transferred",
          orgId: input.orgId,
          dryRun: input.dryRun,
          ...(input.backupPath === undefined ? {} : { backupPath: input.backupPath }),
          movedAt: now,
          movedBy: input.by,
          definition,
          spaces: starters.map((one) => one.space),
          counts,
          totalRecords: brought.records.length,
          historyEntries: history.totalEntries,
          rolesAssigned: expectedRoles.length,
          leftOut: brought.leftOut,
          verification,
        };

        if (!verification.ok) {
          return yield* new MoveinMismatchError({ result });
        }

        yield* sql`INSERT INTO kin_engine_movein (org_id, moved_at, moved_by, definition, counts_json)
          VALUES (${input.orgId}, ${now}, ${input.by}, ${definition}, ${encodeJson(counts)})`;

        if (input.beforeCommit !== undefined) {
          yield* input.beforeCommit();
        }

        return result;
      }),
    )
    .pipe(
      Effect.catchTags({
        MoveinMismatchError: (err) => Effect.succeed(err.result as TransferResult),
      }),
    );
});

/**
 * Rehearses the entire transfer on a consistent standalone copy of the database, verifies every
 * count, sum, link, file, person, date, history entry and chat/card link, and deletes the copy.
 */
export const rehearseTransfer = Effect.fn("SpaceMovein.rehearse")(function* (input: {
  readonly orgId: KinOrgId;
  readonly by: string;
}) {
  const existing = yield* readMoveinRecord(input.orgId);
  if (existing !== undefined) {
    return { status: "already_done", existing } satisfies TransferResult;
  }
  const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-movein-rehearse-"));
  const copyPath = NodePath.join(tmpDir, "copy.sqlite");
  return yield* Effect.gen(function* () {
    yield* snapshotDatabase(copyPath);
    const copyLayer = KinRecords.layer.pipe(
      Layer.provideMerge(KinEventQueue.layer),
      Layer.provideMerge(NodeSqliteClient.layer({ filename: copyPath })),
    );
    return yield* runTransferInTransaction({
      orgId: input.orgId,
      by: input.by,
      dryRun: true,
    }).pipe(Effect.provide(copyLayer));
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        NodeFS.rmSync(tmpDir, { recursive: true, force: true });
      }),
    ),
  );
});

/**
 * Real one-time transfer: makes and verifies a consistent backup first, then transfers and
 * verifies everything inside one transaction, rolling back completely on any mismatch or stop.
 */
export const applyTransfer = Effect.fn("SpaceMovein.apply")(function* (input: {
  readonly orgId: KinOrgId;
  readonly by: string;
  readonly dbPath: string;
  readonly backupPath?: string | undefined;
  readonly beforeCommit?: () => Effect.Effect<void, MoveinError>;
}) {
  const existing = yield* readMoveinRecord(input.orgId);
  if (existing !== undefined) {
    return { status: "already_done", existing } satisfies TransferResult;
  }
  const now = yield* Clock.currentTimeMillis;
  const backupTarget = input.backupPath ?? defaultBackupPath(input.dbPath, now);
  const backupPath = yield* snapshotDatabase(backupTarget);
  yield* verifyBackup(backupPath);
  return yield* runTransferInTransaction({
    orgId: input.orgId,
    by: input.by,
    dryRun: false,
    backupPath,
    ...(input.beforeCommit === undefined ? {} : { beforeCommit: input.beforeCommit }),
  });
});
