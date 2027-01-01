// oxlint-disable-next-line effecttsgo/node-builtin-import -- unique send-card ids without extra services.
import * as NodeCrypto from "node:crypto";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  type AvalonOrgId,
  AvalonPersonId,
  type AvalonSendCard,
  AvalonChoiceCardState,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonMailAddress } from "@t3tools/contracts/avalonConnections";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineLookInput,
  AvalonEngineLooks,
  AvalonEngineLooksInput,
  AvalonEnginePrintInput,
  AvalonEnginePrintMailInput,
  AvalonEnginePrintNext,
  AvalonEnginePrintMailResult,
  AvalonEnginePrintResult,
} from "@t3tools/contracts/avalonEnginePrints";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../../config.ts";
import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { personReads } from "../../chat/sharing.ts";
import { sendOptions } from "../../connections/ConnectionsService.ts";
import { mailKey } from "../../connections/mailKey.ts";
import { MAIL_TOOL, type MailProvider } from "../../connections/MailProvider.ts";
import { mailProviderOf } from "../../connections/mailProviders.ts";
import {
  choiceId,
  fromOf,
  oversize,
  PreparedJson,
  sendCard,
  type Attachment,
  type FromChoice,
  type Prepared,
  type HeldPage,
  pageShown,
  recordsOn,
} from "../../connections/Sending.ts";
import * as Operations from "../../operations/Operations.ts";
import { AvalonFiles } from "../../files/AvalonFiles.ts";
import { keepPrinted, printedAs, type PrintFacts } from "../../files/printedPages.ts";
import { logoFile } from "../../gendocs/brand.ts";
import { AvalonDocRenderer } from "../../gendocs/render.ts";
import type { Taken } from "../../gendocs/returnPath.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { AvalonAsks } from "../../questions/AvalonAsks.ts";
import { sha256Hex } from "../../shortHash.ts";
import {
  CompanyAsOf,
  companyName,
  printLooks,
  readProfile,
  setPrintLook,
  textLocale,
} from "../../work/companyProfile.ts";
import { cutLine } from "../../text.ts";
import { formatMoney } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import * as SpaceFiles from "../files/SpaceFiles.ts";
import { kindOfId } from "../engine.ts";
import { factsOfProfile } from "../service/companyFacts.ts";
import { outlinesFor } from "../service/compose.ts";
import { kindCarriesMoney, leadingAmount, systemWho } from "../service/chatRefs.ts";
import { rightsOf } from "../service/rights.ts";
import { readerThen } from "../../people/rolesBack.ts";
import { finishes, mentioned, ownTitle, standing } from "../service/shapes.ts";
import { type SpaceAsker, SpaceEngine } from "../service/SpaceEngine.ts";
import { kindWords } from "../service/words.ts";
import { numberFields } from "../serials.ts";
import { settledAs } from "../settled.ts";
import { CurrentReadSession } from "../store/readSession.ts";
import { momentOf } from "../triggers/moment.ts";
import type { C } from "../lang.ts";
import type { ListAnswer, RawRow, Who } from "../types.ts";
import { EVERYTHING, readDone } from "../waits/query.ts";
import type { PageChange } from "./changed.ts";
import { guessedLists } from "./guess.ts";
import { invoiceContactAsk } from "./invoiceContact.ts";
import { buildPrintDocument, mailToOf, saidLists, type PrintListRows } from "./layout.ts";
import { type PrintLook, styleOf } from "./look.ts";
import { numberedAt } from "./numberedAt.ts";
import { PRINT_TEMPLATE } from "./template.ts";
import { printedAmount, printOptionsOf, printsBank, printsOf } from "./words.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, AvalonChatError>;

export type StoredPrint = {
  /** The page printed, by its name in the definition. */
  readonly variant: string;
  readonly name: string;
  readonly title: string;
  /** Of all the page says, so a page that would read the same is known as the same. */
  readonly saysHash: string;
  readonly attachmentId: string;
  readonly mimeType: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly pages: number | null;
  /** Why it is the plain page, when its own look couldn't be drawn. For an agent, not a screen. */
  readonly plain: string | undefined;
};
export type RemadePage = Omit<
  Attachment,
  "entryRecordId" | "entryRev" | "bankMissing" | "printed"
> &
  Required<Pick<Attachment, "entryRev" | "printed" | "fileId">>;
/** One record's page for whoever changes how its kind looks. */
export type LookPage = {
  readonly kind: string;
  /** What the page is called, and what this record's one is. */
  readonly label: string;
  readonly title: string;
  /** The look its kind has now. */
  readonly look: PrintLook | undefined;
  readonly brand: string | null;
  readonly hasLogo: boolean;
  /** Which records keep the look they went out with: none of this kind, those that did, or this one too. */
  readonly keeps: "never" | "sent" | "this";
};

export class SpacePrints extends Context.Service<
  SpacePrints,
  {
    readonly print: (
      people: People,
      input: AvalonEnginePrintInput,
    ) => Answer<AvalonEnginePrintResult>;
    readonly mail: (
      people: People,
      input: AvalonEnginePrintMailInput,
    ) => Answer<AvalonEnginePrintMailResult>;
    /** Whether sending this record's page is the next thing, and to whom. Reads only; prints nothing. */
    readonly next: (people: People, input: AvalonEnginePrintInput) => Answer<AvalonEnginePrintNext>;
    /** The same PDF `print` gives this person, stored to be filed. */
    readonly stored: (people: People, input: AvalonEnginePrintInput) => Answer<StoredPrint>;
    /** Whether a page on a mail still says what its record's page says now. Reads only. */
    readonly isCurrent: (people: People, orgId: AvalonOrgId, attached: HeldPage) => Answer<boolean>;
    /** What happened to a mailed page's record since it was printed. Reads only. */
    readonly changeOf: (people: People, orgId: AvalonOrgId, old: HeldPage) => Answer<PageChange>;
    /** An out-of-date page printed again as this owner gets it, filed as its own mail's is. */
    readonly again: (people: People, orgId: AvalonOrgId, old: HeldPage) => Answer<RemadePage>;
    readonly lookPage: (people: People, input: AvalonEnginePrintInput) => Answer<LookPage>;
    /** The record's page in this look, saved nowhere, or why it can't be drawn. */
    readonly preview: (
      people: People,
      input: AvalonEnginePrintInput,
      look: PrintLook,
    ) => Answer<Taken | string>;
    /** The Space's pages that have a look of their own, or had one. Owners only. */
    readonly looks: (people: People, input: AvalonEngineLooksInput) => Answer<AvalonEngineLooks>;
    readonly setLook: (people: People, input: AvalonEngineLookInput) => Answer<AvalonEngineLooks>;
  }
>()("t3/avalon/spaceEngine/prints/SpacePrints") {}

