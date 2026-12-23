import { capText } from "../text.ts";
import {
  AvalonChatError,
  AvalonDocumentLine,
  AvalonEntryLines,
  type AvalonAttachment,
  type AvalonCashInput,
  type AvalonNamedFigure,
  type AvalonEntryLinesInput,
  type AvalonInvoiceFromQuoteInput,
  type AvalonMoneyBudgetSetInput,
  type AvalonNewExpenseInput,
  type AvalonNewInvoiceInput,
  type AvalonMoneyBudgetsInput,
  type AvalonOrgId,
  type AvalonRecordKey,
  type AvalonOutlookInput,
  type AvalonMatchPartnerInput,
  AvalonPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { PendingUploadOwner } from "../../assets/AttachmentUpload.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { keptFileId } from "../chat/attachmentIds.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { entryInputs, keepTypedInvoiceInputs } from "../gendocs/entryInputs.ts";
import { makeDocument } from "../gendocs/make.ts";
import { invoiceFromQuote as draftFromQuote } from "../gendocs/quotes.ts";
import { defaultRecipes } from "../gendocs/recipeDefaults.ts";
import { AvalonWorkspace, type StoredRecipe } from "../gendocs/workspace.ts";
import { budgetsView, setBudget as setBudgetFor } from "./budgets.ts";
import { countryFirst, homeCurrency, textLocale } from "./companyProfile.ts";
import { askSlip, dayIn, linesBeforeTax } from "./money.ts";
import {
  bankFiguresShown,
  cashEstimate,
  cashPosition,
  outlook as outlookOf,
  partnerFiguresShown,
  recentMoney,
} from "./moneyAnswers.ts";
import { findBankList } from "./statements/bankList.ts";
import { type AlertBalance, rejectedAlerts } from "./statements/bankAlerts.ts";
import { AvalonRecords, requestHashOf } from "./AvalonRecords.ts";
import { answeredByHand } from "../bills/bills.ts";
import { asViewer, dueMillis, ownFiles, ownerAtSave, ownerWriter, theOwner } from "./ownerWork.ts";
import { isOwnerOnly, iso, notFound, type RecordRow, workFailure } from "./recordRows.ts";
import { matchPartner as matchPartnerOf, partnersOwed } from "./partnersOwed.ts";
import { ClaimedExpenseReceipt, listDef, presetList } from "./registers.ts";

/** Money's answers as the owner's apps read them: the agent's own figures, never re-added here. */

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const OUTLOOK_DAYS = 30;
const ITEMS_SHOWN = 20;

const signed = (minor: bigint, currency: string) => ({ minor: Number(minor), currency });

export const cash = Effect.fn("AvalonMoneyAnswers.rpc.cash")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonCashInput,
) {
  yield* theOwner(people, input.orgId);
  const view = yield* cashPosition(input.orgId, yield* Clock.currentTimeMillis);
  const locale = yield* textLocale(input.orgId);
  const bankList = yield* findBankList(input.orgId);
  const recent = yield* recentMoney(input.orgId, bankList, view.asOf);
  // A balance says when alert mails since it were set aside: money may have moved it doesn't show.
  const setAside = Effect.fn("AvalonMoneyAnswers.rpc.cash.setAside")(function* (
    figure: AvalonNamedFigure,
  ) {
    if (figure.name !== "cash.balance" || figure.values.length === 0 || figure.asOf === null)
      return figure;
    const { unverified, unparsed } = yield* rejectedAlerts(input.orgId, Date.parse(figure.asOf));
    const count = unverified + unparsed;
    return count === 0
      ? figure
      : { ...figure, line: `${count} bank alert${count === 1 ? "" : "s"} since then set aside` };
  });
  const figures = [
    ...(yield* Effect.forEach(bankFiguresShown(view, bankList?.id, locale), setAside)),
    ...partnerFiguresShown(
      yield* partnersOwed(input.orgId, yield* homeCurrency(input.orgId), { openBills: true }),
      view.asOf,
      view.timeZone,
      locale,
    ),
  ];
  return {
    asOf: iso(view.asOf),
    today: view.today,
    timeZone: view.timeZone,
    known: view.known,
    accounts: view.accounts.map((one) => ({
      label: one.label,
      kind: one.kind,
      balance: { minor: one.minor, currency: one.currency },
      on: one.on,
      ageDays: one.ageDays,
      stale: one.stale,
      check: one.check,
      cannotTellApart: one.cannotTellApart,
      newerRead:
        one.newerRead === undefined || one.newerRead.standing === undefined
          ? null
          : {
              balance: { minor: one.newerRead.minor, currency: one.newerRead.currency },
              on: one.newerRead.on,
              standing: one.newerRead.standing,
            },
      ...(one.alert === undefined ? {} : { alert: alertOf(one.alert) }),
    })),
    notOfRecord: view.notOfRecord.flatMap((one) =>
      one.standing === undefined
        ? []
        : [
            {
              label: one.label,
              kind: one.kind,
              balance: { minor: one.minor, currency: one.currency },
              on: one.on,
              standing: one.standing,
            },
          ],
    ),
    byCurrency: view.byCurrency.map((one) => {
      const estimate = cashEstimate(one);
      return {
        currency: one.currency,
        accounts: one.accounts,
        total: one.total === null ? null : signed(one.total, one.currency),
        since: one.since,
        sameDay: one.sameDay,
        stale: one.stale,
        receivedSince: signed(one.receivedSince, one.currency),
        spentSince: signed(one.spentSince, one.currency),
        estimate: estimate === null ? null : signed(estimate, one.currency),
      };
    }),
    bankKnown: { through: view.bank.through },
    // Only when there are any: Money is read on every change.
    ...(view.alertAccounts.length === 0
      ? {}
      : {
          alertAccounts: view.alertAccounts.map((one) => ({
            label: `${one.bank} ••${one.account}`,
            alert: alertOf(one),
          })),
        }),
    ...(figures.length === 0 ? {} : { figures }),
    ...(recent.length === 0 ? {} : { recent }),
  };
}, workFailure);
const alertOf = (one: AlertBalance) => ({
  balance: { minor: one.balanceMinor, currency: one.currency },
  at: iso(one.sentAt),
});

