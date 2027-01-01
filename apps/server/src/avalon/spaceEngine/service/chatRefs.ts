import { AvalonChatError, AvalonOrgId, type AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { figuresIn } from "../../work/figuresInText.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { kindOfId } from "../engine.ts";
import { fieldNode, type C, type CKind, type Field, type Node, walk } from "../lang.ts";
import { movedRecord } from "../oldLists.ts";
import { hasKeysTable, normalizeKey } from "../search/keys.ts";
import { columnOf, firstWord, readCatalog, tableOf, titleColumns } from "../store/catalog.ts";
import { peopleNames } from "../store/titles.ts";
import { openViewer } from "../store/viewer.ts";
import type { Company, ListAsk, Raw, RawRow, Who } from "../types.ts";
import { rightsOf } from "./rights.ts";
import { spaceStore } from "./SpaceRecords.ts";
import { ownTitle } from "./shapes.ts";
import { kindWords, partLabel } from "./words.ts";

/** Any Space record, named by its Space, kind and id. */
export type SpaceRecordRef = {
  readonly space: string;
  readonly kind: string;
  readonly id: string;
};

export type ResolvedRecord = SpaceRecordRef & {
  readonly cKind: CKind;
};

export type ViewedRecord = ResolvedRecord & {
  readonly row: RawRow;
};

/** Canonical Space record id: `<kind>:<number>`, such as `tasks:1` or `bookings:42`. */
const SPACE_RECORD_ID_RE = /^[a-z][a-z0-9_]*:[1-9]\d*$/;
const SPACE_RECORD_ID_IN_TEXT_RE = /(?<![a-z0-9_:])([a-z][a-z0-9_]*:[1-9]\d*)(?![a-z0-9_:])/g;
const OLD_RECORD_ID_IN_TEXT_RE = /(?<!\w)rec_[0-9a-z]+(?!\w)/g;
// A printed number has a digit and a separator: INV/26-27/004, PO-2026-17.
const SERIAL_IN_TEXT_RE =
  /(?<![\p{L}\p{N}/-])[\p{L}\p{N}]+(?:[/-][\p{L}\p{N}]+)+(?![\p{L}\p{N}/-])/gu;

export const isSpaceRecordId = (value: string): boolean => SPACE_RECORD_ID_RE.test(value.trim());

/** Record ids in text, with those written before the company moved to Spaces. */
export const extractSpaceRecordIds = (text: string): ReadonlyArray<string> => [
  ...new Set([
    ...Array.from(text.matchAll(SPACE_RECORD_ID_IN_TEXT_RE), (m) => m[1]!),
    ...Array.from(text.matchAll(OLD_RECORD_ID_IN_TEXT_RE), (m) => m[0]),
  ]),
];

export const extractSerialTokens = (text: string): ReadonlyArray<string> => [
  ...new Set((text.match(SERIAL_IN_TEXT_RE) ?? []).filter((token) => /\d/.test(token))),
];

export const systemWho = (id = "system"): Who => ({ id, owner: true, roles: [] });

export const whoFor = Effect.fn("SpaceChatRefs.whoFor")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId | string,
) {
  const store = yield* spaceStore();
  const owner = yield* ownerLevel(orgId, personId as AvalonPersonId);
  return yield* store.who(orgId, { id: personId, owner });
});

/** Resolves an active person identity in `orgId` without importing legacy `spaces/AvalonSpaces.ts`. */
export const activePersonIn = Effect.fn("SpaceChatRefs.activePersonIn")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const person = people.find((one) => one.orgId === orgId);
  if (person === undefined) {
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "You are not a member of this company.",
    });
  }
  const sql = yield* SqlClient.SqlClient;
  const [here] = yield* sql`SELECT 1 AS here FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${person.personId} AND removed_at IS NULL`;
  if (here === undefined) {
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Your access to this company has ended.",
    });
  }
  return person;
});

/**
 * The id a record has now, for one said in any form that names it for good: its own id, or the id
 * or short key it had before the company moved to Spaces. It gives no access.
 */
export const currentRecordId = Effect.fn("SpaceChatRefs.currentRecordId")(function* (
  orgId: AvalonOrgId,
  said: string,
) {
  const name = said.trim();
  if (isSpaceRecordId(name)) return name;
  const moved = yield* movedRecord(orgId, name);
  if (moved !== undefined || !(yield* hasKeysTable())) return moved;
  const sql = yield* SqlClient.SqlClient;
  const [kept] = yield* sql<{ id: string }>`SELECT i.id FROM avalon_engine_keys k
    JOIN avalon_engine_ids i ON i.org_id = k.org_id AND i.rid = k.rid
    WHERE k.org_id = ${orgId} AND k.key = ${normalizeKey(name)}`;
  return kept?.id;
});

/** The same names with every record under the id it has now, so two lists can be compared. */
export const currentNames = Effect.fn("SpaceChatRefs.currentNames")(function* (
  orgId: AvalonOrgId,
  names: ReadonlyArray<string>,
) {
  const now = yield* Effect.forEach(names, (name) =>
    Effect.map(currentRecordId(orgId, name), (id) => id ?? name),
  );
  return [...new Set(now)];
});

