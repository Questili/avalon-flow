import type { KinChoiceOutcome } from "@t3tools/contracts";
import {
  type KinChatId,
  KinDay,
  KinLeadCreateInput,
  KinMessageId,
  KinMailRuleCardState,
  KinMoney,
  KinPeopleUpdateProfileInput,
  KinSignedMoney,
  type KinOrgId,
  KinPersonId,
  KinHandoverThing,
  KinRecordState,
  KinTrimmedText,
  type KinWidgetId,
  ModelSelection,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export const ASK_RUNS = {
  done: "task.done",
  drop: "task.drop",
  create_list: "list.create",
} as const;

export const MONEY_ACTIONS = {
  record_payment: "money.record_payment",
  apply_credit: "money.apply_credit",
  record_bill: "money.record_bill",
  mark_repaid: "money.mark_repaid",
  mark_bill_paid: "money.mark_bill_paid",
  correct_payment: "money.correct_payment",
  invoice_amount: "money.invoice_amount",
  owed_expense: "money.owed_expense",
  repay_partner: "money.repay_partner",
} as const;

/** A connection's Confirm card: sealed only by the host, owner level without being money. */
const MAIL_ACTIONS = {
  "mail.read": "mail_read",
  "mail.send": "mail_send",
  "mail.cancel": "mail_cancel",
} as const;

/**
 * The actions on cards Kin asks for itself. Only the host seals them, from the card's own record,
 * and none carries a draw, so no agent's ask can carry one.
 */
export const KIN_CARD_ACTIONS = {
  "money.bank_alert_record": "bank_alert_record",
  "money.bank_alert_dismiss": "bank_alert_dismiss",
  "bills.sender": "bill_sender",
  "bills.duplicate": "bill_duplicate",
  "people.leaver": "leaver",
  "people.handover": "handover",
  "relay.send": "relay_send",
  "facts.waited": "waited_answer",
  "facts.move_due": "move_due",
  "facts.keep_due": "keep_due",
  "files.filing": "filing",
} as const;

/**
 * The action catalogue's name index (`actionCatalogue.ts`): every name a button may carry, and the
 * one plan kind it runs. The catalogue holds exactly these names; nothing else can be tapped.
 */
export const ASK_ACTIONS = {
  ...KIN_CARD_ACTIONS,
  [ASK_RUNS.done]: "done",
  [ASK_RUNS.drop]: "drop",
  [ASK_RUNS.create_list]: "create_list",
  [MONEY_ACTIONS.record_payment]: "record_payment",
  [MONEY_ACTIONS.apply_credit]: "apply_credit",
  [MONEY_ACTIONS.record_bill]: "record_bill",
  [MONEY_ACTIONS.mark_repaid]: "mark_repaid",
  "money.undo_repaid": "undo_repaid",
  [MONEY_ACTIONS.mark_bill_paid]: "mark_bill_paid",
  [MONEY_ACTIONS.correct_payment]: "correct_payment",
  [MONEY_ACTIONS.invoice_amount]: "invoice_amount",
  [MONEY_ACTIONS.owed_expense]: "owed_expense",
  [MONEY_ACTIONS.repay_partner]: "repay_partner",
  ...MAIL_ACTIONS,
  "money.issue": "issue_invoice",
  "space.act": "space_act",
} as const;
export type ActionName = keyof typeof ASK_ACTIONS;

export const CARD_HANDOVERS = {
  record_payment: "books",
  apply_credit: "books",
  record_bill: "books",
  mark_repaid: "books",
  undo_repaid: "books",
  mark_bill_paid: "books",
  correct_payment: "books",
  invoice_amount: "books",
  repay_partner: "books",
  bill_duplicate: "books",
  bill_sender: "books",
  bank_alert_record: "books",
  bank_alert_dismiss: "books",
  leaver: "people",
  connection_note_apply: "connections",
  connection_note_keep: "connections",
  filing: "files",
} as const satisfies Partial<Record<CardPlan["kind"], KinHandoverThing>>;

/** Only a card whose sealed actions all require the same handover can go to its holders. */
export const cardHandover = (plans: ReadonlyArray<CardPlan>) => {
  const first = plans[0];
  if (first === undefined || !Object.hasOwn(CARD_HANDOVERS, first.kind)) return undefined;
  const byKind: Partial<Record<CardPlan["kind"], KinHandoverThing>> = CARD_HANDOVERS;
  const thing = byKind[first.kind];
  return plans.every((plan) => byKind[plan.kind] === thing) ? thing : undefined;
};

export const isCompanyAskPlan = (plan: CardPlan) => Object.hasOwn(MONEY_ACTIONS, plan.kind);

/** Plans that move or record company money: always asked privately of an owner-level decider. */
export const isMoneyAskPlan = (plan: CardPlan) =>
  isCompanyAskPlan(plan) ||
  plan.kind === "undo_repaid" ||
  plan.kind === "bill_duplicate" ||
  plan.kind === "bank_alert_record" ||
  plan.kind === "issue_invoice";

/**
 * A card whose every plan is a cost `personId` paid themselves: the one money card put to anyone
 * below the owner level, to that payer alone (`owedExpense.ts`).
 */
export const ownExpenseCard = (plans: ReadonlyArray<CardPlan | undefined>, personId: string) =>
  plans.length > 0 &&
  plans.every((plan) => plan?.kind === "owed_expense" && plan.personId === personId);

/** Plans that send or cancel outbound mail: always asked privately of the decider. */
export const isMailAskPlan = (plan: CardPlan) =>
  plan.kind === "mail_send" || plan.kind === "mail_cancel";

const stalePlan = Symbol("staleCardPlan");
const staleFact = Symbol("staleCardFact");
/** A stale outcome; `retell` is the Pulse fact to tell again, re-armed even where the tap rolls back. */
export const markStalePlan = (outcome: KinChoiceOutcome, retell?: string) => ({
  ...outcome,
  [stalePlan]: true,
  ...(retell === undefined ? {} : { [staleFact]: retell }),
});
export const isStalePlan = (outcome: KinChoiceOutcome) => stalePlan in outcome;
export const staleRetell = (outcome: KinChoiceOutcome): string | undefined =>
  staleFact in outcome ? (outcome as { readonly [staleFact]: string })[staleFact] : undefined;

const CARD_ACTIONS = [
  "done",
  "drop",
  "start",
  "create_list",
  "take_default",
  "record_payment",
  "apply_credit",
  "mark_repaid",
  "record_bill",
  "mark_bill_paid",
] as const;
export const CardActionInput = Schema.Struct({
  kind: Schema.Literals(CARD_ACTIONS),
  target: KinTrimmedText.check(Schema.isMaxLength(200)),
});
export type CardActionInput = typeof CardActionInput.Type;

/**
 * Who drew a card's action: the lead, its turn, and the people it acted for then. `owner` turns
 * act for owner-level people; `team` turns for teammates, `askers` being the ones who asked.
 */
export const CardDraw = Schema.Struct({
  agentId: Schema.String,
  wakeupId: Schema.String,
  ceiling: Schema.Literals(["owner", "team"]),
  people: Schema.Array(Schema.String),
  askers: Schema.Array(Schema.String),
});
export type CardDraw = typeof CardDraw.Type;

const RecordPlan = Schema.Struct({
  kind: Schema.Literals(["done", "drop"]),
  recordId: Schema.String,
  key: Schema.String,
  title: Schema.String,
  rev: Schema.Number,
  /** A meeting whose time has passed: its buttons say what happened, not the verb. */
  heldMeeting: Schema.optional(Schema.Literal(true)),
  draw: CardDraw,
});
const StartPlan = Schema.Struct({
  kind: Schema.Literal("start"),
  itemId: Schema.String,
  dueAt: Schema.Number,
  title: Schema.String,
  /** The deferral's own chat and source event, read from memory at draw: who its work goes to. */
  chat: Schema.NullOr(Schema.String),
  sourceEvent: Schema.NullOr(Schema.String),
  draw: CardDraw,
});
const ListPlan = Schema.Struct({
  kind: Schema.Literal("create_list"),
  proposalId: Schema.String,
  /** The proposal's stored definition as validated; a different one at tap runs nothing. */
  definition: Schema.String,
  name: Schema.String,
  draw: CardDraw,
});
/**
 * A Bank transactions credit recorded as an invoice's payment, as the statement matcher ranked the
 * pair when drawn: the credit at its revision, the invoice at what it owed then (`seen`), and what
 * the card said from the records: the invoice's printed number, its client and what stays owed.
 */
/** An invoice as a payment card showed it: its revision, its client and its printed number. */
const InvoiceSeal = Schema.Struct({
  rev: Schema.Number,
  clientId: Schema.NullOr(Schema.String),
  number: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const PaymentTerms = Schema.Struct({
  kind: Schema.Literal("record_payment"),
  recordId: Schema.String,
  key: Schema.String,
  title: Schema.String,
  number: Schema.String,
  client: Schema.Union([
    Schema.NullOr(Schema.String),
    Schema.Struct({ id: Schema.String, name: Schema.String }),
  ]),
  splits: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        recordId: Schema.String,
        key: Schema.String,
        number: Schema.String,
        seen: Schema.String,
        rev: Schema.optionalKey(Schema.Number),
        amountMinor: Schema.Number,
        owedAfterMinor: Schema.Number,
        /** This invoice as drawn, as `invoiceAt` is for the ranked one. */
        at: Schema.optionalKey(InvoiceSeal),
      }),
    ),
  ),
  leftMinor: Schema.optionalKey(Schema.Number),
  seen: Schema.String,
  bankRecordId: Schema.String,
  bankKey: Schema.String,
  rev: Schema.Number,
  amountMinor: Schema.Number,
  currency: Schema.String,
  received: Schema.optionalKey(KinMoney),
  rate: Schema.optionalKey(Schema.String),
  day: Schema.String,
  /** Tax the client withheld, when the matcher read the credit as the amount less it. */
  withheldMinor: Schema.NullOr(Schema.Number),
  /** What the invoice still owes once this is recorded: zero settles it. */
  owedAfterMinor: Schema.Number,
  invoiceRev: Schema.optionalKey(Schema.Number),
  /** The ranked invoice as drawn: its revision, client and number, all read again at the tap. */
  invoiceAt: Schema.optionalKey(InvoiceSeal),
});
export type PaymentTerms = typeof PaymentTerms.Type;
const PaymentPlan = Schema.Struct({ ...PaymentTerms.fields, draw: CardDraw });
export type PaymentPlan = typeof PaymentPlan.Type;
/**
 * A Bank transactions debit that pays a partner back, as Kin's matcher read it when drawn: the
 * debit (`recordId`, `key`) at its revision, the partner it names, and each owed expense it
 * repays in full at its revision, amount and day. What stays owed to them is for the line.
 */
