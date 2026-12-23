import { capText } from "../text.ts";
import {
  type AvalonMakeReceiptInput,
  type AvalonReceiptsInput,
  AVALON_RECORD_CHANGES_CAP,
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonCompanyProfileInput,
  type AvalonCompanyProfileSetInput,
  type AvalonDatesInput,
  type AvalonIssueInput,
  type AvalonDraftCreditNoteInput,
  type AvalonListDefineInput,
  type AvalonListsInput,
  type AvalonListUpdateInput,
  type AvalonMoney,
  type AvalonMoneySummaryInput,
  type AvalonPaymentInput,
  type AvalonPaymentVoidInput,
  AvalonAttachment,
  AvalonChatId,
  AvalonMessageId,
  type AvalonWorkFile,
  type AvalonWorkFilesInput,
  type AvalonVoidInput,
  AvalonRecordKey,
  calendarTimeMillis,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { liveScopes } from "../access/liveScopes.ts";

import type { PendingUploadOwner } from "../../assets/AttachmentUpload.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { readableFrom } from "../chat/sharing.ts";
import { keepLogo } from "../gendocs/brand.ts";
import { remakeForEntry, WriteTransactionRenderKind } from "../gendocs/make.ts";
import { issueEntry } from "../gendocs/amounts.ts";
import * as Numbers from "../gendocs/numbering.ts";
import * as CreditNotes from "../gendocs/creditNotes.ts";
import { undo } from "./statements/creditPayment.ts";
import { listReceipts, makeReceipt as makeReceiptFor, unsetAgainst } from "../gendocs/receipts.ts";
import { readProfile, setProfile, waitingOnCountry } from "./companyProfile.ts";
import { wakeRefused } from "./countryWake.ts";
import { AvalonRecords } from "./AvalonRecords.ts";
import { dates as datesView, moneySummary } from "./moneyViews.ts";
import {
  asBooks,
  asViewer,
  booksHolder,
  found,
  ownerAtSave,
  ownerWriter,
  placeRefusals,
  theOwner,
} from "./ownerWork.ts";
import { memberList } from "./listProjection.ts";
import { lookaheadPage } from "./page.ts";
import { chatLinksFor, iso, workFailure } from "./recordRows.ts";
import {
  FUNDING_NEEDS_REPAYMENT,
  fundingStranded,
  owedToPartner,
  recordsRepayment,
  REPAYMENTS_STILL_OWED,
} from "./reimbursement.ts";
import { findBankList } from "./statements/bankList.ts";
import {
  allLists,
  checkWatch,
  checkFeatures,
  hasFeatures,
  registerFeatures,
  defineList as makeList,
  encodeDefinition,
  type FieldDef,
  idFor,
  isBankRegister,
  isUnissuedDraft,
  listDef,
  openCounts,
  proposalFor,
  remindTarget,
  sectionOffRefusal,
  sectionOptionsRefusal,
  storedCategoryLabels,
  followTeamChange,
  teamListChange,
  teamListRefusal,
  toDefinition,
  unknownList,
} from "./registers.ts";
import {
  AVALON_OWNER_LEVEL,
  keyedViewer,
  placesOf,
  teamLists,
  viewerOfPeople,
} from "./teamView.ts";

/** What clients read and do with lists, money and the company profile. */

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const millis = (value: string, field: string) => {
  const ms = calendarTimeMillis(value);
  return Number.isFinite(ms) ? Effect.succeed(ms) : Effect.fail(invalid(`${field} is not a time.`));
};

export const lists = Effect.fn("AvalonMoney.lists")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonListsInput,
) {
  const { viewer, refused } = yield* placeRefusals(people, input.orgId);
  const team = viewer.teammate ? viewer.person.personId : undefined;
  const shared = team === undefined ? new Set<string>() : yield* teamLists(input.orgId);
  const all = yield* allLists(input.orgId);
  // Only owner-level readers learn which list statements go to; a teammate never gets that list.
  const bank = team === undefined ? (yield* findBankList(input.orgId))?.id : undefined;
  const available = [...all.values()]
    // Docs and deals are lists underneath, with their own screens and RPCs.
    .filter(
      (def) =>
        def.id !== "docs" &&
        def.id !== "deals" &&
        (input.archived === true || def.archivedAt === null),
    )
    .filter(
      (def) => team === undefined || shared.has(def.id) || (!refused.money && def.builtIn === null),
    );
  const candidates =
    team === undefined
      ? available
      : (yield* Effect.forEach(available, (def) => memberList(input.orgId, team, def))).flatMap(
          (view) => (view ? [view.def] : []),
        );
  const open = yield* openCounts(
    input.orgId,
    team === undefined ? AVALON_OWNER_LEVEL : viewerOfPeople([team]),
    team === undefined ? undefined : candidates.map((def) => def.id),
  );
  // Visible open counts cannot establish emptiness. Check the same predicate as the
  // write in one query, without exposing counts or details of private entries.
  const empty = new Set<string>();
  if (shared.size) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`SELECT g.register_id AS id FROM avalon_registers g
      WHERE g.org_id = ${input.orgId} AND g.register_id IN ${sql.in([...shared])}
        AND NOT EXISTS (${ownerLevelListEntries(sql, input.orgId, sql`g.register_id`)})`;
    for (const row of rows) empty.add(row.id);
  }
  return {
    lists: candidates
      .filter((def) => team === undefined || shared.has(def.id) || open.has(def.id))
      .map((def) => ({
        ...toDefinition(
          def,
          open.get(def.id) ?? 0,
          input.accept,
          def.id === bank,
          team === undefined,
        ),
        ...(shared.has(def.id) && def.archivedAt === null ? { canArchive: empty.has(def.id) } : {}),
      })),
    billToByName: true,
  };
}, workFailure);