/** Resolves a `{space, kind, id}` ref, any id or key a record has or had, or a serial field value. */
export const resolveRecordRef = Effect.fn("SpaceChatRefs.resolveRef")(function* (
  orgId: AvalonOrgId,
  input: string | SpaceRecordRef,
  givenCompany?: Company,
) {
  const store = yield* spaceStore();
  const company = givenCompany ?? (yield* store.company(orgId));
  const said = typeof input === "string" ? input.trim() : input.id.trim();
  if (said === "") return undefined;
  const raw = (yield* currentRecordId(orgId, said)) ?? said;

  if (isSpaceRecordId(raw)) {
    const kind = typeof input === "string" ? kindOfId(raw) : input.kind;
    const cKind = company.c.kinds[kind];
    if (cKind === undefined) return undefined;
    if (typeof input !== "string" && cKind.space !== input.space) return undefined;
    const sql = yield* SqlClient.SqlClient;
    const [exists] = yield* sql<{ id: string }>`SELECT id FROM avalon_engine_ids
      WHERE org_id = ${orgId} AND id = ${raw} LIMIT 1`;
    if (exists === undefined) return undefined;
    return { space: cKind.space, kind, id: raw, cKind };
  }

  // Serial field lookup across every live kind that defines a serial field. Here and below, CROSS
  // JOIN starts from the kind's own table: left to choose, SQLite walks every record of the company.
  const sql = yield* SqlClient.SqlClient;
  const catalog = yield* readCatalog(orgId);
  const needle = raw.toLowerCase();
  for (const cKind of Object.values(company.c.kinds)) {
    const table = catalog.get(cKind.name);
    if (table === undefined) continue;
    for (const field of Object.values(cKind.fields)) {
      if (field.d.type !== "serial") continue;
      const col = table.live.get(field.name);
      if (col === undefined) continue;
      const [found] = yield* sql.unsafe<{ id: string }>(
        `SELECT i.id AS id FROM ${tableOf(table.kind)} t
         CROSS JOIN avalon_engine_ids i ON i.rid = t.rid
         WHERE i.org_id = ? AND t.gone_at IS NULL AND lower(t.${columnOf(col.field)}) = ?
         LIMIT 1`,
        [orgId, needle],
      );
      if (found !== undefined) {
        return { space: cKind.space, kind: cKind.name, id: found.id, cKind };
      }
    }
  }
  return undefined;
});

/** Resolves a record and loads it strictly through the viewer's SQL (`store.record`). */
export const resolveRecordForViewer = Effect.fn("SpaceChatRefs.resolveForViewer")(function* (
  orgId: AvalonOrgId,
  who: Who,
  input: string | SpaceRecordRef,
  givenCompany?: Company,
) {
  const store = yield* spaceStore();
  const company = givenCompany ?? (yield* store.company(orgId));
  const ref = yield* resolveRecordRef(orgId, input, company);
  if (ref === undefined) return undefined;
  const row = yield* store.record(orgId, who, ref.id);
  if (row === undefined) return undefined;
  return { ...ref, row };
});

/** True iff `personId` can open `refOrId` right now under the live Space definitions and roles. */
export const canPersonSeeRecord = Effect.fn("SpaceChatRefs.canPersonSee")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId | string,
  refOrId: string | SpaceRecordRef,
) {
  const who = yield* whoFor(orgId, personId);
  const viewed = yield* resolveRecordForViewer(orgId, who, refOrId);
  return viewed !== undefined;
});

/** Of these ids, now or from before Spaces, the ones this person may open: owners, every unreversed one. */
export const openAmong = Effect.fn("SpaceChatRefs.openAmong")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId | string,
  ids: ReadonlyArray<string>,
) {
  if (ids.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const here = yield* sql`SELECT 1 FROM avalon_people WHERE org_id = ${orgId}
    AND person_id = ${personId} AND removed_at IS NULL`;
  if (here.length === 0) return new Set<string>();
  const who = yield* whoFor(orgId, personId);
  const now = new Map<string, string>();
  for (const id of new Set(ids)) now.set(id, (yield* currentRecordId(orgId, id)) ?? id);
  if (who.owner) {
    const reversed = new Set(
      (yield* sql<{ id: string }>`SELECT i.id FROM avalon_engine_ids i
        WHERE i.org_id = ${orgId} AND i.id IN ${sql.in([...new Set(now.values())])}
          AND (SELECT c.op FROM avalon_engine_changes c
               WHERE c.rid = i.rid AND +c.org_id = i.org_id
               ORDER BY c.seq DESC LIMIT 1) = 'reverse'`).map(({ id }) => id),
    );
    return new Set([...now].flatMap(([id, current]) => (reversed.has(current) ? [] : [id])));
  }
  const open = yield* (yield* spaceStore()).titles(orgId, who, [...now.values()]);
  return new Set([...now].flatMap(([id, current]) => (open.has(current) ? [id] : [])));
});

