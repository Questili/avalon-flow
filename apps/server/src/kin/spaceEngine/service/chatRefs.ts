import { KinChatError, KinOrgId, type KinPersonId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { kindOfId } from "../engine.ts";
import type { C, CKind, Field, Node } from "../lang.ts";
import { columnOf, readCatalog, tableOf } from "../store/catalog.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import type { Company, Raw, RawRow, SpaceStore, Who } from "../types.ts";
import { SpaceRecords } from "./SpaceRecords.ts";
import { kindWords } from "./words.ts";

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
export const SPACE_RECORD_ID_RE = /^[a-z][a-z0-9_]*:[1-9]\d*$/;
const SPACE_RECORD_ID_IN_TEXT_RE = /(?<![a-z0-9_:])([a-z][a-z0-9_]*:[1-9]\d*)(?![a-z0-9_:])/g;
const SERIAL_IN_TEXT_RE =
  /(?<![\w/-])(?:[A-Z][A-Z0-9]{0,7}-[1-9]\d{0,8}|[A-Z0-9-]+(?:\/[A-Z0-9-]+)+)(?![\w/-])/gi;

export const isSpaceRecordId = (value: string): boolean => SPACE_RECORD_ID_RE.test(value.trim());

export const extractSpaceRecordIds = (text: string): ReadonlyArray<string> => [
  ...new Set(Array.from(text.matchAll(SPACE_RECORD_ID_IN_TEXT_RE), (m) => m[1]!)),
];

export const extractSerialTokens = (text: string): ReadonlyArray<string> => [
  ...new Set(Array.from(text.matchAll(SERIAL_IN_TEXT_RE), (m) => m[0]!)),
];

const fallbackStores = new WeakMap<SqlClient.SqlClient, SpaceStore>();

/**
 * The company's SpaceStore: uses `SpaceRecords` when provided in context, else creates a
 * SqlSpaceStore over the active `SqlClient` so every chat, question, trigger and GitHub path reads
 * and writes the same `kin_engine_*` tables without needing `KinRecords`.
 */
export const spaceStore = Effect.fn("SpaceChatRefs.store")(function* () {
  const provided = yield* Effect.serviceOption(SpaceRecords);
  if (Option.isSome(provided)) return provided.value;
  const sql = yield* SqlClient.SqlClient;
  const cached = fallbackStores.get(sql);
  if (cached !== undefined) return cached;
  const moment = Effect.fn("SpaceChatRefs.moment")(
    function* (org: string) {
      const zone = yield* ownerZone(KinOrgId.make(org));
      return timeIn(yield* Clock.currentTimeMillis, zone).slice(0, 16);
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  );
  const home = (org: string) =>
    homeCurrency(KinOrgId.make(org)).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const created = yield* makeSqlSpaceStore({ moment, home });
  fallbackStores.set(sql, created);
  return created;
});

export const systemWho = (id = "system"): Who => ({ id, owner: true, roles: [] });

export const whoFor = Effect.fn("SpaceChatRefs.whoFor")(function* (
  orgId: KinOrgId,
  personId: KinPersonId | string,
) {
  const store = yield* spaceStore();
  const owner = yield* ownerLevel(orgId, personId as KinPersonId);
  return yield* store.who(orgId, { id: personId, owner });
});

/** Resolves an active person identity in `orgId` without importing legacy `spaces/KinSpaces.ts`. */
export const activePersonIn = Effect.fn("SpaceChatRefs.activePersonIn")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: KinOrgId,
) {
  const person = people.find((one) => one.orgId === orgId);
  if (person === undefined) {
    return yield* new KinChatError({
      reason: "not_allowed",
      message: "You are not a member of this company.",
    });
  }
  const sql = yield* SqlClient.SqlClient;
  const [here] = yield* sql`SELECT 1 AS here FROM kin_people
    WHERE org_id = ${orgId} AND person_id = ${person.personId} AND removed_at IS NULL`;
  if (here === undefined) {
    return yield* new KinChatError({
      reason: "not_allowed",
      message: "Your access to this company has ended.",
    });
  }
  return person;
});