/** Rename, archive or restore a defined list, and retire or restore its fields. Never deletes. */
/**
 * Who sees a list moved: open Work pages read again from scratch, and the shell's list sections
 * and the pulse are told, by the chat path and the settings path alike. After commit.
 */
export const announceTeamChange = Effect.fn("AvalonMoney.announceTeamChange")(function* (
  orgId: AvalonOrgId,
) {
  yield* (yield* AvalonRecords).announce(orgId);
  const refresh = yield* AvalonRefreshObserver;
  for (const topic of ["workLists", "shell", "pulse"] as const) yield* refresh.touch(orgId, topic);
});

const ownerLevelListEntries = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  list: string | Statement.Fragment,
) => sql`SELECT 1 FROM avalon_records WHERE org_id = ${orgId} AND register_id = ${list} LIMIT 1`;

const ownerLevelOwesPartners = (sql: SqlClient.SqlClient, orgId: AvalonOrgId) =>
  sql`SELECT 1 FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'expenses'
    AND r.state <> 'dropped' AND ${owedToPartner(sql)} LIMIT 1`;

const ownerLevelListHasPayments = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, list: string) =>
  sql`SELECT 1 FROM avalon_record_payments p
      JOIN avalon_records r ON r.org_id = p.org_id AND r.record_id = p.record_id
      WHERE p.org_id = ${orgId} AND r.register_id = ${list}
        AND p.voided_at IS NULL LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0));

export const updateList = Effect.fn("AvalonMoney.updateList")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonListUpdateInput,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const { viewer } = yield* placeRefusals(people, input.orgId);
      const isOwner = !viewer.teammate;
      const ownerOnly = (message: string) =>
        new AvalonChatError({ reason: "not_allowed", message });
      if (input.team === true) {
        const reserved = teamListRefusal(input.list, false);
        if (reserved !== undefined) return yield* reserved;
      }
      const def = yield* listDef(input.orgId, input.list);
      if (def === undefined)
        return yield* isOwner
          ? unknownList(input.list)
          : ownerOnly("Only an owner can do that in Work.");
      if (def.builtIn !== null) return yield* invalid(`${def.name} is built in and can't change.`);
      if (!isOwner) {
        if (hasFeatures(input))
          return yield* ownerOnly("Only an owner can change register settings.");
        if (def.team !== true) return yield* ownerOnly("Only an owner can do that in Work.");
        if (input.team !== undefined && input.team !== def.team)
          return yield* ownerOnly("Only an owner can change who sees a list.");
        if (input.payments !== undefined && input.payments !== (def.payments === true))
          return yield* ownerOnly("Only an owner can change a list's payment settings.");
        if (input.numbering !== undefined)
          return yield* ownerOnly("Only an owner can change a list's numbering.");
      }
      const retire = new Set(input.retireFields ?? []);
      const restore = new Set(input.restoreFields ?? []);
      const unknown = [...retire, ...restore].filter(
        (key) => !def.fields.some((one) => one.key === key),
      );
      if (unknown.length > 0) return yield* invalid(`${def.name} has no ${unknown.join(", ")}.`);
      if (!isOwner) {
        const restricted = [...retire, ...restore].some((key) => {
          const field = def.fields.find((one) => one.key === key);
          return (
            field !== undefined &&
            (field.type === "money" || (field.sensitive && field.type !== "file"))
          );
        });
        if (restricted)
          return yield* ownerOnly("Only an owner can change a list's money or private fields.");
        if (input.archived === true && def.archivedAt === null) {
          if ((yield* ownerLevelListEntries(sql, input.orgId, def.id)).length > 0)
            return yield* ownerOnly("Only an owner can archive a list that has entries.");
        }
      }
      const problem =
        input.numbering === undefined ? undefined : Numbers.ruleProblem(input.numbering);
      if (problem !== undefined) return yield* invalid(problem);
      const kept: ReadonlyArray<FieldDef> = def.fields.map((one) => {
        const { retired: _retired, ...kept } = one;
        return retire.has(one.key)
          ? { ...kept, retired: true as const }
          : restore.has(one.key)
            ? kept
            : one;
      });
      // A numbered list shows its number in a field of its own.
      const fields: ReadonlyArray<FieldDef> =
        input.numbering === undefined || kept.some((one) => one.key === "number")
          ? kept
          : [...kept, { key: "number", label: "Number", type: "text", sensitive: false }];
      if (def.id === "expenses") {
        if (fundingStranded(fields)) return yield* invalid(FUNDING_NEEDS_REPAYMENT);
        if (
          recordsRepayment(def.fields) &&
          !recordsRepayment(fields) &&
          (yield* ownerLevelOwesPartners(sql, input.orgId)).length > 0
        )
          return yield* invalid(REPAYMENTS_STILL_OWED);
      }
      const numbering = input.numbering ?? def.numbering;
      const now = yield* Clock.currentTimeMillis;
      const archivedAt =
        input.archived === undefined
          ? def.archivedAt
          : input.archived
            ? (def.archivedAt ?? now)
            : null;
      const name = input.name ?? def.name;
      if ((input.team ?? def.team) === true) {
        const refused = teamListRefusal(def.id, yield* isBankRegister(input.orgId, def.id));
        if (refused !== undefined) return yield* refused;
      }
      const unused = Object.keys(input.stateLabels ?? {}).filter(
        (state) => !def.states.some((one) => one === state),
      );
      if (unused.length > 0) return yield* invalid(`${def.name} doesn't use ${unused.join(", ")}.`);
      const stateLabels = { ...def.stateLabels, ...input.stateLabels };
      const unlisted = Object.keys(input.categoryLabels ?? {}).filter(
        (category) => !def.categories.includes(category),
      );
      if (unlisted.length > 0)
        return yield* invalid(`${def.name} has no category ${capText(unlisted.join(", "), 80)}.`);
      const categoryLabels = storedCategoryLabels(def.id, {
        ...def.categoryLabels,
        ...input.categoryLabels,
      });
      const payments = input.payments ?? def.payments === true;
      if (payments !== (def.payments === true)) {
        if (!payments && def.id === "invoices")
          return yield* invalid(`${def.name} are always paid over time.`);
        if (payments && !def.amount)
          return yield* invalid(`${def.name} has no amounts, so nothing to pay over time.`);
        if (!payments && (yield* ownerLevelListHasPayments(sql, input.orgId, def.id)))
          return yield* invalid(
            `Some ${def.name} entries have payments. Take those back first, then turn this off.`,
          );
      }
      const sectionRefused = yield* sectionOptionsRefusal(input.orgId, def.id, {
        remindOn: input.remindOn,
        check: input.check,
      });
      if (sectionRefused !== undefined) return yield* sectionRefused;
      const {
        id: _id,
        builtIn: _builtIn,
        name: _name,
        prefix: _prefix,
        archivedAt: _archivedAt,
        rev: _rev,
        categoryLabels: _labels,
        payments: _payments,
        remindOn: previousReminder,
        check: previousCheck,
        ...definition
      } = def;
      const reminder =
        input.remindOn === undefined
          ? previousReminder
          : input.remindOn === null
            ? undefined
            : remindTarget(fields, def, input.remindOn);
      const check = input.check === undefined ? previousCheck : (input.check ?? undefined);
      const next = teamListChange(
        def,
        {
          ...definition,
          ...registerFeatures(input),
          fields,
          stateLabels,
          ...(reminder === undefined || reminder === "due" ? {} : { remindOn: reminder }),
          ...(check === undefined ? {} : { check }),
          ...(numbering === undefined ? {} : { numbering }),
          ...(Object.keys(categoryLabels).length === 0 ? {} : { categoryLabels }),
          ...(payments ? { payments: true as const } : {}),
        },
        input.team,
        now,
      );
      const teamMoved = next.team !== def.team;
      const watchRefused = checkWatch(next) ?? checkFeatures(next);
      if (watchRefused !== undefined) return yield* watchRefused;
      const sameLabels = (a: Readonly<Record<string, string>>, b: typeof a) =>
        Object.keys(a).length === Object.keys(b).length &&
        Object.entries(a).every(([key, label]) => b[key] === label);
      const changed =
        hasFeatures(input) ||
        teamMoved ||
        name !== def.name ||
        payments !== (def.payments === true) ||
        !sameLabels(categoryLabels, def.categoryLabels ?? {}) ||
        def.states.some((state) => stateLabels[state] !== def.stateLabels[state]) ||
        archivedAt !== def.archivedAt ||
        fields.length !== def.fields.length ||
        fields.some((one, index) => one.retired !== def.fields[index]?.retired) ||
        def.remindOn !== next.remindOn ||
        def.check?.field !== next.check?.field ||
        def.check?.below !== next.check?.below ||
        def.check?.above !== next.check?.above ||
        numbering?.prefix !== def.numbering?.prefix ||
        numbering?.series !== def.numbering?.series ||
        numbering?.width !== def.numbering?.width;
      if (changed) {
        if (input.rev !== def.rev)
          return yield* new AvalonChatError({
            reason: "conflict",
            message: `${def.name} changed since you read it; it is at revision ${def.rev} now.`,
          });
        yield* sql`UPDATE avalon_registers SET name = ${name}, archived_at = ${archivedAt},
            definition_json = ${yield* encodeDefinition(next)},
            rev = rev + 1
          WHERE org_id = ${input.orgId} AND register_id = ${def.id}`;
        const closed = yield* followTeamChange(input.orgId, def, next);
        if (archivedAt !== def.archivedAt || closed)
          yield* (yield* AvalonRefreshObserver).touch(input.orgId, "shell");
        // Opened to the team or closed again: its entries are where the list now puts them.
        yield* liveScopes(sql).followListFacts(input.orgId, [def.id]);
        yield* (yield* AvalonRefreshObserver).touch(input.orgId, "workLists");
        if (teamMoved) yield* announceTeamChange(input.orgId);
      }
      const stored = yield* listDef(input.orgId, def.id);
      if (stored === undefined) return yield* unknownList(def.id);
      return toDefinition(
        stored,
        (yield* openCounts(
          input.orgId,
          isOwner ? AVALON_OWNER_LEVEL : viewerOfPeople([viewer.person.personId]),
          [def.id],
        )).get(def.id) ?? 0,
        input.accept,
        isOwner && (yield* findBankList(input.orgId))?.id === def.id,
        isOwner,
      );
    }),
  );
}, workFailure);