const RepaidPlan = Schema.Struct({
  kind: Schema.Literal("mark_repaid"),
  recordId: Schema.String,
  key: Schema.String,
  rev: Schema.Number,
  amountMinor: Schema.Number,
  currency: Schema.String,
  day: Schema.String,
  /** What the debit says, as the bank wrote it: shown on the card as a quotation only. */
  narration: Schema.String,
  partner: Schema.Struct({ id: Schema.String, name: Schema.String }),
  repays: Schema.Array(
    Schema.Struct({
      recordId: Schema.String,
      key: Schema.String,
      rev: Schema.Number,
      amountMinor: Schema.Number,
      day: Schema.String,
    }),
  ),
  owedAfterMinor: Schema.Number,
  expense: Schema.optionalKey(
    Schema.Struct({
      recordId: Schema.String,
      key: Schema.String,
      rev: Schema.Number,
      open: Schema.Boolean,
      day: Schema.NullOr(Schema.String),
    }),
  ),
  asExpense: Schema.optionalKey(Schema.Literal(true)),
  draw: CardDraw,
});
export type RepaidPlan = typeof RepaidPlan.Type;
const RepaidUndoRecord = Schema.Struct({
  recordId: Schema.String,
  key: Schema.String,
  rev: Schema.Number,
  change: Schema.Number,
});
export const RepaidUndoPlan = Schema.Struct({
  kind: Schema.Literal("undo_repaid"),
  personId: KinPersonId,
  /** The debit a matched repayment explained; none for `repay_partner`'s, which had no bank line. */
  bank: Schema.optionalKey(
    Schema.Struct({
      ...RepaidUndoRecord.fields,
      state: KinRecordState,
      category: Schema.NullOr(Schema.String),
    }),
  ),
  expenses: Schema.Array(
    Schema.Struct({
      ...RepaidUndoRecord.fields,
      reimbursement: Schema.NullOr(Schema.String),
      repaidOn: Schema.NullOr(Schema.String),
      evidence: Schema.Boolean,
      relates: Schema.Boolean,
    }),
  ),
});
export type RepaidUndoPlan = typeof RepaidUndoPlan.Type;
const ApplyPlan = Schema.Struct({
  kind: Schema.Literal("apply_credit"),
  key: Schema.String,
  receipt: Schema.String,
  client: Schema.String,
  receiptRev: Schema.Number,
  invoiceRev: Schema.Number,
  paymentId: Schema.String,
  number: Schema.String,
  amount: KinMoney,
  receivedOn: Schema.String,
  owedAfterMinor: Schema.Number,
  draw: CardDraw,
});
export type ApplyPlan = typeof ApplyPlan.Type;
const BillPlan = Schema.Struct({
  kind: Schema.Literal("record_bill"),
  recordId: Schema.String,
  key: Schema.String,
  rev: Schema.Number,
  vendor: Schema.String,
  amountMinor: Schema.Number,
  currency: Schema.String,
  dueDay: Schema.NullOr(Schema.String),
  draw: CardDraw,
});
export type BillPlan = typeof BillPlan.Type;
const BillPaidPlan = Schema.Struct({
  kind: Schema.Literal("mark_bill_paid"),
  /** The matched Bank transactions debit; absent when marked paid by saying so. */
  recordId: Schema.optionalKey(Schema.String),
  key: Schema.optionalKey(Schema.String),
  rev: Schema.optionalKey(Schema.Number),
  amountMinor: Schema.NullOr(Schema.Number),
  currency: Schema.String,
  day: Schema.String,
  bill: Schema.Struct({
    recordId: Schema.String,
    key: Schema.String,
    rev: Schema.Number,
    vendor: Schema.String,
  }),
  draw: CardDraw,
});
export type BillPaidPlan = typeof BillPaidPlan.Type;
/**
 * A recorded payment corrected on one card: release one's receipt proposal (`receiptProposals.ts`)
 * holds the request and the figures the card showed; the tap runs that proposal's correction.
 */
