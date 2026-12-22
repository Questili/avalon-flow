import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime, NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { AvalonRequestId } from "./avalonSchemas.ts";
import { AvalonMonth as month } from "./avalonChart.ts";
import {
  AvalonAttachment,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  AvalonTrimmedText,
} from "./avalonChat.ts";
import { AvalonSacCode } from "./avalonFinance.ts";
import {
  AvalonBankKnown,
  AvalonCurrency,
  AvalonDay,
  AvalonListId,
  AvalonMoney,
  AvalonMoneyTotals,
  AvalonSignedMoney,
} from "./avalonMoney.ts";
import { AvalonRecordKey } from "./avalonWork.ts";

/**
 * What Money answers from the host's own sums: cash from confirmed statements, what is expected
 * in and out next, runway, budgets, and quotes turned into invoices. Owner only, on the server.
 */

/** Why a read statement gives no balance of record. */
export const AvalonStatementStanding = Schema.Literals([
  "not yet confirmed",
  "its totals don't check out",
  "its confirm was undone",
]);
export type AvalonStatementStanding = typeof AvalonStatementStanding.Type;

const AccountKind = Schema.Literals(["account", "card"]);
/** The available balance a bank alert mail printed, and when it was sent: the bank's figure then. */
export const AvalonCashAlert = Schema.Struct({ balance: AvalonSignedMoney, at: IsoDateTime });
export type AvalonCashAlert = typeof AvalonCashAlert.Type;
export const AvalonCashAccount = Schema.Struct({
  /** "HDFC Account ••1234". */
  label: Schema.String,
  kind: AccountKind,
  /** The bank's own closing balance on `on`. */
  balance: AvalonSignedMoney,
  on: AvalonDay,
  ageDays: NonNegativeInt,
  stale: Schema.Boolean,
  check: Schema.Literals(["adds_up", "off", "unchecked"]),
  /** Another confirmed statement has the same bank and last four digits, unlinked to this one. */
  cannotTellApart: Schema.Boolean,
  newerRead: Schema.NullOr(
    Schema.Struct({ balance: AvalonSignedMoney, on: AvalonDay, standing: AvalonStatementStanding }),
  ),
  /** A bank alert from after `on`: the balance shown. Absent from older hosts. */
  alert: Schema.optional(AvalonCashAlert),
});
export type AvalonCashAccount = typeof AvalonCashAccount.Type;

export const AvalonCashCurrency = Schema.Struct({
  currency: AvalonCurrency,
  accounts: NonNegativeInt,
  /** Null when two of its accounts can't be told apart. */
  total: Schema.NullOr(AvalonSignedMoney),
  /** The oldest balance's day: what is recorded after it counts as since. */
  since: AvalonDay,
  sameDay: Schema.Boolean,
  stale: Schema.Boolean,
  /** Recorded in Avalon since, with no account known. */
  receivedSince: AvalonMoney,
  /** A refund lowers it. */
  spentSince: AvalonSignedMoney,
  /** Total plus received minus spent since, when every balance is from one day: an estimate. */
  estimate: Schema.NullOr(AvalonSignedMoney),
});
export type AvalonCashCurrency = typeof AvalonCashCurrency.Type;

/** Where a figure comes from: the bank's own figure, Avalon's sum on top of one, or Avalon's records. */
export const AvalonFigureBasis = Schema.Literals(["bank", "estimate", "recorded"]);
export type AvalonFigureBasis = typeof AvalonFigureBasis.Type;
/** One entry behind a figure in a person's words: what it was, its day, and its amount. */
export const AvalonFigureEntry = Schema.Struct({
  key: AvalonRecordKey,
  title: Schema.String,
  day: AvalonDay,
  /** Money out, and a refund a partner received, is negative. */
  money: AvalonSignedMoney,
});
export type AvalonFigureEntry = typeof AvalonFigureEntry.Type;
/** What a figure is made of: entries (the first ones, `more` counting the rest) or a whole list. */
export const AvalonFigureBehind = Schema.Union([
  Schema.TaggedStruct("entries", {
    keys: Schema.Array(AvalonRecordKey),
    more: NonNegativeInt,
    /** The first entries, one row each (an invoice paid twice is two). Absent from older hosts. */
    rows: Schema.optional(Schema.Array(AvalonFigureEntry)),
  }),
  Schema.TaggedStruct("list", { list: AvalonListId }),
]);
export type AvalonFigureBehind = typeof AvalonFigureBehind.Type;
/**
 * One figure the host computed and names, self-described so a client shows it without adding up:
 * "cash.balance", "cash.moved_since", "cash.estimate", "partners.owed" or "partners.holds".
 */
