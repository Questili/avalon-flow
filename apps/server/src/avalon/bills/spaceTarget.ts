import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonSignedMoney } from "@t3tools/contracts/avalonMoney";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { addDays } from "../dayText.ts";
import { AvalonDocFiling } from "../files/docFiling.ts";
import type { C, CKind } from "../spaceEngine/lang.ts";
import { everyRow, isRowDone, systemWho, whoFor } from "../spaceEngine/service/chatRefs.ts";
import { outlinesFor } from "../spaceEngine/service/compose.ts";
import { owedOption } from "../spaceEngine/service/ownPaid.ts";
import { type Paying, payingOf } from "../spaceEngine/service/paying.ts";
import { paymentFor, paymentOn } from "../spaceEngine/service/payment.ts";
import { rightsOf } from "../spaceEngine/service/rights.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { openViewer } from "../spaceEngine/store/viewer.ts";
import type { Cmd, Company, Outcome, RawRow, Shown, Who } from "../spaceEngine/types.ts";
import { homeCurrency } from "../work/companyProfile.ts";
import { timeIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";

/**
 * Discovers whichever Space kind declares `takes.bills` and reads/writes bill records strictly
 * through `SpaceRecords` as the acting person. Knows no Space or kind name.
 */
export type BillTarget = {
  readonly space: string;
  readonly spaceName: string;
  readonly kind: string;
  readonly cur: string;
  readonly amountField: string;
  readonly dayField: string;
  readonly fromField: string;
  readonly titleField: string | undefined;
  readonly fileField: { readonly name: string; readonly many: boolean } | undefined;
  readonly taxField: string | undefined;
  readonly categoryField:
    | { readonly name: string; readonly choices: ReadonlyArray<string> }
    | undefined;
  readonly dueField: string | undefined;
  readonly payerField: string | undefined;
  readonly paybackField:
    | { readonly name: string; readonly owed: string; readonly choices: ReadonlyArray<string> }
    | undefined;
  readonly notesField: string | undefined;
  readonly ownerField: string | undefined;
  readonly voidMove: string | undefined;
  readonly voidStage: string | undefined;
  readonly payment: Paying | undefined;
  /** The kind that keeps what is paid for again and again, and the field that says a bill is one of it. */
  readonly subscription: SubscriptionTarget | undefined;
};
export type SubscriptionTarget = {
  readonly kind: string;
  readonly link: string;
  readonly title: string;
  readonly amount: string;
  readonly from: string | undefined;
  readonly payer: string | undefined;
  readonly payback: string | undefined;
};

export type BillTargetState =
  | { readonly _tag: "ready"; readonly target: BillTarget }
  | { readonly _tag: "paused"; readonly spaceName: string }
  | { readonly _tag: "none" };

export type BillRecordBrief = {
  readonly recordId: string;
  readonly key: string;
  readonly rev: number;
  readonly title: string;
  readonly stage: string | null;
  readonly voided: boolean;
  readonly outstanding?: boolean;
  readonly minor: number | null;
  readonly currency: string | null;
  readonly day: string | null;
  readonly category: string | null;
  readonly vendor: string | null;
  readonly tax: AvalonSignedMoney | null;
};

export const NO_BILL_SPACE = "No Space is set up to take bills yet.";
export const NO_ROOM_FOR_BILL_PAYER = "This Space has no field for who paid.";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const notAllowed = (message: string) => new AvalonChatError({ reason: "not_allowed", message });

export const pausedMessage = (spaceName: string) =>
  `${spaceName} is paused, so bills can't be added until an owner turns it back on.`;

const subscriptionsFor = (company: Company, bills: CKind): SubscriptionTarget | undefined => {
  const kind = Object.values(company.c.kinds).find((one) => one.d.takes?.subscriptions);
  const map = kind?.d.takes?.subscriptions;
  const [link, ...others] = Object.values(bills.fields).filter(
    ({ ty }) => ty.t === "link" && ty.to === kind?.name,
  );
  if (kind === undefined || map?.title === undefined || map.amount === undefined) return undefined;
  if (link === undefined || others.length > 0) return undefined;
  const { title, amount, from, payer, payback } = map;
  return { kind: kind.name, link: link.name, title, amount, from, payer, payback };
};

const targetFromKind = (kind: CKind, company: Company): BillTarget | undefined => {
  const map = kind.d.takes?.bills;
  if (!map) return undefined;
  const field = (slot: string) => {
    const name = map[slot];
    return name === undefined ? undefined : kind.fields[name];
  };
  const amount = field("amount");
  const day = field("day");
  const from = field("from");
  if (amount?.ty.t !== "money" || day?.ty.t !== "date" || from?.ty.t !== "text") return undefined;

  const titleName = map.title ?? kind.title[0];
  const titleField =
    titleName !== undefined && kind.fields[titleName]?.ty.t === "text" ? titleName : undefined;
  const file = field("file");
  const fileField =
    file?.ty.t === "file"
      ? { name: file.name, many: false }
      : file?.ty.t === "files"
        ? { name: file.name, many: true }
        : undefined;
  const tax = field("tax");
  const taxField = tax?.ty.t === "money" ? tax.name : undefined;
  const category = field("category");
  const categoryField =
    category?.ty.t === "choice" ? { name: category.name, choices: category.ty.of } : undefined;
  const due = field("due");
  const dueField = due?.ty.t === "date" ? due.name : undefined;
  const payer = field("payer");
  const payerField = payer?.ty.t === "person" ? payer.name : undefined;
  const payback = field("payback");
  const paybackField =
    payback?.ty.t === "choice" && payback.ty.of.length > 0
      ? {
          name: payback.name,
          choices: payback.ty.of,
          // Custom imports without an owed option keep their original first-choice convention.
          owed: owedOption(payback.ty.of) ?? payback.ty.of[0]!,
        }
      : undefined;
  const notes = field("notes");
  const notesField = notes?.ty.t === "text" ? notes.name : undefined;
  const owner = field("owner");
  const ownerField = owner?.ty.t === "person" ? owner.name : undefined;

  const moves = kind.d.moves ?? {};
  const voidMove =
    map.void_move !== undefined && map.void_move in moves ? map.void_move : undefined;
  const voidStage = voidMove === undefined ? undefined : moves[voidMove]!.to;

  return {
    space: kind.space,
    spaceName: outlinesFor(company).find((one) => one.space === kind.space)?.name ?? kind.space,
    kind: kind.name,
    cur: kind.cur,
    amountField: amount.name,
    dayField: day.name,
    fromField: from.name,
    titleField,
    fileField,
    taxField,
    categoryField,
    dueField,
    payerField,
    paybackField,
    notesField,
    ownerField,
    voidMove,
    voidStage,
    payment: payingOf(company.c, kind),
    subscription: subscriptionsFor(company, kind),
  };
};

/** The kind that takes this company's bills. The check lets only one do so (`takes.ts`). */
export const billTargetIn = (company: Company) => {
  const kind = Object.values(company.c.kinds).find((one) => one.d.takes?.bills !== undefined);
  return kind && targetFromKind(kind, company);
};

export const findBillTarget = Effect.fn("AvalonBills.findBillTarget")(function* (
  orgId: AvalonOrgId,
) {
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const target = billTargetIn(company);
  if (target === undefined) return { _tag: "none" } satisfies BillTargetState;
  if (company.paused.has(target.space))
    return { _tag: "paused", spaceName: target.spaceName } satisfies BillTargetState;
  return { _tag: "ready", target } satisfies BillTargetState;
});

export const requireBillTarget = Effect.fn("AvalonBills.requireBillTarget")(function* (
  orgId: AvalonOrgId,
) {
  const found = yield* findBillTarget(orgId);
  if (found._tag === "none") return yield* invalid(NO_BILL_SPACE);
  if (found._tag === "paused") return yield* invalid(pausedMessage(found.spaceName));
  return found.target;
});

export const canAddToKind = (c: C, who: Who, kind: string): boolean =>
  rightsOf(c, who).may(kind, "add");

export const requireBillPerson = Effect.fn("AvalonBills.requireBillPerson")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const person = people.find((candidate) => candidate.orgId === orgId);
  if (person === undefined) return yield* notAllowed("You can't add bills here.");
  const who = yield* whoFor(orgId, person.personId);
  if (who.owner) return { person, who };
  const company = yield* (yield* spaceStore()).company(orgId);
  const found = yield* findBillTarget(orgId);
  if (found._tag === "ready" && canAddToKind(company.c, who, found.target.kind))
    return { person, who };
  return yield* notAllowed(
    found._tag === "ready"
      ? `You can't add bills to ${found.target.spaceName}.`
      : "You can't add bills here.",
  );
});

