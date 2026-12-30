import { textLocale } from "../../work/companyProfile.ts";
import { sha256Hex } from "../../shortHash.ts";

import { type AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import {
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts/chatAttachment";
import {
  IMAGE_DIMENSIONS_HEADER_BYTES,
  readImageDimensions,
} from "@t3tools/shared/imageDimensions";
import { BILL_PHOTO_MAX_PIXELS } from "@t3tools/shared/avalonBillPhotoSize";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as SqlClient from "effect/sql/SqlClient";

import { arrivalIdOf, mailKeyOf } from "../../arrivals/ArrivalStore.ts";
import * as AvalonBlocks from "../../blocks/AvalonBlocks.ts";
import { AvalonAttachmentStore } from "../../chat/AvalonAttachmentStore.ts";
import { connectionById, ownUntil } from "../../connections/ConnectionRows.ts";
import { AvalonConnections } from "../../connections/ConnectionsService.ts";
import {
  type MailArrival,
  type MailMessage,
  receivedAfter,
} from "../../connections/MailProvider.ts";
import { billingSenderOf, isCandidateBillFile } from "../../connections/MailSignals.ts";
import { httpsLink, mailFileType, safeMailFileName } from "../../connections/MailTools.ts";
import { cappedBackoffMs, HOUR_MS, MINUTE_MS } from "../../durations.ts";
import { isOrgPaused } from "../../lead/orgState.ts";
import { ownerLevelSql } from "../../people/AvalonAccess.ts";
import { capText } from "../../text.ts";
import { addMailBills, mailBillsReady } from "../bills.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { orgOwner } from "../../work/toolNames.ts";

const MAX_DUE = 10;
const MAX_PDFS = 5;
const CLAIM_MS = 30 * MINUTE_MS;
const SENDER_UNCONFIRMED = "Sender not confirmed by the mail server.";

type Row = {
  readonly connectionId: string;
  readonly messageId: string;
  readonly address: string;
  readonly askedBy: string | null;
  readonly tries: number;
};
type Skip =
  | "sender_failed"
  | "not_approved"
  | "unverified"
  | "same_mail"
  | "gone"
  | "removed"
  | "no_parts";
type File = Parameters<typeof addMailBills>[0]["files"][number];
type SkippedPart = { readonly name: string; readonly reason: string };

type ImageExtension = "png" | "jpg" | "webp" | "gif";
const imageExtensionOf = (mimeType: string): ImageExtension => {
  switch (mimeType.toLowerCase()) {
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    default:
      return "jpg";
  }
};

const isReadableBillMime = (mimeType: string) =>
  mimeType === "application/pdf" || isProviderSendTurnSupportedImageMimeType(mimeType);

const classifyParts = (message: MailMessage) => {
  const ordinary: Array<{ readonly id: string; readonly name: string }> = [];
  const inlineBills: Array<{ readonly id: string; readonly name: string }> = [];
  const inlineOther: Array<{ readonly id: string; readonly name: string }> = [];
  const notRead: Array<SkippedPart> = [];
  for (const part of message.body?.attachments ?? []) {
    const name = capText(safeMailFileName(part.name), 80);
    const mimeType = mailFileType(part.name);
    if (!isReadableBillMime(mimeType)) {
      notRead.push({ name, reason: "not a photo or PDF" });
      continue;
    }
    if (part.attachmentId === undefined || part.bytes === null || part.bytes <= 0) {
      notRead.push({ name, reason: "empty" });
      continue;
    }
    const maxBytes =
      mimeType === "application/pdf"
        ? PROVIDER_SEND_TURN_MAX_FILE_BYTES
        : PROVIDER_SEND_TURN_MAX_IMAGE_BYTES;
    if (part.bytes > maxBytes) {
      notRead.push({ name, reason: "too large" });
      continue;
    }
    const item = { id: part.attachmentId, name };
    if (part.inline === true) {
      (isCandidateBillFile(name, mimeType, { automated: false, subject: "" })
        ? inlineBills
        : inlineOther
      ).push(item);
    } else {
      ordinary.push(item);
    }
  }
  const hasOrdinary = ordinary.length > 0;
  const includeBody =
    !hasOrdinary &&
    inlineBills.length + inlineOther.length > 0 &&
    (message.body?.text ?? "").trim().length > 0;
  const chosen = hasOrdinary ? [...ordinary, ...inlineBills] : [...inlineBills, ...inlineOther];
  if (hasOrdinary)
    for (const part of inlineOther) notRead.push({ name: part.name, reason: "inline image" });
  const limit = includeBody ? MAX_PDFS - 1 : MAX_PDFS;
  for (const part of chosen.slice(limit))
    notRead.push({ name: part.name, reason: `past the ${MAX_PDFS}-file limit` });
  return { readable: chosen.slice(0, limit), includeBody, notRead };
};

const unreadNote = (address: string, notRead: ReadonlyArray<SkippedPart>) => {
  const prefix = `Not read from ${address}: `;
  const items: Array<string> = [];
  for (let i = 0; i < notRead.length; i++) {
    const part = notRead[i]!;
    const entry = `${part.name} (${part.reason})`;
    const left = notRead.length - i - 1;
    const tail = left === 0 ? "." : `, and ${left} more.`;
    if (prefix.length + [...items, entry].join(", ").length + tail.length <= 300) {
      items.push(entry);
    } else {
      const rest = notRead.length - items.length;
      return capText(
        `${prefix}${items.length === 0 ? `${rest} ${rest === 1 ? "file" : "files"}` : `${items.join(", ")}, and ${rest} more`}.`,
        300,
      );
    }
  }
  return `${prefix}${items.join(", ")}.`;
};

const bodyFile = (message: MailMessage, address: string, date: string) => {
  const link = httpsLink(message.webLink);
  const subject = message.subject.replace(/[\r\n]+/gu, " ");
  return new TextEncoder().encode(
    [
      `From: ${address}`,
      `Received: ${date}`,
      `Subject: ${subject}`,
      ...(link === null ? [] : [`Open the mail: ${link}`]),
      "",
      message.body?.text ?? "",
    ].join("\n"),
  );
};

export const readBillMail = Effect.fn("AvalonBillMail.readDue")(function* (
  orgId: AvalonOrgId,
  now: number,
) {
  if (yield* isOrgPaused(orgId)) return;
  const sql = yield* SqlClient.SqlClient;
  const due = yield* sql<Row>`SELECT connection_id AS "connectionId", message_id AS "messageId",
      address, asked_by_person_id AS "askedBy", tries
    FROM avalon_bill_mail WHERE org_id = ${orgId} AND state IN ('waiting', 'reading') AND next_at <= ${now}
    ORDER BY queued_at, connection_id, message_id LIMIT ${MAX_DUE}`;
  for (const row of due) {
    if (yield* isOrgPaused(orgId)) break;
    yield* readOne(orgId, row, now).pipe(
      Effect.catch(() => Effect.logWarning("Avalon bill mail read failed")),
    );
  }
});

const readOne = Effect.fn("AvalonBillMail.readOne")(function* (
  orgId: AvalonOrgId,
  row: Row,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const connections = yield* AvalonConnections;
  const store = yield* AvalonAttachmentStore;
  const { connectionId, messageId, address } = row;
  const tries = row.tries + 1;
  const byId = sql`org_id = ${orgId} AND connection_id = ${connectionId} AND message_id = ${messageId}`;
  const claimed = sql`${byId} AND state = 'reading' AND tries = ${tries}`;
  const due = sql`${byId} AND state IN ('waiting', 'reading') AND next_at <= ${now} AND tries = ${row.tries}`;
  const liveClaim = sql`SELECT 1 FROM avalon_bill_mail WHERE ${claimed}`;
  const approved = sql<{ decidedBy: string | null }>`SELECT decided_by_person_id AS "decidedBy"
    FROM avalon_bill_senders WHERE org_id = ${orgId} AND address = ${address} AND state = 'approved'`;
  // A paused or signed-out company mailbox comes back: its mail waits; only a removed one is gone.
  const mailbox = connectionById(orgId, connectionId).pipe(
    Effect.map((connection) =>
      connection === undefined || connection.personId != null
        ? ("gone" as const)
        : connection.state === "active" && connection.pausedAt === null
          ? connection
          : ("held" as const),
    ),
  );

  const skip = (reason: Skip, where = claimed) =>
    sql`UPDATE avalon_bill_mail SET state = 'skipped', reason = ${reason}, done_at = ${now}
      WHERE ${where} RETURNING reason`.pipe(
      Effect.tap((rows) =>
        rows.length === 0 || reason === "same_mail" || reason === "gone"
          ? Effect.void
          : AvalonBlocks.record({
              rule: "bill.mail_skipped",
              attempted: "bill_mail",
              place: "bills",
              orgId,
              detail: reason,
            }),
      ),
      Effect.asVoid,
    );
  const backoff = cappedBackoffMs(MINUTE_MS, tries - 1, CLAIM_MS);
  const wait = (delay: number) =>
    sql`UPDATE avalon_bill_mail SET state = 'waiting', next_at = ${now + delay} WHERE ${claimed}`.pipe(
      Effect.asVoid,
    );

  const liveAdder = (id: string | null) =>
    id === null
      ? Effect.undefined
      : sql<{ id: string }>`SELECT p.person_id AS id FROM avalon_people p
      WHERE p.org_id = ${orgId} AND p.person_id = ${id} AND p.removed_at IS NULL
        AND ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}`.pipe(
          Effect.map(([person]) =>
            person === undefined ? undefined : AvalonPersonId.make(person.id),
          ),
        );
  // The first owner-level person whose chat with the reader can take the card.
  const adderFor = Effect.fnUntraced(function* (decidedBy: string | null) {
    for (const id of [row.askedBy, decidedBy, yield* orgOwner(orgId)]) {
      const person = yield* liveAdder(id);
      if (person !== undefined && (yield* mailBillsReady(orgId, person))) return person;
    }
    return undefined;
  });

  const claim = sql.withTransaction(
    Effect.gen(function* () {
      const [sender] = yield* approved;
      if (sender === undefined) {
        yield* skip("not_approved", due);
        return false;
      }
      const box = yield* mailbox;
      if (box === "gone") {
        yield* skip("gone", due);
        return false;
      }
      if (box === "held" || (yield* adderFor(sender.decidedBy)) === undefined) {
        yield* sql`UPDATE avalon_bill_mail SET next_at = ${now + HOUR_MS} WHERE ${due}`;
        return false;
      }
      const rows = yield* sql`UPDATE avalon_bill_mail SET state = 'reading', tries = ${tries},
        next_at = ${now + CLAIM_MS} WHERE ${due} RETURNING tries`;
      return rows.length > 0;
    }),
  );

  const claimOnce = (arrival: MailArrival) =>
    sql.withTransaction(
      Effect.gen(function* () {
        if ((yield* approved).length === 0) {
          yield* skip("not_approved");
          return false;
        }
        const connection = yield* mailbox;
        if (connection === "held") {
          yield* wait(HOUR_MS);
          return false;
        }
        if (
          connection === "gone" ||
          !receivedAfter(arrival.receivedAt, yield* ownUntil(orgId, connection.accountLabel))
        ) {
          yield* skip("gone");
          return false;
        }
        const key =
          mailKeyOf(orgId, address, arrival.internetId) ??
          arrivalIdOf(orgId, connectionId, messageId);
        const [previous] = yield* sql<{ key: string | null }>`SELECT mail_key AS key
          FROM avalon_bill_mail WHERE ${claimed}`;
        if (previous === undefined) return false;
        if (previous.key !== null && previous.key !== key) {
          yield* skip("unverified");
          return false;
        }
        const rows = yield* sql`UPDATE OR IGNORE avalon_bill_mail SET mail_key = ${key}
          WHERE ${claimed} RETURNING mail_key`;
        if (rows.length > 0) return true;
        yield* skip("same_mail");
        return false;
      }),
    );

  const stored = new Set<string>();
  const save = Effect.fn("AvalonBillMail.save")(function* (
    bytes: Uint8Array,
    kind:
      | { readonly type: "file"; readonly extension: "pdf" | "txt"; readonly mimeType: string }
      | { readonly type: "image"; readonly extension: ImageExtension; readonly mimeType: string },
    date: string,
    part = "",
  ) {
    const suffix = `${part}.${kind.extension}`;
    const name = `Mail from ${address}, ${date}`.slice(0, 200 - suffix.length) + suffix;
    const id =
      kind.type === "image"
        ? yield* store.storeImage(bytes, kind.extension)
        : yield* store.storeFile(bytes, kind.extension);
    stored.add(id);
    return {
      attachment: {
        id,
        name,
        type: kind.type,
        mimeType: kind.mimeType,
        sizeBytes: bytes.byteLength,
      },
      sha256: sha256Hex(bytes),
    } satisfies File;
  }, Effect.uninterruptible);

  const write = (
    files: [File, ...Array<File>],
    at: number,
    unconfirmed: boolean,
    notes: ReadonlyArray<string>,
  ) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          if ((yield* liveClaim).length === 0) return [];
          const [sender] = yield* approved;
          if (sender === undefined) {
            yield* skip("removed");
            return [];
          }
          const box = yield* mailbox;
          if (box === "gone") {
            yield* skip("gone");
            return [];
          }
          const adder = box === "held" ? undefined : yield* adderFor(sender.decidedBy);
          const added =
            adder === undefined
              ? undefined
              : yield* addMailBills({
                  orgId,
                  adder,
                  files,
                  mail: { from: address, at },
                  ...(notes.length === 0 ? {} : { notes }),
                });
          if (added?._tag !== "added") {
            yield* wait(HOUR_MS);
            return [];
          }
          yield* sql`UPDATE avalon_bill_mail SET state = 'done', batch_id = ${added.batchId},
            reason = ${unconfirmed ? "unconfirmed" : null}, done_at = ${now}
        WHERE ${claimed}`;
          return added.keptFiles;
        }),
      )
      .pipe(
        Effect.tap((used) =>
          Effect.sync(() => {
            for (const id of used) stored.delete(id);
          }),
        ),
        Effect.uninterruptible,
      );

  const read = Effect.gen(function* () {
    const arrival = yield* connections.billHeaders(orgId, connectionId, messageId);
    if (arrival === null) return yield* skip("gone");
    const sender = billingSenderOf(arrival);
    if (sender === undefined || sender.address !== address) return yield* skip("unverified");
    // Reject failed checks before claiming `mail_key` so a forged Message-ID cannot block the real mail.
    if (sender.check === "failed") return yield* skip("sender_failed");
    if (!(yield* claimOnce(arrival))) return;
    const unconfirmed = sender.check === "not_checked";

    const message = yield* connections.billMessage(orgId, connectionId, messageId);
    if (message === null) return yield* skip("gone");
    if (
      message.providerMessageId !== messageId ||
      (message.messageId !== null &&
        arrival.internetId !== null &&
        message.messageId !== arrival.internetId)
    )
      return yield* skip("unverified");

    const at = arrival.receivedAt;
    const date = formatAvalonWhen(at, "date", {
      zone: yield* ownerZone(orgId),
      locale: yield* textLocale(orgId),
    });
    const { readable, includeBody, notRead } = classifyParts(message);
    const files: Array<File> = [];
    const saveBody = () =>
      save(
        bodyFile(message, address, date),
        { type: "file", extension: "txt", mimeType: "text/plain" },
        date,
      );
    if (includeBody) files.push(yield* saveBody());
    for (const [index, part] of readable.entries()) {
      if ((yield* liveClaim).length === 0) return;
      if ((yield* approved).length === 0) return yield* skip("removed");
      const file = yield* connections.billAttachment(orgId, connectionId, messageId, part.id);
      const ordinal = readable.length === 1 ? "" : `, ${index + 1} of ${readable.length}`;
      if (file.mimeType === "application/pdf") {
        files.push(
          yield* save(
            file.bytes,
            { type: "file", extension: "pdf", mimeType: "application/pdf" },
            date,
            ordinal,
          ),
        );
      } else if (isProviderSendTurnSupportedImageMimeType(file.mimeType)) {
        const size = readImageDimensions(file.bytes.subarray(0, IMAGE_DIMENSIONS_HEADER_BYTES));
        if (
          file.bytes.byteLength > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES ||
          (size !== null && size.width * size.height > BILL_PHOTO_MAX_PIXELS)
        ) {
          notRead.push({ name: part.name, reason: "too large" });
        } else {
          files.push(
            yield* save(
              file.bytes,
              {
                type: "image",
                extension: imageExtensionOf(file.mimeType),
                mimeType: file.mimeType,
              },
              date,
              ordinal,
            ),
          );
        }
      } else {
        notRead.push({ name: part.name, reason: "not a photo or PDF" });
      }
    }
    if (files.length === 0 && (readable.length === 0 || notRead.length > 0))
      files.push(yield* saveBody());
    const [first, ...rest] = files;
    if (first === undefined) return yield* skip("no_parts");
    const notes = [
      ...(unconfirmed ? [SENDER_UNCONFIRMED] : []),
      ...(notRead.length > 0 ? [unreadNote(address, notRead)] : []),
    ];
    yield* write([first, ...rest], at, unconfirmed, notes);
  }).pipe(
    Effect.catchTags({
      AvalonChatError: (error) => (error.reason === "not_found" ? skip("gone") : wait(backoff)),
    }),
  );

  yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      if (!(yield* claim)) return;
      // next_at is a lease while reading; the try number fences off a worker superseded after a crash.
      yield* restore(read).pipe(
        Effect.onExit((exit) =>
          store
            .remove([...stored])
            .pipe(Effect.andThen(Exit.isFailure(exit) ? wait(backoff) : Effect.void)),
        ),
      );
    }),
  );
});
