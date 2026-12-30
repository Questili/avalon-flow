import {
  AvalonChatError,
  type AvalonAttachment,
  type AvalonChatId,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import {
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts/chatAttachment";
import { isSvgAttachment } from "@t3tools/shared/image";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { liveScopes } from "../access/liveScopes.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { peopleBehind } from "../lead/Audience.ts";
import { accessSql, ownerLevelPeople } from "../people/AvalonAccess.ts";
import { sha256Hex } from "../shortHash.ts";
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
class FilesRefusal extends AvalonChatError {}
// oxlint-disable-next-line effecttsgo/instance-of-schema -- the subclass, not the schema, marks it.
export const refusedOverFiles = (error: unknown) => error instanceof FilesRefusal;
export const refuseFiles = (why: string) =>
  new FilesRefusal({ reason: "not_allowed", message: `${why} Nothing was sent.` });
const refuse = refuseFiles;
const KIND: Record<string, string> = { owner: "owner", co_owner: "co-owner", member: "member" };
const person = (personId: AvalonPersonId): FilesActor => ({
  _tag: "person",
  personId,
  ownTap: false,
});

/**
 * Everyone who reads these chats' messages now or can come to: their members, everyone below the
 * owner level in a chat's scope (`AvalonScopes.turnReach`, as a turn there reads for them), and in a
 * task's chat the owner level, who read it from its start (`syncTaskChatHistoryFloor`).
 */
const chatReaders = Effect.fn("AvalonFiles.chatReaders")(function* (
  orgId: AvalonOrgId,
  chatIds: ReadonlyArray<string>,
) {
  if (chatIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const members = yield* sql<{ personId: string }>`SELECT DISTINCT person_id AS "personId"
    FROM avalon_chat_members WHERE org_id = ${orgId} AND chat_id IN ${sql.in([...chatIds])}
      AND principal_kind = 'person' AND left_at IS NULL AND person_id IS NOT NULL`;
  const { readers } = yield* liveScopes(sql).turnReach(orgId, { people: [], chatIds });
  const tasks = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${orgId}
    AND chat_id IN ${sql.in([...chatIds])} AND task_record_id IS NOT NULL LIMIT 1`;
  const level = tasks.length === 0 ? [] : [...(yield* ownerLevelPeople(orgId))];
  return [...new Set([...members.map((row) => row.personId), ...readers, ...level])]
    .toSorted()
    .map((id) => AvalonPersonId.make(id));
});

/** The people a message in this chat reaches, now or later. */
export const chatPeople = (orgId: AvalonOrgId, chatId: AvalonChatId) =>
  chatReaders(orgId, [chatId]);

export type PreparedSendFile = {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
};

/**
 * Checks `ids` without copying bytes yet, returning their metadata and a `copy` step that copies
 * them into `AvalonAttachmentStore` only when a message will actually be posted.
 */
export const prepareSendFiles = Effect.fn("AvalonFiles.prepareSendFiles")(function* (
  turn: Turn,
  ids: ReadonlyArray<string>,
  recipients: ReadonlyArray<AvalonPersonId>,
) {
  const { files, actor } = yield* filesForTurn(turn);
  const later = yield* chatReaders(turn.orgId, (yield* peopleBehind(turn))?.chats ?? []);
  const readers = { ...actor, people: [...new Set([...actor.people, ...later])] };
  const sql = yield* SqlClient.SqlClient;
  const items = [];
  for (const id of new Set(ids)) {
    const found = yield* files.get(turn.orgId, readers, { id }).pipe(
      Effect.catchIf(
        (error) => error._tag === "AvalonChatError" && error.reason === "not_found",
        () => refuse(`Avalon Flow couldn't find ${id} in Files.`),
      ),
    );
    // The version this send checks, so it copies no other.
    const [row] = yield* sql<{ sha256: string | null }>`SELECT sha256 FROM avalon_files
      WHERE org_id = ${turn.orgId} AND file_id = ${id}`;
    items.push({ id, ...found, sha256: row?.sha256 ?? null });
  }
  const everyone = [...new Set([...readers.people, ...recipients])];
  const people = yield* sql<{ personId: AvalonPersonId; name: string; access: string }>`
    SELECT p.person_id AS "personId", p.display_name AS name, ${sql.literal(accessSql("p"))} AS access
    FROM avalon_people p WHERE p.org_id = ${turn.orgId} AND p.removed_at IS NULL
      AND p.person_id IN ${sql.in(everyone)}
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
  const found: Array<{
    readonly id: string;
    readonly name: string;
    readonly mimeType: string;
    readonly sizeBytes: number;
    readonly sha256: string | null;
  }> = [];
  for (const { id, item, open, sha256 } of items) {
    if (item.kind !== "file") return yield* refuse(`${id} is a folder: send the files in it.`);
    if (item.trashed !== undefined) return yield* refuse(`${id} is in the Bin.`);
    if (item.doc !== undefined) return yield* refuse(`${id} is a doc: name it in your words.`);
    if (open === undefined) return yield* refuse(`${id} can't be read from Files.`);
    if (open.bytes === 0) return yield* refuse(`${id} is empty: there is nothing in it to send.`);
    const picture =
      isProviderSendTurnSupportedImageMimeType(open.mimeType) &&
      !isSvgAttachment({ name: open.name, mimeType: open.mimeType });
    if (
      open.bytes >
      (picture ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES : PROVIDER_SEND_TURN_MAX_FILE_BYTES)
    )
      return yield* refuse(
        `${id} is ${picture ? "a picture " : ""}larger than a chat takes: share it from Files instead.`,
      );
    found.push({ id, name: open.name, mimeType: open.mimeType, sizeBytes: open.bytes, sha256 });
  }
  const store = yield* Effect.serviceOption(AvalonAttachmentStore);
  if (Option.isNone(store))
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Files can't be sent now.",
    });
  const checked = { ...actor, people: everyone };
  const copy = Effect.fn("AvalonFiles.copySendFiles")(function* () {
    const copies: Array<AvalonAttachment> = [];
    const drop = (keep: ReadonlyArray<{ readonly id: string }>) =>
      store.value.remove(
        copies.filter((copy) => !keep.some((one) => one.id === copy.id)).map((copy) => copy.id),
      );
    return yield* Effect.gen(function* () {
      for (const one of found) {
        // As everyone checked, and only the version checked: a change since is a refusal.
        const stored = yield* files.bytesFor(turn.orgId, checked, one.id);
        const bytes = stored === undefined ? undefined : yield* load({ ...stored, mimeType: null });
        if (bytes === undefined || one.sha256 === null || sha256Hex(bytes) !== one.sha256)
          return yield* refuse(`${one.id} changed while it was being sent: try again.`);
        copies.push(
          yield* store.value.storeUpload({ name: one.name, mimeType: one.mimeType, bytes }),
        );
      }
      // Last before the post, so a private read beside this send in the same turn counts.
      if (
        people.some(
          (one) =>
            recipients.includes(one.personId) &&
            one.access !== "owner" &&
            one.access !== "co_owner",
        ) &&
        (yield* turnSensitive(turn.orgId, turn.wakeupId))
      )
        return yield* refuse(
          `This turn saw private information, so it sends files only to owners and co-owners. ${WAY_OUT}`,
        );
      return { attachments: copies, drop };
    }).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.onError(() => drop([])),
    );
  });
  return {
    files: found.map(({ id, name, mimeType, sizeBytes }): PreparedSendFile => ({
      id,
      name,
      mimeType,
      sizeBytes,
    })),
    copy,
  };
});