export const checkBillCurrency = (
  target: BillTarget,
  currency: string,
  home: string,
): string | undefined => {
  if (target.cur === "@") return undefined;
  if (target.cur === "home" && currency !== home)
    return `${target.spaceName} only keeps amounts in ${home}, not ${currency}.`;
  return undefined;
};

export const billCategories = Effect.fn("AvalonBills.billCategories")(function* (
  orgId: AvalonOrgId,
) {
  const found = yield* findBillTarget(orgId);
  return found._tag === "ready" ? (found.target.categoryField?.choices ?? []) : [];
});

const textCell = (row: RawRow, field: string | undefined): string | null => {
  if (field === undefined) return null;
  const value = row.cells[field];
  return typeof value === "string" ? value : null;
};

const moneyCell = (row: RawRow, field: string | undefined): number | null => {
  if (field === undefined) return null;
  const value = row.cells[field];
  return typeof value === "number" ? value : null;
};

const toBrief = (row: RawRow, target: BillTarget): BillRecordBrief => {
  const minor = moneyCell(row, target.amountField);
  const taxMinor = moneyCell(row, target.taxField);
  const vendor = textCell(row, target.fromField);
  const title = textCell(row, target.titleField) ?? vendor ?? row.id;
  const day = textCell(row, target.dayField);
  const category = textCell(row, target.categoryField?.name);
  const voided = target.voidStage !== undefined && row.stage === target.voidStage;
  return {
    recordId: row.id,
    key: row.id,
    rev: row.rev,
    title,
    stage: row.stage,
    voided,
    minor,
    currency: row.currency,
    day: day === null ? null : day.slice(0, 10),
    category,
    vendor,
    tax:
      taxMinor !== null && row.currency !== null
        ? { minor: taxMinor, currency: row.currency }
        : null,
  };
};