/** Resolves a `{space, kind, id}` ref, a canonical `<kind>:<n>` id, or a serial field value. */
export const resolveRecordRef = Effect.fn("SpaceChatRefs.resolveRef")(function* (
  orgId: KinOrgId,
  input: string | SpaceRecordRef,
  givenCompany?: Company,
) {
  const store = yield* spaceStore();
  const company = givenCompany ?? (yield* store.company(orgId));
  const raw = typeof input === "string" ? input.trim() : input.id.trim();
  if (raw === "") return undefined;

  if (isSpaceRecordId(raw)) {
    const kind = typeof input === "string" ? kindOfId(raw) : input.kind;
    const cKind = company.c.kinds[kind];
    if (cKind === undefined) return undefined;
    if (typeof input !== "string" && cKind.space !== input.space) return undefined;
    const sql = yield* SqlClient.SqlClient;
    const [exists] = yield* sql<{ id: string }>`SELECT id FROM kin_engine_ids
      WHERE org_id = ${orgId} AND id = ${raw} LIMIT 1`;
    if (exists === undefined) return undefined;
    return { space: cKind.space, kind, id: raw, cKind };
  }

  // Serial field lookup across every live kind that defines a serial field.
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
         JOIN kin_engine_ids i ON i.rid = t.rid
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
  orgId: KinOrgId,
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
  orgId: KinOrgId,
  personId: KinPersonId | string,
  refOrId: string | SpaceRecordRef,
) {
  const who = yield* whoFor(orgId, personId);
  const viewed = yield* resolveRecordForViewer(orgId, who, refOrId);
  return viewed !== undefined;
});

