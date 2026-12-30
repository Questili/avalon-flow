import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineFile } from "@t3tools/contracts/avalonEngineFiles";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { parse } from "yaml";
import { fileOpen } from "../../files/fileSight.ts";

import { timeIn } from "../../work/money.ts";
import { accessSql } from "../../people/AvalonAccess.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { compile, type C, type Def } from "../lang.ts";
import { heldIn, withAlso, withHeldRoles } from "../roles.ts";
import { companyFacts } from "../service/companyFacts.ts";
import { grantsOf } from "../sight.ts";
import { Query } from "../sql.ts";
import type { Who } from "../types.ts";
import { toRow, type Row } from "./answers.ts";
import { namesOf, readCatalog } from "./catalog.ts";

/** A file a Space's folder holds that came from an attachment: `space:<attachment>`. */
export const FROM_ATTACHMENT = "space:";
/** A record's own print: `print:<record>:<field>`. */
export const FROM_PRINT = "print:";
/** The Files folder a Space keeps its records' files in. */
export const spaceRole = (space: string) => `space:${space}`;

const compiled = new WeakMap<SqlClient.SqlClient, Map<string, { from: string; c: C }>>();
/** The live Spaces as this transaction sees them, compiled again only when their text changes. */
const liveSpaces = Effect.fn("SpaceFiles.liveSpaces")(function* (org: string) {
  const sql = yield* SqlClient.SqlClient;
  const bodies = yield* sql<{ body: string }>`SELECT v.body FROM avalon_engine_spaces s
    JOIN avalon_engine_versions v ON v.org_id = s.org_id AND v.space = s.space AND v.version = s.live
    WHERE s.org_id = ${org} ORDER BY s.space`;
  const from = bodies.map((one) => one.body).join("\u0000");
  const kept = compiled.get(sql) ?? new Map<string, { from: string; c: C }>();
  compiled.set(sql, kept);
  const had = kept.get(org);
  if (had?.from === from) return had.c;
  const c = withHeldRoles(compile(bodies.map((one) => parse(one.body) as Def)).c);
  kept.set(org, { from, c });
  return c;
});
/** Whose name a role given to everyone is kept under. No person has it for an id. */
export const EVERYONE = "*";
/** SQL over a trusted `avalon_people` alias: the moment they came to the company, as the engine counts. */
export const JOINED = (p: string) => `CAST(unixepoch(${p}.created_at, 'subsec') * 1000 AS INTEGER)`;
/** SQL over a trusted `avalon_people` alias: who "everyone" is. Owners need no role, and an agent or a guest has no row. */
const onTheTeam = (p: string) => `(${p}.removed_at IS NULL AND ${accessSql(p)} = 'member')`;

/**
 * The one answer to who holds what now, by person: what they were given, what everyone was given,
 * and what those roles bring. Everything that reads a person's rights comes through here.
 */
export const holding = Effect.fn("SpaceStore.holding")(function* (
  org: string,
  c: C,
  /** Only this person. */
  person?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ person: string; space: string; role: string }>`
    SELECT COALESCE(p.person_id, r.person) AS person, r.space, r.role
    FROM avalon_engine_roles r JOIN avalon_engine_spaces s ON s.org_id = r.org_id AND s.space = r.space
      LEFT JOIN avalon_people p ON r.person = ${EVERYONE} AND p.org_id = r.org_id
        AND ${sql.literal(onTheTeam("p"))}
        ${person === undefined ? sql`` : sql`AND p.person_id = ${person}`}
    WHERE r.org_id = ${org} AND (r.person <> ${EVERYONE} OR p.person_id IS NOT NULL)
      ${person === undefined ? sql`` : sql`AND r.person IN (${person}, ${EVERYONE})`}
    ORDER BY person, r.space, r.role`;
  return new Map(
    [...Map.groupBy(rows, (row) => row.person)].map(
      ([id, some]) =>
        [
          id,
          withAlso(
            c,
            some.map((row) => heldIn(row.space, row.role)),
          ),
        ] as const,
    ),
  );
});
export const rolesOf = Effect.fn("SpaceStore.rolesOf")(function* (
  org: string,
  person: string,
  c: C,
) {
  return (yield* holding(org, c, person)).get(person) ?? [];
});