export const outlook = Effect.fn("AvalonMoneyAnswers.rpc.outlook")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonOutlookInput,
) {
  yield* theOwner(people, input.orgId);
  const view = yield* outlookOf(input.orgId, yield* Clock.currentTimeMillis, OUTLOOK_DAYS);
  const window = view.windows[0]!;
  const item = (one: (typeof view.incoming)[number]) => ({
    key: one.key,
    title: one.title,
    list: one.list,
    on: dayIn(one.at, view.timeZone),
    money: one.money,
    repeats: one.kind === "repeat",
  });
  return {
    today: view.today,
    days: OUTLOOK_DAYS,
    through: window.through,
    expectedIn: window.expectedIn,
    expectedOut: window.expectedOut,
    net: window.net.map((one) => signed(one.minor, one.currency)),
    comingIn: view.incoming.slice(0, ITEMS_SHOWN).map(item),
    moreComingIn: Math.max(view.incoming.length - ITEMS_SHOWN, 0),
    goingOut: view.dueOut.slice(0, ITEMS_SHOWN).map(item),
    moreGoingOut: Math.max(view.dueOut.length - ITEMS_SHOWN, 0),
    pastDueOut: view.overdueOut.slice(0, ITEMS_SHOWN).map(item),
    overdueIn: view.overdueIn.slice(0, ITEMS_SHOWN).map((one) => ({
      key: one.key,
      title: one.title,
      list: "Invoices",
      on: dayIn(one.dueAt, view.timeZone),
      money: one.money,
      repeats: false,
    })),
    ...(view.overdueIn.length > ITEMS_SHOWN
      ? { moreOverdueIn: view.overdueIn.length - ITEMS_SHOWN }
      : {}),
    ...(view.partners.length === 0
      ? {}
      : {
          owedToPartners: view.partners.map((one) => ({
            personId: one.personId === null ? null : AvalonPersonId.make(one.personId),
            name: one.name,
            address: one.address,
            owed: one.owed,
            expenses: one.entries.length,
            oldest: dayIn(one.entries[0]!.at, view.timeZone),
            ...(one.personId === null
              ? { entries: one.entries.map((entry) => ({ key: entry.key, rev: entry.rev })) }
              : {}),
          })),
        }),
    ...(view.unsaid.length === 0
      ? {}
      : {
          partnersUnsaid: view.unsaid.map((one) => ({
            address: one.address,
            expenses: one.expenses,
            total: one.total,
            oldest: dayIn(one.at, view.timeZone),
            entries: one.seen,
          })),
        }),
    incomplete: view.incomplete,
    runway: view.runway.map((one) => ({
      currency: one.currency,
      months: one.months.map((month) => ({
        month: month.month,
        received: signed(month.received, one.currency),
        spent: signed(month.spent, one.currency),
        net: signed(month.net, one.currency),
      })),
      averageNet: signed(one.averageNet, one.currency),
      balance:
        one.balance === null
          ? null
          : {
              money: signed(one.balance.minor, one.currency),
              oldest: one.balance.oldest,
              stale: one.balance.stale,
            },
      withheld: one.withheld,
      enoughHistory: one.enoughHistory,
      historySince: one.historySince,
      runwayTenths: one.runwayTenths === null ? null : Number(one.runwayTenths),
    })),
  };
}, workFailure);