export const AvalonNamedFigure = Schema.Struct({
  name: Schema.String,
  /** The host's words: "HDFC Bank Account ••4821", a partner's name. */
  label: AvalonTrimmedText,
  /** The person behind a partner figure, on the owner-level cash read. */
  partnerPersonId: Schema.optional(AvalonPersonId),
  /** One per currency, never summed across currencies. */
  values: Schema.Array(AvalonSignedMoney),
  /** When the figure was true. */
  asOf: Schema.NullOr(IsoDateTime),
  basis: AvalonFigureBasis,
  /** "bank alert", "statement", "bank", "recorded in Avalon". */
  source: Schema.optional(AvalonTrimmedText),
  /** "2 expenses they paid, since 2 Oct". */
  line: Schema.optional(AvalonTrimmedText),
  parts: Schema.optional(
    Schema.Array(
      Schema.Struct({ label: AvalonTrimmedText, values: Schema.Array(AvalonSignedMoney) }),
    ),
  ),
  behind: Schema.optional(AvalonFigureBehind),
  tone: Schema.optional(Schema.Literals(["late", "look"])),
});
export type AvalonNamedFigure = typeof AvalonNamedFigure.Type;

/** One of the bank's newest rows, or, with no bank rows, of the money Avalon recorded. */
export const AvalonCashRecent = Schema.Struct({
  key: AvalonRecordKey,
  title: Schema.String,
  line: Schema.String,
  /** Money out is negative. */
  money: AvalonSignedMoney,
  day: AvalonDay,
  state: Schema.Literals(["unexplained", "explained", "ignored", "recorded"]),
  /** A bank row's way, by the list's rule (`avalonBankDirection`); unknown is shown unsigned. */
  direction: Schema.optional(Schema.Literals(["debit", "credit", "unknown"])),
});
export type AvalonCashRecent = typeof AvalonCashRecent.Type;

export const AvalonCash = Schema.Struct({
  asOf: IsoDateTime,
  today: AvalonDay,
  timeZone: Schema.String,
  known: Schema.Boolean,
  accounts: Schema.Array(AvalonCashAccount),
  notOfRecord: Schema.Array(
    Schema.Struct({
      label: Schema.String,
      kind: AccountKind,
      balance: AvalonSignedMoney,
      on: AvalonDay,
      standing: AvalonStatementStanding,
    }),
  ),
  byCurrency: Schema.Array(AvalonCashCurrency),
  /** Absent from older hosts. */
  bankKnown: Schema.optional(AvalonBankKnown),
  /** Accounts known only from bank alerts: "HDFC Bank ••4821". Absent from older hosts. */
  alertAccounts: Schema.optional(
    Schema.Array(Schema.Struct({ label: Schema.String, alert: AvalonCashAlert })),
  ),
  /** The host's named figures for cash and partners. Absent from older hosts. */
  figures: Schema.optional(Schema.Array(AvalonNamedFigure)),
  /** At most 5, newest first. Absent from older hosts, and when there are none. */
  recent: Schema.optional(Schema.Array(AvalonCashRecent)),
});
export type AvalonCash = typeof AvalonCash.Type;
export const AvalonCashInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonCashInput = typeof AvalonCashInput.Type;

export const AvalonOutlookItem = Schema.Struct({
  key: AvalonRecordKey,
  title: Schema.String,
  list: Schema.String,
  on: AvalonDay,
  money: AvalonSignedMoney,
  repeats: Schema.Boolean,
});
export type AvalonOutlookItem = typeof AvalonOutlookItem.Type;