export const readSpaceRecords = Effect.fn("AvalonBills.readSpaceRecords")(function* (
  orgId: AvalonOrgId,
  who: Who,
  target: BillTarget | undefined,
  ids: ReadonlyArray<string>,
) {
  const result = new Map<string, BillRecordBrief>();
  if (target === undefined || ids.length === 0) return result;
  const unique = [...new Set(ids.filter((id) => !id.startsWith("bill:") && id.includes(":")))];
  if (unique.length === 0) return result;
  const company = yield* (yield* spaceStore()).company(orgId);
  const kind = company.c.kinds[target.kind];
  const now = timeIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId)).slice(0, 16);
  const viewer = yield* openViewer(
    { org: orgId, who, today: now.slice(0, 10), now, people: () => Effect.succeed(new Map()) },
    company,
  );
  for (const { row } of yield* viewer.rows(target.kind, { ids: unique })) {
    const brief = toBrief(row, target);
    const open =
      kind?.done && !brief.voided && !textCell(row, target.payerField) && !isRowDone(kind, row);
    result.set(row.id, open ? { ...brief, outstanding: true } : brief);
  }
  return result;
});

/**
 * The record that already holds each of these bills' own file, whoever put it there and however.
 * Told by the file's bytes, since one attached again or picked from Files has an id of its own.
 */
export const recordsWithBills = Effect.fn("AvalonBills.recordsWithBills")(function* (
  orgId: AvalonOrgId,
  hashes: ReadonlyArray<string>,
) {
  const answers = new Map<string, string>();
  if (hashes.length === 0) return answers;
  const found = yield* findBillTarget(orgId);
  if (found._tag !== "ready") return answers;
  const sql = yield* SqlClient.SqlClient;
  // oxlint-disable-next-line t3code/avalon-file-reads -- only which record holds the same bytes; nothing of a file is shown.
  const rows = yield* sql<{ hash: string; id: string }>`WITH same (hash, file) AS (
      SELECT sha256, attachment_id FROM avalon_bill_reads
        WHERE org_id = ${orgId} AND sha256 IN ${sql.in(hashes)}
      UNION SELECT sha256, file_id FROM avalon_files
        WHERE org_id = ${orgId} AND sha256 IN ${sql.in(hashes)})
    SELECT same.hash, i.id FROM same
      JOIN avalon_engine_files h ON h.org_id = ${orgId} AND h.file_id = same.file AND h.held = 1
      JOIN avalon_engine_ids i ON i.rid = h.rid
      JOIN avalon_engine_kinds k ON k.kind = i.kind AND k.name = ${found.target.kind}
    ORDER BY h.rid`;
  const records = yield* readSpaceRecords(
    orgId,
    systemWho(),
    found.target,
    rows.map((row) => row.id),
  );
  for (const { hash, id } of rows)
    if (!answers.has(hash) && records.get(id)?.voided === false) answers.set(hash, id);
  return answers;
});