/**
 * A new list from New list, checked as `list_define` checks one. The tap is the agreement, so no
 * proposal card is posted; the refusals are the host's own sentences. Money and private lists stay
 * owner-level.
 */
export const defineList = Effect.fn("AvalonMoney.defineList")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonListDefineInput,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const { viewer } = yield* placeRefusals(people, input.orgId);
      const isOwner = !viewer.teammate;
      if (!isOwner) {
        if (input.visibility || hasFeatures(input))
          return yield* new AvalonChatError({
            reason: "not_allowed",
            message: "Only an owner can set list visibility or register settings.",
          });
        if (
          input.amount === true ||
          input.currency !== undefined ||
          (input.fields ?? []).some((one) => one.type === "money")
        )
          return yield* new AvalonChatError({
            reason: "not_allowed",
            message: "Only an owner can make a list with amounts or money fields.",
          });
        if (input.team === false)
          return yield* new AvalonChatError({
            reason: "not_allowed",
            message: "Only an owner can make a private list.",
          });
      }
      // A person names the list on a form with no prefix field; `list_define`'s refusals tell an
      // agent which call to make instead, so these say what to change in the form.
      const id = idFor(input.name) ?? null;
      const [same] = yield* sql<{ name: string }>`SELECT name FROM avalon_registers
        WHERE org_id = ${input.orgId} AND built_in = 0
          AND (register_id = ${id} OR lower(trim(name)) = ${input.name.trim().toLowerCase()})`;
      if (same !== undefined)
        return yield* invalid(`There is already a list called ${same.name}. Choose another name.`);
      const proposal = yield* proposalFor(input.orgId, {
        name: input.name,
        autoPrefix: true,
        visibility: input.visibility,
        ...registerFeatures(input),
        fields: input.fields,
        categories: input.categories,
        amount: input.amount,
        currency: input.currency,
        team: isOwner ? input.team : true,
      });
      yield* sectionOffRefusal(input.orgId, proposal);
      yield* makeList(
        input.orgId,
        proposal,
        yield* Clock.currentTimeMillis,
        viewer.person.personId,
      );
      const stored = yield* listDef(input.orgId, proposal.id);
      if (stored === undefined) return yield* unknownList(proposal.id);
      return toDefinition(stored, 0, input.accept, false, isOwner);
    }),
  );
}, workFailure);