export const AvalonRunway = Schema.Struct({
  currency: AvalonCurrency,
  months: Schema.Array(
    Schema.Struct({
      /** `2026-08`. */
      month: Schema.String,
      received: AvalonMoney,
      spent: AvalonSignedMoney,
      net: AvalonSignedMoney,
    }),
  ),
  averageNet: AvalonSignedMoney,
  balance: Schema.NullOr(
    Schema.Struct({ money: AvalonSignedMoney, oldest: AvalonDay, stale: Schema.Boolean }),
  ),
  /** Its accounts can't be told apart, so there is no balance to divide. */
  withheld: Schema.Boolean,
  /** Avalon's records in this currency reach back three complete months. */
  enoughHistory: Schema.Boolean,
  historySince: Schema.NullOr(AvalonDay),
  /** Months of runway in tenths, or null when there is none to give. */
  runwayTenths: Schema.NullOr(NonNegativeInt),
});
export type AvalonRunway = typeof AvalonRunway.Type;

/** One expense as the person saw it, so a match changes exactly what was shown. */
export const AvalonPartnerSeenEntry = Schema.Struct({ key: AvalonRecordKey, rev: NonNegativeInt });
export type AvalonPartnerSeenEntry = typeof AvalonPartnerSeenEntry.Type;

/**
 * What the company owes one partner back for Paid expenses they funded: an Avalon person, or an
 * import's address that no person matches yet (`personId` null).
 */
export const AvalonPartnerOwed = Schema.Struct({
  personId: Schema.NullOr(AvalonPersonId),
  name: Schema.String,
  address: Schema.NullOr(Schema.String),
  owed: AvalonMoneyTotals,
  expenses: NonNegativeInt,
  oldest: AvalonDay,
  /** With no person yet: the expenses a match would name them on. Absent from older hosts. */
  entries: Schema.optional(Schema.Array(AvalonPartnerSeenEntry)),
});
export type AvalonPartnerOwed = typeof AvalonPartnerOwed.Type;

/** Paid expenses an import says an address paid personally, not counted as owed until said. */
export const AvalonPartnerUnsaid = Schema.Struct({
  address: Schema.String,
  expenses: NonNegativeInt,
  total: AvalonMoneyTotals,
  oldest: AvalonDay,
  /** The expenses a match would settle. Absent from older hosts. */
  entries: Schema.optional(Schema.Array(AvalonPartnerSeenEntry)),
});
export type AvalonPartnerUnsaid = typeof AvalonPartnerUnsaid.Type;

/** The next `days`: invoices due in, amounts owed and repeating bills out, and runway. */
export const AvalonOutlook = Schema.Struct({
  today: AvalonDay,
  days: PositiveInt,
  through: AvalonDay,
  expectedIn: AvalonMoneyTotals,
  expectedOut: AvalonMoneyTotals,
  net: Schema.Array(AvalonSignedMoney),
  /** The first of each, soonest first; `more*` counts the rest. */
  comingIn: Schema.Array(AvalonOutlookItem),
  moreComingIn: NonNegativeInt,
  goingOut: Schema.Array(AvalonOutlookItem),
  moreGoingOut: NonNegativeInt,
  /** Past-due amounts we owe: counted as going out. */
  pastDueOut: Schema.Array(AvalonOutlookItem),
  /** Overdue invoices: listed, never counted as coming in. */
  overdueIn: Schema.Array(AvalonOutlookItem),
  /** Overdue invoices beyond the preview above. Absent from older hosts, or when all are listed. */
  moreOverdueIn: Schema.optional(NonNegativeInt),
  /**
   * What partners are owed back, per currency: a positive balance counts going out now, a negative
   * one (refunds they hold) coming in; never netted across partners. Absent from older hosts.
   */
  owedToPartners: Schema.optional(Schema.Array(AvalonPartnerOwed)),
  /** Imported partner addresses waiting for the owner's word; counted as before until then. */
  partnersUnsaid: Schema.optional(Schema.Array(AvalonPartnerUnsaid)),
  /** Keys of repeating entries that repeat more often than the host projects. */
  incomplete: Schema.Array(Schema.String),
  runway: Schema.Array(AvalonRunway),
});
export type AvalonOutlook = typeof AvalonOutlook.Type;
export const AvalonOutlookInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonOutlookInput = typeof AvalonOutlookInput.Type;