export const largestInBillTarget = Effect.fn("AvalonBills.largestInBillTarget")(function* (
  orgId: AvalonOrgId,
  who: Who,
  target: BillTarget,
  currency: string,
) {
  const store = yield* spaceStore();
  let cursor: string | undefined;
  do {
    const answer = yield* store.list(orgId, who, {
      kind: target.kind,
      sort: { name: target.amountField, down: true },
      size: 200,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (answer === undefined) return 0n;
    for (const row of answer.rows) {
      const brief = toBrief(row, target);
      if (brief.voided || brief.currency !== currency || brief.minor === null) continue;
      if (brief.minor > 0) return BigInt(brief.minor);
      return 0n;
    }
    cursor = answer.next;
  } while (cursor !== undefined);
  return 0n;
});

export type BillNear = BillRecordBrief & {
  readonly payer: string | null;
  readonly days: ReadonlyArray<string>;
};
/** Bills bought or due in these days, void ones left out, with who paid each and both its days. */
export const billsNear = Effect.fn("AvalonBills.billsNear")(function* (
  orgId: AvalonOrgId,
  who: Who,
  target: BillTarget,
  from: string,
  to: string,
) {
  const near = new Map<string, BillNear>();
  for (const name of [target.dayField, target.dueField]) {
    if (name === undefined) continue;
    const rows = yield* everyRow(orgId, who, {
      kind: target.kind,
      filters: [{ name, from, before: addDays(to, 1) }],
    });
    for (const row of rows) {
      const brief = toBrief(row, target);
      const days = [target.dayField, target.dueField].flatMap(
        (field) => textCell(row, field)?.slice(0, 10) ?? [],
      );
      if (!brief.voided)
        near.set(row.id, { ...brief, days, payer: textCell(row, target.payerField) });
    }
  }
  return [...near.values()];
});

type Adding = Extract<Cmd, { readonly do: "add" }>;

/** What pays a new bill; undefined when this person may not add one: whoever may decides then. */
const paymentOf = Effect.fn("AvalonBills.paymentOf")(function* <E, R>(
  orgId: AvalonOrgId,
  who: Who,
  target: BillTarget,
  input: {
    readonly day: string;
    readonly money: { readonly minor: number; readonly currency: string };
  },
  wouldAdd: (shown: Shown) => Effect.Effect<Outcome, E, R>,
) {
  const { payment } = target;
  if (payment === undefined) return undefined;
  const now = timeIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId)).slice(0, 16);
  return yield* paymentFor(
    {
      store: yield* spaceStore(),
      org: orgId,
      who,
      home: yield* homeCurrency(orgId),
      today: now.slice(0, 10),
      now,
    },
    payment,
    { kind: target.kind, as: "bill", day: input.day, money: input.money },
    wouldAdd,
  );
});

export type SubscribedTo = { readonly id: string; readonly payback: string | null };
/** What a receipt takes from its subscription: the link, and whether whoever paid gets it back. */
export const subscribedFields = (
  target: BillTarget,
  one: SubscribedTo | undefined,
  isPersonal: boolean,
): Readonly<Record<string, string>> => {
  const { paybackField, subscription } = target;
  if (one === undefined || subscription === undefined) return {};
  const isSaid = isPersonal && one.payback !== null && paybackField?.choices.includes(one.payback);
  return {
    [subscription.link]: one.id,
    ...(isSaid ? { [paybackField!.name]: one.payback! } : {}),
  };
};

/**
 * Adds one bill, or answers with the records its Space says it looks like. Only a person who has
 * said they are different (`different: "all"`) gets past that. One already paid is saved with its
 * payment, both or neither.
 */