/** `o:<offset>`: a page of the dates view. */
const offsetOf = (cursor: string | undefined) => {
  if (cursor === undefined) return Effect.succeed(0);
  const found = /^o:(\d{1,9})$/.exec(cursor);
  return found === null
    ? Effect.fail(invalid("That page cursor is stale."))
    : Effect.succeed(Number.parseInt(found[1]!, 10));
};

export const dates = Effect.fn("AvalonMoney.dates")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDatesInput,
) {
  // The same reader and view as Money's count of them, so the list never refuses its count.
  const team = yield* moneyReader(people, input.orgId);
  const from = yield* millis(input.from, "from");
  const to = yield* millis(input.to, "to");
  if (to <= from) return yield* invalid("to comes after from.");
  const offset = yield* offsetOf(input.cursor);
  const now = yield* Clock.currentTimeMillis;
  const page = yield* datesView(
    input.orgId,
    {
      from,
      to,
      lists: input.lists,
      open: input.open,
      money: true,
      offset,
      limit: input.limit,
      viewer: team === undefined ? AVALON_OWNER_LEVEL : viewerOfPeople([team]),
    },
    now,
  );
  const next = offset + page.rows.length;
  return {
    rows: page.rows,
    total: page.total,
    nextCursor: next < page.total ? `o:${next}` : null,
    asOf: iso(now),
  };
}, workFailure);

