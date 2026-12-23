import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import { capText } from "../../../text.ts";
import {
  AvalonChatError,
  type AvalonMoney,
  type AvalonNumberingRule,
  type AvalonOrgId,
  type AvalonPartyKind,
  AvalonPersonId,
  type AvalonRecordState,
  avalonImpliedRate,
} from "@t3tools/contracts";
import { IMPORTED_SERIES, ruleProblem, seriesOf, voidEntry } from "./numbering.testkit.ts";
import { standOn } from "./receipts.testkit.ts";
import { AvalonIdentity } from "../../../chat/AvalonIdentity.ts";
import { instructionsOf, writeInstructions } from "../../../lead/agentInstructions.ts";
import { isOwnerLevelSql } from "../../../people/AvalonAccess.ts";
import { AvalonHandovers, make as makeHandovers } from "../../../people/AvalonHandovers.ts";
import { holds } from "../../../people/handoverRows.ts";
import { sectionOnFor as sectionOn } from "./AvalonShell.ts";
import { DEALS_OFF } from "./sections.ts";
import { contactAll, contactFields } from "./contactDetails.ts";
import { createAs } from "./deals.ts";
import {
  entryMatchWithExtraKeys,
  type ImportAgentInstruction,
  type ImportHandover,
  ImportHeader,
  type ImportContact,
  type ImportDeal,
  type ImportEntry,
  type ImportEntryMatch,
  type ImportList,
  type ImportPayment,
  ImportRow,
  type ImportClient,
  type ImportProject,
} from "./importFormat.testkit.ts";
import {
  clientFamily,
  type CreateInput,
  AvalonRecords,
  paymentIdFor,
  type PlainImportInput,
  recordIdFor,
  type Writer,
} from "./AvalonRecords.ts";
import {
  type FieldValue,
  fieldList,
  fieldText,
  isMoney,
  parseFields,
  shownField,
} from "./lists.ts";
import { dayIn, farAbove, issuedAfterDue, parseAmount } from "../../../work/money.ts";
import { largestIn } from "./slips.ts";
import { companyMoneyState } from "../../../work/companyProfile.ts";
import {
  byKey,
  endOfDay,
  ownerZone,
  partyKind,
  type RecordRow,
  startOfDay,
  workFailure,
} from "./recordRows.ts";
import { regionOf } from "../../../work/region.ts";
import {
  checkFields,
  defineList,
  describe,
  keyFor,
  type ListDef,
  listDef,
  numberingOf,
  type Proposal,
  proposalFor,
  startState,
  storedCategoryLabels,
  typedText,
} from "./registers.ts";
import { AvalonChatHub } from "../../../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../../../chat/AvalonChatRepository.ts";
import { AvalonRefreshObserver } from "../../../chat/AvalonRefreshHub.ts";
import {
  IMPORT_BUSY,
  notImporting,
  undoBatch,
  type ImportFill,
  type UndoReport,
} from "./importUndo.testkit.ts";

// Everything an import makes is keyed `import:<batch>:<kind>:<source>`, so a rerun makes nothing
// twice and leaves alone what someone changed since. Rows go a hundred to a transaction: a crash
// leaves whole chunks a rerun completes. A plan runs the same chunks and rolls each one back.

const CHUNK = 100;

const MAX_ROWS = 200_000;

const MAX_LINE_CHARS = 1_000_000;

const MAX_FILE_BYTES = 1_000_000_000;

const MAX_LISTED = 2_000;

const CLOSED: ReadonlyArray<AvalonRecordState> = ["done", "dropped"];

const NOT_ENTRIES = ["clients", "projects", "docs"];