export const createBillRecord = Effect.fn("AvalonBills.createBillRecord")(function* (
  orgId: AvalonOrgId,
  who: Who,
  target: BillTarget,
  input: {
    readonly requestId: string;
    readonly via: string;
    /** Where the bill's words came from, when nobody here typed them. */
    readonly outside?: string | undefined;
    readonly title: string;
    readonly vendor: string;
    readonly day: string;
    readonly due?: string | undefined;
    readonly money: { readonly minor: number; readonly currency: string };
    readonly tax?: { readonly minor: number; readonly currency: string } | undefined;
    readonly category?: string | undefined;
    readonly attachmentId: string;
    readonly paidBy?: string | undefined;
    /** The company paid it already, on its day. */
    readonly paid?: true | undefined;
    readonly notes?: string | undefined;
    readonly ownerId?: string | undefined;
    /** The subscription it is a receipt for. */
    readonly subscription?: SubscribedTo | undefined;
    readonly different: "all" | ReadonlyArray<string>;
  },
) {
  const store = yield* spaceStore();
  const fields: Record<string, unknown> = {
    ...(target.cur === "@" ? { currency: input.money.currency } : {}),
    [target.amountField]: { minor: input.money.minor, currency: input.money.currency },
    [target.dayField]: input.day,
    [target.fromField]: input.vendor,
  };
  if (target.titleField !== undefined && target.titleField !== target.fromField)
    fields[target.titleField] = input.title;
  if (target.fileField !== undefined)
    fields[target.fileField.name] = target.fileField.many
      ? [input.attachmentId]
      : input.attachmentId;
  if (target.taxField !== undefined && input.tax !== undefined)
    fields[target.taxField] = { minor: input.tax.minor, currency: input.tax.currency };
  if (target.categoryField !== undefined && input.category !== undefined)
    fields[target.categoryField.name] = input.category;
  if (target.dueField !== undefined && input.due !== undefined) fields[target.dueField] = input.due;
  if (input.paidBy !== undefined) {
    if (target.payerField === undefined) return yield* invalid(NO_ROOM_FOR_BILL_PAYER);
    fields[target.payerField] = input.paidBy;
    if (target.paybackField !== undefined)
      fields[target.paybackField.name] = target.paybackField.owed;
  }
  if (target.notesField !== undefined && input.notes !== undefined)
    fields[target.notesField] = input.notes;
  if (target.ownerField !== undefined && input.ownerId !== undefined)
    fields[target.ownerField] = input.ownerId;
  Object.assign(fields, subscribedFields(target, input.subscription, input.paidBy !== undefined));

  const command: Adding = {
    do: "add",
    kind: target.kind,
    as: "bill",
    with: fields,
    ...(input.different === "all" ? {} : { notSameAs: input.different }),
  };
  const act = (requestId: string, commands: ReadonlyArray<Cmd>, shown?: Shown) =>
    store.act(orgId, who, {
      requestId,
      via: input.via,
      commands,
      newFiles: new Set([input.attachmentId]),
      ...(input.outside === undefined ? {} : { outside: input.outside }),
      ...(shown === undefined ? {} : { dry: true, shown }),
    });
  const wouldAdd = Effect.fnUntraced(function* (shown: Shown) {
    const tried = yield* act(input.requestId, [command], shown);
    return "ask" in tried && input.different === "all"
      ? yield* act(input.requestId, [{ ...command, notSameAs: tried.ask }], shown)
      : tried;
  });
  const payment = input.paid && (yield* paymentOf(orgId, who, target, input, wouldAdd));
  if (input.paid && target.payment && !payment)
    return yield* invalid(
      "The payment could not be recorded. Check the bill and your access to payments.",
    );
  const add = Effect.fnUntraced(function* (requestId: string, bill: Adding) {
    if (payment === undefined) return yield* act(requestId, [bill]);
    let both = yield* act(requestId, [bill, payment]);
    // The bill is new, so what pays it is too, whatever it looks like.
    if ("ask" in both && both.step === 1)
      both = yield* act(requestId, [bill, { ...payment, notSameAs: both.ask }]);
    return both;
  });
  let outcome = yield* add(input.requestId, command);
  if ("ask" in outcome && input.different === "all")
    outcome = yield* add(`${input.requestId}:different`, { ...command, notSameAs: outcome.ask });
  if ("ok" in outcome) {
    if (target.fileField !== undefined) yield* (yield* AvalonDocFiling).attached(orgId);
    return { made: outcome.wrote.find((one) => one.as === "bill")!.id };
  }
  if ("ask" in outcome) return { like: outcome.ask[0]! };
  if (outcome.step === 1) return yield* invalid(outcome.no);
  return yield* mapRefusal(target, outcome);
});

/**
 * Records that a bill already there was paid. The receipt goes on the payment, so taking the payment
 * back takes it off too. Answers why not when it couldn't.
 */