const CorrectFigure = Schema.Struct({
  minor: Schema.Number,
  currency: Schema.String,
  paidOn: Schema.String,
  key: Schema.String,
});
const CorrectPlan = Schema.Struct({
  kind: Schema.Literal("correct_payment"),
  proposalId: Schema.String,
  key: Schema.String,
  paymentId: Schema.String,
  /**
   * The old payment from Kin's records and its replacement, as the card states them. A card
   * drawn before it stated them has neither, and its tap closes it unrun.
   */
  was: Schema.optionalKey(CorrectFigure),
  now: Schema.optionalKey(CorrectFigure),
  draw: CardDraw,
});
export type CorrectPlan = typeof CorrectPlan.Type;
/**
 * An issued invoice's amount changed from `from` to `to`, as the card showed it: the invoice at its
 * revision, with what was paid on it then. Its number and history stay as they are.
 */
const InvoiceAmountPlan = Schema.Struct({
  kind: Schema.Literal("invoice_amount"),
  recordId: Schema.String,
  key: Schema.String,
  number: Schema.String,
  rev: Schema.Number,
  /** Null when the issued invoice had no amount yet. */
  from: Schema.NullOr(KinMoney),
  to: KinMoney,
  paidMinor: Schema.Number,
  /** Of `paidMinor`, the money received, without credit notes or TDS; absent on older cards. */
  receivedMinor: Schema.optionalKey(Schema.Number),
  payments: Schema.Number,
  /** Its tax as drawn, which the change leaves as it is; null for none. */
  tax: Schema.optionalKey(Schema.NullOr(KinMoney)),
  /** Its state as drawn, and the state the write leaves it in (`settledState`). */
  state: Schema.optionalKey(KinRecordState),
  after: Schema.optionalKey(KinRecordState),
  draw: CardDraw,
});
export type InvoiceAmountPlan = typeof InvoiceAmountPlan.Type;
/** A cost `personId` paid personally, as their card shows it: their tap records it owed back. */
const OwedExpensePlan = Schema.Struct({
  kind: Schema.Literal("owed_expense"),
  personId: Schema.String,
  name: Schema.String,
  vendor: Schema.String,
  amountMinor: Schema.Number,
  currency: Schema.String,
  day: Schema.String,
  /** The day as the card says it, with the year when it isn't this year. */
  dayShown: Schema.String,
  /** Lines the card adds: figures read from a mail, an unusual amount, a likely duplicate. */
  notes: Schema.Array(Schema.String),
  draw: CardDraw,
});
export type OwedExpensePlan = typeof OwedExpensePlan.Type;
/** Every expense owed to one partner as drawn, each at its revision, marked repaid on `day`. */
const RepayPartnerPlan = Schema.Struct({
  kind: Schema.Literal("repay_partner"),
  personId: Schema.String,
  name: Schema.String,
  day: Schema.String,
  dayShown: Schema.String,
  /** Signed: an entry they hold back, such as a refund, lowers what is owed. */
  totals: Schema.Array(KinSignedMoney),
  entries: Schema.Array(
    Schema.Struct({
      recordId: Schema.String,
      key: Schema.String,
      rev: Schema.Number,
      title: Schema.String,
      minor: Schema.Number,
      currency: Schema.String,
      dayShown: Schema.String,
    }),
  ),
  draw: CardDraw,
});
export type RepayPartnerPlan = typeof RepayPartnerPlan.Type;
/**
 * A draft issued by this tap, as its card showed it: the entry at its revision and the number it
 * takes. `kin_issue` draws it instead of issuing once its turn read outside text.
 */