/** Owing clients a screen is sent; the rest are counted, and `allClients` reads them all. */
const SCREEN_CLIENTS = 20;

export const money = Effect.fn("AvalonMoney.summary")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonMoneySummaryInput,
  /** A coding agent's key reads it: every figure and row without what a key never carries. */
  options: { readonly keyed?: boolean } = {},
) {
  const team = yield* moneyReader(people, input.orgId);
  // For a client's page, a teammate without the Money switch reads none, whatever project they are on.
  const hidden =
    input.party !== undefined && team !== undefined && !(yield* placesOf(input.orgId, team)).money;
  const base = team === undefined ? AVALON_OWNER_LEVEL : viewerOfPeople(hidden ? [] : [team]);
  const summary = yield* moneySummary(
    input.orgId,
    yield* Clock.currentTimeMillis,
    options.keyed === true ? keyedViewer(base) : base,
    { moneyDates: true },
  );
  const { byClient } = summary.owed;
  const shown =
    input.party !== undefined
      ? {
          ...summary,
          owed: {
            ...summary.owed,
            byClient: byClient.filter((one) => one.party?.key === input.party),
          },
        }
      : input.allClients === true || byClient.length <= SCREEN_CLIENTS
        ? summary
        : {
            ...summary,
            owed: {
              ...summary.owed,
              byClient: byClient.slice(0, SCREEN_CLIENTS),
              byClientMore: byClient.length - SCREEN_CLIENTS,
            },
          };
  return input.upcomingRows === false ? { ...shown, upcoming: [] } : shown;
}, workFailure);

const noMoney = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can open Money for you.",
});
/** The caller; for anyone besides the owner, only with the Money switch. */
const moneyReader = Effect.fn("AvalonMoney.reader")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const { viewer, refused } = yield* placeRefusals(people, orgId);
  if (!viewer.teammate) return undefined;
  if (refused.money) return yield* noMoney;
  return viewer.person.personId;
});

/** `moneyReader` for a server caller holding ids: undefined for owner level, or the teammate. */
export const moneyViewer = (orgId: AvalonOrgId, personId: AvalonPersonId) =>
  moneyReader([{ _tag: "person", orgId, personId }], orgId);

/**
 * The owner's Issue tap: the entry's number from its list's series, the same one if asked twice.
 * On a quote it is Mark sent, so a draft quote also reads sent.
 */