const asJson = (ids: ReadonlyArray<string>) => JSON.stringify([...new Set(ids)]);

type Asker = { readonly id: string; readonly owner: boolean };

/** Which of these Spaces this person can open anything in. */
export const spacesOpen = Effect.fn("SpaceFiles.spacesOpen")(function* (
  org: string,
  person: Asker,
  spaces: ReadonlyArray<string>,
) {
  if (spaces.length === 0) return new Set<string>();
  const c = yield* liveSpaces(org);
  const who: Who = { ...person, roles: yield* rolesOf(org, person.id, c) };
  return new Set(
    Object.values(c.kinds).flatMap((kind) =>
      spaces.includes(kind.space) && (who.owner || grantsOf(c, who, kind.name).length > 0)
        ? [kind.space]
        : [],
    ),
  );
});

/**
 * Which of these files this person may open through a record: some record they can open holds it
 * now, in a field they can read there. Every reader of files asks this, so a file opens and closes
 * with the field and nobody sets a permission for it.
 */
export const filesThroughRecords = Effect.fn("SpaceFiles.throughRecords")(function* (
  org: string,
  person: Asker,
  ids: ReadonlyArray<string>,
) {
  const open = new Set<string>();
  if (ids.length === 0) return open;
  const sql = yield* SqlClient.SqlClient;
  const asked = asJson(ids);
  // oxlint-disable-next-line t3code/avalon-file-reads -- `visible` itself asks this: which files came from an attachment, no more.
  const holders = yield* sql<{
    file: string;
    value: string;
    rid: number;
    kind: number;
    field: number;
  }>`SELECT w.file, h.file_id AS value, h.rid, i.kind, h.field FROM (
      SELECT value AS file, value AS held FROM json_each(${asked})
      UNION SELECT f.file_id, substr(f.source_key, ${FROM_ATTACHMENT.length + 1}) FROM avalon_files f
        WHERE f.org_id = ${org} AND f.file_id IN (SELECT value FROM json_each(${asked}))
          AND substr(f.source_key, 1, ${FROM_ATTACHMENT.length}) = ${FROM_ATTACHMENT}
    ) w JOIN avalon_engine_files h ON h.org_id = ${org} AND h.file_id = w.held AND h.held = 1
    JOIN avalon_engine_ids i ON i.rid = h.rid`;
  if (holders.length === 0) return open;
  const c = yield* liveSpaces(org);
  const catalog = yield* readCatalog(org);
  const names = namesOf(catalog);
  const who: Who = { ...person, roles: yield* rolesOf(org, person.id, c) };
  const zone = yield* ownerZone(AvalonOrgId.make(org));
  const now = timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16);
  const codes = (yield* sql<{ code: string }>`SELECT code FROM avalon_engine_currencies
    WHERE org_id = ${org} ORDER BY code`).map((row) => row.code);
  const facts = yield* companyFacts(org);
  const tables = new Map([...catalog.values()].map((table) => [table.kind, table]));
  for (const [number, some] of Map.groupBy(holders, (one) => one.kind)) {
    const table = tables.get(number);
    if (table === undefined || c.kinds[table.name] === undefined) continue;
    if (!who.owner && grantsOf(c, who, table.name).length === 0) continue;
    const live = new Map([...table.live.values()].map((column) => [column.field, column.name]));
    const wanted = some.flatMap((one) => {
      const name = live.get(one.field);
      return name === undefined ? [] : [{ ...one, name }];
    });
    if (wanted.length === 0) continue;
    const query = new Query(c, names, who, now, codes, facts);
    const rids = [...new Set(wanted.map((one) => one.rid))];
    const fields = [...new Set(wanted.map((one) => one.name))];
    const statement = query.records(table.name, { rids }, fields);
    const rows = yield* sql.unsafe<Row>(statement.text, statement.values as ReadonlyArray<unknown>);
    const shown = new Map(
      rows.map((row) => {
        const read = toRow(c, who, table.name, statement, row);
        return [read.rid, read.row.cells];
      }),
    );
    for (const { file, value, rid, name } of wanted) {
      const cell = shown.get(rid)?.[name];
      if (cell === value || (Array.isArray(cell) && cell.includes(value))) open.add(file);
    }
  }
  return open;
});

