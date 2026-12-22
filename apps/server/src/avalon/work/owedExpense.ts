import {
  AVALON_CHOICE_UNDO_ACTION,
  AvalonChatError,
  type AvalonAgentId,
  type AvalonAskBlock,
  type AvalonChoiceOutcome,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { addDays } from "../dayText.ts";
import { sha256Hex } from "../shortHash.ts";
import { capText, cutLine } from "../text.ts";
import { MAIL_TOOL } from "../connections/MailProvider.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { scheduleSetter } from "../lead/Audience.ts";
import { outsideStamp, ownMailSources } from "../lead/OutsideContent.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { personNamed } from "../people/personNamed.ts";
import type {
  CardDraw,
  OwedExpensePlan,
  RepaidUndoPlan,
  RepayPartnerPlan,
} from "../widgets/cardPlans.ts";
import { homeCurrency, recordingCurrency } from "./companyProfile.ts";
import type { AvalonRecords, Writer } from "./AvalonRecords.ts";
import { fieldText, parseFields } from "./lists.ts";
import { dayIn, farAbove, formatMoney, largestIn, parseAmount } from "./money.ts";
import { fundable, partnersOwed, repayable } from "./partnersOwed.ts";
import { countedEntry, endOfDay, ownerZone } from "./recordRows.ts";
import { listDef, presetList } from "./registers.ts";
import {
  FUNDED_BY,
  NO_ROOM_FOR_FUNDING,
  REIMBURSEMENT,
  REPAID_ON,
  REPAYMENT_FIELDS_UNAVAILABLE,
} from "./reimbursement.ts";
import { shortDay } from "./statements/bankKnown.ts";
import { lastChanges } from "./statements/repaidCard.ts";

/**
 * A cost someone paid personally is recorded as owed back to them, never with where it was read.
 * Anything to check goes on their own card. Repayment still takes a separate tap.
 */

const refuse = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const NOTHING_ASKED = "Nothing was put to anyone.";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The vendor as both the card and the expense hold it. */
const VENDOR_MAX = 80;
/** Every entry a repayment marks is a row on its card; past this, Money marks them. */
const REPAY_MAX = 24;
const ROWS_PER_TABLE = 12;

const personName = Effect.fnUntraced(function* (orgId: AvalonOrgId, personId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  return row?.name;
});

/** A day as a card says it: with its year whenever that isn't `today`'s. */
const dayShown = (day: string, today: string) =>
  day.slice(0, 4) === today.slice(0, 4) ? shortDay(day) : `${shortDay(day)} ${day.slice(0, 4)}`;

/**
 * The one person the turn is for, and its only reader: its one asker, or the setter of the
 * schedule or reminder that alone woke it. A mailbox read never names them: it only narrows it.
 */
const payerOf = Effect.fnUntraced(function* (
  lead: { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId; readonly wakeupId: string },
  draw: CardDraw,
) {
  const one =
    draw.askers.length === 1
      ? draw.askers[0]
      : draw.askers.length === 0
        ? ((yield* scheduleSetter(lead)) ?? undefined)
        : undefined;
  if (one === undefined || draw.people.some((person) => person !== one)) return undefined;
  if ((yield* personName(lead.orgId, one)) === undefined) return undefined;
  const mailbox = yield* privateTo(lead);
  return mailbox === null || mailbox === one ? one : undefined;
});

export const owedExpenseLine = (plan: OwedExpensePlan) =>
  `${plan.vendor}, ${formatMoney({ minor: plan.amountMinor, currency: plan.currency })} on ${plan.dayShown}. Paid by ${plan.name}, the company owes this back.`;
const MAIL_CHECK =
  "The vendor, amount and day come from a mail, as the agent read them: check them.";
export const OWED_EXPENSE_LABEL = "Record as owed to me";
export const owedBlocks = (plan: OwedExpensePlan): ReadonlyArray<AvalonAskBlock> =>
  plan.notes.map((text) => ({ type: "text", text, fallback: capText(text, 600) }));

type Charge = Pick<OwedExpensePlan, "personId" | "vendor" | "day" | "amountMinor" | "currency">;
/** The same charge, said again on another card, is the same expense. */
const owedBase = (charge: Charge) =>
  `owed:${charge.personId}:${sha256Hex(
    [charge.vendor.trim().toLowerCase(), charge.day, charge.amountMinor, charge.currency].join(
      "\n",
    ),
  ).slice(0, 24)}`;
/** What a card for this charge is about, so the same charge reuses its card. */
export const owedAbout = (plan: OwedExpensePlan) => `OWED-${owedBase(plan).slice(-12)}`;

/** Every expense this charge was recorded as, a dropped one's later recording included. */
const owedRows = Effect.fnUntraced(function* (orgId: AvalonOrgId, base: string) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ key: string; origin: string; state: string }>`SELECT key,
      origin_key AS origin, state FROM avalon_records
    WHERE org_id = ${orgId} AND register_id = 'expenses' AND (origin_key = ${base}
      OR substr(origin_key, 1, ${base.length + 1}) = ${`${base}:`})
    ORDER BY created_at, key`;
});