export const issue = Effect.fn("AvalonMoney.issue")(
  function* (people: ReadonlyArray<PersonIdentity>, input: AvalonIssueInput) {
    const person = yield* theOwner(people, input.orgId);
    const writer = ownerWriter(person);
    const records = yield* AvalonRecords;
    const notes = yield* CreditNotes.CreditNotes;
    return yield* asViewer(
      person,
      Effect.gen(function* () {
        const issueAndMarkSent = Effect.gen(function* () {
          if ((yield* records.get(input.orgId, input.key))?.registerId === "credit_notes")
            return yield* notes.issue(input.orgId, writer, input.key);
          const issued = yield* issueEntry(input.orgId, writer, input.key, input.confirmedNumber);
          if (issued.number === null || issued.state !== "open") return issued;
          if ((yield* records.get(input.orgId, issued.key))?.registerId !== "quotes") return issued;
          const sent = yield* records.update(input.orgId, writer, issued.key, { state: "waiting" });
          return { ...issued, state: sent.state };
        });
        const issued = yield* issueAndMarkSent;
        const remade =
          issued.number !== null && issued.state !== "dropped"
            ? yield* remakeForEntry({
                orgId: input.orgId,
                entryKey: issued.key,
                requester: { _tag: "owner", personId: person.personId, writer },
                admit: ownerAtSave(person, (yield* AvalonIdentity).owner),
              }).pipe(Effect.provideService(WriteTransactionRenderKind, "issued-entry"))
            : { documents: [], problems: [] };
        return {
          ...issued,
          documents: remade.documents.map((doc) => ({
            key: AvalonRecordKey.make(doc.key),
            title: doc.title,
            version: doc.version,
          })),
          problems: remade.problems,
        };
      }),
    );
  },
  (effect) => effect.pipe(Effect.provide(CreditNotes.layer), workFailure),
);

const withoutDocuments = <A extends object>(entry: A) => ({
  ...entry,
  documents: [],
  problems: [],
});

/** The owner's Void tap: kept with its number, so the series stays complete. */
export const voidEntry = Effect.fn("AvalonMoney.void")(
  function* (people: ReadonlyArray<PersonIdentity>, input: AvalonVoidInput) {
    const person = yield* theOwner(people, input.orgId);
    const records = yield* AvalonRecords;
    const row = yield* records.get(input.orgId, input.key);
    const notes = yield* CreditNotes.CreditNotes;
    const writer = ownerWriter(person);
    const write =
      row?.registerId === "credit_notes"
        ? notes.voidEntry(input.orgId, writer, input.key)
        : Numbers.voidEntry(input.orgId, writer, input.key);
    return withoutDocuments(yield* asViewer(person, write));
  },
  (effect) => effect.pipe(Effect.provide(CreditNotes.layer), workFailure),
);

/** The owner's Undo void: back to owed, or paid, with the number it had. */
export const unvoidEntry = Effect.fn("AvalonMoney.unvoid")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonVoidInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const write = Numbers.unvoidEntry(input.orgId, ownerWriter(person), input.key);
  return withoutDocuments(yield* asViewer(person, write));
}, workFailure);

/** What Issue's confirmation shows: the number it would give now, which a concurrent issue may take. */
export const nextNumber = Effect.fn("AvalonMoney.nextNumber")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonIssueInput,
) {
  yield* theOwner(people, input.orgId);
  return yield* Numbers.numberPreview(input.orgId, input.key);
}, workFailure);

export const recordPayment = Effect.fn("AvalonMoney.recordPayment")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPaymentInput,
) {
  const person = yield* booksHolder(people, input.orgId);
  const records = yield* AvalonRecords;
  // A draft invoice isn't owed until it is issued, so nothing can be paid on it yet.
  const entry = yield* records.get(input.orgId, input.key);
  if (entry !== undefined && (yield* isUnissuedDraft(input.orgId, entry)))
    return yield* invalid(
      `${entry.key} is a draft. Issue it first, so it has its number and counts as owed, then record the payment.`,
    );
  const originKey = `owner:${person.personId}:${input.clientRequestId}`;
  const pay = (amount: AvalonMoney, withheld: boolean) =>
    records
      .pay(input.orgId, ownerWriter(person), input.key, {
        amount,
        paidOn: input.paidOn,
        ...(input.note === undefined ? {} : { note: input.note }),
        ...(withheld ? { withheld: true } : {}),
        originKey: withheld ? `${originKey}:tds` : originKey,
      })
      .pipe(Effect.map(({ row }) => row));
  const { owed, tds } = input;
  const sql = yield* SqlClient.SqlClient;
  /** The balance the form showed, unless this very tap was recorded already: a retry is no news. */
  const unmoved = Effect.gen(function* () {
    if (owed === undefined) return;
    const now = yield* records.get(input.orgId, input.key);
    if (
      now === undefined ||
      now.amountMinor === null ||
      (now.currency === owed.currency && Math.max(now.amountMinor - now.paid, 0) === owed.minor)
    )
      return;
    const mine = yield* sql`SELECT 1 FROM avalon_record_payments WHERE org_id = ${input.orgId}
      AND origin_key IN ${sql.in([originKey, `${originKey}:tds`])} LIMIT 1`;
    if (mine.length === 0)
      return yield* new AvalonChatError({
        reason: "conflict",
        message:
          "Someone just recorded a payment here, or changed the amount, so yours wasn't saved. Check what is still owed, then record it again if it's another payment.",
      });
  });
  // The cash and the TDS are recorded together or not at all.
  const row = yield* asBooks(
    person,
    unmoved.pipe(
      Effect.andThen(
        tds === undefined
          ? pay(input.amount, false)
          : input.amount.minor === 0
            ? pay(tds, true)
            : pay(input.amount, false).pipe(Effect.andThen(pay(tds, true))),
      ),
    ),
  );
  return yield* chatLinksFor(
    input.orgId,
    person.personId,
    yield* records.detail(row, AVALON_RECORD_CHANGES_CAP),
  );
}, workFailure);