/** The record's human title from its definition's `title` field, falling back to its id. */
export const recordTitle = (cKind: CKind, row: Pick<RawRow, "id" | "cells">): string => {
  return ownTitle(cKind, row.cells) || row.id;
};

/** All person/agent ids named in any `person` or `people` field of `row`. */
export const recordParticipantIds = (
  cKind: CKind,
  row: Pick<RawRow, "cells">,
): ReadonlyArray<string> => {
  const ids = new Set<string>();
  for (const field of Object.values(cKind.fields)) {
    const value = row.cells[field.name];
    if (field.ty.t === "person" && typeof value === "string" && value.trim() !== "") {
      ids.add(value.trim());
    } else if (field.ty.t === "people" && Array.isArray(value)) {
      for (const entry of value) {
        if (typeof entry === "string" && entry.trim() !== "") ids.add(entry.trim());
      }
    }
  }
  return [...ids];
};

/** Editable `person` and `people` fields on `cKind` (excludes `auto` fields). */
export const editablePersonFields = (cKind: CKind): ReadonlyArray<Field> =>
  Object.values(cKind.fields).filter(
    (field) => !field.d.auto && (field.ty.t === "person" || field.ty.t === "people"),
  );

/**
 * The fields that say who looks after a record: the people its waits fall on, and whoever a new one
 * starts with. Who paid or who was met is a fact about it, and stays when somebody else takes it.
 */
export const holderFields = (cKind: CKind): ReadonlyArray<Field> => {
  const waited = new Set<string>();
  for (const wait of cKind.waits)
    if (wait.who)
      walk(wait.who, (node) => {
        if (node.op === "field") waited.add(node.name);
      });
  const some = editablePersonFields(cKind).filter(
    (field) => waited.has(field.name) || field.start?.op === "me",
  );
  if (some.length > 0) return some;
  const first = primaryHolderField(cKind) ?? editablePersonFields(cKind)[0];
  return first === undefined ? [] : [first];
};

/** The primary single-person field that holds a record: `waits[0].on` if it names a field, else first editable `person` field. */
const primaryHolderField = (cKind: CKind): Field | undefined => {
  for (const wait of cKind.waits) {
    const direct = cKind.fields[wait.on];
    if (direct !== undefined && direct.ty.t === "person") return direct;
  }
  return Object.values(cKind.fields).find((field) => !field.d.auto && field.ty.t === "person");
};

export const primaryHolder = (cKind: CKind, row: Pick<RawRow, "cells">): string | null => {
  const field = primaryHolderField(cKind);
  if (field === undefined) return null;
  const value = row.cells[field.name];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
};

/** True when any field or worked-out value on `cKind` is money. */
export const kindCarriesMoney = (cKind: CKind): boolean =>
  Object.values(cKind.fields).some((field) => field.ty.t === "money") ||
  Object.values(cKind.values).some((value) => value.node.ty.t === "money");

/**
 * The amount that stands out where this is printed (`printed`), or the one its own page puts first,
 * under its name there. One that is nothing is passed over: a draft owes nothing yet, and still
 * has its total.
 */
export const leadingAmount = (
  c: C,
  cKind: CKind,
  row: Pick<RawRow, "cells" | "currency">,
  printed: string | undefined,
) => {
  const page = Object.values(c.def.screens ?? {}).find((screen) => screen?.of === cKind.name);
  const named = (key: "lead" | "record") =>
    Object.values(page ?? {}).flatMap((block) => {
      const names = (block as Partial<Record<string, unknown>> | null)?.[key];
      return Array.isArray(names) ? names.filter((name) => typeof name === "string") : [];
    });
  const { currency } = row;
  if (currency === null) return undefined;
  for (const name of [
    ...(printed === undefined ? [] : [printed]),
    ...named("lead"),
    ...named("record"),
    ...Object.keys(cKind.values),
    ...Object.keys(cKind.fields),
  ]) {
    const minor = row.cells[name];
    if (fieldNode(c, cKind.name, name)?.ty.t === "money" && typeof minor === "number" && minor > 0)
      return { label: partLabel(cKind, name), minor: Math.round(minor), currency };
  }
  return undefined;
};

/**
 * Evaluates a kind's `done` formula against a loaded `RawRow`. For `value` nodes, evaluates the
 * value's own formula against `row` first (so probing a candidate `stage` updates stage-derived
 * values like `finished` or `result`), falling back to the SQL-computed cell in `row.cells`.
 */