const IssuePlan = Schema.Struct({
  kind: Schema.Literal("issue_invoice"),
  recordId: Schema.String,
  key: Schema.String,
  rev: Schema.Number,
  number: Schema.String,
  /** The date an undated draft's card showed; cards sealed before it carry none. */
  day: Schema.optionalKey(KinDay),
  draw: CardDraw,
});
export type IssuePlan = typeof IssuePlan.Type;
/**
 * What a connection's Confirm card does on a tap: send, or drop, the one proposal in
 * `kin_connection_asks` it names. Sealed by the host when it posts the card, never by an agent.
 */
const MailPlan = Schema.Struct({
  kind: Schema.Literals(["mail_send", "mail_cancel", "mail_read"]),
  connectionAskId: Schema.String,
  connectionCall: Schema.optionalKey(Schema.Literal(true)),
});
export type MailPlan = typeof MailPlan.Type;
/** A connection's Confirm or Cancel: Kin's own, never drawn again for an agent or a default. */
export const isMailPlan = (plan: { readonly kind: string }): plan is MailPlan =>
  plan.kind === "mail_send" || plan.kind === "mail_cancel" || plan.kind === "mail_read";
const RunPlan = Schema.Union([
  RecordPlan,
  StartPlan,
  ListPlan,
  PaymentPlan,
  RepaidPlan,
  ApplyPlan,
  BillPlan,
  BillPaidPlan,
]);
export type RunPlan = typeof RunPlan.Type;
const DefaultPlan = Schema.Struct({
  kind: Schema.Literal("take_default"),
  questionId: Schema.String,
  question: Schema.String,
  /** The question's card and its default option, bound by id. */
  widgetId: Schema.String,
  optionId: Schema.String,
  label: Schema.String,
  /** That option's own sealed action, run by this tap; null when it has none. */
  final: Schema.NullOr(RunPlan),
  draw: CardDraw,
});
/**
 * Kin's own card on a teammate's request for an agent they may not message (`routeCard.ts`):
 * let them, and pass on that one message, or tell them it wasn't. Never drawn by an agent.
 */
const RoutePlan = Schema.Struct({
  kind: Schema.Literal("let_talk"),
  answer: Schema.Literals(["let", "decline"]),
  personId: Schema.String,
  personName: Schema.String,
  /** The agent that owns the request, and the one it was asked of. */
  agentId: Schema.String,
  agentName: Schema.String,
  fromName: Schema.String,
  /** The teammate's own message, in their direct chat with the agent it was asked of. */
  messageId: Schema.String,
  chatId: Schema.String,
  draw: CardDraw,
});
export type RoutePlan = typeof RoutePlan.Type;
/**
 * On Kin's note that a question's default was taken at its day: Undo puts back the one change it
 * made (`seq`, which left the entry at `rev`), Keep leaves it. Sealed by the server, never drawn.
 */
const TakenPlan = Schema.Struct({
  kind: Schema.Literals(["undo_default", "keep_default"]),
  questionId: Schema.String,
  agentId: Schema.String,
  recordId: Schema.String,
  key: Schema.String,
  title: Schema.String,
  label: Schema.String,
  seq: Schema.Number,
  rev: Schema.Number,
  /** Its person couldn't see the entry when told: its words never name it (`key`, `title`). */
  hidden: Schema.optional(Schema.Literal(true)),
});
export type TakenPlan = typeof TakenPlan.Type;
const MailRulePlan = Schema.Struct({
  kind: Schema.Literal("mail_rule"),
  personId: KinPersonId,
  shown: Schema.Struct({
    mailbox: KinMailRuleCardState.fields.mailbox,
    lead: KinMailRuleCardState.fields.lead,
    contentSha256: KinMailRuleCardState.fields.contentSha256,
    monthlyCap: KinMailRuleCardState.fields.monthlyCap,
    expiresAt: KinMailRuleCardState.fields.expiresAt,
  }),
});
export type MailRulePlan = typeof MailRulePlan.Type;

const DuplicateBillPlan = Schema.Struct({
  kind: Schema.Literal("bill_duplicate"),
  hash: Schema.String,
  signature: Schema.String,
  keep: Schema.Literals(["existing", "both", "new"]),
  suggested: Schema.optionalKey(Schema.Boolean),
});
export type DuplicateBillPlan = typeof DuplicateBillPlan.Type;

const BillSenderPlan = Schema.Struct({
  kind: Schema.Literal("bill_sender"),
  address: Schema.String,
  state: Schema.Literals(["approved", "declined"]),
});
export type BillSenderPlan = typeof BillSenderPlan.Type;
/**
 * On Kin's note that the asker took a question's answer from its person's words: Undo opens the
 * question again, Keep leaves it. Bound to that one answer by when it closed. Never drawn.
 */
const AnsweredPlan = Schema.Struct({
  kind: Schema.Literals(["undo_answer", "keep_answer"]),
  questionId: Schema.String,
  agentId: Schema.String,
  answer: Schema.NullOr(Schema.String),
  closedAt: Schema.Number,
});
export type AnsweredPlan = typeof AnsweredPlan.Type;
/**
 * Kin's own card when someone who looked after clients left (`people/leaver.ts`): give it all to
 * one person, or leave it as it is. Bound to that removal by its instant. Never drawn by an agent.
 */
const LeaverPlan = Schema.Struct({
  kind: Schema.Literal("leaver"),
  personId: Schema.String,
  personName: Schema.String,
  removedAt: Schema.Number,
  /** Who takes it all; null is "Leave them as they are". */
  to: Schema.NullOr(Schema.Struct({ personId: Schema.String, name: Schema.String })),
});
export type LeaverPlan = typeof LeaverPlan.Type;
/**
 * Kin's own card for handing a teammate one of the owner's things, or taking it back
 * (`people/handoverTool.ts`): the owner level's tap applies it once. Never drawn by an agent.
 */
