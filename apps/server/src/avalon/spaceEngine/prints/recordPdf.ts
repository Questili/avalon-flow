import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AvalonWorkerId } from "@t3tools/contracts/avalonLead";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { recordKeptToOwners } from "../../access/recordSight.ts";
import { docVisible } from "../../docs/access.ts";
import * as Docs from "../../docs/docs.ts";
import { AvalonServer } from "../../AvalonServer.ts";
import { type FileOf, isFileId, outdatedPage } from "../../connections/Sending.ts";
import { effectiveAudience, turnAsker } from "../../lead/Audience.ts";
import { shortHash } from "../../shortHash.ts";
import { capText } from "../../text.ts";
import { admitted, type Lead, viewOf, viewWriter, writerFor } from "../../work/leadWork.ts";
import { turnOf } from "../build/tools.ts";
import { manyOf } from "../build/words.ts";
import { resolveRecordRef } from "../service/chatRefs.ts";
import { rightsOf } from "../service/rights.ts";
import { PLAIN_PAGE, PRINT_DOC } from "./look.ts";
import { SpacePrints } from "./SpacePrints.ts";
import { printsBank, printsOf } from "./words.ts";

/**
 * A record's own page as a file an agent can show in its chat or put on a mail: the PDF its asker
 * would get from the Space, filed as a doc that hangs on the record.
 */

const NOT_HERE = new AvalonChatError({
  reason: "not_allowed",
  message:
    "I can't show that PDF in this chat. Whoever may open the record can make it from its page in Spaces.",
});
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "PDFs of records can't be made right now.",
});
const noRecord = (said: string) =>
  new AvalonChatError({
    reason: "not_found",
    message: `There is no record "${said}" you can open. space_find finds its id.`,
  });

export const printsHere = Effect.gen(function* () {
  const direct = yield* Effect.serviceOption(SpacePrints);
  if (Option.isSome(direct)) return direct;
  const avalon = yield* Effect.serviceOption(AvalonServer);
  return Option.flatMap(
    Option.flatMap(avalon, (one) => one.services),
    Context.getOption(SpacePrints),
  );
});

type Ask = { readonly record: string; readonly print?: string | undefined };

/** Files the record's page as it is now. A page that says what the last one did is that one. */
export const fileRecordPdf = Effect.fn("AvalonRecordPdf.file")(function* (
  lead: Lead,
  tool: string,
  input: Ask,
  answered?: Docs.Provenance["answered"],
) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, asker, build } = yield* turnOf(lead, tool, input);
  const prints = yield* printsHere;
  if (Option.isNone(prints)) return yield* unavailable;
  const ref = yield* resolveRecordRef(orgId, input.record);
  if (ref === undefined) return yield* noRecord(input.record);
  const page = yield* prints.value
    .stored([{ _tag: "person", orgId, personId: asker.personId }], {
      orgId,
      space: ref.space,
      record: ref.id,
      ...(input.print === undefined ? {} : { variant: input.print }),
    })
    .pipe(
      Effect.catchIf(
        (error) => error.reason === "not_found",
        () => Effect.fail(noRecord(input.record)),
      ),
    );
  const { c } = yield* build.store.company(orgId);
  const who = yield* build.store.who(orgId, { id: asker.personId, owner: asker.owner });
  const rights = rightsOf(c, who);
  const { fields, values } = ref.cKind;
  // A page nobody laid out holds the record and its parts, never what else is linked to it.
  const linked = printsOf(ref.cKind.d, ref.kind).size
    ? []
    : Object.values(c.kinds).flatMap((kind) =>
        kind.part || !rights.opens(kind.name)
          ? []
          : Object.values(kind.fields)
              .filter(
                ({ name, ty }) =>
                  ty.t === "link" && ty.to === ref.kind && rights.reads(kind.name, name),
              )
              .slice(0, 1)
              .map(({ name }) => ({ kind: kind.name, field: name })),
      );
  const leavesOut = (yield* Effect.forEach(linked, ({ kind, field }) =>
    build.store
      .list(orgId, who, { kind, linked: { field, to: ref.id }, size: 1 })
      .pipe(Effect.map((found) => (found?.count ? [manyOf(c.def, kind)] : []))),
  )).flat();
  const showsMoney = [
    ...Object.values(fields).map(({ name, ty }) => ({ name, ty })),
    ...Object.entries(values).map(([name, { node }]) => ({ name, ty: node.ty })),
  ].some(({ name, ty }) => ty.t === "money" && rights.reads(ref.kind, name));
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* admitted(lead, tool, input);
      const view = yield* viewOf(lead);
      const [kept] = yield* sql<{ kept: number }>`SELECT
        ${recordKeptToOwners(sql, sql`${orgId}`, sql`${ref.id}`)} AS kept`;
      const sensitive = printsBank(ref.cKind) || (view === undefined && kept?.kept === 1);
      if (view !== undefined && sensitive) return yield* NOT_HERE;
      const writer = yield* writerFor(lead);
      // Below the owner level a page may leave things out, so each person's is a doc of their own.
      const whose = view === undefined ? "print" : `print-for-${asker.personId}`;
      const { origin, last } = yield* Docs.fileOrigin(orgId, `${ref.id}:${page.variant}`, whose);
      const same = last?.says === page.saysHash;
      const jobId = AvalonWorkerId.make(
        `pr-${shortHash([orgId, origin, last?.version ?? 0, page.saysHash].join("\n"), 32)}`,
      );
      const now = yield* Clock.currentTimeMillis;
      const audience = yield* effectiveAudience(lead);
      // By this row a mail knows the record its file is of, and only who sees money opens the doc:
      // so below the owner level a page with no money on it is tied to none.
      if (!same)
        yield* sql`INSERT INTO avalon_doc_jobs (org_id, worker_id, agent_id, wakeup_id, mode,
            recipe_commit, entry_record_id, inputs_sha256, sensitive, doc_origin, worktree_path,
            branch, chat_id, audience, created_at, collected_at, removed_at, asked_by_person_id)
          VALUES (${orgId}, ${jobId}, ${lead.agentId}, ${lead.wakeupId}, 'document', '',
            ${view === undefined || showsMoney ? ref.id : null},
            ${page.saysHash}, ${sensitive ? 1 : 0}, ${origin}, '', '', ${writer.chatId ?? null},
            ${audience}, ${now}, ${now}, ${now}, ${asker.personId})`;
      const written = yield* Docs.fileVersion(
        orgId,
        view === undefined ? writer : viewWriter(writer, view),
        { ...(answered === undefined ? {} : { answered }), audience },
        {
          docOrigin: origin,
          originKey: same ? last.key : `avalon-print:${jobId}`,
          title: capText(page.title, 200),
          summary: page.plain === undefined ? "Made from its page" : PLAIN_PAGE,
          owner: { _tag: "agent", agentId: lead.agentId },
          sensitive,
          file: {
            attachmentId: page.attachmentId,
            name: page.name,
            mimeType: page.mimeType,
            bytes: page.bytes,
            sha256: page.sha256,
            pages: page.pages,
            recipe: null,
            inputsHash: page.saysHash,
            workerId: jobId,
            number: null,
            draft: false,
          },
        },
      );
      if (view !== undefined && !(yield* docVisible(orgId, view.people, written.row.recordId)))
        return yield* NOT_HERE;
      return { written, sensitive, leavesOut, plain: page.plain };
    }),
  );
});