const evalRowExpr = (
  node: Node,
  row: Pick<RawRow, "stage"> & { readonly cells: RawRow["cells"] | undefined },
  cKind: CKind,
  visiting = new Set<string>(),
): Raw | undefined => {
  switch (node.op) {
    case "lit":
      return node.v;
    case "stage":
      return row.stage;
    case "field":
      return row.cells === undefined ? undefined : (row.cells[node.name] ?? null);
    case "value": {
      const def = cKind.values[node.name];
      if (def !== undefined && !visiting.has(node.name)) {
        const next = new Set(visiting);
        next.add(node.name);
        const computed = evalRowExpr(def.node, row, cKind, next);
        if (computed !== undefined) return computed;
      }
      return row.cells === undefined ? undefined : (row.cells[node.name] ?? null);
    }
    case "blank": {
      const value = evalRowExpr(node.a, row, cKind, visiting);
      if (value === undefined) return undefined;
      return value === null || value === "" || (Array.isArray(value) && value.length === 0);
    }
    case "not": {
      const value = evalRowExpr(node.a, row, cKind, visiting);
      return typeof value === "boolean" ? !value : undefined;
    }
    case "and": {
      const a = evalRowExpr(node.a, row, cKind, visiting);
      const b = evalRowExpr(node.b, row, cKind, visiting);
      if (a === false || b === false) return false;
      return a === true && b === true ? true : undefined;
    }
    case "or": {
      const a = evalRowExpr(node.a, row, cKind, visiting);
      const b = evalRowExpr(node.b, row, cKind, visiting);
      if (a === true || b === true) return true;
      return a === false && b === false ? false : undefined;
    }
    case "if": {
      const c = evalRowExpr(node.c, row, cKind, visiting);
      return typeof c === "boolean"
        ? evalRowExpr(c ? node.a : node.b, row, cKind, visiting)
        : undefined;
    }
    case "in": {
      const value = evalRowExpr(node.a, row, cKind, visiting);
      if (value === undefined) return undefined;
      const found = typeof value === "string" && node.of.includes(value);
      return node.not ? !found : found;
    }
    case "cmp": {
      const a = evalRowExpr(node.a, row, cKind, visiting);
      const b = evalRowExpr(node.b, row, cKind, visiting);
      if (a === undefined || b === undefined) return undefined;
      if (a === null || b === null) {
        if (node.o === "=") return a === b;
        if (node.o === "!=") return a !== b;
        return false;
      }
      if (node.o === "=") return a === b;
      if (node.o === "!=") return a !== b;
      if (node.o === "<") return a < b;
      if (node.o === "<=") return a <= b;
      if (node.o === ">") return a > b;
      return a >= b;
    }
    default:
      return undefined;
  }
};

/** True when `row` satisfies `cKind.done` (if defined). Reversed records are not returned by `store.record` and count as done. */
export const isRowDone = (cKind: CKind, row: RawRow | undefined): boolean => {
  if (row === undefined) return true;
  if (cKind.done === undefined) return false;
  return evalRowExpr(cKind.done, row, cKind) === true;
};

/** Whether being in `stage` finishes a record, whatever its fields say: void does, issued needn't. */
export const stageFinishes = (cKind: CKind, stage: string): boolean =>
  cKind.done !== undefined && evalRowExpr(cKind.done, { stage, cells: undefined }, cKind) === true;

/** Checks whether a record is reversed or satisfies its kind's `done` formula. */
export const isRecordDone = Effect.fn("SpaceChatRefs.isRecordDone")(function* (
  orgId: AvalonOrgId,
  refOrId: string | SpaceRecordRef,
  givenCompany?: Company,
) {
  const store = yield* spaceStore();
  const company = givenCompany ?? (yield* store.company(orgId));
  const ref = yield* resolveRecordRef(orgId, refOrId, company);
  if (ref === undefined) return false;
  const row = yield* store.record(orgId, systemWho(), ref.id);
  return isRowDone(ref.cKind, row);
});

/** When the record `name` names was last finished or taken back since `since`, while it still is. */
export const recordClosedAt = Effect.fn("SpaceChatRefs.recordClosedAt")(function* (
  orgId: AvalonOrgId,
  name: string,
  since: number,
  company: Company,
) {
  const ref = yield* resolveRecordRef(orgId, name, company);
  if (ref === undefined) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [moved] = yield* sql<{ at: number }>`SELECT c.at FROM avalon_engine_changes c
    JOIN avalon_engine_ids i ON i.org_id = c.org_id AND i.rid = c.rid
    WHERE c.org_id = ${orgId} AND i.id = ${ref.id} AND c.at >= ${since}
      AND (c.op = 'reverse' OR json_type(c.became, '$.stage') IS NOT NULL)
    ORDER BY c.seq DESC LIMIT 1`;
  if (moved === undefined || !(yield* isRecordDone(orgId, ref, company))) return undefined;
  return moved.at;
});

/** Whether any record a question named was finished or taken back since it was asked. */
export const closedSinceAsked = Effect.fn("SpaceChatRefs.closedSinceAsked")(function* (
  orgId: AvalonOrgId,
  about: ReadonlyArray<string>,
  askedAt: number,
) {
  if (about.length === 0) return false;
  const company = yield* (yield* spaceStore()).company(orgId);
  for (const name of about)
    if ((yield* recordClosedAt(orgId, name, askedAt, company)) !== undefined) return true;
  return false;
});

/**
 * Finds moves on `cKind` declared with `on: eventName` (for example `on: merged`) whose `from`
 * stages allow moving from `stage`.
 */
