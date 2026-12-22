import { KinChatError, type KinOrgId, KinRecordId, type KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { isSpaceRecordId, resolveRecordRef, systemWho } from "../spaceEngine/service/chatRefs.ts";
import { rightsOf } from "../spaceEngine/service/rights.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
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

/** The record someone names, by its id, one it had before, or its number: missing if they can't open it. */
export const recordNamed = Effect.fn("KinDocs.recordNamed")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  said: string,
) {
  const id = (yield* resolveRecordRef(orgId, said))?.id;
  const title = id === undefined ? undefined : (yield* recordsOpen(orgId, viewer, [id])).get(id);
  if (id === undefined || title === undefined)
    return yield* new KinChatError({
      reason: "not_found",
      message: `No record ${said.trim().slice(0, 40)} here.`,
    });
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
