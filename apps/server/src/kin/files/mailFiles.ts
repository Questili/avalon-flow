import { KinChatError, KinPersonId, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import type { Attachment, Prepared } from "../connections/Sending.ts";
import type { Lead } from "../work/leadWork.ts";
import { filesForTurn } from "./agentActor.ts";
import { KinFiles } from "./KinFiles.ts";
import { load } from "./readContents.ts";
import type { FilesActor } from "./visibility.ts";

/**
 * A file in Files carried by outgoing mail: found, opened and read only through Files, for the
 * turn's people when the card is drawn and for the person confirming when it goes.
 */
type Files = KinFiles["Service"];
const SYSTEM: FilesActor = { _tag: "system" };
const refused = (message: string) => new KinChatError({ reason: "invalid_state", message });

/** A live file `actor` may open, as the card shows it: its name, size and the hash it holds. */
const attachment = Effect.fn("KinFiles.mailAttachment")(function* (
  files: Files,
  orgId: KinOrgId,
  actor: FilesActor,
  id: string,
) {
  const { item, open } = yield* files.get(orgId, actor, { id });
  if (item.kind !== "file")
    return yield* refused(`${item.name} is a folder; attach the files in it by their ids.`);
  if (item.trashed !== undefined || open === undefined)
    return yield* refused(`${item.name} is in the Bin, so it can't be attached.`);
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ sha256: string | null }>`SELECT sha256 FROM kin_files
    WHERE org_id = ${orgId} AND file_id = ${item.id}`;
  if (row?.sha256 == null) return yield* refused(`${item.name} has no stored bytes to attach.`);
  return {
    key: item.id,
    recordId: item.id,
    version: 0,
    attachmentId: "",
    sha256: row.sha256,
    name: item.name,
    mimeType: open.mimeType,
    bytes: open.bytes,
    label: null,
    entryRecordId: null,
    fileId: item.id,
  } satisfies Attachment;
});

/** For the card: a file every person behind the turn may open, so a shared turn can't reach past them. */
export const mailFileForTurn = (
  files: Files,
  lead: Lead,
  id: string,
): Effect.Effect<Attachment, KinChatError | SqlError.SqlError, SqlClient.SqlClient> =>
  filesForTurn(lead).pipe(
    Effect.flatMap(({ actor }) => attachment(files, lead.orgId, actor, id)),
    Effect.provideService(KinFiles, files),
  );

/** For a card brought back: the file as it is now, re-checked for the confirmer at the next tap. */
export const mailFileNow = (files: Files, orgId: KinOrgId, id: string) =>
  attachment(files, orgId, SYSTEM, id);

const person = (personId: string): FilesActor => ({
  _tag: "person",
  personId: KinPersonId.make(personId),
  ownTap: false,
});

/**
 * Why a Files item on the card may not go on this Confirm, or null: removed, in the Bin, not open
 * to the person confirming, or changed since the card, which says `changed` so a new card follows.
 */
export const mailFilesBlocked = Effect.fn("KinFiles.mailFilesBlocked")(function* (
  files: Files | undefined,
  orgId: KinOrgId,
  confirmer: string | null,
  prepared: Prepared,
  changed: string,
) {
  if (prepared._tag !== "email") return null;
  for (const one of prepared.attachments) {
    if (one.fileId === undefined) continue;
    if (files === undefined || confirmer === null)
      return `${one.name} can't be read from Files here, so nothing was sent.`;
    const held = yield* files.get(orgId, SYSTEM, { id: one.fileId }).pipe(Effect.option);
    if (Option.isNone(held))
      return `${one.name} was removed from Files since this card was made, so nothing was sent.`;
    if (held.value.item.trashed !== undefined || held.value.open === undefined)
      return `${one.name} is in the Bin now, so nothing was sent. Restore it and ask again to send it.`;
    if ((yield* files.bytesFor(orgId, person(confirmer), one.fileId)) === undefined)
      return `${one.name} isn't open to the person confirming any more, so nothing was sent.`;
    const now = yield* mailFileNow(files, orgId, one.fileId).pipe(Effect.option);
    if (Option.isNone(now) || now.value.sha256 !== one.sha256) return changed;
  }
  return null;
});

/** The file's bytes as Files holds them, for the person confirming, read only up to `cap`. */
export const mailFileBytes =
  (files: Files, orgId: KinOrgId, confirmer: string) => (fileId: string, cap: number) =>
    Effect.gen(function* () {
      const stored = yield* files.bytesFor(orgId, person(confirmer), fileId);
      if (stored === undefined)
        return { error: "it is no longer open in Files to the person confirming" };
      if (stored.bytes > cap) return { error: `it is over ${Math.floor(cap / 1048576)} MB` };
      return { bytes: yield* load({ ...stored, mimeType: null }) };
    }).pipe(Effect.orElseSucceed(() => ({ error: "the file can't be read" })));
