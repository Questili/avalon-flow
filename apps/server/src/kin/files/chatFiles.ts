import {
  KinChatError,
  type KinAttachment,
  type KinChatId,
  type KinOrgId,
  KinPersonId,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { KinAttachmentStore } from "../chat/KinAttachmentStore.ts";
import { peopleBehind } from "../lead/Audience.ts";
import { accessSql } from "../people/KinAccess.ts";
import { turnSensitive } from "../work/sensitiveReads.ts";
import { load } from "./readContents.ts";
import { filesForTurn } from "./turnFiles.ts";
import type { FilesActor } from "./visibility.ts";

/**
 * Files an agent sends with a message: a copy on the message, as Send to chat gives one, but only
 * when everyone reading the turn and everyone it reaches can open the item already, so sending
 * never lets anyone open more. A person can still send it by hand, told who can't open it.
 */
type Turn = Parameters<typeof filesForTurn>[0];
const WAY_OUT =
  "An owner or co-owner can open it to them in Files, or send it by hand with Send to chat, which shows who can't open it.";
/** A refusal over files: nothing was tried, so no "couldn't reach" line follows it. */
class FilesRefusal extends KinChatError {}
// oxlint-disable-next-line effecttsgo/instance-of-schema -- the subclass, not the schema, marks it.
export const refusedOverFiles = (error: unknown) => error instanceof FilesRefusal;
export const refuseFiles = (why: string) =>
  new FilesRefusal({ reason: "not_allowed", message: `${why} Nothing was sent.` });
const refuse = refuseFiles;
const KIND: Record<string, string> = { owner: "owner", co_owner: "co-owner", member: "member" };
const person = (personId: KinPersonId): FilesActor => ({ _tag: "person", personId, ownTap: false });

/** The people a message in this chat reaches. */
export const chatPeople = Effect.fn("KinFiles.chatPeople")(function* (
  orgId: KinOrgId,
  chatId: KinChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: string }>`SELECT DISTINCT person_id AS "personId"
    FROM kin_chat_members WHERE org_id = ${orgId} AND chat_id = ${chatId}
      AND principal_kind = 'person' AND left_at IS NULL AND person_id IS NOT NULL`;
  return rows.map((row) => KinPersonId.make(row.personId));
});

/**
 * Copies `ids` for `post`, or refuses with what to do. Found as the person who asked, as Send to
 * chat finds a file for its sender, so a missing id and a hidden one read alike; with nobody
 * asking, as everyone the turn reads for. Copies the message didn't keep are removed.
 */
export const sendFiles = Effect.fn("KinFiles.sendFiles")(function* <A, E, R, E2, R2>(
  turn: Turn,
  ids: ReadonlyArray<string>,
  recipients: ReadonlyArray<KinPersonId>,
  post: (attachments: ReadonlyArray<KinAttachment>) => Effect.Effect<A, E, R>,
  kept: (posted: A) => Effect.Effect<ReadonlyArray<{ readonly id: string }>, E2, R2>,
) {
  const { files, actor } = yield* filesForTurn(turn);
  const askers = [...((yield* peopleBehind(turn))?.askers ?? [])];
  const finder = { ...actor, people: askers.length > 0 ? askers : actor.people };
  const items = [];
  for (const id of new Set(ids))
    items.push({
      id,
      ...(yield* files.get(turn.orgId, finder, { id }).pipe(
        Effect.catchIf(
          (error) => error._tag === "KinChatError" && error.reason === "not_found",
          () => refuse(`Avalon Flow couldn't find ${id} in Files.`),
        ),
      )),
    });
  const sql = yield* SqlClient.SqlClient;
  const people = yield* sql<{ personId: KinPersonId; name: string; access: string }>`
    SELECT p.person_id AS "personId", p.display_name AS name, ${sql.literal(accessSql("p"))} AS access
    FROM kin_people p WHERE p.org_id = ${turn.orgId} AND p.removed_at IS NULL
      AND p.person_id IN ${sql.in([...new Set([...actor.people, ...recipients])])}
    ORDER BY p.display_name, p.person_id`;
  // Before anything else about an item, so no one reading learns more of one they can't open.
  for (const { id } of items) {
    const shut: Array<string> = [];
    for (const one of people) {
      const [chip] = yield* files.chips(turn.orgId, person(one.personId), [id]);
      if (chip?._tag === "locked" || chip?._tag === "gone")
        shut.push(`${one.name} (${KIND[one.access] ?? one.access})`);
    }
    if (shut.length > 0)
      return yield* refuse(
        `${shut.length === 1 ? "1 person" : `${shut.length} people`} can't open ${id}: ${shut.join(", ")}. ${WAY_OUT}`,
      );
  }
  const found: Array<{ readonly id: string; readonly name: string; readonly mimeType: string }> =
    [];
  for (const { id, item, open } of items) {
    if (item.kind !== "file") return yield* refuse(`${id} is a folder: send the files in it.`);
    if (item.trashed !== undefined) return yield* refuse(`${id} is in the Bin.`);
    if (item.doc !== undefined) return yield* refuse(`${id} is a doc: name it in your words.`);
    if (open === undefined) return yield* refuse(`${id} can't be read from Files.`);
    if (open.bytes > PROVIDER_SEND_TURN_MAX_FILE_BYTES)
      return yield* refuse(`${id} is larger than a chat takes.`);
    found.push({ id, name: open.name, mimeType: open.mimeType });
  }
  const reached = people.filter((one) => recipients.includes(one.personId));
  if (
    reached.some((one) => one.access !== "owner" && one.access !== "co_owner") &&
    (yield* turnSensitive(turn.orgId, turn.wakeupId))
  )
    return yield* refuse(
      `This turn saw private information, so it sends files only to owners and co-owners. ${WAY_OUT}`,
    );
  const store = yield* Effect.serviceOption(KinAttachmentStore);
  if (Option.isNone(store))
    return yield* new KinChatError({ reason: "unavailable", message: "Files can't be sent now." });
  const copies: Array<KinAttachment> = [];
  const drop = (keep: ReadonlyArray<{ readonly id: string }>) =>
    store.value.remove(
      copies.filter((copy) => !keep.some((one) => one.id === copy.id)).map((copy) => copy.id),
    );
  const posted = yield* Effect.gen(function* () {
    for (const one of found) {
      const stored = yield* files.bytesFor(turn.orgId, finder, one.id);
      if (stored === undefined) return yield* refuse(`${one.id} can't be read from Files.`);
      const bytes = yield* load({ ...stored, mimeType: null });
      copies.push(yield* store.value.storeUpload({ ...one, bytes }));
    }
    return yield* post(copies);
  }).pipe(Effect.onError(() => drop([])));
  // Unsure which copies the message holds, it keeps them all rather than lose one it shows.
  const held = yield* kept(posted).pipe(Effect.orElseSucceed(() => copies));
  yield* drop(held);
  const names = found.filter((_, n) => held.some((one) => one.id === copies[n]?.id));
  return { posted, names: names.map((one) => one.name), kept: held.map((one) => one.id) };
});