/**
 * Copies `ids` for `post`, or refuses with what to do. Each is found as everyone reading the
 * turn, so an item one of them can't open answers as a missing one would; then everyone it
 * reaches must open it too. The copy is that version, read as all of them. Copies the message
 * didn't keep are removed.
 */
export const sendFiles = Effect.fn("AvalonFiles.sendFiles")(function* <A, E, R, E2, R2>(
  turn: Turn,
  ids: ReadonlyArray<string>,
  recipients: ReadonlyArray<AvalonPersonId>,
  post: (attachments: ReadonlyArray<AvalonAttachment>) => Effect.Effect<A, E, R>,
  kept: (posted: A) => Effect.Effect<ReadonlyArray<{ readonly id: string }>, E2, R2>,
) {
  const prepared = yield* prepareSendFiles(turn, ids, recipients);
  const { attachments: copies, drop } = yield* prepared.copy();
  const posted = yield* post(copies).pipe(Effect.onError(() => drop([])));
  // Unsure which copies the message holds, it keeps them all rather than lose one it shows.
  const held = yield* kept(posted).pipe(Effect.orElseSucceed(() => copies));
  yield* drop(held);
  // Only copies this call made: a retry's message may hold an earlier call's, which isn't ours.
  const ours = copies.filter((copy) => held.some((one) => one.id === copy.id));
  return {
    posted,
    names: prepared.files.filter((_, n) => ours.includes(copies[n]!)).map((one) => one.name),
    kept: ours.map((copy) => copy.id),
  };
});