export const movesForEvent = (
  cKind: CKind,
  stage: string | null,
  eventName: string,
): ReadonlyArray<string> => {
  const moves = cKind.d.moves;
  if (moves === undefined || stage === null) return [];
  const matched: Array<string> = [];
  for (const [name, move] of Object.entries(moves)) {
    if (move.on === eventName && move.from.includes(stage)) matched.push(name);
  }
  return matched;
};

// SQLite lowers only plain letters, so the text must be lowered the same way.
const sqliteLower = (text: string) => text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());

const MONEY_FACTORS = [1, 100, 1000];

/**
 * What in `text` tells this person of a record they can't open, or undefined: its id, key or
 * number, its title when they can open others of its kind, or a figure that is one of its amounts.
 * Words that came from `askedBy` meet only records all of them can open, so no answer depends on
 * one they can't.
 */
export const hiddenInText = Effect.fn("SpaceChatRefs.hiddenInText")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId | string,
  text: string,
  {
    figures = [],
    askedBy = [],
    own = "",
  }: {
    readonly figures?: ReadonlyArray<number>;
    readonly askedBy?: ReadonlyArray<string>;
    readonly own?: string;
  } = {},
) {
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const { c } = company;
  if (Object.keys(c.kinds).length === 0) return undefined;
  const who = yield* whoFor(orgId, personId);
  if (who.owner) return undefined;
  const askers = yield* Effect.forEach(askedBy, (id) => whoFor(orgId, id));
  const counts = Effect.fnUntraced(function* (id: string) {
    for (const asker of askers)
      if ((yield* store.record(orgId, asker, id)) === undefined) return false;
    return true;
  });

  for (const token of [...extractSpaceRecordIds(text), ...extractSerialTokens(text)]) {
    const ref = yield* resolveRecordRef(orgId, token, company);
    if (ref === undefined) continue;
    const seen = yield* store.record(orgId, who, ref.id);
    const said =
      seen !== undefined &&
      ((yield* currentRecordId(orgId, token)) !== undefined ||
        Object.values(seen.cells).some(
          (cell) => typeof cell === "string" && cell.toLowerCase() === token.toLowerCase(),
        ));
    if (!said && (yield* counts(ref.id))) return `${token} is something they can't see`;
  }

  const sql = yield* SqlClient.SqlClient;
  const catalog = yield* readCatalog(orgId);
  const { opens, reads } = rightsOf(c, who);
  const fold = (words: string) => words.toLowerCase().replace(/\s+/g, " ");
  const plain = sqliteLower(text).replace(/\s+/g, " ");
  const full = fold(text);
  const folded = plain === full ? full : plain + "\n" + full;
  const theirs = fold(own);
  const amounts = [...new Set(figures.flatMap((n) => MONEY_FACTORS.map((by) => n * by)))];
  for (const cKind of Object.values(c.kinds)) {
    const table = catalog.get(cKind.name);
    if (table === undefined) continue;
    const from = `FROM ${tableOf(table.kind)} t CROSS JOIN avalon_engine_ids i ON i.rid = t.rid
      WHERE i.org_id = ? AND t.gone_at IS NULL`;
    const titled = titleColumns(cKind, table);
    if (titled.length > 0 && opens(cKind.name)) {
      const named = yield* sql.unsafe<{ id: string }>(
        `SELECT i.id ${from} AND length(${titled[0]}) >= 6
           ${titled.map((title) => `AND instr(?, ifnull(lower(${title}), '')) > 0`).join(" ")}`,
        [orgId, ...titled.map(() => folded)],
      );
      for (const { id } of named)
        if ((yield* store.record(orgId, who, id)) === undefined && (yield* counts(id)))
          return "it names a private record they can't see";
    }
    // Words in a field they can't read, on a record they may well open. An asker's words are never
    // weighed against one, so no answer of theirs depends on what it says. A few words, such as
    // "Site visit", are anyone's, not that field's.
    const unread =
      askers.length > 0
        ? []
        : [...table.live.values()].filter(
            ({ name }) => cKind.fields[name]?.ty.t === "text" && !reads(cKind.name, name),
          );
    for (const { field } of unread) {
      const said = `lower(replace(replace(t.${columnOf(field)}, char(13), ''), char(10), ' '))`;
      // Not `repeated`: every kind's table has that column, and SQLite would read it instead.
      const rows = yield* sql.unsafe<{ body: string; quoted: number }>(
        `SELECT t.${columnOf(field)} AS body, length(${said}) >= 20 AND instr(?, ${said}) > 0 AS quoted
         ${from} AND (quoted OR (? AND ${said} GLOB '*[0-9]*'))`,
        [folded, orgId, figures.length > 0 ? 1 : 0],
      );
      if (rows.some((row) => row.quoted === 1 && !theirs.includes(fold(row.body))))
        return "it repeats a field they can't see";
      if (rows.some((row) => figuresIn(row.body).some((n) => figures.includes(n))))
        return "it carries a figure from a field they can't see";
    }
    if (amounts.length === 0) continue;
    for (const field of Object.values(cKind.fields)) {
      const column = field.ty.t === "money" ? table.live.get(field.name) : undefined;
      if (column === undefined) continue;
      const same = yield* sql.unsafe<{ id: string }>(
        `SELECT i.id ${from} AND t.${columnOf(column.field)} IN (${amounts.map(() => "?").join(", ")})`,
        [orgId, ...amounts.map((n) => n * 10 ** column.places)],
      );
      for (const { id } of same) {
        const seen = yield* store.record(orgId, who, id);
        if (seen?.cells[field.name] == null && (yield* counts(id)))
          return "it carries a figure that is a sum they may not see";
      }
    }
  }
  return undefined;
});