/** The record's human title from its definition's `title` field, falling back to its id. */
export const recordTitle = (cKind: CKind, row: Pick<RawRow, "id" | "cells">): string => {
  const field = cKind.d.title;
  if (field !== undefined) {
    const value = row.cells[field];
    if (typeof value === "string" && value.trim() !== "") return value.trim();
    if (typeof value === "number") return String(value);
  }
  return row.id;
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

/** The primary single-person field that holds a record: `waits[0].on` if it names a field, else first editable `person` field. */
export const primaryHolderField = (cKind: CKind): Field | undefined => {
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
 * Evaluates a kind's `done` formula against a loaded `RawRow`. For `value` nodes, evaluates the
 * value's own formula against `row` first (so probing a candidate `stage` updates stage-derived
 * values like `finished` or `result`), falling back to the SQL-computed cell in `row.cells`.
 */
const evalRowExpr = (
  node: Node,
  row: RawRow,
  cKind: CKind,
  visiting = new Set<string>(),
): Raw | undefined => {
  switch (node.op) {
    case "lit":
      return node.v;
    case "stage":
      return row.stage;
    case "field":
      return row.cells[node.name] ?? null;
    case "value": {
      const def = cKind.values[node.name];
      if (def !== undefined && !visiting.has(node.name)) {
        const next = new Set(visiting);
        next.add(node.name);
        const computed = evalRowExpr(def.node, row, cKind, next);
        if (computed !== undefined) return computed;
      }
      return row.cells[node.name] ?? null;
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
      return typeof a === "boolean" && typeof b === "boolean" ? a && b : undefined;
    }
    case "or": {
      const a = evalRowExpr(node.a, row, cKind, visiting);
      const b = evalRowExpr(node.b, row, cKind, visiting);
      return typeof a === "boolean" && typeof b === "boolean" ? a || b : undefined;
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

/** Checks whether a record is reversed or satisfies its kind's `done` formula. */
export const isRecordDone = Effect.fn("SpaceChatRefs.isRecordDone")(function* (
  orgId: KinOrgId,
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

/**
 * Checks whether `text` names any live Space record (by `<kind>:<n>` id or serial value) that
 * `personId` may not open. Returns the offending token when one is hidden, else `undefined`.
 */
export const unreadableRecordInText = Effect.fn("SpaceChatRefs.unreadableInText")(function* (
  orgId: KinOrgId,
  personId: KinPersonId | string,
  text: string,
) {
  const tokens = [...new Set([...extractSpaceRecordIds(text), ...extractSerialTokens(text)])];
  if (tokens.length === 0) return undefined;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  if (Object.keys(company.c.kinds).length === 0) return undefined;
  const who = yield* whoFor(orgId, personId);
  if (who.owner) return undefined;
  for (const token of tokens) {
    const ref = yield* resolveRecordRef(orgId, token, company);
    if (ref === undefined) continue;
    const seen = yield* store.record(orgId, who, ref.id);
    if (seen === undefined) return token;
  }
  return undefined;
});

/** Finds every email address stored in `as: "email"` text/texts fields on `row` or on records directly linked to/from it. */
export const emailsForRecord = Effect.fn("SpaceChatRefs.emailsForRecord")(function* (
  orgId: KinOrgId,
  ref: ResolvedRecord,
  row: RawRow,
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
  collectFrom(ref.cKind, row.cells);
  const owner = systemWho();
  // Follow outgoing links one hop (and two hops for parent -> sibling contact records).
  const linkedIds = new Set<string>();
  for (const field of Object.values(ref.cKind.fields)) {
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
    const targetRow = yield* store.record(orgId, owner, id);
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
        const answer = yield* store.list(orgId, owner, {
          kind: otherKind.name,
          linked: { field: field.name, to: targetId },
          size: 50,
        });
        for (const candidate of answer?.rows ?? []) {
          if (!isRowDone(otherKind, candidate)) collectFrom(otherKind, candidate.cells);
        }
      }
    }
  }
  return [...emails];
});

/** Finds live Space records linked to a URL (in any text/texts field via FTS5, or in `kin_record_links` if that table exists). */
export const findSpaceRecordsWithUrl = Effect.fn("SpaceChatRefs.findWithUrl")(function* (
  orgId: KinOrgId,
  url: string,
  givenCompany?: Company,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const company = givenCompany ?? (yield* store.company(orgId));
  const needle = url.trim().toLowerCase();
  const candidateIds = new Set<string>();

  // 1. Any Space record whose text/texts field holds this URL (indexed by kin_engine_words).
  const tokens = needle
    .replace(/^https?:\/\//, "")
    .split(/[^a-z0-9]+/i)
    .filter((token) => token.length >= 2);
  if (tokens.length > 0) {
    const ftsQuery = tokens.map((token) => `"${token.replaceAll('"', '""')}"`).join(" AND ");
    const hits = yield* sql<{ id: string }>`SELECT DISTINCT i.id AS id
      FROM kin_engine_words w
      JOIN kin_engine_words_of o ON o.word_id = w.rowid
      JOIN kin_engine_ids i ON i.rid = o.rid
      WHERE o.org_id = ${orgId} AND kin_engine_words MATCH ${ftsQuery}`.pipe(
      Effect.orElseSucceed((): ReadonlyArray<{ readonly id: string }> => []),
    );
    for (const hit of hits) candidateIds.add(hit.id);
  }

  // 2. External link rows pointing at a Space record id (when kin_record_links exists).
  const hasLinksTable = yield* sql`SELECT 1 FROM sqlite_master
    WHERE type = 'table' AND name = 'kin_record_links' LIMIT 1`;
  if (hasLinksTable.length > 0) {
    const linked = yield* sql<{ recordId: string }>`SELECT DISTINCT record_id AS "recordId"
      FROM kin_record_links
      WHERE org_id = ${orgId} AND lower(target) = ${needle}`;
    for (const row of linked) {
      if (isSpaceRecordId(row.recordId)) candidateIds.add(row.recordId);
    }
  }

  const owner = systemWho();
  const matched: Array<ViewedRecord> = [];
  for (const id of candidateIds) {
    const kind = kindOfId(id);
    const cKind = company.c.kinds[kind];
    if (cKind === undefined) continue;
    const row = yield* store.record(orgId, owner, id);
    if (row === undefined) continue;
    // Confirm exact URL match in a text/texts cell OR in kin_record_links.
    const inCells = Object.values(cKind.fields).some((field) => {
      if (field.ty.t !== "text" && field.ty.t !== "texts") return false;
      const value = row.cells[field.name];
      if (typeof value === "string") return value.toLowerCase().includes(needle);
      if (Array.isArray(value)) {
        return value.some(
          (item) => typeof item === "string" && item.toLowerCase().includes(needle),
        );
      }
      return false;
    });
    if (inCells) {
      matched.push({ space: cKind.space, kind, id, cKind, row });
      continue;
    }
    if (hasLinksTable.length > 0) {
      const [viaLink] = yield* sql`SELECT 1 FROM kin_record_links
        WHERE org_id = ${orgId} AND record_id = ${id} AND lower(target) = ${needle} LIMIT 1`;
      if (viaLink !== undefined) {
        matched.push({ space: cKind.space, kind, id, cKind, row });
      }
    }
  }
  return matched;
});

/** Plain label for a kind in counts: `3 tasks`, `1 booking`, using the definition's `words`. */
export const kindCountLabel = (c: C, kind: string, count: number): string => {
  const cKind = c.kinds[kind];
  const words = kindWords(kind, cKind?.d);
  const noun = (count === 1 ? words.one : words.many).toLowerCase();
  return `${count} ${noun}`;
};