const HandoverPlan = Schema.Struct({
  kind: Schema.Literal("handover"),
  give: Schema.Boolean,
  personId: Schema.String,
  personName: Schema.String,
  thing: KinHandoverThing,
  scope: Schema.optionalKey(Schema.String),
  /** The thing as the card names it, such as a shared mailbox's own name. */
  thingName: Schema.String,
});
export type HandoverPlan = typeof HandoverPlan.Type;

/**
 * Kin's own card for a `kin_relay` a turn wrote after reading outside text (`lead/relayCard.ts`):
 * the exact words go to `to` on the asking person's tap, or not at all. Never drawn by an agent.
 */
const RelayPlan = Schema.Struct({
  kind: Schema.Literal("relay_send"),
  send: Schema.Boolean,
  agentId: Schema.String,
  wakeupId: Schema.String,
  /** Who may tap it: the person the turn acted for, or the owner level when it was nobody's. */
  asker: Schema.NullOr(Schema.String),
  to: Schema.Struct({ personId: Schema.String, name: Schema.String }),
  chatId: Schema.String,
  messageId: Schema.String,
  body: Schema.String,
  relay: Schema.Struct({
    personId: Schema.optionalKey(Schema.String),
    personName: Schema.optionalKey(Schema.String),
    afterReading: Schema.optionalKey(Schema.String),
  }),
  sourceChatId: Schema.optionalKey(Schema.String),
  /** A teammate's request passed on: the recipient's answer is awaited, as a sent one's is. */
  waits: Schema.optionalKey(Schema.Literal(true)),
  /** Leave for the owner's next check-in on tap instead of posting immediately (`Handoff.ts`). */
  checkIn: Schema.optionalKey(
    Schema.Struct({
      at: Schema.Number,
      when: Schema.String,
    }),
  ),
});
export type RelayPlan = typeof RelayPlan.Type;
/**
 * What every card Kin posts about one pulse fact names (`pulse/factCards.ts`): the fact it stands
 * on, the card's round on it, the one person who may answer, and the agent whose chat it is in.
 */
const FactCardFields = {
  factKey: Schema.String,
  round: Schema.Number,
  personId: Schema.String,
  personName: Schema.String,
  agentId: Schema.String,
  recordId: Schema.String,
  key: Schema.String,
  title: Schema.String,
  rev: Schema.Number,
};
/**
 * The person a task has waited on too long answers: what it waited on is done, it will be by a
 * day (`until`, the end of `day`), or it doesn't wait on them. Never drawn by an agent.
 */
const WaitedPlan = Schema.Struct({
  kind: Schema.Literal("waited_answer"),
  answer: Schema.Literals(["done", "by", "not_mine"]),
  ...FactCardFields,
  /** The person who holds the task: told of each answer. */
  holder: Schema.Struct({ personId: Schema.String, name: Schema.String }),
  until: Schema.NullOr(Schema.Number),
  day: Schema.NullOr(Schema.String),
});
export type WaitedPlan = typeof WaitedPlan.Type;
/**
 * A task's holder answers that it has been in progress with no change: still on it, which holds
 * the fact until `until` (on `day`, in their words), or done. Never drawn by an agent.
 */
const StallPlan = Schema.Struct({
  kind: Schema.Literal("stall_answer"),
  answer: Schema.Literals(["still", "done"]),
  ...FactCardFields,
  until: Schema.Number,
  day: Schema.String,
});
export type StallPlan = typeof StallPlan.Type;
/**
 * A milestone slipping behind its open tasks: move its due day from `from` to `to`, its last open
 * task's, or leave it. `factKey` names the milestone and its day, whether late or at risk.
 */
const DuePlan = Schema.Struct({
  kind: Schema.Literals(["move_due", "keep_due"]),
  ...FactCardFields,
  from: Schema.Number,
  to: Schema.Number,
  fromDay: Schema.String,
  toDay: Schema.String,
});
export type DuePlan = typeof DuePlan.Type;
/**
 * A contract's notice day (`recordId` its project): let it renew, as agreed. Giving notice is the
 * card's plain answer, which wakes its agent to draft the mail. Never drawn by an agent.
 */
const NoticePlan = Schema.Struct({
  kind: Schema.Literal("notice_renew"),
  ...FactCardFields,
  noticeBy: Schema.String,
  renewsOn: Schema.String,
});
export type NoticePlan = typeof NoticePlan.Type;

const InvoiceChoicePlan = Schema.Struct({
  kind: Schema.Literal("invoice_choice"),
  ...FactCardFields,
  payment: Schema.NullOr(Schema.Struct({ ...PaymentTerms.fields, invoiceRev: Schema.Number })),
});
export type InvoiceChoicePlan = typeof InvoiceChoicePlan.Type;

const QuietPlan = Schema.Struct({
  kind: Schema.Literals(["quiet_keep", "quiet_stop"]),
  wakeupId: Schema.String,
  agentId: Schema.String,
  askers: Schema.Array(Schema.String),
  ask: Schema.Literals([1, 2]),
});
export type QuietPlan = typeof QuietPlan.Type;
export const isQuiet = Schema.is(QuietPlan);
/**
 * An agent's change to a character, held because its turn read outside text (`docs.ts`): Apply
 * writes `body` as the tapper's own change while the doc is still at `baseVersion`. Never drawn.
 * With `forPerson`, it is that person's own instructions for agent `recordId` instead
 * (`agentInstructions.ts`), `baseVersion` their `updatedAt` (0 for none), and only they apply it.
 */
const CharacterPlan = Schema.Struct({
  kind: Schema.Literals(["character_apply", "character_keep"]),
  recordId: Schema.String,
  key: Schema.String,
  name: Schema.String,
  baseVersion: Schema.Number,
  body: Schema.String,
  forPerson: Schema.optional(Schema.String),
});
export type CharacterPlan = typeof CharacterPlan.Type;
export const isCharacterPlan = Schema.is(CharacterPlan);
/**
 * A person's profile edit or away date, held after outside text (`peopleUpdate.ts`, `awaySet.ts`):
 * Apply writes on that person's tap, or on `asker`'s (still owner-level) tap for edits to someone
 * else's profile, while `profile_updated_at` (or `away_until` when `baseAway` is set) still matches.
 */