/**
 * Every email address `who` can read in `as: "email"` fields on `row`, on records it links to, and
 * on records that link to those.
 */
export const emailsForRecord = Effect.fn("SpaceChatRefs.emailsForRecord")(function* (
  orgId: AvalonOrgId,
  who: Who,
  { cKind, row }: ViewedRecord,
  givenCompany?: Company,
) {
  const store = yield* spaceStore();
  const company = givenCompany ?? (yield* store.company(orgId));
  const emails = new Set<string>();
  const collectFrom = (kind: CKind, cells: Readonly<Record<string, Raw>>) => {
    for (const field of Object.values(kind.fields)) {
      if (field.d.as !== "email") continue;
      const value = cells[field.name];
      if (typeof value === "string" && value.trim() !== "") {
        emails.add(value.trim().toLowerCase());
      } else if (Array.isArray(value)) {
        for (const item of value) {
          if (typeof item === "string" && item.trim() !== "") {
            emails.add(item.trim().toLowerCase());
          }
        }
      }
    }
  };
  collectFrom(cKind, row.cells);
  // Follow outgoing links one hop (and two hops for parent -> sibling contact records).
  const linkedIds = new Set<string>();
  for (const field of Object.values(cKind.fields)) {
    if (field.ty.t !== "link" && field.ty.t !== "links") continue;
    const value = row.cells[field.name];
    if (typeof value === "string" && isSpaceRecordId(value)) linkedIds.add(value);
    else if (Array.isArray(value)) {
      for (const item of value)
        if (typeof item === "string" && isSpaceRecordId(item)) linkedIds.add(item);
    }
  }
  const expanded = new Set<string>(linkedIds);
  for (const id of linkedIds) {
    const targetKind = company.c.kinds[kindOfId(id)];
    if (targetKind === undefined) continue;
    const targetRow = yield* store.record(orgId, who, id);
    if (targetRow === undefined) continue;
    collectFrom(targetKind, targetRow.cells);
    for (const field of Object.values(targetKind.fields)) {
      if (field.ty.t !== "link") continue;
      const value = targetRow.cells[field.name];
      if (typeof value === "string" && isSpaceRecordId(value)) expanded.add(value);
    }
  }
  // Also check any kind with `as: "email"` fields that links to any of the linked records (e.g. contacts of a party).
  for (const otherKind of Object.values(company.c.kinds)) {
    const hasEmail = Object.values(otherKind.fields).some((field) => field.d.as === "email");
    if (!hasEmail) continue;
    for (const field of Object.values(otherKind.fields)) {
      if (field.ty.t !== "link") continue;
      for (const targetId of expanded) {
        if (field.ty.to !== kindOfId(targetId)) continue;
        for (const candidate of yield* everyRow(orgId, who, {
          kind: otherKind.name,
          linked: { field: field.name, to: targetId },
        })) {
          if (!isRowDone(otherKind, candidate)) collectFrom(otherKind, candidate.cells);
        }
      }
    }
  }
  return [...emails];
});

/** Every row an ask matches, however many pages that takes. */
export const everyRow = Effect.fn("SpaceChatRefs.everyRow")(function* (
  orgId: AvalonOrgId,
  who: Who,
  ask: Omit<ListAsk, "size" | "cursor">,
) {
  const store = yield* spaceStore();
  const rows: Array<RawRow> = [];
  let cursor: string | undefined;
  do {
    const page = yield* store.list(orgId, who, {
      ...ask,
      size: 200,
      ...(cursor === undefined ? {} : { cursor }),
    });
    rows.push(...(page?.rows ?? []));
    cursor = page?.next;
  } while (cursor !== undefined);
  return rows;
});

/** Every live Space record with this web address in one of its text fields. */
export const findSpaceRecordsWithUrl = Effect.fn("SpaceChatRefs.findWithUrl")(function* (
  orgId: AvalonOrgId,
  url: string,
  givenCompany?: Company,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const company = givenCompany ?? (yield* store.company(orgId));
  const address = url.trim();
  // The same words in the same order, so one lookup finds the few that can hold it.
  const phrase = `"${address.replace(/^https?:\/\//i, "").replaceAll('"', " ")}"`;
  const hits = yield* sql<{ id: string }>`SELECT DISTINCT i.id AS id
    FROM avalon_engine_words w
    JOIN avalon_engine_words_of o ON o.word_id = w.rowid
    JOIN avalon_engine_ids i ON i.rid = o.rid
    WHERE o.org_id = ${orgId} AND avalon_engine_words MATCH ${phrase}
    ORDER BY i.id`;
  // The address ends there: /pull/7 is not /pull/70.
  const exact = new RegExp(`${RegExp.escape(address)}(?![\\w-])`, "i");
  const matched: Array<ViewedRecord> = [];
  for (const { id } of hits) {
    const kind = kindOfId(id);
    const cKind = company.c.kinds[kind];
    if (cKind === undefined) continue;
    const row = yield* store.record(orgId, systemWho(), id);
    if (row === undefined) continue;
    const held = Object.values(cKind.fields).some(
      (field) =>
        (field.ty.t === "text" || field.ty.t === "texts") &&
        [row.cells[field.name]].flat().some((one) => typeof one === "string" && exact.test(one)),
    );
    if (held) matched.push({ space: cKind.space, kind, id, cKind, row });
  }
  return matched;
});