/** What such an entry stands on, and its number: set here, since keys and ids differ by company. */
const TIES: Record<string, ReadonlyArray<string>> = {
  receipts: ["payment", "invoice", "number"],
  credit_notes: ["invoice", "number"],
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

const isAvalonError = Schema.is(AvalonChatError);

const COUNTRY_FIRST =
  "This row has money, and Avalon Flow records none until the company's country is chosen in Settings, Company details. Import the file again once it is.";

/** Whether a row puts money on its entry: an amount, a payment, or an amount in a field. */
const withMoney = (spec: ImportEntry, def: ListDef) =>
  spec.amount !== undefined ||
  (spec.payments ?? []).length > 0 ||
  Object.entries(spec.fields ?? {}).some(
    ([key, value]) =>
      typeof value !== "string" ||
      def.fields.some((one) => one.key === key && one.type === "money"),
  );

const decodeHeader = Schema.decodeUnknownEffect(Schema.fromJsonString(ImportHeader));

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const decodeRow = Schema.decodeUnknownEffect(ImportRow);

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

class Rollback extends Schema.TaggedError<Rollback>()("AvalonImportRollback", {}) {}

type Failure = AvalonChatError | SqlError.SqlError | Schema.SchemaError;

type Decoded =
  | { readonly line: number; readonly row: ImportRow }
  | { readonly line: number; readonly row: undefined; readonly failure: string }
  | {
      readonly line: number;
      readonly row: undefined;
      readonly extraMatchKeys: { readonly source: string | null };
    };

type Named = { readonly recordId: string; readonly key: string; readonly gstin: unknown };

type Counts = {
  create: number;
  unchanged: number;
  matched: number;
  changed: number;
  problems: number;
};

const zero = (): Counts => ({ create: 0, unchanged: 0, matched: 0, changed: 0, problems: 0 });

type Kind = "client" | "project" | "entry" | "payment" | "contact" | "deal";

const NO_DEALS_HERE =
  "Deals come in through Clients, Add, Import a file, where Avalon Flow knows who imports them.";

export type ImportProblem = {
  /** The file's line, from 1; null for the file as a whole. */
  readonly line: number | null;
  readonly kind: Kind | "file" | "list";
  readonly source: string | null;
  readonly reason: string;
};

export type ImportReport = {
  readonly batch: string;
  readonly asOf: string | null;
  /** False for a plan, which keeps nothing. */
  readonly applied: boolean;
  readonly rows: number;
  readonly lists: ReadonlyArray<{
    readonly list: string;
    readonly name: string;
    readonly action: "create" | "extend" | "exists";
    readonly adds: ReadonlyArray<string>;
  }>;
  readonly clients: Counts;
  readonly projects: Counts;
  readonly entries: Counts;
  readonly payments: Counts;
  readonly contacts: Counts;
  readonly deals: Counts;
  readonly fileProblems: number;
  /** Writes that filled empty fields or notes on records Avalon already had. */
  readonly filled: number;
  /** Entries Avalon already had that the file voids. */
  readonly voided: number;
  /** Of the clients made, how many as prospects. */
  readonly prospects: number;
  /** Imported before and changed in Avalon since: left as they are, with their payments. */
  readonly changed: ReadonlyArray<{ readonly source: string; readonly key: string }>;
  /** What the company's country calls a tax id, which a client's `gstin` holds: GSTIN in India. */
  readonly taxIdLabel: string;
  /**
   * Clients of the file named like one already in Avalon: matched to `key`, or, when both have a
   * tax id and they differ, made as a new client `made` instead.
   */
  readonly clientMatches: ReadonlyArray<{
    readonly source: string;
    readonly name: string;
    readonly key: string;
    readonly made: string | null;
  }>;
  readonly entryMatches: ReadonlyArray<{
    readonly key: string;
    readonly fields: ReadonlyArray<string>;
    /** The row voids it, or it was void already. */
    readonly void?: "voids" | "already";
  }>;
  /** What the file holds by list and currency, to check against the old system. */
  readonly money: ReadonlyArray<{
    readonly list: string;
    readonly entries: number;
    readonly total: AvalonMoney;
    readonly paid: AvalonMoney;
  }>;
  /** Open entries from before `asOf`, by list, with the oldest one's day. */
  readonly stale: ReadonlyArray<{
    readonly list: string;
    readonly open: number;
    readonly oldest: string | null;
  }>;
  readonly problems: ReadonlyArray<ImportProblem>;
  /** Problems, changed entries and matches past the ones listed. */
  readonly more: number;
  readonly handovers: {
    readonly granted: number;
    readonly alreadyHeld: number;
    readonly leftOut: number;
  };
  readonly instructions: {
    readonly written: number;
    readonly alreadySet: number;
    readonly leftOut: number;
  };
};

/** The file's lines; `fromFile` reads one from this host's disk. */
export type Lines = Stream.Stream<string, AvalonChatError>;

export type Progress = (done: number, of: number) => Effect.Effect<void>;

export type CheckedClient =
  | {
      readonly recordId: string;
      readonly key: string;
      readonly name: string;
      readonly family: AvalonPartyKind;
    }
  | { readonly distinctFrom?: string };

export type RunOptions = {
  /** CSV maps engine problems back to source rows before the report is truncated. */
  readonly onProblem?: (problem: ImportProblem) => void;
  readonly progress?: Progress | undefined;
  /** Checked in the transaction that starts the run: who may import, from stored rows. */
  readonly guard?: Effect.Effect<void, AvalonChatError, SqlClient.SqlClient> | undefined;
  /** The file's name, kept with the run for the list of earlier imports. */
  readonly file?: string | undefined;
  /** CSV has already resolved every client. Explicit New decisions carry the name the owner distinguished. */
  readonly checkedClients?: ReadonlyMap<string, CheckedClient>;
  readonly checkedContacts?: Readonly<Record<string, { readonly id: string }>> | undefined;
};

export class AvalonImport extends Context.Service<
  AvalonImport,
  {
    /** What `apply` would do, with nothing kept. */
    readonly plan: (
      orgId: AvalonOrgId,
      owner: AvalonPersonId,
      lines: Lines,
      options?: RunOptions,
    ) => Effect.Effect<ImportReport, AvalonChatError>;
    readonly apply: (
      orgId: AvalonOrgId,
      owner: AvalonPersonId,
      lines: Lines,
      options?: RunOptions,
    ) => Effect.Effect<ImportReport, AvalonChatError>;
    /** Takes a batch away: what it made that nobody changed or uses since. */
    readonly undo: (
      orgId: AvalonOrgId,
      owner: AvalonPersonId,
      batch: string,
      options: { readonly apply: boolean; readonly includeChanged: boolean },
    ) => Effect.Effect<UndoReport, AvalonChatError>;
    readonly fromFile: (path: string) => Lines;
    /** The checks, imports and undos this host is running for the org, oldest first. */
    readonly running: (orgId: AvalonOrgId) => Effect.Effect<ReadonlyArray<ImportLive>>;
  }
>()("t3/avalon/spaceEngine/movein/old/AvalonImport.testkit/AvalonImport") {}

/** A run going on in this host; an import's and an undo's own row is `seq` in `avalon_import_runs`. */
export type ImportLive = {
  readonly action: "check" | "apply" | "undo";
  readonly personId: AvalonPersonId;
  readonly startedAt: number;
  batch: string;
  file: string | null;
  seq: number | null;
  done: number;
  of: number;
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const records = yield* AvalonRecords;
  const refreshes = yield* AvalonRefreshObserver;
  const fs = yield* FileSystem.FileSystem;
  // The command line has no session: deals, whose rules are a person's, come in from the screen.
  const identity = yield* Effect.serviceOption(AvalonIdentity);
  const providedHandovers = yield* Effect.serviceOption(AvalonHandovers);
  const handovers = Option.isSome(providedHandovers)
    ? providedHandovers.value
    : yield* makeHandovers;
  // An undo that takes a discussed task away closes its chat too.
  const chatRepo = yield* Effect.serviceOption(AvalonChatRepository);
  const chatHub = yield* Effect.serviceOption(AvalonChatHub);
  const withChats = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Option.isSome(chatRepo) && Option.isSome(chatHub)
      ? effect.pipe(
          Effect.provideService(AvalonChatRepository, chatRepo.value),
          Effect.provideService(AvalonChatHub, chatHub.value),
        )
      : effect;
  const scope = yield* Scope.Scope;
  const live = new Map<AvalonOrgId, Set<ImportLive>>();

  /**
   * Runs `work` as `entry`, seen by `running` until it ends. An import or undo is refused while
   * another runs for the org, and runs on in the host's own scope: a caller that goes away, as a
   * dropped connection does, stops waiting for it but not it.
   */
  const tracked = Effect.fn("AvalonImport.tracked")(function* <A>(
    orgId: AvalonOrgId,
    entry: ImportLive,
    work: (entry: ImportLive) => Effect.Effect<A, AvalonChatError>,
  ) {
    const held = live.get(orgId) ?? new Set<ImportLive>();
    const writes = entry.action !== "check";
    if (writes && [...held].some((one) => one.action !== "check"))
      return yield* new AvalonChatError({ reason: "conflict", message: IMPORT_BUSY });
    held.add(entry);
    live.set(orgId, held);
    const body = work(entry).pipe(
      Effect.ensuring(
        Effect.suspend(() => {
          held.delete(entry);
          if (held.size === 0 && live.get(orgId) === held) live.delete(orgId);
          // One that stopped part way holds nothing: running it again may start at once.
          const letGo =
            entry.seq === null
              ? Effect.void
              : sql`UPDATE avalon_import_runs SET summary_json = json_remove(summary_json, '$.beat')
                  WHERE seq = ${entry.seq} AND finished_at IS NULL`.pipe(Effect.ignore);
          return Effect.andThen(letGo, refreshes.touch(orgId, "imports"));
        }),
      ),
    );
    if (!writes) return yield* body;
    return yield* Fiber.join(yield* Effect.forkIn(body, scope));
  });

  const run = Effect.fn("AvalonImport.run")(function* (
    orgId: AvalonOrgId,
    owner: AvalonPersonId,
    lines: Lines,
    keep: boolean,
    options: RunOptions,
    watched: ImportLive,
  ) {
    const { progress } = options;
    // A first pass, before anything is written: the header, the size, and no line too long.
    const scan = yield* Stream.runFold(
      lines,
      () => ({ rows: 0, at: 0, header: undefined as string | undefined, headerAt: -1, long: 0 }),
      (acc, text) => {
        acc.at += 1;
        if (text.length > MAX_LINE_CHARS && acc.long === 0) acc.long = acc.at;
        if (text.trim() === "") return acc;
        if (acc.header === undefined) {
          acc.header = text;
          acc.headerAt = acc.at;
        } else acc.rows += 1;
        return acc;
      },
    );
    if (scan.long > 0)
      return yield* invalid(`Line ${scan.long} is longer than a million characters.`);
    if (scan.rows > MAX_ROWS)
      return yield* invalid(
        `The file has ${scan.rows} rows; Avalon Flow takes up to ${MAX_ROWS} at a time. Split it into files with the same batch and import them in order.`,
      );
    if (scan.header === undefined) return yield* invalid("The file is empty.");
    const doc = yield* decodeHeader(scan.header).pipe(
      Effect.mapError((error) =>
        invalid(`The first line isn't an avalon-import header: ${capText(error.message, 1_000)}`),
      ),
    );
    watched.batch = doc.batch;
    watched.file = options.file ?? null;
    watched.of = scan.rows;

    const problems: Array<ImportProblem> = [];
    const handoverCounts = { granted: 0, alreadyHeld: 0, leftOut: 0 };
    const instructionCounts = { written: 0, alreadySet: 0, leftOut: 0 };
    let fileProblems = 0;
    let more = 0;
    const counts = {
      clients: zero(),
      projects: zero(),
      entries: zero(),
      payments: zero(),
      contacts: zero(),
      deals: zero(),
    };
    const SECTION = {
      client: "clients",
      project: "projects",
      entry: "entries",
      payment: "payments",
      contact: "contacts",
      deal: "deals",
    } as const;
    const problem = (
      line: number | null,
      kind: ImportProblem["kind"],
      source: string | null,
      reason: string,
    ) => {
      if (kind in SECTION) counts[SECTION[kind as Kind]].problems += 1;
      if (kind === "file") fileProblems += 1;
      const issue = { line, kind, source, reason };
      options.onProblem?.(issue);
      if (problems.length < MAX_LISTED) problems.push(issue);
      else more += 1;
      return undefined;
    };

    const writer: Writer = { actor: { _tag: "person", personId: owner }, via: "import" };
    const me = { _tag: "person" as const, personId: owner };
    const zone = yield* ownerZone(orgId);
    const now = yield* Clock.currentTimeMillis;
    const today = dayIn(now, zone);
    const originOf = (kind: Kind, source: string) => `import:${doc.batch}:${kind}:${source}`;
    const at = (value: string, end = false) =>
      DAY.test(value) ? (end ? endOfDay(value, zone) : startOfDay(value, zone)) : Date.parse(value);
    const dayOf = (value: string | undefined) =>
      value === undefined ? undefined : DAY.test(value) ? value : dayIn(Date.parse(value), zone);
    // One read for the file: it also spares each money row its own country check.
    const company = yield* companyMoneyState(orgId);
    const home = company.homeCurrency;
    // Each list's largest amount per currency, read once and raised as the file goes.
    const largest = new Map<string, bigint>();
    const slip = Effect.fn("AvalonImport.slip")(function* (
      spec: ImportEntry,
      def: ListDef,
      amount: AvalonMoney | undefined,
      pending = largest,
    ) {
      if (spec.confirmed === true) return undefined;
      if (amount !== undefined && amount.minor >= 0) {
        const slot = `${def.id}|${amount.currency}`;
        const most =
          pending.get(slot) ??
          largest.get(slot) ??
          (yield* largestIn(orgId, def.id, amount.currency));
        const far = farAbove(def.name, amount, most, home);
        if (far !== undefined) return far;
        const size = BigInt(amount.minor);
        pending.set(slot, size > most ? size : most);
      }
      return def.id === "invoices" && spec.date !== undefined && spec.due !== undefined
        ? issuedAfterDue(at(spec.date, true), at(spec.due, true), zone)
        : undefined;
    });

    // What this chunk's rows point at, read once per chunk inside its transaction and forgotten
    // when it ends: a plan's chunk is rolled back, and a later chunk reads afresh.
    const memo = {
      found: new Map<string, { recordId: string; key: string } | undefined>(),
      edited: new Set<string>(),
      /** By `lower(title)`: the first open client by key, as the one-name read below finds it. */
      named: new Map<string, Partial<Record<AvalonPartyKind, Named>>>(),
      /** Names as SQLite's `lower` writes them, so the two never disagree. */
      lowered: new Map<string, string>(),
      people: new Map<string, string | undefined>(),
    };
    const forget = () => {
      memo.found.clear();
      memo.edited.clear();
      memo.named.clear();
      memo.lowered.clear();
      memo.people.clear();
    };
    /** An open client named `name` but for case, first by key. */
    const sameNamed = Effect.fn("AvalonImport.sameNamed")(function* (
      name: string,
      family: AvalonPartyKind,
    ) {
      const lower = memo.lowered.get(name);
      if (lower !== undefined && memo.named.has(lower)) return memo.named.get(lower)?.[family];
      const [same] = yield* sql<Named>`SELECT
          record_id AS "recordId", key, json_extract(fields_json, '$.gstin') AS gstin
        FROM avalon_records WHERE org_id = ${orgId} AND register_id = 'clients'
          AND state NOT IN ${sql.in(CLOSED)} AND lower(title) = lower(${name})
          AND ${clientFamily(sql, sql`category`)} = ${family}
          ORDER BY +key LIMIT 1`;
      return same;
    });
    /** A client this chunk made, which the one-name read would find from now on. */
    const namedNow = (row: RecordRow) => {
      if (CLOSED.includes(row.state)) return;
      const lower = memo.lowered.get(row.title);
      // A title not lowered ahead: every name is read again rather than guessed.
      if (lower === undefined) return memo.named.clear();
      const matches = memo.named.get(lower);
      if (!matches) return;
      const family = partyKind(row.category);
      const held = matches[family];
      if (held === undefined || row.key < held.key)
        matches[family] = {
          recordId: row.recordId,
          key: row.key,
          gstin: parseFields(row.fieldsJson).gstin ?? null,
        };
    };
    const found = Effect.fn("AvalonImport.found")(function* (originKey: string) {
      if (memo.found.has(originKey)) return memo.found.get(originKey);
      const [row] = yield* sql<{ recordId: string; key: string }>`SELECT record_id AS "recordId",
          key FROM avalon_records WHERE org_id = ${orgId} AND origin_key = ${originKey}`;
      if (row !== undefined) {
        const others = yield* sql`SELECT 1 FROM avalon_record_changes
          WHERE org_id = ${orgId} AND record_id = ${row.recordId} AND via <> 'import' LIMIT 1`;
        if (others.length > 0) memo.edited.add(row.recordId);
      }
      memo.found.set(originKey, row);
      return row;
    });
    const made = (originKey: string, row: { readonly recordId: string; readonly key: string }) => {
      memo.found.set(originKey, { recordId: row.recordId, key: row.key });
    };
    const changed: Array<{ source: string; key: string }> = [];
    const entryMatches: Array<ImportReport["entryMatches"][number]> = [];
    const clientMatches: Array<ImportReport["clientMatches"][number]> = [];
    const matchedClient = (match: ImportReport["clientMatches"][number]) => {
      if (clientMatches.length < MAX_LISTED) clientMatches.push(match);
      else more += 1;
    };
    /** Made by an earlier run; `edited` when anyone but an import has changed it since. */
    const existing = Effect.fn("AvalonImport.existing")(function* (
      kind: "client" | "project" | "entry" | "contact" | "deal",
      source: string,
      tally: boolean,
    ) {
      const row = yield* found(originOf(kind, source));
      if (row === undefined) return undefined;
      const edited = memo.edited.has(row.recordId);
      if (tally) {
        counts[SECTION[kind]][edited ? "changed" : "unchanged"] += 1;
        if (edited) {
          if (changed.length < MAX_LISTED) changed.push({ source, key: row.key });
          else more += 1;
        }
      }
      return { ...row, edited };
    });

    // Lists are made or added to, never narrowed; a plan makes them again in every chunk.
    const listReport: Array<ImportReport["lists"][number]> = [];
    const failedLists = new Set<string>();
    const defs = new Map<string, ListDef>();
    const listStep = Effect.fn("AvalonImport.list")(function* (spec: ImportList) {
      const def = yield* listDef(orgId, spec.list);
      if (def === undefined) {
        if (spec.template !== undefined && spec.template !== spec.list)
          return yield* invalid(`A list from the ${spec.template} template is ${spec.template}.`);
        const { list: id, ...asked } = spec;
        const made = yield* proposalFor(orgId, { ...asked, id });
        if (made._tag !== "new") return yield* invalid(`${spec.list} can't be made.`);
        const wrong = spec.numbering === undefined ? undefined : ruleProblem(spec.numbering);
        if (wrong !== undefined) return yield* invalid(wrong);
        if (spec.payments === true && !made.definition.amount)
          return yield* invalid(`${made.name} has no amounts, so nothing to pay over time.`);
        const categoryLabels = storedCategoryLabels(made.id, {
          ...made.definition.categoryLabels,
          ...spec.categoryLabels,
        });
        const proposal: Proposal = {
          ...made,
          definition: {
            ...made.definition,
            ...(Object.keys(categoryLabels).length === 0 ? {} : { categoryLabels }),
            ...(spec.payments === true ? { payments: true as const } : {}),
            ...(spec.numbering === undefined ? {} : { numbering: spec.numbering }),
          },
        };
        yield* defineList(orgId, proposal, now);
        return {
          list: spec.list,
          name: proposal.name,
          action: "create" as const,
          adds: proposal.definition.fields.map((one) => one.label),
        };
      }
      if (def.builtIn !== null) {
        if ((spec.fields ?? []).length > 0 || (spec.categories ?? []).length > 0)
          return yield* invalid(`${def.name} is built in; its fields and kinds are fixed.`);
        return { list: def.id, name: def.name, action: "exists" as const, adds: [] };
      }
      const fields: Array<NonNullable<ImportList["fields"]>[number]> = [];
      const choices: Record<string, ReadonlyArray<string>> = {};
      const adds: Array<string> = [];
      for (const one of spec.fields ?? []) {
        const had = def.fields.find((field) => field.key === keyFor(one.label));
        if (had === undefined) {
          fields.push(one);
          adds.push(one.label);
        } else if (had.type !== one.type)
          return yield* invalid(`${def.name} has ${had.label} as ${had.type}, not ${one.type}.`);
        else if (had.type === "choice") {
          const fresh = (one.choices ?? []).filter((item) => !(had.choices ?? []).includes(item));
          if (fresh.length > 0) {
            choices[had.key] = fresh;
            adds.push(...fresh.map((item) => `${had.label}: ${item}`));
          }
        }
      }
      const categories = (spec.categories ?? []).filter((one) => !def.categories.includes(one));
      adds.push(...categories);
      if (adds.length === 0)
        return { list: def.id, name: def.name, action: "exists" as const, adds };
      const extension = yield* proposalFor(orgId, { list: def.id, fields });
      if (extension._tag !== "extend") return yield* invalid(`${def.name} can't be added to.`);
      yield* defineList(orgId, { ...extension, categories, choices }, now);
      return { list: def.id, name: def.name, action: "extend" as const, adds };
    });
    const defineLists = Effect.fn("AvalonImport.lists")(function* (tally: boolean) {
      for (const spec of doc.lists ?? []) {
        if (failedLists.has(spec.list)) continue;
        const outcome = yield* sql.withTransaction(listStep(spec)).pipe(
          Effect.catchTags({
            AvalonChatError: (error) => {
              failedLists.add(spec.list);
              return Effect.succeed(
                tally ? problem(null, "list", spec.list, error.message) : undefined,
              );
            },
          }),
        );
        if (tally && outcome !== undefined) listReport.push(outcome);
      }
    });
    /** A list as it stands; a plan's lists read the same in every chunk, so one read serves. */
    const listOf = Effect.fn("AvalonImport.listOf")(function* (id: string) {
      const cached = defs.get(id);
      if (cached !== undefined) return cached;
      const def = yield* listDef(orgId, id);
      if (def !== undefined) defs.set(id, def);
      return def;
    });

    const clients = new Map<string, ImportClient>();
    const projects = new Map<string, ImportProject>();
    const seen = {
      entry: new Set<string>(),
      payment: new Set<string>(),
      contact: new Set<string>(),
      deal: new Set<string>(),
    };
    const failed = { client: new Set<string>(), project: new Set<string>() };
    const fills: Array<ImportFill> = [];
    let prospects = 0;
    let fillsWritten = 0;
    const teamPerson = Effect.fn("AvalonImport.teamPerson")(function* (personId: string) {
      if (!memo.people.has(personId)) {
        const [person] = yield* sql<{ id: string }>`SELECT person_id AS id FROM avalon_people
          WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
        memo.people.set(personId, person?.id);
      }
      return memo.people.get(personId);
    });
    /** A person on the team by id, else whoever imports. */
    const lookerAfter = Effect.fn("AvalonImport.lookerAfter")(function* (
      personId: string | undefined,
    ) {
      if (personId === undefined || personId === owner) return me;
      const id = yield* teamPerson(personId);
      return id === undefined ? me : { _tag: "person" as const, personId: AvalonPersonId.make(id) };
    });
    const hasValue = (stored: ReturnType<typeof parseFields>, field: string) => {
      const value = stored[field];
      return typeof value === "object" && isMoney(value)
        ? true
        : fieldText(stored, field) !== null || fieldList(stored, field).length > 0;
    };
    /** Fills on `key` only what it lacks; a field it has stays as someone typed it. */
    const fill = Effect.fn("AvalonImport.fill")(function* (
      key: string,
      list: "clients" | "contacts",
      given: { readonly notes?: string | undefined; readonly fields: Record<string, FieldValue> },
      checked?: CheckedClient,
      contactId?: string,
    ) {
      const had = yield* byKey(orgId, key);
      if (
        contactId !== undefined &&
        (had?.recordId !== contactId ||
          had.state === "dropped" ||
          !checked ||
          !("recordId" in checked) ||
          had.partyId !== checked.recordId)
      )
        return yield* invalid("The contact changed since the check.");
      if (
        checked &&
        (!("recordId" in checked) ||
          had?.state === "dropped" ||
          (list === "contacts"
            ? had?.partyId !== checked.recordId
            : had?.recordId !== checked.recordId ||
              had.title !== checked.name ||
              partyKind(had.category) !== checked.family))
      )
        return yield* invalid("This client changed. Check the file again before importing.");
      if (had === undefined || had.registerId !== list)
        return yield* invalid(`There is no ${list === "clients" ? "client" : "contact"} ${key}.`);
      const stored = parseFields(had.fieldsJson);
      const fields: Record<string, FieldValue | null> = {};
      const named: Array<string> = [];
      for (const [field, value] of Object.entries(given.fields)) {
        if (field === "emails" || field === "phones") {
          const kind = field === "emails" ? "email" : "phone";
          if (contactAll(stored, kind).length > 0 || !Array.isArray(value)) continue;
          const made = contactFields(stored, { [field]: value });
          if (isAvalonError(made)) return yield* made;
          Object.assign(fields, made);
          named.push(kind);
          continue;
        }
        if (hasValue(stored, field)) continue;
        fields[field] = value;
        named.push(field);
      }
      const notes = given.notes !== undefined && had.notes.trim() === "" ? given.notes : undefined;
      if (notes !== undefined) named.push("notes");
      if (named.length === 0) return had;
      const after = yield* records.update(orgId, writer, key, {
        ...(Object.keys(fields).length === 0 ? {} : { fields }),
        ...(notes === undefined ? {} : { notes }),
      });
      fills.push({ recordId: after.recordId, key: after.key, rev: after.rev, fields: named });
      return after;
    });
    /** One row in its own savepoint: a refusal undoes only it and becomes its problem line. */
    const row = <A, R>(
      line: number,
      kind: Kind,
      source: string,
      effect: Effect.Effect<A, Failure, R>,
      onFail?: () => void,
    ) =>
      sql.withTransaction(effect).pipe(
        Effect.catchTags({
          AvalonChatError: (error) => {
            onFail?.();
            return Effect.succeed(problem(line, kind, source, error.message));
          },
        }),
      );
    const dates = (createdAt: string | undefined, closedAt: string | undefined) => ({
      ...(createdAt === undefined ? {} : { createdAt: at(createdAt) }),
      ...(closedAt === undefined ? {} : { closedAt: at(closedAt, true) }),
    });

    /** A client's record id, made if need be: a plan's earlier chunk was rolled back. */
    const client = Effect.fn("AvalonImport.client")(function* (
      line: number,
      source: string,
      tally: boolean,
    ) {
      const spec = clients.get(source);
      const checked = options.checkedClients?.get(source);
      if (spec === undefined) return (yield* found(originOf("client", source)))?.recordId;
      if (failed.client.has(source)) return undefined;
      const extra = {
        ...(spec.address === undefined ? {} : { address: spec.address }),
        ...(spec.cameFrom === undefined ? {} : { source: spec.cameFrom }),
        ...(spec.tags === undefined || spec.tags.length === 0 ? {} : { tags: [...spec.tags] }),
        ...(spec.nickname === undefined ? {} : { nickname: spec.nickname }),
      };
      if (spec.match !== undefined) {
        const key = spec.match;
        const matched = yield* row(
          line,
          "client",
          source,
          fill(
            key,
            "clients",
            {
              ...(spec.notes === undefined ? {} : { notes: spec.notes }),
              fields: extra,
            },
            checked,
          ),
          () => failed.client.add(source),
        );
        if (matched === undefined) return undefined;
        if (tally) counts.clients.matched += 1;
        return matched.recordId;
      }
      const had = yield* existing("client", source, tally);
      if (had !== undefined) return had.recordId;
      const same = options.checkedClients
        ? undefined
        : yield* sameNamed(spec.name, partyKind(spec.kind ?? null));
      const distinctFrom = checked && "distinctFrom" in checked ? checked.distinctFrom : undefined;
      // Two tax ids that differ are two businesses, however alike their names.
      const differs =
        same !== undefined &&
        typeof same.gstin === "string" &&
        same.gstin !== "" &&
        spec.gstin !== undefined &&
        same.gstin.toUpperCase() !== spec.gstin.toUpperCase();
      if (same !== undefined && !differs) {
        if (tally) {
          counts.clients.matched += 1;
          matchedClient({ source, name: spec.name, key: same.key, made: null });
        }
        return same.recordId;
      }
      const fields: Record<string, FieldValue> = {
        ...Object.fromEntries(
          (["gstin", "terms", "placeOfSupply"] as const).flatMap((key) => {
            const value = spec[key];
            return value === undefined ? [] : [[key, value] as const];
          }),
        ),
        ...(spec.accountsForTax === undefined
          ? {}
          : { accountsForTax: String(spec.accountsForTax) }),
        ...extra,
      };
      const lookedAfter = yield* lookerAfter(spec.owner);
      const created = yield* row(
        line,
        "client",
        source,
        records.create(orgId, writer, {
          list: "clients",
          originKey: originOf("client", source),
          title: differs ? `${spec.name} (${spec.gstin})` : spec.name,
          owner: lookedAfter,
          category: spec.kind ?? "client",
          ...(distinctFrom ? { distinctFrom } : {}),
          ...(spec.state === undefined ? {} : { state: spec.state }),
          ...(spec.notes === undefined ? {} : { notes: spec.notes }),
          ...(spec.sensitive === undefined ? {} : { sensitive: spec.sensitive }),
          fields,
          ...dates(spec.createdAt, spec.createdAt),
        }),
        () => failed.client.add(source),
      );
      if (created === undefined) return undefined;
      made(originOf("client", source), created.row);
      namedNow(created.row);
      if (tally) {
        counts.clients.create += 1;
        if (spec.kind === "prospect") prospects += 1;
        if (differs)
          matchedClient({ source, name: spec.name, key: same.key, made: created.row.key });
      }
      return created.row.recordId;
    });

    const project = Effect.fn("AvalonImport.project")(function* (
      line: number,
      source: string,
      tally: boolean,
    ) {
      const spec = projects.get(source);
      if (spec === undefined) return (yield* found(originOf("project", source)))?.recordId;
      if (failed.project.has(source)) return undefined;
      const had = yield* existing("project", source, tally);
      if (had !== undefined) return had.recordId;
      const partyId = spec.client === undefined ? null : yield* client(line, spec.client, false);
      if (partyId === undefined) {
        failed.project.add(source);
        return problem(
          line,
          "project",
          source,
          `Its client ${spec.client} isn't above it or imported before.`,
        );
      }
      const created = yield* row(
        line,
        "project",
        source,
        records.create(orgId, writer, {
          list: "projects",
          originKey: originOf("project", source),
          title: spec.name,
          owner: me,
          partyId,
          ...(spec.state === undefined ? {} : { state: spec.state }),
          ...(spec.target === undefined ? {} : { dueAt: at(spec.target, true), dueAllDay: true }),
          ...(spec.notes === undefined ? {} : { notes: spec.notes }),
          ...(spec.sensitive === undefined ? {} : { sensitive: spec.sensitive }),
          ...dates(spec.createdAt, spec.closedAt ?? spec.createdAt),
        }),
        () => failed.project.add(source),
      );
      if (created === undefined) return undefined;
      made(originOf("project", source), created.row);
      if (tally) counts.projects.create += 1;
      return created.row.recordId;
    });

    /** A field's value as Avalon stores it, with what it points at resolved in this org. */
    const fieldValue = Effect.fn("AvalonImport.fieldValue")(function* (
      line: number,
      def: ListDef,
      key: string,
      value: string | { readonly amount: string; readonly currency: string },
    ) {
      const spec = def.fields.find((one) => one.key === key);
      if (spec?.type === "person") {
        if (value === "owner") return `person:${owner}`;
        const id = typeof value === "string" ? yield* teamPerson(value) : undefined;
        if (id === undefined) {
          const given = typeof value === "string" ? value : encodeJson(value);
          return yield* invalid(
            `${spec.label}: no one on the team has the id ${given.slice(0, 40)}.`,
          );
        }
        return `person:${id}`;
      }
      if (typeof value !== "string") {
        if (spec !== undefined && spec.type !== "money")
          return yield* invalid(`${spec.label} isn't an amount.`);
        const money = parseAmount(value.amount, value.currency);
        if ("error" in money) return yield* money.error;
        return money.money;
      }
      if (spec?.type === "file")
        return yield* invalid(`${spec.label} holds files; Avalon Flow doesn't import files.`);
      if (spec?.type === "number" || spec?.type === "yesno")
        return (
          typedText(spec.type, value) ?? (yield* invalid(`${spec.label} takes ${describe(spec)}.`))
        );
      if (spec?.type === "link") {
        const projectLink = spec.link === "projects";
        const id = projectLink
          ? yield* project(line, value, false)
          : yield* client(line, value, false);
        if (id === undefined || id === null)
          return yield* invalid(
            `${spec.label}: no ${projectLink ? "project" : "client"} ${value} here.`,
          );
        return id;
      }
      return value;
    });

    const plannedEntries = new Map<string, Pick<RecordRow, "recordId" | "fieldsJson" | "notes">>();
    const projectedEntries = new Set<string>();
    /** A plan's voids, which its rolled-back chunks forget. */
    const plannedVoids = new Set<string>();
    const matchEntry = Effect.fn("AvalonImport.matchEntry")(function* (
      line: number,
      spec: ImportEntryMatch,
    ) {
      if (seen.entry.has(spec.source))
        return problem(line, "entry", spec.source, "Another entry has this source id.");
      seen.entry.add(spec.source);
      const matched = yield* row(
        line,
        "entry",
        spec.source,
        Effect.gen(function* () {
          if (failedLists.has(spec.list))
            return yield* invalid(`Its list ${spec.list} couldn't be made.`);
          const def = yield* listOf(spec.list);
          if (def === undefined)
            return yield* invalid(`There is no list ${spec.list}; name it in the header.`);
          const had = yield* byKey(orgId, spec.match);
          if (
            had === undefined ||
            had.registerId !== spec.list ||
            NOT_ENTRIES.includes(spec.list) ||
            spec.list === "contacts" ||
            had.originKey.startsWith(originOf("entry", ""))
          )
            return yield* invalid(`There is no entry ${spec.match} on ${spec.list}.`);
          const projected = projectedEntries.has(had.key) ? undefined : plannedEntries.get(had.key);
          if (projected?.recordId === had.recordId) {
            // Only in a plan's rollback: restore the earlier chunks' already validated values.
            yield* sql`UPDATE avalon_records SET fields_json = ${projected.fieldsJson}, notes = ${projected.notes}
            WHERE org_id = ${orgId} AND record_id = ${had.recordId}`;
          }
          const before = projected?.recordId === had.recordId ? projected : had;
          const stored = parseFields(before.fieldsJson);
          const fields: Record<string, FieldValue> = {};
          for (const [key, value] of Object.entries(spec.fields ?? {})) {
            const unknown = checkFields(def, { [key]: null });
            if (unknown !== undefined) return yield* unknown;
            if (hasValue(stored, key)) continue;
            if (
              company.pending &&
              def.fields.some((field) => field.key === key && field.type === "money")
            )
              return yield* invalid(COUNTRY_FIRST);
            fields[key] = yield* fieldValue(line, def, key, value);
          }
          const notes = before.notes.trim() === "" && spec.notes?.trim() ? spec.notes : undefined;
          let labels: Array<string> = [];
          if (Object.keys(fields).length > 0 || notes !== undefined) {
            const after = yield* records.update(
              orgId,
              writer,
              had.key,
              {
                ...(Object.keys(fields).length === 0 ? {} : { fields }),
                ...(notes === undefined ? {} : { notes }),
              },
              had.rev,
            );
            // The writer can fill an additional field, such as defaulting reimbursement to owed.
            const saved = parseFields(after.fieldsJson);
            const filled = def.fields.filter(
              ({ key }) => shownField(saved[key]) !== shownField(stored[key]),
            );
            const filledNotes = after.notes !== before.notes;
            if (filled.length > 0 || filledNotes) {
              fills.push({
                recordId: after.recordId,
                key: after.key,
                rev: after.rev,
                fields: filled.map(({ key }) => key),
                entry: { notes: filledNotes },
              });
            }
            if (!keep) {
              const { recordId, fieldsJson, notes } = after;
              plannedEntries.set(had.key, { recordId, fieldsJson, notes });
            }
            labels = [...filled.map(({ label }) => label), ...(filledNotes ? ["Notes"] : [])];
          }
          if (spec.void !== true) return { key: had.key, fields: labels };
          const from = (yield* records.get(orgId, had.key))?.state ?? had.state;
          // A numbered list's Void tap, else the state picker's own write: their rules are the row's.
          const numbered = numberingOf(def) !== undefined;
          if (numbered)
            yield* voidEntry(orgId, writer, had.key).pipe(
              Effect.provideService(AvalonRecords, records),
            );
          else if (from !== "dropped")
            yield* records.update(orgId, writer, had.key, { state: "dropped" });
          if (from === "dropped" || (!keep && plannedVoids.has(had.key)))
            return { key: had.key, fields: labels, void: "already" as const };
          const now = yield* records.get(orgId, had.key);
          if (now === undefined) return yield* invalid(`There is no entry ${spec.match}.`);
          fills.push({
            recordId: now.recordId,
            key: now.key,
            rev: now.rev,
            fields: [],
            entry: { notes: false, voided: true, ...(numbered ? {} : { from }) },
          });
          if (!keep) plannedVoids.add(had.key);
          return { key: had.key, fields: labels, void: "voids" as const };
        }),
      );
      if (matched === undefined) return;
      if (!keep) projectedEntries.add(matched.key);
      counts.entries.matched += 1;
      if (entryMatches.length < MAX_LISTED) entryMatches.push(matched);
      else more += 1;
    });

    // An invoice's key here is known once it is in, which can be after the entry that names it.
    const ties: Array<{ line: number; source: string; recordId: string; invoice: string }> = [];
    const tieLater = (line: number, spec: ImportEntry, recordId: string) => {
      const invoice = TIES[spec.list] === undefined ? undefined : spec.fields?.invoice;
      if (typeof invoice === "string") ties.push({ line, source: spec.source, recordId, invoice });
    };
    const tieAll = Effect.gen(function* () {
      for (const { line, source, invoice } of ties)
        if (!seen.entry.has(invoice) && (yield* found(originOf("entry", invoice))) === undefined)
          problem(
            line,
            "entry",
            source,
            `Its invoice ${invoice} isn't in this file or imported before.`,
          );
      if (!keep) return;
      for (let from = 0; from < ties.length; from += CHUNK)
        yield* sql`UPDATE avalon_records
          SET fields_json = json_set(avalon_records.fields_json, '$.invoice', i.key)
          FROM json_each(${encodeJson(ties.slice(from, from + CHUNK))}) t
          JOIN avalon_records i ON i.org_id = ${orgId}
            AND i.origin_key = ${originOf("entry", "")} || json_extract(t.value, '$.invoice')
          WHERE avalon_records.org_id = ${orgId}
            AND avalon_records.record_id = json_extract(t.value, '$.recordId')`;
    });

    /** Payments by this import's keys; one recorded before is passed over. */
    const payAll = Effect.fn("AvalonImport.payAll")(function* (
      line: number,
      due: ReadonlyArray<ImportPayment>,
      entry: { readonly recordId: string; readonly key: string; readonly list: string },
      currency: string,
    ) {
      for (const payment of due)
        yield* row(
          line,
          "payment",
          payment.source,
          Effect.gen(function* () {
            const imported = originOf("payment", payment.source);
            // Keyed by its note, as Avalon's own are, so voiding the note takes the credit back.
            const usual =
              payment.creditNote === undefined
                ? imported
                : `credit_note:${recordIdFor(orgId, originOf("entry", payment.creditNote))}`;
            const before = yield* sql<{ voidedAt: number | null; originKey: string }>`SELECT
                voided_at AS "voidedAt", origin_key AS "originKey"
              FROM avalon_record_payments WHERE org_id = ${orgId}
                AND origin_key IN ${sql.in([usual, imported])} ORDER BY origin_key LIMIT 1`;
            // A payment the owner voided since stays voided; importing again leaves it.
            if (before[0]?.voidedAt != null) {
              counts.payments.unchanged += 1;
              return;
            }
            const amount = parseAmount(payment.amount, payment.currency ?? currency);
            if ("error" in amount) return yield* amount.error;
            const originKey = before[0]?.originKey ?? usual;
            if (entry.list === "receipts") {
              if (before.length === 0)
                yield* standOn(orgId, writer, entry, {
                  amount: amount.money,
                  paidOn: payment.paidOn,
                  originKey,
                }).pipe(Effect.provideService(AvalonRecords, records));
            } else {
              const received =
                payment.received === undefined
                  ? undefined
                  : parseAmount(payment.received.amount, payment.received.currency);
              if (received !== undefined && "error" in received) return yield* received.error;
              yield* records.pay(orgId, writer, entry.key, {
                amount: amount.money,
                paidOn: payment.paidOn,
                ...(payment.note === undefined ? {} : { note: payment.note }),
                ...(payment.withheld === true || payment.creditNote !== undefined
                  ? { withheld: true }
                  : {}),
                ...(received === undefined
                  ? {}
                  : {
                      received: received.money,
                      rate: payment.rate ?? avalonImpliedRate(amount.money, received.money),
                    }),
                originKey,
              });
            }
            counts.payments[before.length > 0 ? "unchanged" : "create"] += 1;
          }),
        );
    });

    /** Keeps a number the old system issued, and moves Avalon's own series past it. */
    const keepNumber = Effect.fn("AvalonImport.keepNumber")(function* (
      registerId: string,
      recordId: string,
      number: string,
      rule: AvalonNumberingRule,
      issuedAt: number,
    ) {
      const { series, seq } = seriesOf(rule, number, company.financialYearStartMonth);
      const clash = yield* sql`SELECT 1 FROM avalon_issued_numbers WHERE org_id = ${orgId}
        AND register_id = ${registerId}
        AND (number = ${number} OR (series = ${series} AND seq = ${seq})) LIMIT 1`;
      if (clash.length > 0) return yield* invalid(`${number} is already issued in Avalon Flow.`);
      yield* sql`INSERT INTO avalon_issued_numbers (org_id, register_id, series, seq, number,
          record_id, issued_at, issued_by_kind, issued_by_id)
        VALUES (${orgId}, ${registerId}, ${series}, ${seq}, ${number}, ${recordId}, ${issuedAt},
          'person', ${owner})`;
      if (!series.startsWith(`${IMPORTED_SERIES}|`))
        yield* sql`INSERT INTO avalon_number_series (org_id, register_id, series, last_seq)
          VALUES (${orgId}, ${registerId}, ${series}, ${seq})
          ON CONFLICT (org_id, register_id, series) DO UPDATE
            SET last_seq = MAX(avalon_number_series.last_seq, excluded.last_seq)`;
    });

    const money = new Map<
      string,
      { list: string; currency: string; entries: number; total: bigint; paid: bigint }
    >();
    const stale = new Map<string, { open: number; oldest: string | null }>();
    const paidOf = (due: ReadonlyArray<ImportPayment>, currency: string) =>
      due.reduce((sum, one) => {
        const paid = parseAmount(one.amount, one.currency ?? currency);
        return sum + ("money" in paid ? BigInt(paid.money.minor) : 0n);
      }, 0n);
    /** What the owner compares with the old system: every entry of the file that came in. */
    const tally = (
      spec: ImportEntry,
      def: ListDef,
      amount: AvalonMoney | undefined,
      open: boolean,
    ) => {
      if (amount !== undefined) {
        const slot = `${def.id}|${amount.currency}`;
        const sum = money.get(slot) ?? {
          list: def.id,
          currency: amount.currency,
          entries: 0,
          total: 0n,
          paid: 0n,
        };
        sum.entries += 1;
        sum.total += BigInt(amount.minor);
        sum.paid += paidOf(spec.payments ?? [], amount.currency);
        money.set(slot, sum);
      }
      if (!open || doc.asOf === undefined) return;
      const last = dayOf(spec.date) ?? dayOf(spec.createdAt) ?? dayOf(spec.due);
      if (last !== undefined && last >= doc.asOf) return;
      const one = stale.get(def.id) ?? { open: 0, oldest: null };
      one.open += 1;
      if (last !== undefined && (one.oldest === null || last < one.oldest)) one.oldest = last;
      stale.set(def.id, one);
    };

    const amountOf = (spec: ImportEntry, def: ListDef) =>
      spec.amount === undefined
        ? undefined
        : parseAmount(spec.amount, spec.currency ?? def.currency, def.id === "expenses");

    const openFor = (
      spec: ImportEntry,
      def: ListDef,
      amount: AvalonMoney | undefined,
      due: ReadonlyArray<ImportPayment>,
    ) =>
      !CLOSED.includes(spec.state ?? def.defaultState) &&
      (amount === undefined ||
        due.length === 0 ||
        paidOf(due, amount.currency) !== BigInt(amount.minor));

    const entryInput = (
      spec: ImportEntry,
      def: ListDef,
      amount: AvalonMoney | undefined,
      open: boolean,
      due: ReadonlyArray<ImportPayment>,
    ): PlainImportInput => {
      const notes = [
        spec.notes ?? "",
        open && doc.asOf !== undefined
          ? `Imported from ${doc.source ?? doc.batch} on ${today}. Those records were last kept up on ${doc.asOf}, so check this is still current.`
          : "",
      ]
        .filter((part) => part !== "")
        .join("\n\n");
      const dateAt = spec.date === undefined ? undefined : at(spec.date, true);
      const createdAt = spec.createdAt === undefined ? undefined : at(spec.createdAt);
      return {
        originKey: originOf("entry", spec.source),
        title: spec.title,
        state:
          spec.state ??
          (def.id === "invoices" && due.length === 0
            ? startState(def, {
                dateAt: dateAt ?? null,
                numbered: spec.number !== undefined,
                now,
                zone,
              })
            : def.defaultState),
        ...(spec.category === undefined ? {} : { category: spec.category }),
        ...(spec.due === undefined
          ? {}
          : { dueAt: at(spec.due, true), dueAllDay: DAY.test(spec.due) }),
        ...(dateAt === undefined ? {} : { dateAt, dateAllDay: DAY.test(spec.date ?? "") }),
        ...(amount === undefined ? {} : { amount }),
        ...(notes === "" ? {} : { notes }),
        ...(spec.steps === undefined ? {} : { steps: spec.steps }),
        ...(spec.urgent === undefined ? {} : { urgent: spec.urgent }),
        ...(spec.sensitive === undefined ? {} : { sensitive: spec.sensitive }),
        ...(createdAt === undefined ? {} : { createdAt }),
        closedAt:
          spec.closedAt === undefined ? (dateAt ?? createdAt ?? now) : at(spec.closedAt, true),
      };
    };

    const entry = Effect.fn("AvalonImport.entry")(function* (line: number, spec: ImportEntry) {
      const due = (spec.payments ?? []).filter((payment) => {
        if (!seen.payment.has(payment.source)) {
          seen.payment.add(payment.source);
          return true;
        }
        problem(line, "payment", payment.source, "Another payment has this source id.");
        return false;
      });
      const fail = (reason: string) => {
        for (const payment of due)
          problem(
            line,
            "payment",
            payment.source,
            `Its entry ${spec.source} couldn't be imported.`,
          );
        return problem(line, "entry", spec.source, reason);
      };
      if (seen.entry.has(spec.source)) return fail("Another entry has this source id.");
      seen.entry.add(spec.source);
      if (NOT_ENTRIES.includes(spec.list))
        return fail(
          `Entries don't go on ${spec.list}; clients and projects have rows of their own.`,
        );
      if (failedLists.has(spec.list)) return fail(`Its list ${spec.list} couldn't be made.`);
      const def = yield* listOf(spec.list);
      if (def === undefined) return fail(`There is no list ${spec.list}; name it in the header.`);
      // Before any amount is read, so no line shows one in the placeholder currency.
      if (company.pending && withMoney(spec, def)) return fail(COUNTRY_FIRST);
      const currency = spec.currency ?? def.currency;
      const parsed = amountOf(spec, def);
      if (parsed !== undefined && "error" in parsed) return fail(parsed.error.message);
      const amount = parsed?.money;
      const open = openFor(spec, def, amount, due);
      const had = yield* existing("entry", spec.source, true);
      if (had !== undefined) {
        if (had.edited) counts.payments.changed += due.length;
        else {
          tieLater(line, spec, had.recordId);
          yield* payAll(line, due, { ...had, list: def.id }, currency);
        }
        return tally(spec, def, amount, open);
      }
      const slipped = yield* slip(spec, def, amount);
      if (slipped !== undefined) return fail(slipped);
      const partyId =
        spec.client === undefined ? undefined : yield* client(line, spec.client, false);
      if (spec.client !== undefined && partyId === undefined)
        return fail(`Its client ${spec.client} isn't above it or imported before.`);
      const projectId =
        spec.project === undefined ? undefined : yield* project(line, spec.project, false);
      if (spec.project !== undefined && (projectId === undefined || projectId === null))
        return fail(`Its project ${spec.project} isn't above it or imported before.`);
      const made = yield* row(
        line,
        "entry",
        spec.source,
        Effect.gen(function* () {
          const fields: Record<string, FieldValue> = {};
          const tied = TIES[def.id] ?? [];
          for (const [key, value] of Object.entries(spec.fields ?? {}))
            if (!tied.includes(key)) fields[key] = yield* fieldValue(line, def, key, value);
          for (const [key, list] of Object.entries(spec.fieldLists ?? {})) {
            const fieldSpec = def.fields.find((one) => one.key === key);
            if (fieldSpec?.type === "file")
              return yield* invalid(
                `${fieldSpec.label} holds files; Avalon Flow doesn't import files.`,
              );
            if (fieldSpec?.type === "money")
              return yield* invalid(`${fieldSpec.label} takes an amount.`);
            if (fieldSpec?.type === "person")
              return yield* invalid(`${fieldSpec.label} takes one person.`);
            fields[key] = [...list];
          }
          const rule = numberingOf(def);
          if (spec.number !== undefined) {
            if (rule === undefined)
              return yield* invalid(
                `${def.name} doesn't number its entries; keep the number in a field.`,
              );
            if (def.fields.some((one) => one.key === "number") && !tied.includes("number"))
              fields.number = spec.number;
          }
          const input: CreateInput = {
            ...entryInput(spec, def, amount, open, due),
            list: def.id,
            owner: me,
            ...(partyId === undefined ? {} : { partyId }),
            ...(projectId === undefined || projectId === null ? {} : { projectId }),
            fields,
          };
          const { row: record } = yield* records.create(
            orgId,
            def.id === "credit_notes" ? { ...writer, creditNote: true } : writer,
            input,
          );
          tieLater(line, spec, record.recordId);
          if (tied.length > 0) {
            const payment = spec.fields?.payment;
            const stands = {
              ...(spec.number === undefined ? {} : { number: spec.number }),
              ...(typeof payment !== "string"
                ? {}
                : { payment: paymentIdFor(orgId, originOf("payment", payment)) }),
            };
            yield* sql`UPDATE avalon_records
              SET fields_json = json_patch(fields_json, ${encodeJson(stands)})
              WHERE org_id = ${orgId} AND record_id = ${record.recordId}`;
          }
          if (spec.number !== undefined && rule !== undefined)
            yield* keepNumber(
              def.id,
              record.recordId,
              spec.number,
              rule,
              input.dateAt ?? input.createdAt ?? now,
            );
          yield* payAll(line, due, { ...record, list: def.id }, record.currency ?? currency);
          // Lowered once its numbers and payments are in, as it was when they were recorded.
          if (spec.suggested === true)
            yield* records.update(orgId, writer, record.key, { confirmed: false });
          // Paid in full, it closed on its last payment's day, not today.
          const last = due
            .map((one) => one.paidOn)
            .toSorted()
            .at(-1);
          if (last !== undefined && spec.closedAt === undefined)
            yield* sql`UPDATE avalon_records SET closed_at = ${endOfDay(last, zone)}
              WHERE org_id = ${orgId} AND record_id = ${record.recordId} AND state = 'done'`;
          return record.key;
        }),
        () => {
          for (const payment of due)
            problem(
              line,
              "payment",
              payment.source,
              `Its entry ${spec.source} couldn't be imported.`,
            );
        },
      );
      if (made === undefined) return;
      counts.entries.create += 1;
      tally(spec, def, amount, open);
    });

    /** Its client's record id, or a problem line saying it isn't there. */
    const parentOf = Effect.fn("AvalonImport.parentOf")(function* (
      line: number,
      kind: "contact" | "deal",
      spec: ImportContact | ImportDeal,
    ) {
      const partyId = yield* client(line, spec.client, false);
      if (partyId === undefined)
        problem(
          line,
          kind,
          spec.source,
          `Its client ${spec.client} isn't above it or imported before.`,
        );
      return partyId;
    });

    const contact = Effect.fn("AvalonImport.contact")(function* (
      line: number,
      spec: ImportContact,
    ) {
      if (seen.contact.has(spec.source))
        return problem(line, "contact", spec.source, "Another contact has this source id.");
      seen.contact.add(spec.source);
      if (options.checkedClients && failed.client.has(spec.client))
        return problem(line, "contact", spec.source, "Its client couldn't be imported.");
      const given: Record<string, FieldValue> = {
        ...(spec.role === undefined ? {} : { role: spec.role }),
        ...(spec.emails === undefined || spec.emails.length === 0
          ? {}
          : { emails: [...spec.emails] }),
        ...(spec.phones === undefined || spec.phones.length === 0
          ? {}
          : { phones: [...spec.phones] }),
        ...(spec.tags === undefined || spec.tags.length === 0 ? {} : { tags: [...spec.tags] }),
      };
      if (spec.match !== undefined) {
        const key = spec.match;
        const matched = yield* row(
          line,
          "contact",
          spec.source,
          fill(
            key,
            "contacts",
            {
              ...(spec.notes === undefined ? {} : { notes: spec.notes }),
              fields: given,
            },
            options.checkedClients?.get(spec.client),
            options.checkedContacts?.[spec.source]?.id,
          ),
        );
        if (matched !== undefined) counts.contacts.matched += 1;
        return;
      }
      if ((yield* existing("contact", spec.source, true)) !== undefined) return;
      const partyId = yield* parentOf(line, "contact", spec);
      if (partyId === undefined) return;
      const made = yield* row(
        line,
        "contact",
        spec.source,
        Effect.gen(function* () {
          const details = contactFields({}, given);
          if (isAvalonError(details)) return yield* details;
          const fields = Object.fromEntries(
            Object.entries(details).flatMap(([key, value]) =>
              value === null ? [] : [[key, value] as const],
            ),
          );
          return yield* records.create(orgId, writer, {
            list: "contacts",
            originKey: originOf("contact", spec.source),
            title: spec.name,
            owner: me,
            partyId,
            ...(spec.notes === undefined ? {} : { notes: spec.notes }),
            fields,
          });
        }),
      );
      if (made !== undefined) counts.contacts.create += 1;
    });

    const deal = Effect.fn("AvalonImport.deal")(function* (line: number, spec: ImportDeal) {
      if (seen.deal.has(spec.source))
        return problem(line, "deal", spec.source, "Another deal has this source id.");
      seen.deal.add(spec.source);
      if ((yield* existing("deal", spec.source, true)) !== undefined) return;
      if (Option.isNone(identity)) return problem(line, "deal", spec.source, NO_DEALS_HERE);
      const partyId = yield* parentOf(line, "deal", spec);
      if (partyId === undefined) return;
      const value =
        spec.value === undefined ? undefined : parseAmount(spec.value.amount, spec.value.currency);
      if (value !== undefined && "error" in value)
        return problem(line, "deal", spec.source, value.error.message);
      const lookedAfter = yield* lookerAfter(spec.owner);
      const made = yield* row(
        line,
        "deal",
        spec.source,
        Effect.gen(function* () {
          const [party] = yield* sql<{ key: string }>`SELECT key FROM avalon_records
            WHERE org_id = ${orgId} AND record_id = ${partyId}`;
          if (party === undefined) return yield* invalid("Its client isn't in Avalon Flow.");
          return yield* createAs(
            {
              orgId,
              writer: { ...writer, deal: true },
              members: [],
              person: owner,
            },
            {
              partyKey: party.key,
              title: spec.title,
              stage: spec.stage,
              ...(value === undefined ? {} : { value: value.money }),
              ...(spec.expected === undefined
                ? {}
                : { dueAt: endOfDay(spec.expected, zone), dueAllDay: true }),
              ...(spec.cameFrom === undefined ? {} : { source: spec.cameFrom }),
              ...(spec.notes === undefined ? {} : { notes: spec.notes }),
              owner: lookedAfter,
              originKey: originOf("deal", spec.source),
            },
          ).pipe(
            Effect.provideService(AvalonIdentity, identity.value),
            Effect.provideService(AvalonRecords, records),
          );
        }),
      );
      if (made !== undefined) counts.deals.create += 1;
    });

    const [importingOwner] = yield* sql<{ handle: string }>`SELECT handle FROM avalon_people
      WHERE org_id = ${orgId} AND person_id = ${owner} AND removed_at IS NULL`;
    const importingOwnerHandle = importingOwner?.handle.toLowerCase();

    const handover = Effect.fn("AvalonImport.handover")(function* (spec: ImportHandover) {
      const matchedPeople = yield* sql<{ personId: string }>`SELECT p.person_id AS "personId"
        FROM avalon_people p
        WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
          AND NOT ${sql.literal(isOwnerLevelSql("p"))}
          AND lower(p.handle) = lower(${spec.handle})
          AND lower(trim(p.display_name)) = lower(trim(${spec.person}))`;
      if (matchedPeople.length !== 1) {
        handoverCounts.leftOut += 1;
        return;
      }
      const targetPersonId = AvalonPersonId.make(matchedPeople[0]!.personId);
      let scope: string | undefined;
      if (spec.thing === "mailbox") {
        if (spec.mailbox === undefined) {
          handoverCounts.leftOut += 1;
          return;
        }
        const matchedBoxes = yield* sql<{
          connectionId: string;
        }>`SELECT connection_id AS "connectionId"
          FROM avalon_connections
          WHERE org_id = ${orgId} AND kind = 'builtin' AND person_id IS NULL
            AND removed_at IS NULL AND COALESCE(account_label, label) = ${spec.mailbox}`;
        if (matchedBoxes.length !== 1) {
          handoverCounts.leftOut += 1;
          return;
        }
        scope = matchedBoxes[0]!.connectionId;
      }
      const already = yield* holds(orgId, targetPersonId, spec.thing, scope).pipe(
        Effect.orElseSucceed(() => false),
      );
      if (already) {
        handoverCounts.alreadyHeld += 1;
        return;
      }
      const gave = yield* handovers
        .give(
          { orgId, personId: owner, via: "import" },
          {
            orgId,
            personId: targetPersonId,
            thing: spec.thing,
            ...(scope === undefined ? {} : { scope }),
          },
        )
        .pipe(Effect.result);
      if (gave._tag === "Failure") {
        handoverCounts.leftOut += 1;
        return;
      }
      handoverCounts.granted += 1;
    });

    const agentInstruction = Effect.fn("AvalonImport.agentInstruction")(function* (
      spec: ImportAgentInstruction,
    ) {
      if (
        importingOwnerHandle === undefined ||
        importingOwnerHandle !== spec.exporterHandle.toLowerCase()
      ) {
        instructionCounts.leftOut += 1;
        return;
      }
      const byDomain =
        spec.domain === undefined
          ? []
          : yield* sql<{ agentId: string }>`SELECT a.agent_id AS "agentId"
              FROM avalon_agents a
              JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
              WHERE a.org_id = ${orgId} AND a.role = 'lead' AND a.retired_at IS NULL
                AND lower(l.domain) = lower(${spec.domain})`;
      const matched =
        byDomain.length === 1
          ? byDomain
          : yield* sql<{ agentId: string }>`SELECT a.agent_id AS "agentId"
              FROM avalon_agents a
              WHERE a.org_id = ${orgId} AND a.role = 'lead' AND a.retired_at IS NULL
                AND lower(a.display_name) = lower(${spec.agent})`;
      if (matched.length !== 1) {
        instructionCounts.leftOut += 1;
        return;
      }
      const agentId = matched[0]!.agentId;
      const existing = yield* instructionsOf(orgId, agentId, owner);
      if (existing !== undefined && existing.body.trim() !== "") {
        instructionCounts.alreadySet += 1;
        return;
      }
      yield* writeInstructions(orgId, agentId, owner, spec.body).pipe(
        Effect.provideService(AvalonRefreshObserver, refreshes),
      );
      instructionCounts.written += 1;
    });

    const rowStep = Effect.fn("AvalonImport.row")(function* (decoded: Decoded, dealsOn: boolean) {
      const { line } = decoded;
      if ("extraMatchKeys" in decoded)
        return problem(
          line,
          "entry",
          decoded.extraMatchKeys.source,
          "A row with match fills fields and notes, and may void its entry.",
        );
      if (decoded.row === undefined)
        return problem(
          line,
          "file",
          null,
          `This line doesn't fit the format: ${capText(decoded.failure, 500)}`,
        );
      const one = decoded.row;
      if ("handover" in one) return yield* handover(one.handover);
      if ("agentInstruction" in one) return yield* agentInstruction(one.agentInstruction);
      if ("client" in one) {
        if (clients.has(one.client.source))
          return problem(line, "client", one.client.source, "Another client has this source id.");
        clients.set(one.client.source, one.client);
        return yield* client(line, one.client.source, true);
      }
      if ("project" in one) {
        if (projects.has(one.project.source))
          return problem(
            line,
            "project",
            one.project.source,
            "Another project has this source id.",
          );
        projects.set(one.project.source, one.project);
        return yield* project(line, one.project.source, true);
      }
      if ("contact" in one) return yield* contact(line, one.contact);
      if ("deal" in one)
        return dealsOn
          ? yield* deal(line, one.deal)
          : problem(line, "deal", one.deal.source, DEALS_OFF);
      return one.entry.match === undefined
        ? yield* entry(line, one.entry)
        : yield* matchEntry(line, one.entry);
    });

    /**
     * One read per kind for the chunk's rows, in its transaction: what they point at, whether
     * anyone changed it, and the clients their names already have. A row the chunk didn't name
     * ahead still reads alone, so nothing depends on this being complete.
     */
    const prefetch = Effect.fn("AvalonImport.prefetch")(function* (chunk: ReadonlyArray<Decoded>) {
      const origins = new Set<string>();
      const named: Array<ImportClient> = [];
      for (const { row: one } of chunk) {
        if (one === undefined || "handover" in one || "agentInstruction" in one) continue;
        if ("client" in one) {
          origins.add(originOf("client", one.client.source));
          if (!options.checkedClients && one.client.match === undefined) named.push(one.client);
          continue;
        }
        if ("entry" in one && one.entry.match !== undefined) continue;
        const [kind, spec] =
          "project" in one
            ? (["project", one.project] as const)
            : "contact" in one
              ? (["contact", one.contact] as const)
              : "deal" in one
                ? (["deal", one.deal] as const)
                : (["entry", one.entry] as const);
        origins.add(originOf(kind, spec.source));
        if ("client" in spec && spec.client !== undefined)
          origins.add(originOf("client", spec.client));
        if ("project" in spec && spec.project !== undefined)
          origins.add(originOf("project", spec.project));
      }
      const asked = [...origins].filter((origin) => !memo.found.has(origin));
      if (asked.length > 0) {
        const rows = yield* sql<{ recordId: string; key: string; origin: string }>`SELECT
            record_id AS "recordId", key, origin_key AS origin FROM avalon_records
          WHERE org_id = ${orgId} AND origin_key IN ${sql.in(asked)} ORDER BY origin_key`;
        const byOrigin = new Map(rows.map((one) => [one.origin, one]));
        for (const origin of asked) {
          const one = byOrigin.get(origin);
          memo.found.set(
            origin,
            one === undefined ? undefined : { recordId: one.recordId, key: one.key },
          );
        }
        if (rows.length > 0) {
          const edited = yield* sql<{ id: string }>`SELECT DISTINCT record_id AS id
            FROM avalon_record_changes WHERE org_id = ${orgId} AND via <> 'import'
              AND record_id IN ${sql.in(rows.map((one) => one.recordId))} ORDER BY record_id`;
          for (const one of edited) memo.edited.add(one.id);
        }
      }
      const names = named
        .filter((spec) => memo.found.get(originOf("client", spec.source)) === undefined)
        .flatMap((spec) =>
          spec.gstin === undefined ? [spec.name] : [spec.name, `${spec.name} (${spec.gstin})`],
        )
        .filter((name) => !memo.lowered.has(name));
      if (names.length === 0) return;
      const lowered = yield* sql<{ name: string; lower: string }>`SELECT value AS name,
          lower(value) AS lower FROM json_each(${encodeJson(names)}) ORDER BY key`;
      for (const one of lowered) memo.lowered.set(one.name, one.lower);
      const wanted = [...new Set(lowered.map((one) => one.lower))].filter(
        (lower) => !memo.named.has(lower),
      );
      if (wanted.length === 0) return;
      const same = yield* sql<
        Named & { lower: string; family: AvalonPartyKind }
      >`SELECT record_id AS "recordId", key,
          ${clientFamily(sql, sql`category`)} AS family,
          json_extract(fields_json, '$.gstin') AS gstin, lower(title) AS lower
        FROM avalon_records WHERE org_id = ${orgId} AND register_id = 'clients'
          AND state NOT IN ${sql.in(CLOSED)} AND lower(title) IN ${sql.in(wanted)}
        ORDER BY +key`;
      for (const lower of wanted) memo.named.set(lower, {});
      for (const one of same) {
        const matches = memo.named.get(one.lower)!;
        matches[one.family] ??= { recordId: one.recordId, key: one.key, gstin: one.gstin };
      }
    });

    // Only independent new entries can share a write. Refusals go through the ordered row path.
    const createPlainChunk = Effect.fn("AvalonImport.createPlainChunk")(function* (
      decoded: ReadonlyArray<Decoded>,
    ) {
      const first = decoded[0]?.row;
      if (first === undefined || !("entry" in first)) return false;
      const list = first.entry.list;
      // Other lists can need per-row issuance, name matching, links, or date-based start states.
      if ((list !== "work" && list !== "expenses") || failedLists.has(list)) return false;
      const specs: Array<ImportEntry> = [];
      const sources = new Set<string>();
      for (const { row } of decoded) {
        if (row === undefined || !("entry" in row)) return false;
        const spec = row.entry;
        if (
          spec.match !== undefined ||
          spec.list !== list ||
          spec.client !== undefined ||
          spec.project !== undefined ||
          spec.number !== undefined ||
          spec.suggested === true ||
          // Explicitly confirmed amounts can become the next row's stored slip baseline.
          spec.confirmed === true ||
          (spec.payments?.length ?? 0) > 0 ||
          Object.keys(spec.fields ?? {}).length > 0 ||
          Object.keys(spec.fieldLists ?? {}).length > 0 ||
          seen.entry.has(spec.source) ||
          sources.has(spec.source) ||
          memo.found.get(originOf("entry", spec.source)) !== undefined
        )
          return false;
        specs.push(spec);
        sources.add(spec.source);
      }

      const def = yield* listOf(list);
      if (def === undefined) return false;
      const pending = new Map<string, bigint>();
      const inputs = [];
      for (const spec of specs) {
        if (company.pending && withMoney(spec, def)) return false;
        const parsed = amountOf(spec, def);
        if (parsed !== undefined && "error" in parsed) return false;
        const amount = parsed?.money;
        if ((yield* slip(spec, def, amount, pending)) !== undefined) return false;
        const open = openFor(spec, def, amount, []);
        inputs.push({ spec, amount, open, input: entryInput(spec, def, amount, open, []) });
      }
      if (
        !(yield* records.createImportChunk(
          orgId,
          owner,
          list,
          inputs.map((one) => one.input),
        ))
      )
        return false;
      for (const [slot, most] of pending) largest.set(slot, most);
      for (const { spec, amount, open } of inputs) {
        seen.entry.add(spec.source);
        tally(spec, def, amount, open);
      }
      counts.entries.create += inputs.length;
      return true;
    });

    const rolledBack = <A, R>(work: Effect.Effect<A, Failure, R>) =>
      sql
        .withTransaction(work.pipe(Effect.andThen(Effect.fail(new Rollback()))))
        .pipe(Effect.catchTags({ AvalonImportRollback: () => Effect.void }));

    const started = Effect.fn("AvalonImport.started")(function* (
      action: "apply" | "check",
      lists: ReadonlyArray<string>,
    ) {
      const [row] = yield* sql<{ seq: number }>`INSERT INTO avalon_import_runs (org_id, batch,
          action, person_id, started_at, lists_json, summary_json)
        VALUES (${orgId}, ${doc.batch}, ${action}, ${owner}, ${now}, ${encodeJson(lists)},
          ${encodeJson({ done: 0, rows: scan.rows, beat: now, ...(options.file === undefined ? {} : { file: options.file }) })})
        RETURNING seq`;
      return row?.seq;
    });
    // The run's own row commits with its lists, so an undo knows which lists the batch made.
    const begin = Effect.gen(function* () {
      if (options.guard !== undefined) yield* options.guard;
      if (keep) yield* notImporting(orgId);
      yield* defineLists(true);
      if (!keep) return undefined;
      const made = listReport.filter((one) => one.action === "create").map((one) => one.list);
      return yield* started("apply", made);
    });
    const runSeq = keep
      ? yield* sql.withTransaction(begin)
      : yield* rolledBack(begin).pipe(Effect.as(undefined));
    // A check keeps only its own row while it runs, so how far it is reads as an import's does.
    const checkSeq = keep ? undefined : yield* started("check", []);
    watched.seq = runSeq ?? checkSeq ?? null;
    yield* refreshes.touch(orgId, "imports");

    let done = 0;
    yield* lines.pipe(
      Stream.zipWithIndex,
      Stream.grouped(CHUNK),
      Stream.runForEach((chunk) =>
        Effect.gen(function* () {
          const decoded: Array<Decoded> = [];
          for (const [text, index] of chunk)
            if (index + 1 > scan.headerAt && text.trim() !== "") {
              const parsed = yield* decodeJson(text).pipe(Effect.result);
              if (parsed._tag === "Failure") {
                decoded.push({ line: index + 1, row: undefined, failure: parsed.failure.message });
                continue;
              }
              const extraMatchKeys = entryMatchWithExtraKeys(parsed.success);
              if (extraMatchKeys !== undefined) {
                decoded.push({ line: index + 1, row: undefined, extraMatchKeys });
                continue;
              }
              const one = yield* decodeRow(parsed.success).pipe(Effect.result);
              decoded.push(
                one._tag === "Success"
                  ? { line: index + 1, row: one.success }
                  : { line: index + 1, row: undefined, failure: one.failure.message },
              );
            }
          const work = Effect.gen(function* () {
            if (!keep) yield* defineLists(false);
            yield* prefetch(decoded);
            const dealsOn =
              !decoded.some(({ row }) => row !== undefined && "deal" in row) ||
              (yield* sectionOn(orgId, "deals"));
            // With Deals off the gate is per row, so the chunk path is skipped.
            if (!dealsOn || !(yield* createPlainChunk(decoded)))
              for (const one of decoded) yield* rowStep(one, dealsOn);
            // What it filled and how far it got commit with the chunk, so an undo after a crash
            // still empties what it filled, and anyone reading the run sees where it stands.
            if (runSeq !== undefined) {
              const fresh = fills.slice(fillsWritten);
              // Appended, not written whole: a large file's fills would be rewritten every chunk.
              const summary =
                fresh.length === 0
                  ? sql`COALESCE(summary_json, '{}')`
                  : sql`json_set(COALESCE(summary_json, '{}'), '$.filled', json((
                      SELECT json_group_array(json(value)) FROM (
                        SELECT value FROM json_each(COALESCE(summary_json, '{}'), '$.filled')
                        UNION ALL SELECT value FROM json_each(${encodeJson(fresh)})))))`;
              yield* sql`UPDATE avalon_import_runs
                SET summary_json = json_set(${summary}, '$.done', ${done + decoded.length},
                  '$.beat', ${yield* Clock.currentTimeMillis},
                  '$.rows', ${scan.rows}, '$.clients', json(${encodeJson(counts.clients)}),
                  '$.contacts', json(${encodeJson(counts.contacts)}),
                  '$.deals', json(${encodeJson(counts.deals)}),
                  '$.entries', json(${encodeJson(counts.entries)}),
                  '$.projects', json(${encodeJson(counts.projects)}))
                WHERE seq = ${runSeq}`;
              fillsWritten = fills.length;
            }
          });
          if (keep) yield* sql.withTransaction(work);
          else yield* rolledBack(work);
          if (checkSeq !== undefined)
            yield* sql`UPDATE avalon_import_runs
              SET summary_json = json_set(summary_json, '$.done', ${done + decoded.length},
                '$.beat', ${yield* Clock.currentTimeMillis})
              WHERE seq = ${checkSeq}`;
          forget();
          projectedEntries.clear();
          done += decoded.length;
          watched.done = done;
          yield* refreshes.touch(orgId, "imports");
          if (progress !== undefined) yield* progress(done, scan.rows);
        }),
      ),
    );

    yield* sql.withTransaction(tieAll);

    const asMoney = (minor: bigint, currency: string): AvalonMoney => ({
      minor: Number(minor),
      currency,
    });
    const byName = <A>(rows: Iterable<readonly [string, A]>) =>
      [...rows].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const report: ImportReport = {
      batch: doc.batch,
      asOf: doc.asOf ?? null,
      applied: keep,
      rows: scan.rows,
      lists: listReport,
      ...counts,
      fileProblems,
      changed,
      taxIdLabel: regionOf(company.country)?.taxIdLabel ?? "tax id",
      clientMatches,
      entryMatches,
      money: byName(money).map(([, one]) => ({
        list: one.list,
        entries: one.entries,
        total: asMoney(one.total, one.currency),
        paid: asMoney(one.paid, one.currency),
      })),
      stale: byName(stale).map(([list, one]) => ({ list, ...one })),
      filled: fills.filter((one) => one.entry?.voided !== true).length,
      voided: fills.filter((one) => one.entry?.voided === true).length,
      prospects,
      problems,
      more,
      handovers: handoverCounts,
      instructions: instructionCounts,
    };
    if (runSeq !== undefined) {
      const finished = yield* Clock.currentTimeMillis;
      yield* sql`UPDATE avalon_import_runs SET finished_at = ${finished},
          summary_json = ${encodeJson({ ...counts, rows: scan.rows, filled: fills, ...(options.file === undefined ? {} : { file: options.file }) })}
        WHERE seq = ${runSeq}`;
      if (counts.clients.create > 0) yield* refreshes.touch(orgId, "workChoices");
    }
    return report;
  }, workFailure);

  const fromFile = (path: string): Lines =>
    Stream.unwrap(
      Effect.gen(function* () {
        const info = yield* fs
          .stat(path)
          .pipe(Effect.mapError(() => invalid(`Avalon Flow can't read ${path}.`)));
        if (info.type !== "File") return yield* invalid(`${path} isn't a file.`);
        if (Number(info.size) > MAX_FILE_BYTES)
          return yield* invalid(
            `${path} is over a gigabyte. Split it into files with the same batch.`,
          );
        return fs.stream(path).pipe(
          Stream.mapError(() => invalid(`Avalon Flow couldn't read ${path} to the end.`)),
          Stream.decodeText,
          Stream.splitLines,
        );
      }),
    );

  const entryFor = Effect.fn("AvalonImport.entryFor")(function* (
    action: ImportLive["action"],
    personId: AvalonPersonId,
    batch: string,
  ) {
    return {
      action,
      personId,
      startedAt: yield* Clock.currentTimeMillis,
      batch,
      file: null,
      seq: null,
      done: 0,
      of: 0,
    } satisfies ImportLive;
  });

  return AvalonImport.of({
    plan: Effect.fn("AvalonImport.plan")(function* (orgId, owner, lines, options) {
      const entry = yield* entryFor("check", owner, "");
      const forget = Effect.suspend(() =>
        entry.seq === null
          ? Effect.void
          : sql`DELETE FROM avalon_import_runs WHERE seq = ${entry.seq} AND action = 'check'`.pipe(
              Effect.ignore,
            ),
      );
      return yield* tracked(orgId, entry, (one) =>
        run(orgId, owner, lines, false, options ?? {}, one).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.ensuring(forget),
        ),
      );
    }),
    apply: Effect.fn("AvalonImport.apply")(function* (orgId, owner, lines, options) {
      const entry = yield* entryFor("apply", owner, "");
      return yield* tracked(orgId, entry, (one) =>
        run(orgId, owner, lines, true, options ?? {}, one).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ),
      );
    }),
    undo: Effect.fn("AvalonImport.undo.run")(function* (orgId, owner, batch, options) {
      const work = Effect.fn("AvalonImport.undo.work")(function* (entry: ImportLive | undefined) {
        const undone = yield* undoBatch(orgId, owner, batch, options, entry).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(AvalonRecords, records),
          Effect.provideService(AvalonRefreshObserver, refreshes),
          withChats,
        );
        // An undo deletes entries outright, so no logged change tells anyone it happened.
        if (undone.applied) {
          yield* records.announce(orgId);
          if (undone.removes.clients + undone.removes.projects > 0)
            yield* refreshes.touch(orgId, "workChoices");
        }
        return undone;
      });
      if (!options.apply) return yield* work(undefined);
      return yield* tracked(orgId, yield* entryFor("undo", owner, batch), work);
    }),
    fromFile,
    running: Effect.fn("AvalonImport.running")((orgId) =>
      Effect.sync(() =>
        [...(live.get(orgId) ?? [])]
          .map((one) => ({ ...one }))
          .toSorted((a, b) => a.startedAt - b.startedAt),
      ),
    ),
  });
});

export const layer = Layer.effect(AvalonImport, make);