/** The kept expense that already records this charge for its payer, if any. */
export const owedAlready = Effect.fn("AvalonOwedExpense.already")(function* (
  orgId: AvalonOrgId,
  plan: OwedExpensePlan,
) {
  return (yield* owedRows(orgId, owedBase(plan))).find((row) => row.state !== "dropped")?.key;
});

/** Another kept expense this person paid, of the same amount a day either side: likely the same. */
const nearDuplicate = Effect.fnUntraced(function* (orgId: AvalonOrgId, charge: Charge) {
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const [row] = yield* sql<{ key: string }>`SELECT r.key FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'expenses' AND ${countedEntry(sql)}
      AND r.amount_minor = ${charge.amountMinor} AND r.currency = ${charge.currency}
      AND json_extract(r.fields_json, ${`$.${FUNDED_BY}`}) = ${`person:${charge.personId}`}
      AND r.date_at > ${endOfDay(addDays(charge.day, -2), zone)}
      AND r.date_at <= ${endOfDay(addDays(charge.day, 1), zone)}
    ORDER BY r.created_at LIMIT 1`;
  return row?.key;
});

/** Far above the largest expense this person paid, or with none, anything in Expenses. */
const farAboveUsual = Effect.fnUntraced(function* (
  orgId: AvalonOrgId,
  personId: string,
  money: { readonly minor: number; readonly currency: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const [own] = yield* sql<{ largest: number | null }>`SELECT MAX(r.amount_minor) AS largest
    FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'expenses'
      AND r.currency = ${money.currency} AND r.amount_minor >= 0 AND ${countedEntry(sql)}
      AND json_extract(r.fields_json, ${`$.${FUNDED_BY}`}) = ${`person:${personId}`}`;
  // A teammate's card never measures them against the company's own expenses.
  const largest =
    own?.largest != null
      ? BigInt(own.largest)
      : (yield* ownerLevel(orgId, AvalonPersonId.make(personId)))
        ? yield* largestIn(orgId, "expenses", money.currency)
        : undefined;
  if (largest === undefined) return false;
  return farAbove("Expenses", money, largest, yield* homeCurrency(orgId)) !== undefined;
});

export const drawOwedExpense = Effect.fn("AvalonOwedExpense.draw")(function* (
  lead: { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId; readonly wakeupId: string },
  input: {
    readonly target: string;
    readonly amount?: string | undefined;
    readonly day?: string | undefined;
    readonly person?: string | undefined;
  },
  draw: CardDraw,
) {
  const orgId = lead.orgId;
  const payer = yield* payerOf(lead, draw);
  if (payer === undefined)
    return yield* refuse(
      `Only the person who paid it says so, in their own chat with you. ${NOTHING_ASKED}`,
    );
  const name = (yield* personName(orgId, payer)) ?? "them";
  const said = input.person?.trim() ?? "me";
  if (said.toLowerCase() !== "me") {
    const found = yield* personNamed(orgId, said);
    if (found._tag !== "found" || found.item.id !== payer)
      return yield* refuse(
        `Only the person who paid confirms it, on a card in their own chat: pass person me for ${name}. ${NOTHING_ASKED}`,
      );
  }
  if (input.amount === undefined || input.day === undefined)
    return yield* refuse(`owed_expense takes target (the vendor), amount, day and person me.`);
  const vendor = cutLine(input.target, VENDOR_MAX);
  if (vendor === "") return yield* refuse(`owed_expense's target is the vendor's name.`);
  // No Expenses list yet is made at the tap, with Funded by; one without room for it can't take it.
  if ((yield* listDef(orgId, "expenses")) !== undefined && !(yield* fundable(orgId)))
    return yield* refuse(NO_ROOM_FOR_FUNDING);
  const parsed = parseAmount(input.amount, yield* recordingCurrency(orgId, { saved: true }));
  if ("error" in parsed) return yield* parsed.error;
  if (parsed.money.minor <= 0)
    return yield* refuse(`An amount owed back must be more than zero. ${NOTHING_ASKED}`);
  const today = dayIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId));
  if (input.day > today)
    return yield* refuse(`It was paid on a day after today, ${today}. ${NOTHING_ASKED}`);
  const charge = {
    personId: payer,
    vendor,
    amountMinor: parsed.money.minor,
    currency: parsed.money.currency,
    day: input.day,
  };
  const already = (yield* owedRows(orgId, owedBase(charge))).find((row) => row.state !== "dropped");
  if (already !== undefined)
    return yield* refuse(`${already.key} already records it. ${NOTHING_ASKED}`);
  const money = formatMoney(parsed.money);
  const same = yield* nearDuplicate(orgId, charge);
  const fromMail = (yield* outsideStamp(lead)) !== undefined || (yield* privateTo(lead)) !== null;
  const notes = [
    ...(fromMail ? [MAIL_CHECK] : []),
    ...((yield* farAboveUsual(orgId, payer, parsed.money))
      ? [`${money} is far above what ${name} usually pays: check the amount.`]
      : []),
    ...(same === undefined ? [] : [`${same} looks like the same charge: check it isn't twice.`]),
  ];
  return {
    kind: "owed_expense",
    name,
    ...charge,
    dayShown: dayShown(input.day, today),
    notes,
    draw,
  } satisfies OwedExpensePlan;
});