/** A record under one of its names, as everyone it is read for sees it. */
export type NamedRecord = SpaceRecordRef & {
  /** What one of its kind is called: "Task". */
  readonly one: string;
  readonly title: string | null;
  /** The number it is printed with. */
  readonly number: string | null;
};

const encodeStrings = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

/**
 * What each of `names` (an id, a key kept from before Spaces, a printed number) is to people who
 * can all open it. One that somebody can't open is left out just like one nobody has, and so is a
 * name two records share.
 */
export const recordsNamed = Effect.fn("SpaceChatRefs.recordsNamed")(function* (
  orgId: AvalonOrgId,
  readers: ReadonlyArray<Who>,
  names: ReadonlyArray<string>,
) {
  const out = new Map<string, NamedRecord>();
  if (names.length === 0 || readers.length === 0) return out;
  const store = yield* spaceStore();
  const { c } = yield* store.company(orgId);
  if (Object.keys(c.kinds).length === 0) return out;
  const sql = yield* SqlClient.SqlClient;
  const catalog = yield* readCatalog(orgId);
  const written = encodeStrings([...new Set(names.map((name) => name.toLowerCase()))]);
  const printed: Array<{ readonly name: string; readonly id: string; readonly field: string }> = [];
  for (const cKind of Object.values(c.kinds)) {
    const table = catalog.get(cKind.name);
    if (table === undefined) continue;
    for (const field of Object.values(cKind.fields)) {
      const col = field.d.type === "serial" ? table.live.get(field.name) : undefined;
      if (col === undefined) continue;
      const rows = yield* sql.unsafe<{ id: string; name: string }>(
        `SELECT i.id, lower(t.${columnOf(col.field)}) AS name FROM ${tableOf(table.kind)} t
         CROSS JOIN avalon_engine_ids i ON i.rid = t.rid
         WHERE i.org_id = ? AND t.gone_at IS NULL
           AND lower(t.${columnOf(col.field)}) IN (SELECT value FROM json_each(?))`,
        [orgId, written],
      );
      printed.push(...rows.map((row) => ({ ...row, field: field.name })));
    }
  }
  const read = new Map<string, ReadonlyArray<RawRow> | undefined>();
  const openToAll = Effect.fnUntraced(function* (id: string) {
    if (read.has(id)) return read.get(id);
    const rows: Array<RawRow> = [];
    for (const who of readers) {
      const row = yield* store.record(orgId, who, id);
      if (row === undefined) break;
      rows.push(row);
    }
    const all = rows.length === readers.length ? rows : undefined;
    read.set(id, all);
    return all;
  });
  for (const name of new Set(names)) {
    const found = new Map<string, ReadonlyArray<RawRow>>();
    const kept = yield* currentRecordId(orgId, name);
    const rows = kept === undefined ? undefined : yield* openToAll(kept);
    if (kept !== undefined && rows !== undefined) found.set(kept, rows);
    for (const one of printed.filter((each) => each.name === name.toLowerCase())) {
      const seen = yield* openToAll(one.id);
      if (seen?.every((row) => row.cells[one.field] != null)) found.set(one.id, seen);
    }
    const [only, other] = found;
    if (only === undefined || other !== undefined) continue;
    const [id, [row, ...others]] = only;
    const cKind = c.kinds[row!.kind];
    if (cKind === undefined) continue;
    const said = (...fields: ReadonlyArray<string>) => {
      const own = ownTitle(
        { ...cKind, title: fields },
        Object.fromEntries(
          fields.flatMap((name) => {
            const value = row!.cells[name];
            return others.every((each) => each.cells[name] === value) ? [[name, value]] : [];
          }),
        ),
      );
      return own === "" ? null : own;
    };
    out.set(name, {
      space: cKind.space,
      kind: cKind.name,
      id,
      one: kindWords(cKind.name, cKind.d).one,
      title: said(...cKind.title),
      number: said(
        ...Object.values(cKind.fields)
          .filter((one) => one.d.type === "serial")
          .slice(0, 1)
          .map((one) => one.name),
      ),
    });
  }
  return out;
});

/** A record whose main name a text writes, whoever may see it. */
export type TitledRecord = {
  readonly id: string;
  /** How many other kinds are filed under its own, as invoices and tasks are under a client. */
  readonly under: number;
};