export const voidPayment = Effect.fn("AvalonMoney.voidPayment")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPaymentVoidInput,
) {
  const person = yield* booksHolder(people, input.orgId);
  const records = yield* AvalonRecords;
  yield* found(input.orgId, input);
  const row = yield* asBooks(
    person,
    records.voidPayment(input.orgId, ownerWriter(person), input.key, input.paymentId),
  );
  return yield* chatLinksFor(
    input.orgId,
    person.personId,
    yield* records.detail(row, AVALON_RECORD_CHANGES_CAP),
  );
}, workFailure);

const decodeAttachments = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(AvalonAttachment)),
);

/** Files on messages in chats the owner is in, newest first: what an entry of theirs may keep. */
export const files = Effect.fn("AvalonMoney.files")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkFilesInput,
) {
  const person = yield* theOwner(people, input.orgId);
  return yield* readableFiles(input.orgId, person.personId, input);
}, workFailure);

/** Files sent in `personId`'s chats that they may read there, newest first. */
export const readableFiles = Effect.fn("AvalonMoney.readableFiles")(function* (
  orgId: string,
  personId: string,
  input: Omit<AvalonWorkFilesInput, "orgId">,
) {
  const sql = yield* SqlClient.SqlClient;
  const offset = yield* offsetOf(input.cursor);
  const limit = input.limit ?? 30;
  const text = input.text?.trim().toLowerCase() ?? "";
  const rows = yield* sql<{
    id: string;
    chatId: string;
    messageId: string;
    json: string | null;
    sentAt: string;
  }>`SELECT a.attachment_id AS id, a.chat_id AS "chatId", a.message_id AS "messageId",
      avalon_messages.attachments_json AS json, avalon_messages.created_at AS "sentAt"
    FROM avalon_message_attachments a
    JOIN avalon_messages ON avalon_messages.org_id = a.org_id
      AND avalon_messages.message_id = a.message_id
    JOIN avalon_chat_members c ON c.org_id = a.org_id AND c.chat_id = a.chat_id
      AND c.principal_kind = 'person' AND c.person_id = ${personId} AND c.left_at IS NULL
    WHERE a.org_id = ${orgId} AND avalon_messages.status <> 'deleted'
      AND ${readableFrom(sql, orgId, sql`COALESCE(c.joined_seq, 0)`)}
      AND (${text} = '' OR EXISTS (SELECT 1
        FROM json_each(COALESCE(avalon_messages.attachments_json, '[]')) j
        WHERE json_extract(j.value, '$.id') = a.attachment_id
          AND instr(lower(json_extract(j.value, '$.name')), ${text}) > 0))
    ORDER BY avalon_messages.created_at DESC, a.attachment_id LIMIT ${limit + 1} OFFSET ${offset}`;
  const { items, nextCursor } = lookaheadPage(rows, limit, () => `o:${offset + limit}`);
  return {
    files: items.flatMap((row): ReadonlyArray<AvalonWorkFile> => {
      const found = Option.getOrElse(decodeAttachments(row.json ?? "[]"), () => []).find(
        (attachment) => attachment.id === row.id,
      );
      return found === undefined
        ? []
        : [
            {
              attachmentId: row.id,
              name: found.name,
              mimeType: found.mimeType,
              chatId: AvalonChatId.make(row.chatId),
              messageId: AvalonMessageId.make(row.messageId),
              sentAt: row.sentAt,
            },
          ];
    }),
    nextCursor,
  };
});

export const companyProfile = Effect.fn("AvalonMoney.companyProfile")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonCompanyProfileInput,
) {
  yield* theOwner(people, input.orgId, "company");
  return yield* readProfile(input.orgId);
}, workFailure);

/**
 * A new logo is the caller's own fresh upload: claimed, checked as an agent's would be, and
 * copied to the org's file; the claimed upload goes once the profile holds the copy.
 */