// Privacy and outside stamps can come from history. Require a successful read in this turn too.
export const owedNeedsNoCheck = Effect.fn("AvalonOwedExpense.needsNoCheck")(function* (
  lead: Parameters<typeof drawOwedExpense>[0],
  plan: OwedExpensePlan,
) {
  if (plan.notes.length === 0) return true;
  if (plan.notes.length !== 1 || plan.notes[0] !== MAIL_CHECK) return false;
  const payer = plan.personId;
  if ((yield* privateTo(lead)) !== payer) return false;
  const stamp = yield* outsideStamp(lead);
  const ids = stamp === undefined ? [] : ownMailSources(stamp, payer);
  if (ids.length === 0) return false;
  const operations = ids.flatMap((id) =>
    [MAIL_TOOL.search, MAIL_TOOL.list, MAIL_TOOL.read].map((tool) => `mcp:${id}/${tool}`),
  );
  const sql = yield* SqlClient.SqlClient;
  // A thread or its attachment, all from their own mailbox. Missing or truncated arguments keep the card.
  const [reads] = yield* sql<{ whole: number | null }>`SELECT
      MIN(CASE WHEN json_valid(args_json) THEN 1 ELSE 0 END) AS whole
    FROM avalon_operations
    WHERE org_id = ${lead.orgId} AND via = ${`turn:${lead.wakeupId}`}
      AND actor_kind = 'agent' AND actor_id = ${lead.agentId} AND status = 'ok'
      AND private_to = ${payer} AND operation IN ${sql.in(operations)}`;
  return reads?.whole === 1;
});