const ProfilePlan = Schema.Struct({
  kind: Schema.Literals(["profile_apply", "profile_keep"]),
  personId: KinPersonId,
  asker: Schema.optionalKey(KinPersonId),
  name: Schema.String,
  slot: Schema.Literals(["profile", "away"]),
  baseUpdatedAt: Schema.NullOr(Schema.Number),
  baseAway: Schema.optionalKey(Schema.NullOr(Schema.String)),
  patch: Schema.Struct({
    displayName: Schema.optionalKey(KinPeopleUpdateProfileInput.fields.displayName),
    roleTags: Schema.optionalKey(KinPeopleUpdateProfileInput.fields.roleTags),
    skills: Schema.optionalKey(KinPeopleUpdateProfileInput.fields.skills),
    timeZone: Schema.optionalKey(KinPeopleUpdateProfileInput.fields.timeZone),
    workHours: Schema.optionalKey(KinPeopleUpdateProfileInput.fields.workHours),
    talkStyle: Schema.optionalKey(KinPeopleUpdateProfileInput.fields.talkStyle),
    awayUntil: Schema.optionalKey(Schema.NullOr(KinDay)),
  }),
  summary: Schema.String,
});
export type ProfilePlan = typeof ProfilePlan.Type;
export const isProfilePlan = Schema.is(ProfilePlan);
/**
 * A connection's note change, held after outside text (`ConnectionsService.ts`): Apply writes the
 * exact note on an owner's or Connections holder's tap while `updated_at` matches `baseUpdatedAt`.
 */
const ConnectionNotePlan = Schema.Struct({
  kind: Schema.Literals(["connection_note_apply", "connection_note_keep"]),
  connectionId: Schema.String,
  label: Schema.String,
  before: Schema.NullOr(Schema.String),
  note: Schema.NullOr(Schema.String),
  baseUpdatedAt: Schema.Number,
});
export type ConnectionNotePlan = typeof ConnectionNotePlan.Type;
export const isConnectionNotePlan = Schema.is(ConnectionNotePlan);
const FilingPlan = Schema.Struct({
  kind: Schema.Literal("filing"),
  apply: Schema.Boolean,
  wakeupId: Schema.String,
  agentId: Schema.String,
  people: Schema.Array(KinPersonId),
  seal: Schema.String,
  changes: Schema.Array(
    Schema.Union([
      Schema.Struct({
        op: Schema.Literal("make"),
        id: Schema.String,
        parentId: Schema.String,
        name: Schema.String,
      }),
      Schema.Struct({ op: Schema.Literal("rename"), id: Schema.String, name: Schema.String }),
      Schema.Struct({ op: Schema.Literal("move"), id: Schema.String, toId: Schema.String }),
      Schema.Struct({ op: Schema.Literal("trash"), id: Schema.String }),
      Schema.Struct({ op: Schema.Literal("restore"), id: Schema.String }),
    ]),
  ),
});
export type FilingPlan = typeof FilingPlan.Type;
/**
 * A post a turn private to `personId` (it read their own mailbox) would make in `chatId`, where
 * others read: only their tap on Send posts it (`privateShare.ts`).
 */
const PrivateSharePlan = Schema.Struct({
  kind: Schema.Literals(["private_send", "private_keep"]),
  personId: Schema.String,
  agentId: Schema.String,
  agentName: Schema.String,
  toName: Schema.String,
  chatId: Schema.String,
  text: Schema.String,
  afterReading: Schema.optional(Schema.String),
  /** Held after outside text, not a mailbox: an owner-level tapper needn't be in the chat. */
  afterOutside: Schema.optionalKey(Schema.Literal(true)),
});
export type PrivateSharePlan = typeof PrivateSharePlan.Type;
export const isPrivateShare = Schema.is(PrivateSharePlan);
/**
 * A mail rule's held mail (`arrivals/ruleHeldCard.ts`): mail whose sender check failed, or mail
 * past the rule's monthly limit for `month`. Run lets it run; Keep leaves it held.
 */
const RuleHeldPlan = Schema.Struct({
  kind: Schema.Literals(["rule_held_run", "rule_held_keep"]),
  ruleId: Schema.String,
  why: Schema.Literals(["sender_failed", "monthly_limit"]),
  month: Schema.NullOr(Schema.String),
  label: Schema.String,
  /** The newest hold the card told of: Run releases mail held up to then, not after. */
  heldThrough: Schema.NullOr(Schema.Number),
});
export type RuleHeldPlan = typeof RuleHeldPlan.Type;
export const isRuleHeld = Schema.is(RuleHeldPlan);
/**
 * A bank alert set aside (`work/statements/bankAlertCard.ts`): Record writes the figures it read
 * as the bank's entry; Dismiss records nothing.
 */
const BankAlertPlan = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("bank_alert_dismiss"), alertId: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("bank_alert_record"),
    alertId: Schema.String,
    address: Schema.String,
    bankName: Schema.String,
    alert: Schema.Struct({
      direction: Schema.Literals(["debit", "credit"]),
      amountMinor: Schema.Number,
      currency: Schema.String,
      account: Schema.String,
      date: Schema.String,
      reference: Schema.String,
      counterparty: Schema.NullOr(Schema.String),
      balanceMinor: Schema.NullOr(Schema.Number),
      sentAt: Schema.Number,
    }),
  }),
]);
export type BankAlertPlan = typeof BankAlertPlan.Type;
export const isBankAlertPlan = Schema.is(BankAlertPlan);
const SpaceActRaw = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
  Schema.Null,
  Schema.Array(Schema.String),
  Schema.Record(Schema.String, Schema.Number),
]);
const SpaceActValues = Schema.Record(
  Schema.String,
  Schema.NullOr(
    Schema.Union([Schema.String, Schema.Number, Schema.Boolean, Schema.Array(Schema.String)]),
  ),
);
export const SpaceActCmd = Schema.Union([
  Schema.Struct({
    do: Schema.Literal("add"),
    kind: Schema.String,
    as: Schema.optionalKey(Schema.String),
    with: SpaceActValues,
    notSameAs: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  Schema.Struct({
    do: Schema.Literal("edit"),
    id: Schema.String,
    rev: Schema.optionalKey(Schema.Number),
    with: SpaceActValues,
  }),
  Schema.Struct({
    do: Schema.Literal("move"),
    id: Schema.String,
    rev: Schema.optionalKey(Schema.Number),
    by: Schema.String,
    with: Schema.optionalKey(SpaceActValues),
  }),
  Schema.Struct({
    do: Schema.Literal("reverse"),
    id: Schema.String,
  }),
]);
export type SpaceActCmd = typeof SpaceActCmd.Type;
const SpaceActSealedSpace = Schema.Struct({
  space: Schema.String,
  name: Schema.String,
  version: Schema.Number,
});
const SpaceActSealedRecord = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  rev: Schema.Number,
  title: Schema.String,
  stage: Schema.NullOr(Schema.String),
  target: Schema.Boolean,
  cells: Schema.Record(Schema.String, SpaceActRaw),
});
/** A file from the agent's chat: the commands name it by `key`, and the tap files it. */
export const SpaceActFile = Schema.Struct({
  key: Schema.String,
  attachment: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
});
export type SpaceActFile = typeof SpaceActFile.Type;
/**
 * One general sealed proposal for any act or batch of acts in any Space: covers the exact commands,
 * every touched or referenced record's version and visible snapshot, and every touched Space's version.
 */