const budgetsOf = Effect.fn("AvalonMoneyAnswers.budgetsOf")(function* (
  orgId: AvalonOrgId,
  keyed = false,
) {
  const view = yield* budgetsView(orgId, yield* Clock.currentTimeMillis, undefined, keyed);
  return {
    month: view.month,
    budgets: view.budgets.map((one) => ({
      budgetId: one.budgetId,
      category: one.category,
      project: one.projectId === null ? null : { key: one.projectKey, title: one.projectTitle },
      limit: { minor: one.limitMinor, currency: one.currency },
      spent: signed(one.spent, one.currency),
      expenses: one.expenses,
      status: one.status,
      ...(one.about === undefined ? {} : { about: one.about }),
      ...(one.notCounted.length === 0
        ? {}
        : {
            notCounted: one.notCounted.map((money) => ({ currency: money.currency, spent: money })),
          }),
    })),
  };
});

export const budgets = Effect.fn("AvalonMoneyAnswers.rpc.budgets")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonMoneyBudgetsInput,
  options: { readonly keyed?: boolean } = {},
) {
  yield* theOwner(people, input.orgId);
  return yield* budgetsOf(input.orgId, options.keyed);
}, workFailure);

/** The owner's own set, change or removal of a budget; a retry of one request repeats it. */
export const setBudget = Effect.fn("AvalonMoneyAnswers.rpc.setBudget")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonMoneyBudgetSetInput,
) {
  const person = yield* theOwner(people, input.orgId);
  if (input.category === null && input.project === null)
    return yield* invalid("A budget is for a category, a project, or a category in a project.");
  if (input.limitMinor !== null) yield* countryFirst(input.orgId);
  const expenses = yield* listDef(input.orgId, "expenses");
  if (expenses === undefined)
    return yield* invalid("There is no expenses list yet, so nothing to budget.");
  const category =
    input.category === null
      ? null
      : expenses.categories.find((one) => one.toLowerCase() === input.category!.toLowerCase());
  if (category === undefined)
    return yield* invalid(`Expenses have no category ${capText(input.category!, 60)}.`);
  let projectId: string | null = null;
  if (input.project !== null) {
    const project = yield* (yield* AvalonRecords).get(input.orgId, input.project);
    if (project === undefined || project.registerId !== "projects")
      return yield* notFound(input.project);
    projectId = project.recordId;
  }
  yield* asViewer(
    person,
    setBudgetFor(
      input.orgId,
      {
        category,
        projectId,
        currency: input.currency,
        limitMinor: input.limitMinor,
        sourceEventId: `owner:${person.personId}:${input.clientRequestId}`,
      },
      { kind: "person", id: person.personId },
      yield* Clock.currentTimeMillis,
    ),
  );
  return yield* budgetsOf(input.orgId);
}, workFailure);

const decodeLines = Schema.decodeUnknownOption(Schema.Array(AvalonDocumentLine));
const isInvoiceGstRate = Schema.is(AvalonEntryLines.fields.gstRate);

export const entryLines = Effect.fn("AvalonMoneyAnswers.rpc.entryLines")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonEntryLinesInput,
) {
  yield* theOwner(people, input.orgId);
  const given = yield* entryInputs(input.orgId, input.key, { includeTypedDraft: true });
  // Lines are kept as they were given; an agent may have said a quantity or rate as a number.
  const said = Array.isArray(given.lines)
    ? given.lines.map((row: unknown) =>
        typeof row === "object" && row !== null
          ? Object.fromEntries(
              Object.entries(row).map(([name, cell]) => [
                name,
                typeof cell === "number" ? String(cell) : cell,
              ]),
            )
          : row,
      )
    : null;
  const gstRate = typeof given.gstRate === "number" ? String(given.gstRate) : given.gstRate;
  return {
    lines: Option.getOrNull(decodeLines(said)),
    ...(gstRate !== undefined && isInvoiceGstRate(gstRate) ? { gstRate } : {}),
  };
}, workFailure);