const BudgetCategory = AvalonTrimmedText.check(Schema.isMaxLength(80));
export const AvalonMoneyBudgetStatus = Schema.Literals(["ok", "near", "over"]);
export type AvalonMoneyBudgetStatus = typeof AvalonMoneyBudgetStatus.Type;
export const AvalonMoneyBudget = Schema.Struct({
  budgetId: Schema.String,
  category: Schema.NullOr(Schema.String),
  /** Null for a budget over every project; a removed project keeps its id and loses its key. */
  project: Schema.NullOr(
    Schema.Struct({ key: Schema.NullOr(AvalonRecordKey), title: Schema.NullOr(Schema.String) }),
  ),
  limit: AvalonMoney,
  spent: AvalonSignedMoney,
  expenses: NonNegativeInt,
  /** Over is past the limit; near is at it or past 80% of it. */
  status: AvalonMoneyBudgetStatus,
  /** Spending on the same target in other currencies, which `spent` leaves out; absent when none. */
  notCounted: Schema.optional(
    Schema.Array(Schema.Struct({ currency: AvalonCurrency, spent: AvalonSignedMoney })),
  ),
  /**
   * An estimate of all of it in the home currency. `rateDays` are only days the company was paid
   * at; `typedDays` the days of rates a person typed, and `referenceDays` of the host's reference
   * rates, each absent when none was used.
   */
  about: Schema.optional(
    Schema.Struct({
      total: AvalonSignedMoney,
      rateDays: Schema.Array(AvalonDay),
      typedDays: Schema.optional(Schema.Array(AvalonDay)),
      referenceDays: Schema.optional(Schema.Array(AvalonDay)),
    }),
  ),
});
export type AvalonMoneyBudget = typeof AvalonMoneyBudget.Type;
export const AvalonMoneyBudgets = Schema.Struct({
  month,
  budgets: Schema.Array(AvalonMoneyBudget),
});
export type AvalonMoneyBudgets = typeof AvalonMoneyBudgets.Type;
export const AvalonMoneyBudgetsInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonMoneyBudgetsInput = typeof AvalonMoneyBudgetsInput.Type;
/** Sets a monthly limit on paid expenses for a category, a project, or both; null removes it. */
export const AvalonMoneyBudgetSetInput = Schema.Struct({
  orgId: AvalonOrgId,
  category: Schema.NullOr(BudgetCategory),
  project: Schema.NullOr(AvalonRecordKey),
  currency: AvalonCurrency,
  limitMinor: Schema.NullOr(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
  ),
  clientRequestId: AvalonRequestId,
});
export type AvalonMoneyBudgetSetInput = typeof AvalonMoneyBudgetSetInput.Type;

/** One line an invoice or quote bills: quantity times rate, under its SAC or HSN code. */
export const AvalonDocumentLine = Schema.Struct({
  description: AvalonTrimmedText.check(Schema.isMaxLength(300)),
  sac: Schema.NullOr(AvalonSacCode),
  /** A decimal, such as `3` or `2.5`. */
  quantity: Schema.String.check(Schema.isPattern(/^\d{1,9}(\.\d{1,3})?$/)),
  unit: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(20)))),
  /** As said, such as "₹1,200": templates read amounts the way an agent gives them. */
  rate: Schema.String.check(Schema.isMaxLength(40)),
  taxRate: Schema.optional(
    Schema.NullOr(
      Schema.String.check(Schema.isPattern(/^(?:100|\d{1,2}(?:\.\d{1,3})?)$/)),
    ).annotate({
      description:
        "The line's tax percent, such as 5, only when the person gave this line its own rate; 0 for no tax. Left out, the invoice's usual rate applies.",
    }),
  ),
});
export type AvalonDocumentLine = typeof AvalonDocumentLine.Type;
export const AvalonEntryLinesInput = Schema.Struct({ orgId: AvalonOrgId, key: AvalonRecordKey });
export type AvalonEntryLinesInput = typeof AvalonEntryLinesInput.Type;
const InvoiceGstRate = Schema.String.check(Schema.isPattern(/^(?:100|\d{1,2}(?:\.\d{1,3})?)$/));