/** Whether any record of any Space holds these files, to anyone, now or in a field put away. */
export const heldFiles = Effect.fn("SpaceFiles.held")(function* (
  org: string,
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const asked = asJson(ids);
  // oxlint-disable-next-line t3code/avalon-file-reads -- only whether a record holds a file, for keeping its bytes.
  const rows = yield* sql<{ file: string }>`SELECT DISTINCT w.file FROM (
      SELECT value AS file, value AS held FROM json_each(${asked})
      UNION SELECT f.file_id, substr(f.source_key, ${FROM_ATTACHMENT.length + 1}) FROM avalon_files f
        WHERE f.org_id = ${org} AND f.file_id IN (SELECT value FROM json_each(${asked}))
          AND substr(f.source_key, 1, ${FROM_ATTACHMENT.length}) = ${FROM_ATTACHMENT}
    ) w JOIN avalon_engine_files h ON h.org_id = ${org} AND h.file_id = w.held AND h.held = 1`;
  return new Set(rows.map((row) => row.file));
});

/** What files on records are called, by the id a record keeps. */
export const filesNamed = Effect.fn("SpaceFiles.named")(function* (
  org: string,
  ids: ReadonlyArray<string>,
) {
  const out = new Map<string, AvalonEngineFile>();
  if (ids.length === 0) return out;
  const sql = yield* SqlClient.SqlClient;
  const asked = asJson(ids);
  // oxlint-disable-next-line t3code/avalon-file-reads -- names of files read from a cell, which opens them (`filesThroughRecords`).
  const rows = yield* sql<{
    asked: string;
    id: string;
    name: string;
    mimeType: string | null;
    bytes: number | null;
    untrusted: number;
  }>`SELECT a.value AS asked, f.file_id AS id, f.name, f.mime_type AS "mimeType", f.bytes,
      f.untrusted
    FROM json_each(${asked}) a JOIN avalon_files f ON f.org_id = ${org} AND f.kind = 'file'
      AND (f.file_id = a.value OR f.source_key = ${FROM_ATTACHMENT} || a.value)`;
  for (const { asked, mimeType, bytes, untrusted, ...file } of rows)
    out.set(asked, {
      ...file,
      ...(mimeType === null ? {} : { mimeType }),
      ...(bytes === null ? {} : { bytes }),
      ...(untrusted === 1 ? { untrusted: true as const } : {}),
    });
  return out;
});

/** SQL filter on `avalon_engine_changes` for `who`: owners see all; others see unmarked or own. */
export const changeSeenSql = (sql: SqlClient.SqlClient, who: Who, alias = "") =>
  who.owner
    ? sql`1`
    : sql`(${sql.literal(alias ? `${alias}.` : "")}owner_only = 0 OR ${sql.literal(alias ? `${alias}.` : "")}by_id = ${who.id})`;

/** File names every viewer in `who` may open (through Files or a record they see); others omitted. */
export const filesNamedFor = Effect.fn("SpaceFiles.namedFor")(function* (
  org: string,
  who: Who | ReadonlyArray<Who>,
  ids: ReadonlyArray<string>,
) {
  let open = yield* filesNamed(org, ids);
  const sql = yield* SqlClient.SqlClient;
  for (const one of Array.isArray(who) ? who : [who]) {
    if (one.owner || open.size === 0) continue;
    const fileIds = [...new Set([...open.values()].map((file) => file.id))];
    // oxlint-disable-next-line t3code/avalon-file-reads -- filters historical file ids through fileOpen.
    const rows = yield* sql<{ id: string }>`SELECT s.file_id AS id FROM avalon_files s
      WHERE s.org_id = ${org} AND s.file_id IN ${sql.in(fileIds)} AND ${fileOpen(sql, AvalonPersonId.make(one.id))}`;
    const seen = new Set(rows.map((row) => row.id));
    const rest = fileIds.filter((id) => !seen.has(id));
    if (rest.length) for (const id of yield* filesThroughRecords(org, one, rest)) seen.add(id);
    open = new Map([...open].filter(([, file]) => seen.has(file.id)));
  }
  return open;
});