export const recordOwedExpense = Effect.fn("AvalonOwedExpense.record")(function* (
  orgId: AvalonOrgId,
  plan: OwedExpensePlan,
  writer: Writer,
  records: AvalonRecords["Service"],
) {
  const money = { minor: plan.amountMinor, currency: plan.currency };
  const funder = `person:${plan.personId}`;
  yield* presetList(orgId, "expenses", yield* Clock.currentTimeMillis);
  // A dropped recording keeps its key: the charge said again is recorded under a new one.
  const base = owedBase(plan);
  const rows = yield* owedRows(orgId, base);
  const kept = rows.find((row) => row.state !== "dropped");
  const originKey = kept?.origin ?? (rows.length === 0 ? base : `${base}:${rows.length + 1}`);
  const { row, created } = yield* records.create(orgId, writer, {
    list: "expenses",
    originKey,
    title: `${plan.vendor}, ${MONTHS[Number(plan.day.slice(5, 7)) - 1] ?? ""} ${plan.day.slice(0, 4)}`,
    owner: { _tag: "person", personId: AvalonPersonId.make(plan.personId) },
    state: "done",
    amount: money,
    dateAt: endOfDay(plan.day, yield* ownerZone(orgId)),
    dateAllDay: true,
    fields: { vendor: plan.vendor, paidBy: funder, [FUNDED_BY]: funder, [REIMBURSEMENT]: "owed" },
    confirmed: true,
  });
  if (!created)
    return {
      title: "Already recorded",
      text: `${row.key} already records ${plan.vendor}, ${formatMoney(money)} on ${plan.dayShown}, so nothing new was recorded.`,
    } satisfies AvalonChoiceOutcome;
  return {
    title: "Recorded",
    text: `${row.key} is recorded: ${plan.vendor}, ${formatMoney(money)} on ${plan.dayShown}. The company owes ${plan.name} ${formatMoney(money)} for it.`,
  } satisfies AvalonChoiceOutcome;
});

const totalsText = (plan: RepayPartnerPlan) => plan.totals.map(formatMoney).join(" + ");
export const repayLine = (plan: RepayPartnerPlan) =>
  `Mark all ${plan.entries.length} repaid on ${plan.dayShown}: ${totalsText(plan)}.`;
export const repayLabel = (plan: RepayPartnerPlan) => cutLine(`Mark ${plan.name} repaid`, 80);
/** Every entry the tap marks, a row each, then what they add up to and what the tap moves. */
export const repayBlocks = (plan: RepayPartnerPlan): ReadonlyArray<AvalonAskBlock> => {
  const rows = plan.entries.map((one) => ({
    label: one.key,
    value: `${cutLine(one.title, 60)}, ${formatMoney({ minor: one.minor, currency: one.currency })}, ${one.dayShown}`,
  }));
  const tables: Array<AvalonAskBlock> = [];
  for (let at = 0; at < rows.length; at += ROWS_PER_TABLE) {
    const part = rows.slice(at, at + ROWS_PER_TABLE);
    tables.push({
      type: "table",
      rows: part,
      fallback: capText(part.map((row) => `${row.label}: ${row.value}`).join("\n"), 600),
    });
  }
  const summary = [
    { label: `Owed to ${cutLine(plan.name, 60)}`, value: totalsText(plan) },
    { label: "Marked repaid on", value: plan.dayShown },
  ];
  const cashOut = `Counts as company money out on ${plan.dayShown}.`;
  return [
    ...tables,
    {
      type: "table",
      rows: summary,
      fallback: summary.map((row) => `${row.label}: ${row.value}`).join("\n"),
    },
    { type: "text", text: cashOut, fallback: cashOut },
  ];
};