export const SpaceActPlan = Schema.Struct({
  kind: Schema.Literal("space_act"),
  commands: Schema.Array(SpaceActCmd).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  spaces: Schema.Array(SpaceActSealedSpace),
  definition: Schema.Number,
  revs: Schema.Array(SpaceActSealedRecord),
  files: Schema.optionalKey(Schema.Array(SpaceActFile)),
  button: Schema.String,
  line: Schema.String,
  agentName: Schema.String,
  draw: CardDraw,
});
export type SpaceActPlan = typeof SpaceActPlan.Type;

export const CardPlan = Schema.Union([
  RuleHeldPlan,
  BankAlertPlan,
  FilingPlan,
  Schema.Struct({
    kind: Schema.Literal("agent_create"),
    request: Schema.String,
    name: KinLeadCreateInput.fields.name,
    domain: KinLeadCreateInput.fields.domain,
    charter: KinLeadCreateInput.fields.charter,
    create: Schema.Boolean,
    // With these, the card changes that agent's model instead of creating one.
    agentId: Schema.optional(Schema.String),
    model: Schema.optional(ModelSelection),
  }),
  Schema.Struct({
    kind: Schema.Literal("space_publish"),
    draftId: Schema.String,
    checkId: Schema.String,
    answer: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("space_manage"),
    space: Schema.String,
    version: Schema.Number,
    change: Schema.Union([
      Schema.Struct({
        do: Schema.Literals(["give_role", "take_role"]),
        role: Schema.String,
        /** Null for everyone on the team. */
        person: Schema.NullOr(Schema.String),
        /** Roles of other Spaces the same tap gives. */
        beside: Schema.optional(
          Schema.Array(
            Schema.Struct({
              space: Schema.String,
              version: Schema.Number,
              role: Schema.String,
            }),
          ),
        ),
      }),
      Schema.Struct({ do: Schema.Literal("move_into"), into: Schema.String }),
      Schema.Struct({
        do: Schema.Literals(["take_out", "pause", "resume", "archive", "bring_back"]),
      }),
    ]),
  }),
  Schema.Struct({
    kind: Schema.Literal("space_archive"),
    personId: KinPersonId,
    space: Schema.String,
    name: Schema.String,
    rev: Schema.Number,
    archived: Schema.Boolean,
  }),
  SpaceActPlan,
  RecordPlan,
  StartPlan,
  ListPlan,
  PaymentPlan,
  ApplyPlan,
  RepaidPlan,
  RepaidUndoPlan,
  DefaultPlan,
  RoutePlan,
  TakenPlan,
  MailRulePlan,
  BillSenderPlan,
  DuplicateBillPlan,
  AnsweredPlan,
  LeaverPlan,
  HandoverPlan,
  RelayPlan,
  WaitedPlan,
  StallPlan,
  DuePlan,
  NoticePlan,
  InvoiceChoicePlan,
  BillPlan,
  BillPaidPlan,
  QuietPlan,
  CharacterPlan,
  ProfilePlan,
  ConnectionNotePlan,
  PrivateSharePlan,
  CorrectPlan,
  InvoiceAmountPlan,
  IssuePlan,
  OwedExpensePlan,
  RepayPartnerPlan,
  MailPlan,
]);
export type CardPlan = typeof CardPlan.Type;
export type FactCardPlan = WaitedPlan | StallPlan | DuePlan | NoticePlan | InvoiceChoicePlan;
const FACT_CARD_KINDS: ReadonlySet<string> = new Set<FactCardPlan["kind"]>([
  "waited_answer",
  "stall_answer",
  "move_due",
  "keep_due",
  "notice_renew",
  "invoice_choice",
]);
/** Kin's own card about a pulse fact: it answers nothing else and no agent draws or redraws it. */
export const isFactCard = (plan: CardPlan): plan is FactCardPlan => FACT_CARD_KINDS.has(plan.kind);
export const FACT_CARD_KIND_LIST = [...FACT_CARD_KINDS];
const PlanJson = Schema.fromJsonString(CardPlan);
const encodePlan = Schema.encodeEffect(PlanJson);
const decodePlan = Schema.decodeUnknownOption(PlanJson);