/** The template invoices are made with: the list's default, else the first there is. */
const invoiceTemplate = Effect.fn("AvalonMoneyAnswers.invoiceTemplate")(function* (
  orgId: AvalonOrgId,
) {
  const recipes = (yield* (yield* AvalonWorkspace).recipes(orgId)).filter(
    (one) => one.list === "invoices",
  );
  const defaults = yield* defaultRecipes(orgId, recipes);
  return recipes.find((one) => defaults.has(one.name)) ?? recipes[0];
});

/** A draft invoice's document made for the owner level with `given`; why not, the draft standing. */
const draftDocument = Effect.fn("AvalonMoneyAnswers.draftDocument")(function* (
  person: PersonIdentity,
  invoice: RecordRow,
  recipe: StoredRecipe,
  given: Readonly<Record<string, unknown>>,
  jobKey: string,
) {
  const own = new Set(recipe.inputs.filter((one) => one.from === "agent").map((one) => one.name));
  return yield* makeDocument({
    orgId: person.orgId,
    recipe: recipe.name,
    entry: invoice.key,
    given: Object.fromEntries(Object.entries(given).filter(([name]) => own.has(name))),
    doc: undefined,
    title: recipe.title,
    requester: { _tag: "owner", personId: person.personId, writer: ownerWriter(person) },
    jobKey,
    admit: ownerAtSave(person, (yield* AvalonIdentity).owner),
  }).pipe(
    Effect.map((document) => ({
      invoice: invoice.key,
      documents: document.documents.map((doc) => ({ key: doc.key, title: doc.title })),
      problems: [] as ReadonlyArray<string>,
    })),
    Effect.catchTags({
      AvalonChatError: (error) =>
        isOwnerOnly(error)
          ? Effect.fail(error)
          : placeMissing(invoice, error.message).pipe(
              Effect.map((problem) => ({
                invoice: invoice.key,
                documents: [],
                problems: [problem],
              })),
            ),
    }),
  );
});

/**
 * The person's own words for the one document failure they fix elsewhere: the GST rule in
 * `gendocs/compute.ts` that a client needs a place of supply. Agents keep the recipe's message.
 */
const placeMissing = Effect.fn("AvalonMoneyAnswers.placeMissing")(function* (
  invoice: RecordRow,
  message: string,
) {
  if (invoice.partyId === null || !message.includes("client has no place of supply"))
    return message;
  const sql = yield* SqlClient.SqlClient;
  const [client] = yield* sql<{ title: string }>`SELECT title FROM avalon_records
    WHERE org_id = ${invoice.orgId} AND record_id = ${invoice.partyId}`;
  return client === undefined
    ? message
    : `${client.title} has no place of supply or GSTIN, which a GST invoice needs. Add one on its page in Clients, then try again.`;
});

/**
 * "Make invoice" on a quote: its draft invoice, once per quote, and that invoice's document made
 * with the quote's own lines and client, as `avalon_document` with `from` makes it for an agent.
 */
export const invoiceFromQuote = Effect.fn("AvalonMoneyAnswers.rpc.invoiceFromQuote")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonInvoiceFromQuoteInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const made = yield* asViewer(person, draftFromQuote(input.orgId, ownerWriter(person), input.key));
  const recipe = yield* invoiceTemplate(input.orgId);
  if (recipe === undefined)
    return {
      invoice: made.entry.key,
      documents: [],
      problems: ["There is no invoice template yet, so the draft has no PDF."],
    };
  return yield* draftDocument(
    person,
    made.entry,
    recipe,
    made.given,
    `owner:${person.personId}:${input.clientRequestId}`,
  );
}, workFailure);

const recordOf = Effect.fn("AvalonMoneyAnswers.recordOf")(function* (
  orgId: AvalonOrgId,
  key: string,
  list: "clients" | "projects",
) {
  const row = yield* (yield* AvalonRecords).get(orgId, key);
  if (row === undefined || row.registerId !== list) return yield* notFound(key);
  return row.recordId;
});

