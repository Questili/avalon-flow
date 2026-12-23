import { KinChatError, type KinOrgId, KinRecordId, type KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { Fragment } from "effect/sql/Statement";

import type { CKind } from "../spaceEngine/lang.ts";
import { isSpaceRecordId, resolveRecordRef, systemWho } from "../spaceEngine/service/chatRefs.ts";
import { rightsOf } from "../spaceEngine/service/rights.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { columnOf, readCatalog, tableOf } from "../spaceEngine/store/catalog.ts";
import { linksFrom } from "../access/recordLinks.ts";
import { isOwnerLevelSql } from "../people/KinAccess.ts";
import { type KinViewer, viewerOfPeople } from "../work/teamView.ts";
import { docVisible } from "./access.ts";

// The records of a Space a doc is filed under or links to, as whoever asks may open them.

/** Of these records, the ones everyone behind `viewer` may open now, each with its title. */
export const recordsOpen = Effect.fn("KinDocs.recordsOpen")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  ids: ReadonlyArray<string | null | undefined>,
) {
  const asked = [...new Set(ids)].filter(
    (id): id is string => typeof id === "string" && isSpaceRecordId(id),
  );
  const open = new Map<string, string>();
  if (asked.length === 0) return open;
  const store = yield* spaceStore();
  if (viewer._tag === "ownerLevel") return yield* store.titles(orgId, systemWho(), asked);
  const sql = yield* SqlClient.SqlClient;
  const top = yield* sql<{ id: string }>`SELECT p.person_id AS id FROM kin_people p
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))}`;
  const each = yield* Effect.forEach(viewer.people, (id) =>
    store
      .who(orgId, { id, owner: top.some((one) => one.id === id) })
      .pipe(Effect.flatMap((who) => store.titles(orgId, who, asked))),
  );
  const [first, ...rest] = each;
  for (const [id, title] of first ?? []) if (rest.every((one) => one.has(id))) open.set(id, title);
  return open;
});

/** Of these records, the ones no teammate below the owner level may open; none with no teammate. */
export const keptToOwners = Effect.fn("KinDocs.keptToOwners")(function* (
  orgId: KinOrgId,
  ids: ReadonlyArray<string | null>,
) {
  const sql = yield* SqlClient.SqlClient;
  const kept = new Set(ids.filter((id): id is string => id !== null && isSpaceRecordId(id)));
  if (kept.size === 0) return kept;
  const people = yield* sql<{ id: KinPersonId }>`SELECT p.person_id AS id FROM kin_people p
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND NOT ${sql.literal(isOwnerLevelSql("p"))}`;
  if (people.length === 0) return new Set<string>();
  for (const { id } of people)
    for (const open of (yield* recordsOpen(orgId, viewerOfPeople([id]), [...kept])).keys())
      kept.delete(open);
  return kept;
});

/** Whether every one of these people may open this doc or record of a Space now. */
export const openToAll = Effect.fn("KinDocs.openToAll")(function* (
  orgId: KinOrgId,
  people: ReadonlyArray<KinPersonId>,
  id: string,
) {
  if (people.length === 0) return false;
  if (isSpaceRecordId(id)) return (yield* recordsOpen(orgId, viewerOfPeople(people), [id])).has(id);
  return yield* docVisible(orgId, people, id);
});