/** The lines and GST rate the entry's latest document was made with. */
export const AvalonEntryLines = Schema.Struct({
  lines: Schema.NullOr(Schema.Array(AvalonDocumentLine)),
  gstRate: Schema.optional(InvoiceGstRate),
});
export type AvalonEntryLines = typeof AvalonEntryLines.Type;

export const AvalonInvoiceFromQuoteInput = Schema.Struct({
  orgId: AvalonOrgId,
  key: AvalonRecordKey,
  /** The same id again returns what that request made. */
  clientRequestId: AvalonRequestId,
});
export type AvalonInvoiceFromQuoteInput = typeof AvalonInvoiceFromQuoteInput.Type;
/** The draft invoice, once per quote, and its document made with the quote's lines. */
export const AvalonInvoiceFromQuoteResult = Schema.Struct({
  invoice: AvalonRecordKey,
  documents: Schema.Array(Schema.Struct({ key: AvalonRecordKey, title: Schema.String })),
  /** Why its document couldn't be made; the draft stands. */
  problems: Schema.Array(Schema.String),
});
export type AvalonInvoiceFromQuoteResult = typeof AvalonInvoiceFromQuoteResult.Type;

/**
 * An invoice typed by hand: a draft for the client, never numbered or owed until it is issued,
 * and its document made with these lines, which set its amount and tax.
 */
export const AvalonNewInvoiceInput = Schema.Struct({
  orgId: AvalonOrgId,
  client: Schema.optional(AvalonRecordKey),
  billTo: Schema.optional(
    Schema.Struct({
      name: AvalonTrimmedText.check(Schema.isMaxLength(200)),
      address: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(500))),
      taxNumber: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(100))),
      place: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(100))),
      email: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(100))),
    }),
  ),
  title: AvalonTrimmedText.check(Schema.isMaxLength(280)),
  lines: Schema.Array(AvalonDocumentLine).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  /** GST percent, in India only; elsewhere the company's own tax applies. */
  gstRate: Schema.optional(InvoiceGstRate),
  dueOn: Schema.optional(AvalonDay),
  notes: Schema.optional(Schema.String.check(Schema.isMaxLength(4_000))),
  project: Schema.optional(AvalonRecordKey),
  /**
   * A form that can ask sends false: an amount far above its list is refused with the error's
   * `farAbove` for the person to confirm, and true saves it. Left out, nothing is asked.
   */
  amountConfirmed: Schema.optional(Schema.Boolean),
  /** The same id with the same details returns what that request made. */
  clientRequestId: AvalonRequestId,
});
export type AvalonNewInvoiceInput = typeof AvalonNewInvoiceInput.Type;

/** An expense typed by hand; the company's Expenses list is made the first time. */
export const AvalonNewExpenseInput = Schema.Struct({
  orgId: AvalonOrgId,
  title: AvalonTrimmedText.check(Schema.isMaxLength(280)),
  amount: AvalonSignedMoney,
  paidOn: AvalonDay,
  /** Who was paid, as said. */
  vendor: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(200))),
  /** One of the Expenses list's own categories. */
  category: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(60))),
  /** One of its "Paid with" choices. */
  paidWith: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(60))),
  /** The partner who paid from their own money; left out, the company did. */
  fundedBy: Schema.optional(AvalonPersonId),
  /** A fresh upload. Also send its pending id in receipt so an older host refuses rather than dropping the file. */
  receiptUpload: Schema.optional(AvalonAttachment),
  /** Files already in the person's chats (`avalon.work.files`), or the one pending upload's id. */
  receipt: Schema.optional(
    Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(128))).check(Schema.isMaxLength(5)),
  ),
  /**
   * A form that can ask sends false: an amount far above its list is refused with the error's
   * `farAbove` for the person to confirm, and true saves it. Left out, nothing is asked.
   */
  amountConfirmed: Schema.optional(Schema.Boolean),
  clientRequestId: AvalonRequestId,
});
export type AvalonNewExpenseInput = typeof AvalonNewExpenseInput.Type;
export const AvalonNewExpenseResult = Schema.Struct({ expense: AvalonRecordKey });
export type AvalonNewExpenseResult = typeof AvalonNewExpenseResult.Type;