export const drawRepayPartner = Effect.fn("AvalonOwedExpense.drawRepay")(function* (
  orgId: AvalonOrgId,
  target: string,
  draw: CardDraw,
) {
  const found = yield* personNamed(orgId, target);
  if (found._tag !== "found")
    return yield* refuse(`repay_partner's target is the partner's name. ${NOTHING_ASKED}`);
  if (!(yield* repayable(orgId)))
    return yield* refuse(
      `${REPAYMENT_FIELDS_UNAVAILABLE}, so nothing can be marked repaid. ${NOTHING_ASKED}`,
    );
  const partner = (yield* partnersOwed(orgId, yield* homeCurrency(orgId))).find(
    (one) => one.personId === found.item.id,
  );
  if (partner === undefined || partner.entries.length === 0)
    return yield* refuse(`The company owes ${found.item.name} nothing. ${NOTHING_ASKED}`);
  if (partner.owed.every((one) => one.minor <= 0))
    return yield* refuse(
      `Nothing is owed to ${found.item.name} on balance: their owed entries add up to ${partner.owed.map(formatMoney).join(" + ")}. ${NOTHING_ASKED}`,
    );
  if (partner.entries.length > REPAY_MAX)
    return yield* refuse(
      `${found.item.name} is owed for ${partner.entries.length} expenses, more than one card lists. Mark them repaid in Money. ${NOTHING_ASKED}`,
    );
  const zone = yield* ownerZone(orgId);
  const today = dayIn(yield* Clock.currentTimeMillis, zone);
  return {
    kind: "repay_partner",
    personId: found.item.id,
    name: found.item.name,
    day: today,
    dayShown: dayShown(today, today),
    totals: partner.owed.map((one) => ({ minor: one.minor, currency: one.currency })),
    entries: partner.entries.map((one) => ({
      recordId: one.recordId,
      key: one.key,
      rev: one.rev,
      title: one.title,
      minor: one.money.minor,
      currency: one.money.currency,
      dayShown: dayShown(dayIn(one.at, zone), today),
    })),
    draw,
  } satisfies RepayPartnerPlan;
});

type PersonWriter = Writer & { actor: { _tag: "person"; personId: AvalonPersonId } };

export const markPartnerRepaid = Effect.fn("AvalonOwedExpense.markRepaid")(function* (
  orgId: AvalonOrgId,
  plan: RepayPartnerPlan,
  writer: PersonWriter,
  records: AvalonRecords["Service"],
) {
  const marked = yield* Effect.forEach(plan.entries, (one) =>
    Effect.gen(function* () {
      const before = yield* records.get(orgId, one.key);
      if (before === undefined) return yield* refuse(`${one.key} is no longer there.`);
      const fields = parseFields(before.fieldsJson);
      const row = yield* records.update(
        orgId,
        writer,
        one.key,
        { fields: { [REIMBURSEMENT]: "repaid", [REPAID_ON]: plan.day } },
        one.rev,
      );
      return {
        recordId: one.recordId,
        key: one.key,
        rev: row.rev,
        reimbursement: fieldText(fields, REIMBURSEMENT),
        repaidOn: fieldText(fields, REPAID_ON),
        evidence: false,
        relates: false,
      };
    }),
  );
  const changes = yield* lastChanges(
    orgId,
    marked.map((one) => one.recordId),
  );
  const keys = plan.entries.map((one) => one.key).join(", ");
  return {
    outcome: {
      title: "Marked repaid",
      text: capText(
        `${plan.name} is paid back ${totalsText(plan)}: ${keys} marked repaid on ${plan.dayShown}, counted as company money out that day.`,
        600,
      ),
      undo: {
        actionId: AVALON_CHOICE_UNDO_ACTION,
        label: "Undo",
        line: capText(`Mark ${keys} owed to ${plan.name} again`, 200),
      },
    } satisfies AvalonChoiceOutcome,
    undo: {
      kind: "undo_repaid",
      personId: writer.actor.personId,
      expenses: marked.map((one) => ({ ...one, change: changes.get(one.recordId) ?? 0 })),
    } satisfies RepaidUndoPlan,
  };
});