const encodePrepared = Schema.encodeEffect(PreparedJson);
const decodePrepared = Schema.decodeOption(PreparedJson);
const asJson = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeCard = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonChoiceCardState));
/** What a mail card made from a printed page says made it: `print:<page>:<ask>`. */
const MADE_BY_PRINT = "print";
const decodeSendAs = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        address: Schema.String,
        name: Schema.NullOr(Schema.String),
        isDefault: Schema.Boolean,
      }),
    ),
  ),
);

const notTheirs = new AvalonChatError({ reason: "not_found", message: "You can't open this." });
const ownersOnly = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can attach a printed record to an outgoing mail.",
});
const lookOwnersOnly = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can change how pages look.",
});
const UNAVAILABLE = "Avalon Flow couldn't prepare this PDF right now. Try again.";
const unavailable = new AvalonChatError({ reason: "unavailable", message: UNAVAILABLE });
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

const settled = settledAs("Space prints failed", UNAVAILABLE);

/** Past this a PDF is no way to read a list. */
const MOST_ROWS = 2_000;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/;

type MailConnectionRow = {
  readonly connectionId: string;
  readonly kind: string;
  readonly preset: string | null;
  readonly label: string;
  readonly accountLabel: string | null;
  readonly signInGen: number;
  readonly sendAsJson: string | null;
  readonly pinDigest: string;
};