/** One pending decision per subject and chat. Compare the sealed plan, not its shortened preview. */
export const openHeldCards = Effect.fn("KinCardPlans.openHeldCards")(function* (
  orgId: KinOrgId,
  plan: CharacterPlan | ProfilePlan | ConnectionNotePlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const subject =
    "connectionId" in plan
      ? sql`json_extract(p.plan_json, '$.kind') = 'connection_note_apply'
        AND json_extract(p.plan_json, '$.connectionId') = ${plan.connectionId}`
      : "slot" in plan
        ? sql`json_extract(p.plan_json, '$.kind') = 'profile_apply'
        AND json_extract(p.plan_json, '$.personId') = ${plan.personId}
        AND json_extract(p.plan_json, '$.slot') = ${plan.slot}`
        : sql`json_extract(p.plan_json, '$.kind') = 'character_apply'
        AND json_extract(p.plan_json, '$.recordId') = ${plan.recordId}
        AND json_extract(p.plan_json, '$.forPerson') IS ${plan.forPerson ?? null}`;
  return yield* sql<{ widgetId: KinWidgetId; chatId: KinChatId; same: number }>`SELECT
      w.widget_id AS "widgetId", w.chat_id AS "chatId",
      p.plan_json = ${yield* encodePlan(plan).pipe(Effect.orDie)} AS same
    FROM kin_widgets w
    JOIN kin_card_plans p ON p.org_id = w.org_id AND p.widget_id = w.widget_id
      AND p.chat_id = w.chat_id AND p.option_id = 'option-1'
    WHERE w.org_id = ${orgId} AND w.closed_at IS NULL AND ${subject} ORDER BY w.widget_id`;
});

export const isTaken = (plan: CardPlan): plan is TakenPlan =>
  plan.kind === "undo_default" || plan.kind === "keep_default";
export const isAnswered = (plan: CardPlan): plan is AnsweredPlan =>
  plan.kind === "undo_answer" || plan.kind === "keep_answer";

/** Whether Kin may take this action as a question's default at its day: a task's done or drop. */
export const takesAsDefault = <P extends { readonly kind: CardPlan["kind"] }>(
  plan: P,
): plan is Extract<P, { readonly kind: "done" | "drop" }> =>
  plan.kind === "done" || plan.kind === "drop";

/** Whether a tap on this plan is finished by the server, so it wakes no lead. */
export const runsItself = (plan: CardPlan) => plan.kind !== "take_default" || plan.final !== null;

/** Seals a drawn card's plans, in the card's own transaction; a retried draw keeps the first. */
export const sealPlans = Effect.fn("KinCardPlans.seal")(function* (input: {
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
  readonly widgetId: KinWidgetId;
  readonly plans: ReadonlyArray<{ readonly optionId: string; readonly plan: CardPlan }>;
  readonly now: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  for (const one of input.plans)
    yield* sql`INSERT INTO kin_card_plans (org_id, widget_id, option_id, chat_id, plan_json,
        created_at)
      VALUES (${input.orgId}, ${input.widgetId}, ${one.optionId}, ${input.chatId},
        ${yield* encodePlan(one.plan).pipe(Effect.orDie)}, ${input.now})
      ON CONFLICT (org_id, widget_id, option_id) DO NOTHING`;
});

// A newer request supersedes every older one, even if the newer card was declined or dismissed.
export const archiveCards = Effect.fn("KinCardPlans.archiveCards")(function* (
  orgId: KinOrgId,
  chatId: string,
  space: string,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    id: KinWidgetId;
    closed: number;
  }>`SELECT p.widget_id AS id,w.closed_at IS NOT NULL AS closed
    FROM kin_card_plans p JOIN kin_widgets w USING(org_id,chat_id,widget_id)
    JOIN kin_messages m ON m.org_id=w.org_id AND m.chat_id=w.chat_id AND m.message_id=w.message_id
    WHERE p.org_id=${orgId} AND p.chat_id=${chatId} AND json_extract(p.plan_json,'$.kind')='space_archive'
      AND json_extract(p.plan_json,'$.space')=${space} ORDER BY m.seq DESC`;
});

/** The plan an option runs, and the message of the tap that ran it; undefined for a plain option. */
export const planFor = Effect.fn("KinCardPlans.planFor")(function* (input: {
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
  readonly widgetId: string;
  readonly optionId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ json: string; chatId: string; ran: string | null }>`SELECT
      plan_json AS json, chat_id AS "chatId", ran_message_id AS ran FROM kin_card_plans
    WHERE org_id = ${input.orgId} AND widget_id = ${input.widgetId}
      AND option_id = ${input.optionId}`;
  if (row === undefined) return undefined;
  // A row nobody can read, or sealed for another chat, runs nothing: the tap is refused rather
  // than taken as plain.
  const plan =
    row.chatId === input.chatId ? Option.getOrUndefined(decodePlan(row.json)) : undefined;
  return { plan, ran: row.ran === null ? null : KinMessageId.make(row.ran) };
});

/** Every option of a card still in its chat that runs an action, by option id. */
export const plansOf = Effect.fn("KinCardPlans.plansOf")(function* (
  orgId: KinOrgId,
  widgetId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ optionId: string; json: string }>`SELECT p.option_id AS "optionId",
      p.plan_json AS json FROM kin_card_plans p
    JOIN kin_widgets w ON w.org_id = p.org_id AND w.widget_id = p.widget_id
      AND w.chat_id = p.chat_id
    WHERE p.org_id = ${orgId} AND p.widget_id = ${widgetId} ORDER BY p.option_id`;
  return new Map(
    rows.flatMap((row) => {
      const plan = Option.getOrUndefined(decodePlan(row.json));
      return plan === undefined ? [] : [[row.optionId, plan] as const];
    }),
  );
});

/** Every option of a card sealed with an action, whether or not its plan can still be read. */
export const sealedOptions = Effect.fn("KinCardPlans.sealedOptions")(function* (
  orgId: KinOrgId,
  widgetId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ optionId: string }>`SELECT option_id AS "optionId"
    FROM kin_card_plans WHERE org_id = ${orgId} AND widget_id = ${widgetId} ORDER BY option_id`;
  return new Set(rows.map((row) => row.optionId));
});

/** The tap that ran a card's plan: a later tap on the card returns its message. */
export const markRan = Effect.fn("KinCardPlans.markRan")(function* (input: {
  readonly orgId: KinOrgId;
  readonly widgetId: string;
  readonly optionId: string;
  readonly messageId: KinMessageId;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE kin_card_plans SET ran_message_id = ${input.messageId}
    WHERE org_id = ${input.orgId} AND widget_id = ${input.widgetId}
      AND option_id = ${input.optionId} AND ran_message_id IS NULL`;
});