/**
 * An invoice typed by hand: a Draft for the client, owed by nobody until it is issued, and its
 * PDF made with the saved lines, which set its amount and tax.
 */
export const newInvoice = Effect.fn("AvalonMoneyAnswers.rpc.newInvoice")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonNewInvoiceInput,
) {
  const person = yield* theOwner(people, input.orgId);
  if ((input.client === undefined) === (input.billTo === undefined))
    return yield* invalid(
      "Say who the invoice is for: a client, or a name to bill. Nothing was saved.",
    );
  yield* countryFirst(input.orgId);
  const recipe = yield* invoiceTemplate(input.orgId);
  if (recipe === undefined)
    return yield* invalid(
      "There is no invoice template yet. Nothing was saved. Ask an agent to set one up.",
    );
  const partyId =
    input.client === undefined ? undefined : yield* recordOf(input.orgId, input.client, "clients");
  const fields =
    input.billTo === undefined
      ? undefined
      : {
          billToName: input.billTo.name,
          billToAddress: input.billTo.address ?? null,
          billToTaxNumber: input.billTo.taxNumber ?? null,
          billToPlace: input.billTo.place ?? null,
          billToEmail: input.billTo.email ?? null,
        };
  const projectId =
    input.project === undefined
      ? undefined
      : yield* recordOf(input.orgId, input.project, "projects");
  const def = yield* presetList(
    input.orgId,
    "invoices",
    yield* Clock.currentTimeMillis,
    ownerAtSave(person, (yield* AvalonIdentity).owner),
  );
  const { amountConfirmed, ...request } = input;
  const total = linesBeforeTax(input.lines, yield* homeCurrency(input.orgId));
  if (amountConfirmed === false && def !== undefined && total !== undefined)
    yield* askSlip(input.orgId, def, total);
  const dueAt = input.dueOn === undefined ? null : yield* dueMillis(input.orgId, input.dueOn, true);
  const notes = input.notes?.trim() ?? "";
  const records = yield* AvalonRecords;
  const given = {
    lines: input.lines,
    ...(input.gstRate === undefined ? {} : { gstRate: input.gstRate }),
  };
  const invoice = yield* asViewer(
    person,
    Effect.gen(function* () {
      const { row } = yield* records.create(input.orgId, ownerWriter(person), {
        list: "invoices",
        originKey: `owner:${input.clientRequestId}`,
        requestHash: requestHashOf(request),
        title: input.title,
        owner: { _tag: "person", personId: person.personId },
        state: "open",
        ...(partyId === undefined ? {} : { partyId }),
        ...(fields === undefined ? {} : { fields }),
        ...(projectId === undefined ? {} : { projectId }),
        dueAt,
        dueAllDay: dueAt !== null,
        ...(notes === "" ? {} : { notes }),
      });
      yield* keepTypedInvoiceInputs(row, person.personId, given);
      return row;
    }),
  );
  const result = yield* draftDocument(
    person,
    invoice,
    recipe,
    given,
    `owner:${person.personId}:${input.clientRequestId}`,
  );
  return {
    ...result,
    problems: result.problems.map((problem) =>
      problem.replace(/(?:^Nothing was made\.\s*|\s+Nothing was made\.$)/g, ""),
    ),
  };
}, workFailure);

const sameWord = (choices: ReadonlyArray<string>, given: string | undefined) =>
  given === undefined
    ? undefined
    : (choices.find((one) => one.toLowerCase() === given.toLowerCase()) ?? given);

/**
 * An expense typed by hand, Paid on its day or To pay when that is still ahead. The company's
 * Expenses list is made from its preset the first time, as a statement's expense makes it.
 */