const make = Effect.gen(function* () {
  const engine = yield* SpaceEngine;
  const spaceFiles = yield* SpaceFiles.SpaceFiles;
  const renderer = yield* AvalonDocRenderer;
  const fs = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig;
  const sql = yield* SqlClient.SqlClient;
  const files = yield* Effect.serviceOption(AvalonFiles);
  const asks = yield* Effect.serviceOption(AvalonAsks);
  const chats = yield* Effect.serviceOption(AvalonChatService);
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);
  const withEnv = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(ServerConfig, config),
      withSql,
    );

  const activeMailConnections = Effect.fn("SpacePrints.mailConnections")(function* (
    orgId: AvalonOrgId,
  ) {
    const rows = yield* sql<MailConnectionRow>`SELECT c.connection_id AS "connectionId",
        c.kind, c.preset, c.label, c.account_label AS "accountLabel", c.sign_in_gen AS "signInGen",
        c.send_as_json AS "sendAsJson", t.pin_digest AS "pinDigest"
      FROM avalon_connections c
      JOIN avalon_connection_tools t
        ON t.org_id = c.org_id AND t.connection_id = c.connection_id
        AND t.tool_name = ${MAIL_TOOL.send} AND t.removed_at IS NULL
        AND t.mode IN ('ask', 'read')
      WHERE c.org_id = ${orgId} AND c.removed_at IS NULL AND c.paused_at IS NULL
        AND c.person_id IS NULL AND c.kind = 'builtin' AND c.state = 'active'
      ORDER BY c.created_at, c.connection_id`;
    return rows.flatMap((row) => {
      const provider = mailProviderOf(row);
      return provider === undefined ? [] : [{ row, provider }];
    });
  });

  /** The records this one links to that this person may open, and who there gets its invoices. */
  const addressedBy = Effect.fn("SpacePrints.addressedBy")(function* (
    asker: SpaceAsker,
    who: Who,
    c: C,
    row: RawRow,
    page: string,
  ) {
    const rights = rightsOf(c, who);
    const kind = c.kinds[row.kind]!;
    const linkedRows = new Map<string, RawRow>();
    for (const field of Object.values(kind.fields)) {
      if (field.ty.t !== "link" || !rights.reads(kind.name, field.name)) continue;
      const targetId = row.cells[field.name];
      if (typeof targetId !== "string" || linkedRows.has(targetId)) continue;
      const target = yield* asker.store.record(asker.org, who, targetId);
      if (target !== undefined) linkedRows.set(targetId, target);
    }
    // The person is chosen first: one with no address leaves To empty, whoever else there has one.
    const print = printsOf(kind.d, kind.name).get(page);
    const contact =
      page === "invoice" ? invoiceContactAsk(c, rights, kind, print, row, linkedRows) : undefined;
    if (contact === undefined) return { linkedRows, contactAddress: undefined };
    const contacts = yield* asker.store.list(asker.org, who, contact.ask);
    const [chosen, another] = contacts?.rows ?? [];
    const isOne = contacts?.next === undefined && another === undefined;
    return { linkedRows, contactAddress: isOne ? chosen?.cells[contact.address] : undefined };
  });

  /** The document of one record as this person may read it, with the company as `CompanyAsOf` has it. */
  const documentNow = Effect.fn("SpacePrints.document")(function* (
    asker: SpaceAsker,
    who: Who,
    input: AvalonEnginePrintInput,
    /** Instead of the look its kind has, or none. */
    tried?: PrintLook | null,
  ) {
    const company = yield* asker.store.company(asker.org);
    const outlines = outlinesFor(company);
    const row = yield* asker.store.record(asker.org, who, input.record);
    if (row === undefined) return yield* notTheirs;
    const outline = outlines.find((one) => one.space === input.space);
    if (outline === undefined || !outline.kinds.includes(row.kind)) return yield* notTheirs;
    const kind = company.c.kinds[row.kind];
    if (kind === undefined) return yield* notTheirs;
    const rights = rightsOf(company.c, who);
    const options = printOptionsOf(kind, rights);
    const variant =
      input.variant === undefined ? options[0] : options.find((one) => one.id === input.variant);
    if (variant === undefined) {
      const kept = [...printsOf(kind.d, kind.name).keys()];
      return yield* invalid(
        kept.length === 0
          ? "This kind isn't set up to print."
          : input.variant === undefined || kept.includes(input.variant)
            ? "This page holds things you can't open, so only someone who can may print it."
            : `No print layout "${input.variant}" exists here.${options.length === 0 ? "" : ` There is: ${options.map((one) => one.id).join(", ")}.`}`,
      );
    }

    const print = printsOf(kind.d, kind.name).get(variant.id);
    const specs =
      print === undefined
        ? guessedLists(company.c, outlines, rights, kind.name)
        : saidLists(company.c, kind, print);
    const lists: Array<PrintListRows> = [];
    const allRows: Array<RawRow> = [row];
    for (const spec of specs) {
      const rows: Array<RawRow> = [];
      let totalValue: ListAnswer["total"];
      let cursor: string | undefined;
      do {
        const listed = yield* asker.store.list(asker.org, who, {
          kind: spec.kind,
          ...(spec.listId === undefined ? {} : { list: spec.listId }),
          ...(spec.sort === undefined ? {} : { sort: spec.sort }),
          ...(cursor === undefined ? {} : { cursor }),
          linked: { field: spec.linkField, to: row.id },
          size: 200,
        });
        if (listed === undefined) break;
        rows.push(...listed.rows);
        totalValue = listed.total;
        cursor = listed.next;
        if (rows.length > MOST_ROWS)
          return yield* invalid(
            `A page takes up to ${MOST_ROWS} rows, and this has more. Nothing was printed.`,
          );
      } while (cursor !== undefined);
      allRows.push(...rows);
      lists.push({ ...spec, rows, ...(totalValue === undefined ? {} : { totalValue }) });
    }

    const { linkedRows, contactAddress } = yield* addressedBy(
      asker,
      who,
      company.c,
      row,
      variant.id,
    );
    allRows.push(...linkedRows.values());

    const { records, people: personIds, files: held } = mentioned(company.c, allRows);
    const titles = yield* asker.store.titles(asker.org, who, [...records]);
    const peopleMap = yield* asker.people([...personIds]);
    const lookup = {
      titles,
      people: peopleMap,
      files: yield* asker.store.files(asker.org, [...held]),
      home: asker.home ?? AVALON_NO_CURRENCY,
      locale: yield* textLocale(input.orgId),
    };

    const profile = yield* readProfile(input.orgId);
    const orgName = (yield* companyName(input.orgId)) ?? null;
    const { locale } = lookup;
    const zone = yield* ownerZone(input.orgId);
    const logo = profile.logo === null ? null : yield* logoFile(profile.logo);
    const logoFileName = logo === null ? null : `logo.${logo.extension}`;
    const kept = (yield* printLooks(input.orgId)).get(kind.name);
    const look = tried === undefined ? (kept?.off ? null : (kept?.look ?? null)) : tried;

    const built = buildPrintDocument({
      c: company.c,
      outlines,
      rights,
      row,
      variant,
      lists,
      linkedRows,
      contactAddress,
      lookup,
      company: {
        name: orgName,
        profile,
        details: factsOfProfile(profile),
        logoFileName,
      },
      today: asker.today,
      locale,
      zone,
      whole: look?.whole === true,
    });
    const brand = profile.brand.primaryColor;

    return {
      company,
      row,
      kind,
      variant,
      lists,
      built,
      logo,
      logoFileName,
      locale,
      zone,
      country: profile.country,
      look,
      brand,
      /** What its template reads. A page with no look says nothing of one, so it is known as the same. */
      data: look === null ? built.data : { ...built.data, look: styleOf(look, brand) },
    };
  });

  /**
   * One given out with its number says of the company, in its letterhead and in every value that reads
   * the company's details, what was so then. Until then it follows the company.
   */
  const documentFor = Effect.fn("SpacePrints.documentFor")(function* (
    asker: SpaceAsker,
    who: Who,
    input: AvalonEnginePrintInput,
    tried?: PrintLook | null,
  ) {
    const asOf = yield* numberedAt(asker.store, asker.org, input.record);
    return yield* documentNow(asker, who, input, tried).pipe(
      Effect.provideService(CompanyAsOf, asOf),
      // What a read around this one looked up of the company is of today.
      Effect.provideService(CurrentReadSession, undefined),
    );
  }, sql.withTransaction);

  /**
   * Saves an owner's PDF into the record's field that asks for this print. Anyone else's may lack
   * something, and even saying which do would tell them there is more.
   */
  const keep = Effect.fn("SpacePrints.keep")(function* (
    asker: SpaceAsker,
    input: AvalonEnginePrintInput,
    { company, row, kind, variant, built }: Effect.Success<ReturnType<typeof documentFor>>,
    pdf: { readonly bytes: Uint8Array },
    check: Effect.Effect<void, AvalonChatError>,
  ) {
    const field = Object.values(kind.fields).find((one) => one.d.print === variant.id);
    if (field === undefined || !rightsOf(company.c, asker.who).mayWith(row, "edit"))
      return yield* check;
    if (!asker.who.owner) return yield* Effect.as(check, false as const);
    return yield* spaceFiles.keepPrint(asker, company, {
      id: row.id,
      field: field.name,
      name: built.fileName,
      bytes: pdf.bytes,
      check,
    });
  });

  const drawn = (
    { today }: SpaceAsker,
    { data, logo, logoFileName, country }: Effect.Success<ReturnType<typeof documentFor>>,
  ) =>
    renderer.sheet({
      template: PRINT_TEMPLATE,
      data,
      files: logo === null ? [] : [{ name: logoFileName!, bytes: logo.bytes }],
      day: today,
      country,
    });

  const saysHashOf = (
    { built, data, logo }: Effect.Success<ReturnType<typeof documentFor>>,
    isPlain: boolean,
  ) =>
    sha256Hex(
      stableStringify({
        name: built.fileName,
        data,
        logo: logo === null ? null : sha256Hex(logo.bytes),
        ...(isPlain ? { plain: true } : {}),
      }),
    );
  /** The same without the day it was printed, which alone makes no page out of date. */
  const heldTo = (sheet: Effect.Success<ReturnType<typeof documentFor>>, isPlain: boolean) =>
    saysHashOf({ ...sheet, data: { ...sheet.data, printedOn: null } }, isPlain);

  /** What of a page a person is told of, once it changes. */
  const factsOf = ({
    company,
    lists,
    built,
    logo,
    look,
  }: Effect.Success<ReturnType<typeof documentFor>>): Omit<PrintFacts, "isPaid"> => {
    const { company: details, pay, sign, paper, printedOn: _, ...record } = built.data;
    const { totals } = record;
    const hash = (part: unknown) => sha256Hex(stableStringify(part));
    const stands = totals.findLast((one) => one.big) ?? totals.at(-1);
    return {
      amount: stands === undefined ? null : { label: stands.label, value: stands.value },
      listed: Object.fromEntries(
        lists.flatMap(({ kind, rows }) => {
          const listed = company.c.kinds[kind]!;
          return listed.part || !kindCarriesMoney(listed)
            ? []
            : [[kind, rows.map((one) => one.id)]];
        }),
      ),
      parts: {
        record: hash({ name: built.fileName, ...record }),
        company: hash({ details, pay, sign, paper, logo: logo && sha256Hex(logo.bytes) }),
        look: hash(look),
      },
    };
  };

  /** Whether it is a bill with nothing left to pay. */
  const isPaidNow = Effect.fnUntraced(function* (
    orgId: AvalonOrgId,
    { kind, row }: Effect.Success<ReturnType<typeof documentFor>>,
  ) {
    if (!printsBank(kind)) return false;
    const done = yield* readDone({
      orgId,
      who: EVERYTHING,
      moment: yield* momentOf(orgId),
      kind: row.kind,
      ids: [row.id],
    });
    return done.has(row.id);
  });

  /** Whether what the page is made of changed since: the record, or one listed on it then or now. */
  const changedSince = Effect.fn("SpacePrints.changedSince")(function* (
    org: string,
    { row, lists }: Effect.Success<ReturnType<typeof documentFor>>,
    { at, field }: NonNullable<HeldPage["since"]>,
  ) {
    const shown = [row, ...lists.flatMap((list) => list.rows)].map((one) => one.id);
    const kinds = lists.map((list) => list.kind);
    const names = (held: "was" | "became") =>
      sql`EXISTS (SELECT 1 FROM json_each(c.${sql(held)}) e WHERE e.value = ${row.id})`;
    // Keeping its own PDF is no change to it.
    const found = yield* sql`SELECT 1 FROM avalon_engine_changes c
      JOIN avalon_engine_ids i ON i.rid = c.rid
      WHERE c.org_id = ${org} AND c.at > ${at}
        AND (i.id IN (SELECT value FROM json_each(${asJson(shown)}))
          OR (substr(i.id, 1, instr(i.id, ':') - 1)
              IN (SELECT value FROM json_each(${asJson(kinds)}))
            AND (${names("was")} OR ${names("became")})))
        AND NOT (c.op = 'edit' AND i.id = ${row.id} AND NOT EXISTS (
          SELECT 1 FROM json_each(c.became) e WHERE CAST(e.key AS TEXT) NOT IN (
            SELECT CAST(f.field AS TEXT) FROM avalon_engine_fields f
            WHERE f.kind = c.kind AND f.name = ${field})))
      LIMIT 1`;
    return found.length > 0;
  });

  const inputOf = Effect.fnUntraced(function* (
    asker: SpaceAsker,
    { record, page }: Pick<HeldPage, "record" | "page">,
  ) {
    const { c } = yield* asker.store.company(asker.org);
    const space = c.kinds[kindOfId(record)]?.space;
    if (space === undefined) return yield* notTheirs;
    return {
      orgId: asker.orgId,
      space,
      record,
      ...(page === undefined ? {} : { variant: page }),
    } satisfies AvalonEnginePrintInput;
  });

  /**
   * One from before pages kept what they said is held to its record's revision, or to what changed
   * since. Read as an owner reads it, or as the person it was made for, as it was drawn: whether
   * whoever asks may open it is asked apart.
   */
  const saysTheSame = Effect.fn("SpacePrints.saysTheSame")(function* (
    asker: SpaceAsker,
    held: HeldPage,
  ) {
    const { record, says, plain, person, rev, since } = held;
    const owner = asker.who.owner ? asker.who : systemWho();
    if (says === undefined && since === undefined)
      return (yield* asker.store.record(asker.org, owner, record))?.rev === rev;
    return yield* Effect.gen(function* () {
      const personId = person === undefined ? undefined : AvalonPersonId.make(person);
      // Someone leaving changes nothing on the page made for them.
      const as =
        personId === undefined
          ? owner
          : ((yield* readerThen(asker.orgId, personId)) ??
            (yield* engine.asker([{ _tag: "person", orgId: asker.orgId, personId }], asker.orgId))
              .who);
      const input = yield* inputOf(asker, held);
      const sheet = yield* documentFor(asker, as, input, plain ? null : undefined);
      if (since !== undefined) return !(yield* changedSince(asker.org, sheet, since));
      return heldTo(sheet, plain) === says;
    }).pipe(
      // A page that can't be made any more is not the one attached.
      Effect.catchTags({ AvalonChatError: () => Effect.succeed(false) }),
    );
  });

  const isCurrent: SpacePrints["Service"]["isCurrent"] = Effect.fn("SpacePrints.isCurrent")(
    function* (people, orgId, attached) {
      return yield* saysTheSame(yield* engine.asker(people, orgId), attached);
    },
    settled,
    withEnv,
  );

  const changeOf: SpacePrints["Service"]["changeOf"] = Effect.fn("SpacePrints.changeOf")(
    function* (people, orgId, old) {
      const asker = yield* engine.asker(people, orgId);
      if (!asker.who.owner) return yield* ownersOnly;
      const sheet = yield* documentFor(asker, asker.who, yield* inputOf(asker, old));
      const { company, kind, row, lists, built } = sheet;
      const facts = factsOf(sheet);
      const was = old.facts?.amount?.value;
      const [more, another] = lists.flatMap(({ kind: name, rows }) => {
        const before = old.facts?.listed[name];
        const fresh = before && rows.filter((one) => !before.includes(one.id));
        return fresh?.length && facts.listed[name] !== undefined ? [{ name, fresh }] : [];
      });
      const addedOf = () => {
        if (more === undefined || another !== undefined) return undefined;
        const { fresh, name } = more;
        const listed = company.c.kinds[name]!;
        const { one, many } = kindWords(name, listed.d);
        if (fresh.length > 1) return { what: `${fresh.length} ${many.toLowerCase()}`, many: true };
        // A listed record holds its amounts by currency: its own is the one to say.
        const [record] = fresh;
        const cells = Object.fromEntries(
          Object.entries(record!.cells).map(([cell, held]) => [
            cell,
            typeof held === "object" && held !== null && !Array.isArray(held)
              ? ((held as Record<string, number>)[record!.currency ?? ""] ?? null)
              : held,
          ]),
        );
        const amount = leadingAmount(
          company.c,
          listed,
          { ...record!, cells },
          printedAmount(listed),
        );
        return {
          what: amount === undefined ? one : `${one} of ${formatMoney(amount)}`,
          many: false,
        };
      };
      const hasMoved = was !== undefined && was !== facts.amount?.value;
      const title = built.data.serial ?? ownTitle(kind, row.cells);
      const parts = old.facts?.parts;
      return {
        title: title === "" ? undefined : cutLine(title, 60),
        noun: kindWords(row.kind, kind.d).one.toLowerCase(),
        // A look can write the record's amounts another way, and then says nothing of the record.
        record:
          old.says === undefined ||
          (parts !== undefined &&
            parts.look === facts.parts.look &&
            parts.record !== facts.parts.record),
        company: parts !== undefined && parts.company !== facts.parts.company,
        added: addedOf(),
        now: hasMoved ? facts.amount : null,
        // Given anywhere on the page still, as an invoice's total is, it may be what the letter means.
        owed:
          hasMoved && printsBank(kind) && !stableStringify(built.data).includes(was)
            ? was
            : undefined,
        isPaid: old.facts?.isPaid === false && (yield* isPaidNow(orgId, sheet)),
      } satisfies PageChange;
    },
    settled,
    withEnv,
  );

  const renderFor = Effect.fn("SpacePrints.render")(function* (
    people: People,
    input: AvalonEnginePrintInput,
  ) {
    const asker = yield* engine.asker(people, input.orgId);
    let sheet = yield* documentFor(asker, asker.who, input);
    let rendered = yield* drawn(asker, sheet);
    let plain: string | undefined;
    if (rendered._tag !== "made" && sheet.look !== null) {
      plain = rendered.reason;
      yield* Effect.logWarning("A page's look couldn't be drawn, so it printed plain", { plain });
      sheet = yield* documentFor(asker, asker.who, input, null);
      rendered = yield* drawn(asker, sheet);
    }
    const { built, locale, zone, variant } = sheet;
    if (rendered._tag !== "made")
      return yield* new AvalonChatError({
        reason: "unavailable",
        message: `Avalon Flow couldn't build the PDF: ${rendered.reason}`,
      });
    const pdf = rendered.files.find((one) => one.mimeType === "application/pdf");
    if (pdf === undefined) return yield* unavailable;
    // Never hold a database transaction across the renderer. A part or the letterhead can
    // change without bumping this record's revision.
    const stale = invalid("This page changed while it was printing. Print it again.");
    const saysHash = saysHashOf(sheet, plain !== undefined);
    const check = Effect.fnUntraced(
      function* (revision: number) {
        const current = yield* engine.asker(people, input.orgId);
        if (current.who.owner !== asker.who.owner) return yield* stale;
        const now = yield* documentFor(
          current,
          current.who,
          input,
          plain === undefined ? undefined : null,
        );
        if (
          now.row.rev !== revision ||
          now.company.definition !== sheet.company.definition ||
          saysHashOf(now, plain !== undefined) !== saysHash ||
          stableStringify(now.built.mail) !== stableStringify(built.mail)
        )
          return yield* stale;
      },
      settled,
      withEnv,
    );
    // Kept before the PDF goes anywhere, so nothing that leaves this host is unknown to a mail.
    yield* keepPrinted(input.orgId, pdf.sha256, {
      record: input.record,
      page: variant.id,
      says: heldTo(sheet, plain !== undefined),
      plain: plain !== undefined,
      person: asker.who.owner ? undefined : asker.person.personId,
      facts: { ...factsOf(sheet), isPaid: yield* isPaidNow(input.orgId, sheet) },
    });
    const unchanged = check(sheet.row.rev);
    const kept = yield* keep(asker, input, sheet, pdf, unchanged).pipe(
      Effect.catchIf(
        (error) => error.reason === "unavailable",
        (error) =>
          Effect.andThen(
            Effect.logWarning("A print wasn't saved on its record", { error }),
            Effect.as(unchanged, false as const),
          ),
      ),
    );

    const mailConnections = asker.who.owner ? yield* activeMailConnections(input.orgId) : [];
    const canSend =
      asker.who.owner &&
      Option.isSome(files) &&
      Option.isSome(asks) &&
      Option.isSome(chats) &&
      mailConnections.length > 0;

    return {
      asker,
      variant: variant.id,
      built,
      saysHash,
      entryRev: typeof kept === "number" ? kept : sheet.row.rev,
      check,
      printed: { page: variant.id, says: heldTo(sheet, plain !== undefined) },
      plain,
      pdf,
      saved: kept === undefined ? undefined : kept !== false,
      locale,
      zone,
      mailConnections,
      canSend,
    };
  });

  const print: SpacePrints["Service"]["print"] = Effect.fn("SpacePrints.print")(
    function* (people, input) {
      const { asker, built, pdf, saved, canSend, plain } = yield* renderFor(people, input);
      return {
        name: built.fileName,
        title: built.data.heading,
        mimeType: "application/pdf" as const,
        bytes: pdf.bytes.length,
        pages: pdf.pages,
        sha256: pdf.sha256,
        pdfBase64: Buffer.from(pdf.bytes).toString("base64"),
        ...(saved === undefined ? {} : { saved }),
        ...(plain === undefined ? {} : { plain: true as const }),
        mail: { ...built.mail, canSend },
        ...(built.lacks === undefined || !asker.who.owner ? {} : { lacks: built.lacks }),
      };
    },
    settled,
    withEnv,
  );

  const stored: SpacePrints["Service"]["stored"] = Effect.fn("SpacePrints.stored")(
    function* (people, input) {
      const { variant, built, saysHash, pdf, plain } = yield* renderFor(people, input);
      return {
        variant,
        name: built.fileName,
        title: built.mail.subject,
        saysHash,
        attachmentId: yield* renderer.store(input.orgId, `print-${saysHash.slice(0, 32)}`, pdf),
        mimeType: pdf.mimeType,
        bytes: pdf.bytes.length,
        sha256: pdf.sha256,
        pages: pdf.pages,
        plain,
      };
    },
    settled,
    withEnv,
  );

  const lookPage: SpacePrints["Service"]["lookPage"] = Effect.fn("SpacePrints.lookPage")(
    function* (people, input) {
      const asker = yield* engine.asker(people, input.orgId);
      const { kind, variant, built, brand, logo } = yield* documentNow(asker, asker.who, input);
      const kept = (yield* printLooks(input.orgId)).get(kind.name);
      return {
        kind: kind.name,
        label: variant.label,
        title: built.mail.subject,
        look: kept?.off ? undefined : kept?.look,
        brand,
        hasLogo: logo !== null,
        keeps: !numberFields(kind).some((one) => one.d.at !== undefined)
          ? "never"
          : (yield* numberedAt(asker.store, asker.org, input.record)) === undefined
            ? "sent"
            : "this",
      } satisfies LookPage;
    },
    settled,
    withEnv,
  );
  const preview: SpacePrints["Service"]["preview"] = Effect.fn("SpacePrints.preview")(
    function* (people, input, look) {
      const asker = yield* engine.asker(people, input.orgId);
      const made = yield* drawn(asker, yield* documentFor(asker, asker.who, input, look));
      return made._tag === "made" ? made.files[0]! : made.reason;
    },
    settled,
    withEnv,
  );

  const looks: SpacePrints["Service"]["looks"] = Effect.fn("SpacePrints.looks")(
    function* (people, { orgId, space }) {
      const { who, store } = yield* engine.asker(people, orgId);
      if (!who.owner) return yield* lookOwnersOnly;
      const { c } = yield* store.company(orgId);
      return {
        pages: [...(yield* printLooks(orgId))].flatMap(([name, { off }]) => {
          const kind = c.kinds[name];
          if (kind?.space !== space) return [];
          const [page] = printOptionsOf(kind, rightsOf(c, who));
          return [{ kind: name, label: page?.label ?? name, on: off !== true }];
        }),
      };
    },
    settled,
    withEnv,
  );
  const setLook: SpacePrints["Service"]["setLook"] = Effect.fn("SpacePrints.setLook")(
    function* (people, { orgId, space, kind, on }) {
      const { who, person } = yield* engine.asker(people, orgId);
      if (!who.owner) return yield* lookOwnersOnly;
      const look = (yield* printLooks(orgId)).get(kind)?.look;
      if (look === undefined) return yield* invalid("This page has no look of its own.");
      const personId = AvalonPersonId.make(person.personId);
      yield* setPrintLook(orgId, personId, kind, on ? { look } : { look, off: true });
      return yield* looks(people, { orgId, space });
    },
    settled,
    withEnv,
  );

  /** What a mail's card says of the PDF: "Invoice INV/26-27/001 · ₹37,200.00". */
  const labelOfPage = ({ data }: Effect.Success<ReturnType<typeof renderFor>>["built"]) => {
    const parts = [
      data.serial ? `${data.heading} ${data.serial}` : data.heading,
      (data.totals.findLast((one) => one.big) ?? data.totals.at(-1))?.value,
    ].filter((one): one is string => one !== undefined && one !== "");
    return parts.length > 0 ? parts.join(" · ") : null;
  };

  /** Files an owner's print in the owners' Prints folder, in the transaction this runs in. */
  const filePrint = Effect.fn("SpacePrints.file")(function* (
    { own }: AvalonFiles["Service"],
    asker: SpaceAsker,
    name: string,
    tempPath: string,
  ) {
    const { orgId } = asker;
    const root = yield* own.rootOf(orgId);
    const folderId = yield* own.ensureFolder(
      orgId,
      "space_prints",
      "Prints",
      root.fileId,
      "owners",
    );
    const content = yield* own.keepStoreFile(orgId, tempPath);
    const chain = yield* own.chainOf(orgId, folderId);
    return yield* own.addFile(
      orgId,
      { _tag: "person", personId: AvalonPersonId.make(asker.person.personId), ownTap: true },
      own.newBatch(),
      chain,
      name,
      content,
      { mimeType: "application/pdf", audience: "owners" },
    );
  });
  const writtenPdf = Effect.fnUntraced(function* (bytes: Uint8Array) {
    const path = yield* fs.makeTempFileScoped({ prefix: "avalon-space-print-", suffix: ".pdf" });
    yield* fs.writeFile(path, bytes);
    return path;
  });

  const again: SpacePrints["Service"]["again"] = Effect.fn("SpacePrints.again")(
    function* (people, orgId, old) {
      if (Option.isNone(files)) return yield* unavailable;
      const caller = yield* engine.asker(people, orgId);
      if (!caller.who.owner) return yield* ownersOnly;
      const made = yield* renderFor(people, yield* inputOf(caller, old));
      const { asker, built, pdf, printed, entryRev, check, plain } = made;
      const path = yield* writtenPdf(pdf.bytes);
      const fileId = yield* check(entryRev).pipe(
        Effect.andThen(filePrint(files.value, asker, built.fileName, path)),
        sql.withTransaction,
        (effect) => files.value.own.lockedChange(orgId, effect),
      );
      return {
        key: fileId,
        recordId: fileId,
        version: 0,
        attachmentId: "",
        sha256: pdf.sha256,
        name: built.fileName,
        mimeType: "application/pdf",
        bytes: pdf.bytes.length,
        label: labelOfPage(built),
        entryRev,
        printed,
        fileId,
        ...(plain === undefined ? {} : { plain: true as const }),
      };
    },
    Effect.scoped,
    settled,
    withEnv,
  );

  const sendPlans = Effect.fnUntraced(function* (
    orgId: AvalonOrgId,
    connectionAskId: string,
    send: AvalonSendCard,
  ) {
    const catalogue = yield* Effect.promise(() => import("../../widgets/actionCatalogue.ts"));
    const host = { by: "host", orgId } as const;
    const [yes, no] = sendOptions(send);
    const buttons = [
      ["mail.send", yes.label],
      ["mail.cancel", no.label],
    ] as const;
    return yield* Effect.forEach(buttons, ([name, label]) =>
      catalogue.prepare(name, { connectionAskId }, host).pipe(
        withSql,
        Effect.map((one) => ({ plan: one.plan, label, line: one.line })),
      ),
    );
  });

  /** Making a card takes a while, and a second tap in that time has to find the first one's. */
  const mailing = yield* KeyedLock.make<string>();

  type Waiting = {
    readonly askId: string;
    readonly widgetId: AvalonWidgetId;
    readonly chatId: AvalonChatId;
    readonly fileName: string;
    readonly send: AvalonSendCard;
    /** The record, or what its page says of others such as payments, changed since. */
    readonly isOutdated: boolean;
  };
  /**
   * Only mail of `k` that every owner may read and answer: from a company mailbox, asked of the owner
   * level. One from a person's own mailbox, or asked of one person alone, is as if it never was.
   */
  const isOwnersMail = sql`EXISTS (SELECT 1 FROM avalon_connections c
      WHERE c.org_id = k.org_id AND c.connection_id = k.connection_id AND c.person_id IS NULL)
    AND EXISTS (SELECT 1 FROM avalon_asks a
      WHERE a.org_id = k.org_id AND a.widget_id = k.widget_id AND a.recipient = 'owner_level')`;
  /** Where this person finds a card: its chat, or Home while that chat is another owner's own. */
  const cardAt = Effect.fn("SpacePrints.cardAt")(function* (
    { orgId, person }: SpaceAsker,
    card: { readonly chatId: AvalonChatId; readonly widgetId: AvalonWidgetId },
  ) {
    const [read] = yield* sql`SELECT 1 FROM avalon_messages
      WHERE avalon_messages.org_id = ${orgId} AND avalon_messages.chat_id = ${card.chatId}
        AND avalon_messages.widget_id = ${card.widgetId} AND ${personReads(sql, person.personId)} LIMIT 1`;
    return { chatId: card.chatId, ...(read === undefined ? { onHome: true as const } : {}) };
  });
  /**
   * This page of a record on mails that wait to be sent, newest first, each as its card stands now:
   * a person may have changed whom it goes to.
   */
  const waitingMails = Effect.fn("SpacePrints.waitingMails")(function* (
    asker: SpaceAsker,
    row: RawRow,
    variant: string,
  ) {
    const rows = yield* sql<{
      askId: string;
      widgetId: string;
      chatId: string;
      madeBy: string;
      payload: string;
      state: string;
    }>`SELECT k.ask_id AS "askId", k.widget_id AS "widgetId", w.chat_id AS "chatId",
        k.wakeup_id AS "madeBy", k.payload_json AS payload, w.state_json AS state
      FROM avalon_connection_asks k
      JOIN avalon_widgets w ON w.org_id = k.org_id AND w.widget_id = k.widget_id
      WHERE k.org_id = ${asker.orgId} AND k.state = 'open'
        AND (k.entry_record_id = ${row.id} OR EXISTS (
          SELECT 1 FROM json_each(k.payload_json, '$.attachments') f
            JOIN avalon_printed_pages p ON p.org_id = k.org_id
              AND p.sha256 = json_extract(f.value, '$.sha256')
          WHERE p.record_id = ${row.id} AND p.page = ${variant}))
        AND k.tool_name = ${MAIL_TOOL.send} AND w.closed_at IS NULL AND ${isOwnersMail}
      ORDER BY k.proposed_at DESC, k.rowid DESC`;
    const found = rows.flatMap((one) => {
      const mail = Option.getOrUndefined(decodePrepared(one.payload));
      const send = Option.getOrUndefined(decodeCard(one.state))?.send;
      const [by, printed] = one.madeBy.split(":");
      // An agent's mail with this record's page is this page too; another page printed here isn't.
      const isOther =
        by === MADE_BY_PRINT && one.madeBy.split(":").length > 2 && printed !== variant;
      if (mail?._tag !== "email" || send === undefined || isOther) return [];
      return [
        {
          askId: one.askId,
          widgetId: AvalonWidgetId.make(one.widgetId),
          chatId: AvalonChatId.make(one.chatId),
          send,
          attachments: mail.attachments,
        },
      ];
    });
    const waiting = yield* Effect.forEach(found, ({ attachments, ...one }) =>
      Effect.gen(function* () {
        const page = attachments.find((file) => file.entryRecordId === row.id);
        if (page !== undefined) {
          const isOutdated =
            page.entryRev !== row.rev ||
            !(yield* saysTheSame(asker, pageShown({ ...page, entryRecordId: row.id })));
          return [{ ...one, fileName: page.name, isOutdated } satisfies Waiting];
        }
        // Attached by its id in Files: this page while it says the same, as an old one may be meant,
        // and with no other record's, as that is another mail.
        if ((yield* recordsOn(asker.orgId, attachments)).size !== 1) return [];
        for (const { name, sha256 } of attachments) {
          const held = (yield* printedAs(asker.orgId, sha256)).find(
            (each) => each.record === row.id && each.page === variant,
          );
          if (held !== undefined && (yield* saysTheSame(asker, { ...held, name })))
            return [{ ...one, fileName: name, isOutdated: false } satisfies Waiting];
        }
        return [];
      }),
    );
    return waiting.flat();
  });

  const next: SpacePrints["Service"]["next"] = Effect.fn("SpacePrints.next")(
    function* (people, input) {
      const nothing: AvalonEnginePrintNext = {};
      const asker = yield* engine.asker(people, input.orgId);
      const { who } = asker;
      if (!who.owner || Option.isNone(files) || Option.isNone(asks) || Option.isNone(chats))
        return nothing;
      if ((yield* activeMailConnections(input.orgId)).length === 0) return nothing;
      const { c } = yield* asker.store.company(asker.org);
      const row = yield* asker.store.record(asker.org, who, input.record);
      const kind = row === undefined ? undefined : c.kinds[row.kind];
      if (row === undefined || kind === undefined) return nothing;
      const stage = row.stage ?? "";
      // Right after its first step: later on, late, or with nothing left to do, it was given out already.
      if (kind.stages.length > 0 && kind.stages.indexOf(stage) !== 1) return nothing;
      const stands = standing(c, row, who.id, asker.now ?? asker.today);
      if (stands.late || (stands.done && !finishes(c, kind, stage))) return nothing;
      const options = printOptionsOf(kind, rightsOf(c, who));
      const page =
        input.variant === undefined ? options[0] : options.find((one) => one.id === input.variant);
      if (page === undefined) return nothing;
      // A page that can't say whom it is from is looked at first, where that is said.
      if ((yield* companyName(input.orgId)) == null) return nothing;
      const [sent] = yield* sql`SELECT 1 FROM avalon_connection_asks k
        WHERE k.org_id = ${input.orgId} AND k.entry_record_id = ${row.id}
          AND k.tool_name = ${MAIL_TOOL.send} AND k.state IN ('sending', 'sent')
          AND ${isOwnersMail} LIMIT 1`;
      if (sent !== undefined) return nothing;
      // One that waits goes to whom its own card says, whatever the record would say now.
      const waiting = (yield* waitingMails(asker, row, page.id)).find((one) => !one.isOutdated);
      if (waiting !== undefined) {
        const { to } = waiting.send;
        const at = yield* cardAt(asker, waiting);
        return to.length === 0 ? at : { ...at, to: to.join(", ") };
      }
      const to = mailToOf({
        c,
        row,
        rights: rightsOf(c, who),
        ...(yield* addressedBy(asker, who, c, row, page.id)),
      });
      return to === undefined ? nothing : { to };
    },
    settled,
    withEnv,
  );

  const mail: SpacePrints["Service"]["mail"] = Effect.fn("SpacePrints.mail")(
    function* (people, input) {
      // Check owner access and basic mail inputs before rendering the PDF so non-owners cannot
      // trigger renders or probe record existence through printMail.
      const caller = yield* engine.asker(people, input.orgId);
      if (!caller.who.owner) return yield* ownersOnly;
      if (Option.isNone(files) || Option.isNone(asks) || Option.isNone(chats))
        return yield* invalid("Email sending isn't set up on this host.");

      const cc = (input.cc ?? []).map((one) => one.trim()).filter((one) => one !== "");
      if (cc.some((addr) => !EMAIL_RE.test(addr)))
        return yield* invalid("One of the Cc email addresses isn't valid.");
      if (input.subject?.trim() === "") return yield* invalid("Add a subject line.");

      const before = yield* caller.store.record(caller.org, caller.who, input.record);
      if (before === undefined) return yield* notTheirs;
      const { c } = yield* caller.store.company(caller.org);
      const pages = printOptionsOf(c.kinds[before.kind]!, rightsOf(c, caller.who));
      const variant = input.variant ?? pages[0]?.id ?? "";
      const waiting = yield* waitingMails(caller, before, variant);
      const same = waiting.find((one) => !one.isOutdated);
      if (same !== undefined)
        return {
          ...(yield* cardAt(caller, same)),
          widgetId: same.widgetId,
          fileName: same.fileName,
          service: same.send.service,
          from: same.send.from,
        };

      const rendered = renderFor(people, {
        orgId: input.orgId,
        space: input.space,
        record: input.record,
        ...(input.variant === undefined ? {} : { variant: input.variant }),
      });
      const { asker, built, pdf, printed, entryRev, check, locale, zone, mailConnections, plain } =
        yield* rendered;
      const typed = (input.to ?? (built.mail.to === undefined ? [] : [built.mail.to]))
        .map((one) => one.trim())
        .filter((one) => one !== "");
      // A record's mistyped address leaves To for its card to ask, and never sends to only some.
      const to = typed.every((addr) => EMAIL_RE.test(addr)) ? typed : [];
      const subject = input.subject?.trim() ?? built.mail.subject;
      if (!asker.who.owner) return yield* ownersOnly;

      const chosen = mailConnections[0];
      if (chosen === undefined)
        return yield* invalid(
          "No active company mail account is connected. Connect one in Settings › Connections first.",
        );
      const lead = yield* liveLead(sql, input.orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
      if (lead === undefined)
        return yield* invalid("No active assistant chat is ready to show the send card.");

      const { row: conn, provider } = chosen;
      const sendAsOf = (r: MailConnectionRow): ReadonlyArray<AvalonMailAddress> =>
        r.sendAsJson === null ? [] : Option.getOrElse(decodeSendAs(r.sendAsJson), () => []);
      const from = fromOf(conn.accountLabel, sendAsOf(conn), null) ?? null;
      const choices: Array<FromChoice> = mailConnections.flatMap(({ row: c, provider: p }) => {
        const list = sendAsOf(c);
        const items =
          list.length > 0
            ? list
            : c.accountLabel === null
              ? []
              : [{ address: c.accountLabel, name: null, isDefault: true }];
        return items.map((item) => ({
          id: choiceId(c.connectionId, item.address),
          address: item.address,
          name: item.name,
          account: c.accountLabel ?? c.label,
          service: p.mailService,
        }));
      });

      const prepare = (fileId: string): Extract<Prepared, { _tag: "email" }> => {
        const attachment: Attachment = {
          key: fileId,
          recordId: fileId,
          version: 0,
          attachmentId: "",
          sha256: pdf.sha256,
          name: built.fileName,
          mimeType: "application/pdf",
          bytes: pdf.bytes.length,
          label: labelOfPage(built),
          entryRecordId: input.record,
          entryRev,
          printed,
          fileId,
          ...(plain === undefined ? {} : { plain: true as const }),
        };

        return {
          _tag: "email",
          from,
          to,
          cc,
          subject,
          body: input.body ?? built.mail.body,
          threadId: null,
          inReplyTo: null,
          references: null,
          attachments: [attachment],
        };
      };
      // Files ids aren't part of the MIME payload. Check its size before storing anything.
      const tooBig = oversize(provider as MailProvider, prepare(""));
      if (tooBig !== undefined) return yield* invalid(tooBig);

      const filesService = files.value;
      const tempPath = yield* writtenPdf(pdf.bytes);
      // A send card and its owners-only PDF must both be saved or neither.
      const posted = yield* Effect.gen(function* () {
        yield* check(entryRev);
        const fileId = yield* filePrint(filesService, asker, built.fileName, tempPath);

        const prepared = prepare(fileId);
        const card = sendCard({
          clock: { zone, locale },
          service: conn.label,
          mail: provider,
          account: conn.accountLabel,
          tool: MAIL_TOOL.send,
          prepared,
          choices,
        });

        const askId = `sp_${NodeCrypto.randomUUID().replaceAll("-", "").slice(0, 24)}`;
        const payload = yield* encodePrepared(prepared);
        const now = yield* Clock.currentTimeMillis;
        const chatId = AvalonChatId.make(lead.ownerChatId);
        const agentId = AvalonAgentId.make(lead.agentId);

        yield* sql`INSERT INTO avalon_connection_asks (org_id, ask_id, connection_id, tool_name,
              pin_digest, payload_json, agent_id, wakeup_id, chat_id, entry_record_id, proposed_at,
              account, sign_in_gen, outside_from, teammate_held, shared_held, asked_by, mail_key)
            VALUES (${input.orgId}, ${askId}, ${conn.connectionId}, ${MAIL_TOOL.send},
              ${conn.pinDigest}, ${payload}, ${lead.agentId}, ${`${MADE_BY_PRINT}:${variant}:${askId}`}, ${chatId}, ${input.record},
              ${now}, ${conn.accountLabel}, ${conn.signInGen}, NULL, 0, 0, NULL,
              ${mailKey(prepared.subject)})`;
        const plans = yield* sendPlans(input.orgId, askId, card.send);
        const opened = yield* asks.value
          .open({
            source: "host",
            orgId: input.orgId,
            agentId,
            askerChatId: chatId,
            to: { level: "owner" },
            about: [askId],
            clientId: `${STORED_ID.connectionAsk}${askId}`,
            render: () => ({
              question: card.question,
              detail: card.detail,
              options: sendOptions(card.send),
              plans,
              extras: { send: card.send },
            }),
          })
          .pipe(Effect.provideService(AvalonChatService, chats.value));
        const [asked] = yield* sql<{ widgetId: AvalonWidgetId; chatId: AvalonChatId }>`SELECT
              widget_id AS "widgetId", chat_id AS "chatId"
            FROM avalon_asks WHERE org_id = ${input.orgId} AND ask_id = ${opened.askId}`;
        if (asked === undefined) return yield* unavailable;
        yield* sql`UPDATE avalon_connection_asks SET widget_id = ${asked.widgetId}
            WHERE org_id = ${input.orgId} AND ask_id = ${askId} AND widget_id IS NULL`;
        // Those that wait with an older PDF give way to it, so only one can be sent.
        for (const old of waiting) {
          const reason = "Replaced by a newer copy.";
          yield* sql`UPDATE avalon_connection_asks SET state = 'stale', reason = ${reason},
                decided_at = ${now}
              WHERE org_id = ${input.orgId} AND ask_id = ${old.askId} AND state = 'open'`;
          yield* Operations.syncAskOperations(
            sql,
            input.orgId,
            [old.askId],
            "refused",
            reason,
            now,
          );
          yield* chats.value.closeReplaced({
            orgId: input.orgId,
            widgetId: old.widgetId,
            outcome: { title: "Replaced", text: "A newer copy of this mail is below." },
            by: asked.widgetId,
          });
        }
        return asked;
      }).pipe(sql.withTransaction, (effect) => filesService.own.lockedChange(input.orgId, effect));

      return {
        ...(yield* cardAt(caller, posted)),
        widgetId: posted.widgetId,
        fileName: built.fileName,
        service: provider.mailService,
        from: from?.address ?? conn.accountLabel,
      };
    },
    Effect.scoped,
    (effect, _people, input) =>
      mailing.withLock(JSON.stringify([input.orgId, input.record]), effect),
    settled,
    withEnv,
  );

  return SpacePrints.of({
    print,
    stored,
    isCurrent,
    changeOf,
    again,
    lookPage,
    preview,
    looks,
    setLook,
    mail,
    next,
  });
});

export const layer = Layer.effect(SpacePrints, make).pipe(Layer.provide(SpaceFiles.layer));