/** The records of these kinds, in any Space in use, whose title passes `test`. */
const titled = Effect.fn("KinDocs.titled")(function* (
  orgId: KinOrgId,
  test: (title: Fragment) => Fragment,
  picks: (kind: CKind, all: ReadonlyArray<CKind>) => boolean = () => true,
) {
  const sql = yield* SqlClient.SqlClient;
  const company = yield* (yield* spaceStore()).company(orgId);
  const catalog = yield* readCatalog(orgId);
  const found: Array<string> = [];
  const kinds = Object.values(company.c.kinds).filter((kind) => !company.paused.has(kind.space));
  for (const kind of kinds.filter((one) => picks(one, kinds))) {
    const table = catalog.get(kind.name);
    const column = kind.title[0] === undefined ? undefined : table?.live.get(kind.title[0]);
    if (table === undefined || column?.holds !== "text") continue;
    const title = sql`lower(trim(${sql.literal(`t.${columnOf(column.field)}`)}))`;
    const rows = yield* sql<{ id: string }>`SELECT i.id
      FROM ${sql.literal(tableOf(table.kind))} t JOIN kin_engine_ids i ON i.rid = t.rid
      WHERE i.org_id = ${orgId} AND t.gone_at IS NULL
        AND ${test(title)} ORDER BY t.rid`;
    found.push(...rows.map((row) => row.id));
  }
  return found;
});

const holdsContact = (kind: CKind) =>
  Object.values(kind.fields).some((field) => field.d.as === "email" || field.d.as === "phone");

/** Whether these lowercase words name someone the company deals with: a contact, or whose it is. */
export const namesSomeoneReal = Effect.fn("KinDocs.namesSomeoneReal")(function* (
  orgId: KinOrgId,
  words: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* titled(
    orgId,
    (title) => sql`length(${title}) >= 5 AND instr(${words}, ${title}) > 0`,
    (kind, all) =>
      holdsContact(kind) ||
      all.some(
        (one) =>
          holdsContact(one) &&
          Object.values(one.fields).some(
            (field) => field.ty.t === "link" && field.ty.to === kind.name,
          ),
      ),
  );
  return found.length > 0;
});

/**
 * The record someone names, by its id, one it had before, its number or its exact title: missing
 * if they can't open it.
 */
export const recordNamed = Effect.fn("KinDocs.recordNamed")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  said: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const ref = yield* resolveRecordRef(orgId, said);
  const ids =
    ref === undefined
      ? yield* titled(orgId, (title) => sql`${title} = ${said.trim().toLowerCase()}`)
      : [ref.id];
  const titles = yield* recordsOpen(orgId, viewer, ids);
  const open = ids.flatMap((id) => {
    const title = titles.get(id);
    return title === undefined ? [] : [[id, title] as const];
  });
  if (open.length > 1)
    return yield* new KinChatError({
      reason: "invalid_state",
      message: `${open.length} records here are called ${said.trim().slice(0, 40)}: ${open
        .slice(0, 5)
        .map(([one]) => one)
        .join(", ")}${open.length > 5 ? " and more" : ""}. Name one by its id.`,
    });
  const [found] = open;
  if (found === undefined)
    return yield* new KinChatError({
      reason: "not_found",
      message: `No record ${said.trim().slice(0, 40)} here.`,
    });
  const [id, title] = found;
  return { recordId: KinRecordId.make(id), title: title === "" ? id : title };
});

/** Whether one record links to another in its Space. */
export const linksTo = (orgId: KinOrgId, from: string, to: string) =>
  linksFrom(orgId, [from]).pipe(Effect.map((links) => links.some((link) => link.to === to)));

/** Of these records, the ones this person may change: whoever may, writes the docs filed there. */
export const recordsHeld = Effect.fn("KinDocs.recordsHeld")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  ids: ReadonlyArray<string | null | undefined>,
) {
  const held = new Set<string>();
  const asked = [...new Set(ids)].filter(
    (id): id is string => typeof id === "string" && isSpaceRecordId(id),
  );
  if (asked.length === 0) return held;
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const top = yield* sql`SELECT 1 FROM kin_people p WHERE p.org_id = ${orgId}
    AND p.person_id = ${personId} AND p.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))}`;
  const who = yield* store.who(orgId, { id: personId, owner: top.length > 0 });
  const rights = rightsOf((yield* store.company(orgId)).c, who);
  for (const id of asked) {
    const row = yield* store.record(orgId, who, id);
    if (row !== undefined && rights.mayWith(row, "edit")) held.add(id);
  }
  return held;
});