/**
 * The owner or a co-owner says which person an import's partner address is, and for its expenses
 * nobody has said yet, whether they are still owed or were already paid back. With no address, the
 * owed expenses that name no partner at all take them.
 */
export const AvalonMatchPartnerInput = Schema.Struct({
  orgId: AvalonOrgId,
  address: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  personId: AvalonPersonId,
  settled: Schema.optional(Schema.Literals(["owed", "repaid"])),
  /**
   * The expenses and per-currency totals the person saw (`entries` and the total of the row):
   * a host changes exactly those, or nothing when any moved. Older clients send none.
   */
  seen: Schema.optional(
    Schema.Struct({ entries: Schema.Array(AvalonPartnerSeenEntry), totals: AvalonMoneyTotals }),
  ),
});
export type AvalonMatchPartnerInput = typeof AvalonMatchPartnerInput.Type;
export const AvalonMatchPartnerResult = Schema.Struct({ matched: Schema.Array(AvalonRecordKey) });
export type AvalonMatchPartnerResult = typeof AvalonMatchPartnerResult.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
export const AvalonMoneyAnswerRpcs = [
  Rpc.make("avalon.work.cash", { payload: AvalonCashInput, success: AvalonCash, error }),
  Rpc.make("avalon.work.outlook", { payload: AvalonOutlookInput, success: AvalonOutlook, error }),
  Rpc.make("avalon.work.budgets", {
    payload: AvalonMoneyBudgetsInput,
    success: AvalonMoneyBudgets,
    error,
  }),
  Rpc.make("avalon.work.setBudget", {
    payload: AvalonMoneyBudgetSetInput,
    success: AvalonMoneyBudgets,
    error,
  }),
  Rpc.make("avalon.work.entryLines", {
    payload: AvalonEntryLinesInput,
    success: AvalonEntryLines,
    error,
  }),
  Rpc.make("avalon.work.invoiceFromQuote", {
    payload: AvalonInvoiceFromQuoteInput,
    success: AvalonInvoiceFromQuoteResult,
    error,
  }),
  Rpc.make("avalon.work.newInvoice", {
    payload: AvalonNewInvoiceInput,
    success: AvalonInvoiceFromQuoteResult,
    error,
  }),
  Rpc.make("avalon.work.newExpense", {
    payload: AvalonNewExpenseInput,
    success: AvalonNewExpenseResult,
    error,
  }),
  Rpc.make("avalon.work.matchPartner", {
    payload: AvalonMatchPartnerInput,
    success: AvalonMatchPartnerResult,
    error,
  }),
] as const;

export const AVALON_MONEY_ANSWER_RPC_SCOPES = {
  "avalon.work.cash": AuthAvalonChatScope,
  "avalon.work.outlook": AuthAvalonChatScope,
  "avalon.work.budgets": AuthAvalonChatScope,
  "avalon.work.setBudget": AuthAvalonChatScope,
  "avalon.work.entryLines": AuthAvalonChatScope,
  "avalon.work.invoiceFromQuote": AuthAvalonChatScope,
  "avalon.work.newInvoice": AuthAvalonChatScope,
  "avalon.work.newExpense": AuthAvalonChatScope,
  "avalon.work.matchPartner": AuthAvalonChatScope,
} as const;