export const setCompanyProfile = Effect.fn("AvalonMoney.setCompanyProfile")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonCompanyProfileSetInput,
  uploader?: PendingUploadOwner,
) {
  const person = yield* theOwner(people, input.orgId, "company");
  const { orgId, rev, logo: upload, ...fields } = input;
  const store = yield* Effect.serviceOption(AvalonAttachmentStore);
  const claimed =
    upload == null
      ? undefined
      : Option.isNone(store) || uploader === undefined
        ? yield* new AvalonChatError({
            reason: "unavailable",
            message: "Logos can't be saved here.",
          })
        : yield* store.value.claim([upload], uploader);
  const [file] = claimed?.attachments ?? [];
  if (upload != null && file === undefined)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "The logo didn't upload.",
    });
  const saved = yield* asViewer(
    person,
    Effect.gen(function* () {
      const logo =
        upload === null
          ? null
          : file === undefined
            ? undefined
            : (yield* keepLogo(orgId, { attachmentId: file.id, name: file.name })).logo;
      const before = yield* waitingOnCountry(orgId);
      const saved = yield* setProfile(
        orgId,
        { _tag: "person", personId: person.personId },
        { ...fields, ...(logo === undefined ? {} : { logo }) },
        rev,
      );
      // The save that chose a new company's country cleared its list: each on it is woken once.
      if (before.pending && saved.country !== null)
        yield* wakeRefused(orgId, before.waiting, saved.country, saved.homeCurrency);
      return saved;
    }),
    "company",
  ).pipe(
    Effect.tapError(() =>
      claimed === undefined || Option.isNone(store) ? Effect.void : store.value.release(claimed),
    ),
  );
  if (claimed !== undefined && Option.isSome(store) && upload != null) {
    yield* store.value.remove(claimed.attachments.map(({ id }) => id)).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(
          "Avalon couldn't remove the claimed logo upload after saving the profile",
          {
            orgId,
            cause,
          },
        ),
      ),
    );
    yield* store.value.discardPending([upload]).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(
          "Avalon couldn't discard the pending logo upload after saving the profile",
          {
            orgId,
            cause,
          },
        ),
      ),
    );
  }
  return saved;
}, workFailure);

/** Receipts for Money: newest first, each with its number, who it was from and what for. */
export const receipts = Effect.fn("AvalonMoney.receipts")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonReceiptsInput,
) {
  yield* theOwner(people, input.orgId);
  return { receipts: yield* listReceipts(input.orgId, { limit: input.limit ?? 100 }) };
}, workFailure);

/** The owner's tap on a payment or an advance: its receipt, numbered, with its PDF. */
export const makeReceipt = Effect.fn("AvalonMoney.makeReceipt")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonMakeReceiptInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const writer = ownerWriter(person);
  const made = yield* makeReceiptFor({
    orgId: input.orgId,
    writer,
    requester: { _tag: "owner", personId: person.personId, writer },
    paymentId: input.paymentId,
    key: input.key,
    advance:
      input.advance === undefined
        ? undefined
        : {
            client: input.advance.client,
            amount: input.advance.amount,
            receivedOn: input.advance.receivedOn,
            originKey: `receipt:advance:owner:${input.clientRequestId}`,
          },
    against: input.against,
    extras: { towards: input.towards, mode: input.mode, reference: input.reference },
    admit: ownerAtSave(person, (yield* AvalonIdentity).owner),
  });
  if (made.receipt === undefined)
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Avalon Flow couldn't read the receipt.",
    });
  return { receipt: made.receipt, problems: made.problems };
}, workFailure);

export const undoCreditPayment = Effect.fn("AvalonMoney.undoCreditPayment")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonIssueInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const result = yield* undo(input.orgId, ownerWriter(person), input.key);
  return { key: AvalonRecordKey.make(result.key) };
}, workFailure);

export const unapplyCredit = Effect.fn("AvalonMoney.unapplyCredit")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonIssueInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const result = yield* unsetAgainst(input.orgId, ownerWriter(person), input.key);
  return { key: AvalonRecordKey.make(result.key) };
}, workFailure);

export const draftCreditNote = Effect.fn("AvalonMoney.draftCreditNote")(
  function* (people: ReadonlyArray<PersonIdentity>, input: AvalonDraftCreditNoteInput) {
    const person = yield* theOwner(people, input.orgId);
    const notes = yield* CreditNotes.CreditNotes;
    const { row } = yield* notes.draft(input.orgId, ownerWriter(person), input);
    return { key: AvalonRecordKey.make(row.key) };
  },
  (effect) => effect.pipe(Effect.provide(CreditNotes.layer), workFailure),
);