/**
 * A mail's `attachments` with each record, and each PDF once made of one, made as it is now. In a
 * turn others read, and for a record no page is set up for, they stay as named. A file in Files
 * stays itself while it says what its record does (`fileOf` opens it for the turn).
 */
export const freshPdfs = Effect.fn("AvalonRecordPdf.fresh")(function* (
  lead: Lead,
  args: Readonly<Record<string, unknown>>,
  fileOf: FileOf,
) {
  if (!Array.isArray(args.attachments) || Option.isNone(yield* printsHere)) return args;
  if ((yield* effectiveAudience(lead)) !== "owner_only") return args;
  const sql = yield* SqlClient.SqlClient;
  const asker = yield* turnAsker(lead);
  const attachments = yield* Effect.forEach(args.attachments, (named: unknown) =>
    Effect.gen(function* () {
      if (typeof named !== "string") return named;
      let key = named;
      if (isFileId(named)) {
        // One the turn can't open is refused where the mail is prepared.
        const file = Option.getOrUndefined(yield* fileOf(named).pipe(Effect.option));
        if (file === undefined) return named;
        if (file.fileId !== undefined) {
          const old = asker === null ? undefined : yield* outdatedPage(lead.orgId, file, asker);
          if (old === undefined) return named;
          // One this turn can't make again stays as named: no mail sends it as it is.
          return yield* fileRecordPdf(lead, "avalon_connection_call", {
            record: old.record,
            print: old.page,
          }).pipe(
            Effect.map(({ written }) => written.row.key),
            Effect.orElseSucceed(() => named),
          );
        }
        key = file.key;
      }
      const [doc] = yield* sql<{ origin: string }>`SELECT origin_key AS origin FROM avalon_docs
        WHERE org_id = ${lead.orgId} AND (key = ${key} OR record_id = ${key})`;
      const made = doc === undefined ? null : PRINT_DOC.exec(doc.origin);
      if (doc !== undefined && made === null) return named;
      const ref = yield* resolveRecordRef(lead.orgId, made?.[1] ?? key);
      if (ref === undefined || printsOf(ref.cKind.d, ref.kind).size === 0) return named;
      const { written } = yield* fileRecordPdf(lead, "avalon_connection_call", {
        record: ref.id,
        print: made?.[2],
      });
      return written.row.key;
    }),
  );
  return { ...args, attachments };
});