export const payBillRecord = Effect.fn("AvalonBills.payBillRecord")(function* (
  orgId: AvalonOrgId,
  who: Who,
  target: BillTarget,
  recordId: string,
  receipt: {
    readonly requestId: string;
    readonly day: string;
    readonly money: { readonly minor: number; readonly currency: string };
    readonly attachmentId: string;
  },
) {
  const store = yield* spaceStore();
  const row = yield* store.record(orgId, who, recordId);
  const now = timeIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId)).slice(0, 16);
  const home = yield* homeCurrency(orgId);
  const asker = { store, org: orgId, who, home, today: now.slice(0, 10), now };
  const pays =
    row && target.payment && (yield* paymentOn(asker, target.payment, { ...receipt, row }));
  if (!pays) return "You can't record payments.";
  const { kinds } = (yield* store.company(orgId)).c;
  const proof = Object.values(kinds[pays.kind]!.fields).find((field) => field.ty.t === "file");
  const outcome = yield* store.act(orgId, who, {
    requestId: receipt.requestId,
    via: "bill:duplicate",
    commands: [
      proof ? { ...pays, with: { ...pays.with, [proof.name]: receipt.attachmentId } } : pays,
    ],
    newFiles: new Set([receipt.attachmentId]),
  });
  if ("no" in outcome) return outcome.no;
  if ("ask" in outcome) return "This payment is already recorded.";
  if (proof) yield* (yield* AvalonDocFiling).attached(orgId);
  return undefined;
});

const mapRefusal = (
  target: BillTarget,
  outcome: { readonly no: string; readonly rule: string },
) => {
  if (outcome.rule === "role")
    return Effect.fail(notAllowed(`You can't add bills to ${target.spaceName}.`));
  if (outcome.rule === "paused") return Effect.fail(invalid(pausedMessage(target.spaceName)));
  return Effect.fail(invalid(outcome.no));
};

/** Where a record comes from when somebody kept a bill. */
const KEEPS = /^(?:rpc:avalon\.bills\.|bill:)/u;
/** Voids a record, and first takes back a payment it was kept with. One recorded since holds it. */
const voiding = Effect.fn("AvalonBills.voiding")(function* (
  orgId: AvalonOrgId,
  who: Who,
  target: BillTarget,
  voidMove: string,
  { recordId, rev }: { readonly recordId: string; readonly rev: number },
) {
  const commands: Array<Cmd> = [{ do: "move", id: recordId, rev, by: voidMove }];
  const { payment } = target;
  if (payment === undefined) return commands;
  const store = yield* spaceStore();
  const addOf = Effect.fnUntraced(function* (id: string) {
    return (yield* store.history(orgId, who, id))?.find((change) => change.op === "add");
  });
  const kept = yield* addOf(recordId);
  if (!kept || !KEEPS.test(kept.via)) return commands;
  const paid = yield* everyRow(orgId, who, {
    kind: payment.kind,
    linked: { field: payment.link, to: recordId },
  });
  for (const { id } of paid) {
    const added = yield* addOf(id);
    if (added?.at === kept.at && added.by === kept.by && added.via === kept.via)
      commands.unshift({ do: "reverse", id });
  }
  return commands;
});

export const canVoidBillRecord = Effect.fn("AvalonBills.canVoidBillRecord")(function* (
  orgId: AvalonOrgId,
  who: Who,
  target: BillTarget,
  record: { readonly recordId: string; readonly rev: number },
) {
  if (target.voidMove === undefined) return false;
  const store = yield* spaceStore();
  const outcome = yield* store.act(orgId, who, {
    requestId: `dry:void:${record.recordId}:${record.rev}`,
    via: "bills.check",
    dry: true,
    commands: yield* voiding(orgId, who, target, target.voidMove, record),
  });
  return "ok" in outcome;
});

export const voidBillRecord = Effect.fn("AvalonBills.voidBillRecord")(function* (
  orgId: AvalonOrgId,
  who: Who,
  target: BillTarget,
  record: { readonly recordId: string; readonly rev: number },
  requestId: string,
  via: string,
) {
  if (target.voidMove === undefined)
    return yield* invalid(`Records in ${target.spaceName} can't be voided here.`);
  const store = yield* spaceStore();
  const outcome = yield* store.act(orgId, who, {
    requestId,
    via,
    commands: yield* voiding(orgId, who, target, target.voidMove, record),
  });
  if ("ok" in outcome) return;
  if ("no" in outcome) return yield* mapRefusal(target, outcome);
  return yield* invalid("The recorded bill couldn't be voided.");
});