export const newExpense = Effect.fn("AvalonMoneyAnswers.rpc.newExpense")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonNewExpenseInput,
  uploader?: PendingUploadOwner,
) {
  const person = yield* theOwner(people, input.orgId);
  const { amountConfirmed, ...request } = input;
  yield* countryFirst(input.orgId);
  const upload = input.receiptUpload;
  const sql = yield* SqlClient.SqlClient;
  const originKey = `owner:${input.clientRequestId}`;
  const requestHash = requestHashOf(request);
  const save = (file?: AvalonAttachment) =>
    asViewer(
      person,
      Effect.gen(function* () {
        const def = yield* presetList(input.orgId, "expenses", yield* Clock.currentTimeMillis);
        if (def === undefined)
          return yield* invalid("Avalon Flow couldn't make the Expenses list.");
        const paidWith = def.fields.find((field) => field.key === "paidWith")?.choices ?? [];
        const fields = {
          ...(input.vendor === undefined ? {} : { vendor: input.vendor }),
          ...(input.paidWith === undefined
            ? {}
            : { paidWith: sameWord(paidWith, input.paidWith)! }),
          ...(input.fundedBy === undefined
            ? {}
            : { fundedBy: `person:${input.fundedBy}`, reimbursement: "owed" }),
          ...(file !== undefined
            ? { receipt: [file.id] }
            : input.receipt === undefined || input.receipt.length === 0
              ? {}
              : { receipt: [...input.receipt] }),
        };
        const category = sameWord(def.categories, input.category);
        const dateAt = yield* dueMillis(input.orgId, input.paidOn, true);
        const create = (yield* AvalonRecords).create(input.orgId, ownerWriter(person), {
          list: "expenses",
          originKey,
          requestHash,
          title: input.title,
          owner: { _tag: "person", personId: person.personId },
          amount: input.amount,
          ...(amountConfirmed === false ? { askSlip: true } : {}),
          dateAt,
          dateAllDay: true,
          ...(category === undefined ? {} : { category }),
          ...(Object.keys(fields).length === 0 ? {} : { fields }),
        });
        if (file === undefined) yield* ownFiles(person, "{}", fields);
        const { row, created } = yield* file === undefined
          ? create
          : create.pipe(
              Effect.provideService(ClaimedExpenseReceipt, { orgId: input.orgId, id: file.id }),
            );
        if (file === undefined)
          yield* answeredByHand(input.orgId, row.recordId, input.receipt ?? []);
        else if (created)
          yield* sql`INSERT INTO avalon_kept_files
          (attachment_id, org_id, name, mime_type, size_bytes, kept_at)
          VALUES (${keptFileId(file.id)}, ${input.orgId}, ${file.name}, ${file.mimeType},
            ${file.sizeBytes}, ${yield* Clock.currentTimeMillis})`;
        return { expense: row.key, created };
      }),
    );
  if (upload === undefined) return { expense: (yield* save()).expense };
  if (input.receipt?.length !== 1 || input.receipt[0] !== upload.id)
    return yield* invalid("Choose one receipt for this expense.");
  const store = yield* Effect.serviceOption(AvalonAttachmentStore);
  if (Option.isNone(store) || uploader === undefined)
    return yield* invalid("Receipts can't be uploaded here.");
  // After a lost reply the first claim has already consumed the pending upload.
  const [saved] = yield* asViewer(
    person,
    sql<{ expense: AvalonRecordKey }>`
    SELECT key AS expense FROM avalon_records WHERE org_id = ${input.orgId}
    AND register_id = 'expenses' AND origin_key = ${originKey} AND request_hash = ${requestHash}`,
  );
  if (saved !== undefined) return saved;
  return yield* Effect.uninterruptible(
    Effect.gen(function* () {
      const claimed = yield* store.value.claim([upload], uploader, "expenseReceipt");
      const [file] = claimed.attachments;
      if (file === undefined) {
        yield* store.value.release(claimed);
        return yield* invalid("The receipt didn't upload.");
      }
      const result = yield* save(file).pipe(Effect.onError(() => store.value.release(claimed)));
      if (result.created) yield* store.value.discardPending([upload]);
      else yield* store.value.release(claimed);
      return { expense: result.expense };
    }),
  );
}, workFailure);

/**
 * The owner or a co-owner (owner level, as for `newExpense`) names the Avalon person an import's
 * partner address is. Only a current member can fund an expense; the unmatched expenses with that
 * address take them as funder.
 */
export const matchPartner = Effect.fn("AvalonMoneyAnswers.rpc.matchPartner")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonMatchPartnerInput,
) {
  const person = yield* theOwner(people, input.orgId);
  // The teammate, the rows and their totals are read and written in one transaction.
  const matched = yield* asViewer(
    person,
    matchPartnerOf(
      input.orgId,
      ownerWriter(person),
      input.address ?? null,
      input.personId,
      input.settled,
      input.seen,
    ),
  );
  return { matched };
}, workFailure);
