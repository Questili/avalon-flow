import { AvalonChatError, AvalonPersonId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { attachmentOf, type Attachment, type Prepared } from "../connections/Sending.ts";
import { capText } from "../text.ts";
import type { Lead } from "../work/leadWork.ts";
import { filesForTurn } from "./turnFiles.ts";
import { AvalonFiles } from "./AvalonFiles.ts";
import { load } from "./readContents.ts";
import type { FilesActor } from "./visibility.ts";

/**
 * A file in Files carried by outgoing mail: found, opened and read only through Files, for the
 * turn's people when the card is drawn and for the person confirming when it goes.
 */
type Files = AvalonFiles["Service"];
const refused = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

/**
 * A live file `actor` may open, as the card shows it: its name, size and the hash it holds. A file
 * Avalon made (an invoice, a saved mail attachment) goes as its document does by its own key, so every
 * check that document meets on a mail holds for it too.
 */
const attachment = Effect.fn("AvalonFiles.mailAttachment")(function* (
  files: Files,
  orgId: AvalonOrgId,
  actor: FilesActor,
  id: string,
) {
  const { item, open, path } = yield* files.get(orgId, actor, { id });
  if (item.kind !== "file")
    return yield* refused(`${item.name} is a folder; attach the files in it by their ids.`);
  if (item.trashed !== undefined)
    return yield* refused(`${item.name} is in the Bin, so it can't be attached.`);
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    sha256: string | null;
    recordId: string | null;
    docKey: string | null;
  }>`
    SELECT f.sha256, f.record_id AS "recordId", d.key AS "docKey" FROM avalon_files f
    LEFT JOIN avalon_docs d ON d.org_id = f.org_id AND d.record_id = f.record_id
    WHERE f.org_id = ${orgId} AND f.file_id = ${item.id}`;
  // The top of Files has no name of its own; a file there says none.
  const folder = path.at(-1)?.name ?? "";
  const where = {
    ...(folder === "" ? {} : { folder: capText(folder, 120) }),
    savedAt: Date.parse(item.changedAt),
  };
  if (row?.recordId != null)
    return row.docKey === null
      ? yield* refused(`${item.name} has no document behind it to attach.`)
      : { ...(yield* attachmentOf(orgId, row.docKey)), ...where };
  if (open === undefined || row?.sha256 == null)
    return yield* refused(`${item.name} can't be read from Files, so it can't be attached.`);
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
    ...where,
  } satisfies Attachment;
});

/** For the card: a file every person behind the turn may open, so a shared turn can't reach past them. */
export const mailFileForTurn = (files: Files, lead: Lead, id: string) =>
  filesForTurn(lead).pipe(
    Effect.flatMap(({ actor }) => attachment(files, lead.orgId, actor, id)),
    Effect.provideService(AvalonFiles, files),
  );

const person = (personId: string): FilesActor => ({
  _tag: "person",
  personId: AvalonPersonId.make(personId),
  ownTap: false,
});

/**
 * Why a Files item on a card can't go for `confirmer` now, or undefined. Their sight comes first:
 * someone who can't open it isn't told whether it was binned or removed.
 */
const goneFor = Effect.fnUntraced(function* (
  files: Files | undefined,
  orgId: AvalonOrgId,
  confirmer: string | null,
  one: Attachment,
) {
  if (files === undefined || confirmer === null || one.fileId === undefined)
    return { why: `${one.name} can't be read from Files here` };
  const held = yield* files.get(orgId, person(confirmer), { id: one.fileId }).pipe(Effect.option);
  if (Option.isNone(held))
    return { why: `${one.name} isn't open to the person confirming any more` };
  if (held.value.item.trashed !== undefined)
    return { why: `${one.name} is in Trash now`, next: " Restore it and ask again to send it." };
  if (held.value.open === undefined) return { why: `${one.name} can't be read from Files now` };
  return undefined;
});

/**
 * Why the Files items on the card may not go on this Confirm, or null: any one not open to the
 * person confirming, in Trash or unreadable; else `changed` when one differs from the card.
 */
export const mailFilesBlocked = Effect.fn("AvalonFiles.mailFilesBlocked")(function* (
  files: Files | undefined,
  orgId: AvalonOrgId,
  confirmer: string | null,
  prepared: Prepared,
  changed: string,
) {
  if (prepared._tag !== "email") return null;
  const ours = prepared.attachments.filter((one) => one.fileId !== undefined);
  for (const one of ours) {
    const gone = yield* goneFor(files, orgId, confirmer, one);
    if (gone !== undefined) return `${gone.why}, so nothing was sent.${gone.next ?? ""}`;
  }
  for (const one of ours) {
    const now = yield* attachment(files!, orgId, person(confirmer!), one.fileId!).pipe(
      Effect.option,
    );
    if (Option.isNone(now) || now.value.sha256 !== one.sha256) return changed;
  }
  return null;
});

/** For a card brought back: the file as the person who confirmed may open it now, else why not. */
export const mailFileFor = Effect.fnUntraced(function* (
  files: Files | undefined,
  orgId: AvalonOrgId,
  confirmer: string | null,
  one: Attachment,
) {
  const gone = yield* goneFor(files, orgId, confirmer, one);
  if (gone !== undefined) return { gone: gone.why };
  const unreadable = { gone: `${one.name} can't be read from Files now` };
  return yield* attachment(files!, orgId, person(confirmer!), one.fileId!).pipe(
    Effect.catchTags({
      AvalonChatError: () => Effect.succeed(unreadable),
      AvalonGatewayError: () => Effect.succeed(unreadable),
    }),
  );
});
/** The file's bytes as Files holds them, for the person confirming, read only up to `cap`. */
export const mailFileBytes =
  (files: Files, orgId: AvalonOrgId, confirmer: string) => (fileId: string, cap: number) =>
    Effect.gen(function* () {
      const stored = yield* files.bytesFor(orgId, person(confirmer), fileId);
      if (stored === undefined)
        return { error: "it is no longer open in Files to the person confirming" };
      if (stored.bytes > cap) return { error: `it is over ${Math.floor(cap / 1048576)} MB` };
      return { bytes: yield* load({ ...stored, mimeType: null }) };
    }).pipe(Effect.orElseSucceed(() => ({ error: "the file can't be read" })));