/** What a title written in `text` as whole words can have before its first space. */
const firstWordsIn = (text: string) => {
  const words = new Set<string>();
  for (const { index } of text.matchAll(/(?<![\p{L}\p{N}])\S/gu)) {
    const space = text.indexOf(" ", index);
    const run = text.slice(index, space === -1 ? undefined : space);
    for (const end of run.matchAll(/(?<=\S)(?![\p{L}\p{N}])/gu)) words.add(run.slice(0, end.index));
    words.add(run);
  }
  return [...words];
};

/**
 * The records whose titles this text writes as whole words, in any case. A title of one word counts only where
 * other kinds are filed under it, or every task called "Logo" would be a link. Never shown as it
 * is: `titlesFor` says which of them a reader may open.
 */
export const recordsTitledIn = Effect.fn("SpaceChatRefs.recordsTitledIn")(function* (
  orgId: AvalonOrgId,
  text: string,
) {
  const store = yield* spaceStore();
  const { c } = yield* store.company(orgId);
  const kinds = Object.values(c.kinds);
  const found: Array<TitledRecord> = [];
  if (kinds.length === 0 || text.trim() === "") return found;
  const sql = yield* SqlClient.SqlClient;
  const catalog = yield* readCatalog(orgId);
  const filed = (to: string) =>
    kinds.filter(
      (kind) =>
        kind.name !== to &&
        kind.part === undefined &&
        Object.values(kind.fields).some(
          ({ ty }) => (ty.t === "link" || ty.t === "links") && ty.to === to,
        ),
    ).length;
  const folded = sqliteLower(text);
  const first = encodeStrings(firstWordsIn(folded));
  for (const kind of kinds) {
    const table = catalog.get(kind.name);
    const titled = table === undefined ? [] : titleColumns(kind, table);
    if (table === undefined || titled.length === 0) continue;
    // The rest of a title is only for readers who are shown it, so it decides nothing here.
    const words = `trim(${titled[0]})`;
    const under = filed(kind.name);
    const rows = yield* sql.unsafe<{ id: string }>(
      `SELECT i.id FROM ${tableOf(table.kind)} t CROSS JOIN avalon_engine_ids i ON i.rid = t.rid
       WHERE i.org_id = ? AND t.gone_at IS NULL AND length(${words}) > 2
         AND ${firstWord(titled[0]!)} IN (SELECT value FROM json_each(?))
         ${under > 0 ? "" : `AND instr(${words}, ' ') > 0`}
         AND instr(?, lower(${words})) > 0
       ORDER BY t.rid`,
      [orgId, first, folded],
    );
    for (const { id } of rows) found.push({ id, under });
  }
  return found;
});

/** Of those, the ones whose name this reader is shown, by a title that is one record's to them. */
export const titlesFor = Effect.fn("SpaceChatRefs.titlesFor")(function* (
  orgId: AvalonOrgId,
  who: Who,
  records: ReadonlyArray<TitledRecord>,
) {
  if (records.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const company = yield* (yield* spaceStore()).company(orgId);
  const { c } = company;
  const now = timeIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId)).slice(0, 16);
  const people = (ids: ReadonlyArray<string>) =>
    Effect.provideService(peopleNames(orgId, ids), SqlClient.SqlClient, sql);
  const viewer = yield* openViewer(
    { org: orgId, who, today: now.slice(0, 10), now, people },
    company,
  );
  const seen = new Map<string, RawRow>();
  for (const [name, some] of Map.groupBy(records, (one) => kindOfId(one.id))) {
    const main = c.kinds[name]?.title[0];
    if (main === undefined) continue;
    const ids = some.map((one) => one.id);
    for (const { row } of yield* viewer.rows(name, { ids }, [main, "stage"]))
      if ((row.cells[main] ?? null) !== null) seen.set(row.id, row);
  }
  const titles = yield* viewer.titles(seen.keys());
  const isOver = ({ id }: TitledRecord) => {
    const { kind, stage } = seen.get(id)!;
    return stage !== null && stageFinishes(c.kinds[kind]!, stage);
  };
  const byTitle = Map.groupBy(
    records.filter((one) => (titles.get(one.id) ?? "").trim() !== ""),
    (one) => titles.get(one.id)!.trim().toLowerCase(),
  );
  return [...byTitle.values()].flatMap((same) => {
    // Among records of one title, the one still going, then the one most is filed under.
    const open = same.filter((one) => !isOver(one));
    const going = open.length > 0 ? open : same;
    const most = Math.max(...going.map((one) => one.under));
    const best = going.filter((one) => one.under === most);
    const kind = c.kinds[kindOfId(best[0]!.id)];
    if (best.length > 1 || kind === undefined) return [];
    const title = titles.get(best[0]!.id)!.trim();
    const one = kindWords(kind.name, kind.d).one;
    return [
      { space: kind.space, kind: kind.name, id: best[0]!.id, one, title, number: null },
    ] satisfies ReadonlyArray<NamedRecord>;
  });
});
