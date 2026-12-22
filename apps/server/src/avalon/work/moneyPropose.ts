import { capText } from "../text.ts";
import {
  AVALON_ASK_BLOCKS_VERSION,
  type AvalonAskBlocks,
  AvalonPersonId,
  AvalonTrimmedText,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { resolveLead } from "../lead/LeadMemory.ts";
import {
  askReceipt,
  askRecipient,
  askRequest,
  inAskTurn,
  refuseAsk,
} from "../questions/askTool.ts";
import { expenseFileRefusal, turnAllTypedByPerson } from "../lead/OutsideContent.ts";
import { endCarry } from "../lead/sessionCarry.ts";
import { sensitiveShown } from "./sensitiveReads.ts";
import { AvalonAsks } from "../questions/AvalonAsks.ts";
import { prepareForCall } from "../widgets/actionCatalogue.ts";
import { MONEY_ACTIONS } from "../widgets/cardPlans.ts";
import { AvalonRecords } from "./AvalonRecords.ts";
import { owedAbout, owedNeedsNoCheck, recordOwedExpense } from "./owedExpense.ts";

const bounded = (max: number) => AvalonTrimmedText.check(Schema.isMaxLength(max));

export const MoneyProposeInput = Schema.Struct({
  kind: bounded(40),
  target: bounded(200),
  amount: Schema.optionalKey(bounded(40)),
  day: Schema.optionalKey(bounded(10).check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/))),
  invoice: Schema.optionalKey(bounded(80)),
  person: Schema.optionalKey(bounded(120)),
  keys: Schema.optionalKey(Schema.Array(bounded(200)).check(Schema.isMaxLength(12))),
  to: Schema.optionalKey(bounded(120)),
});

type Input = typeof MoneyProposeInput.Type;
type Kind = keyof typeof MONEY_ACTIONS;
const isBuilt = (kind: string): kind is Kind => Object.hasOwn(MONEY_ACTIONS, kind);

/** What each built kind takes beside kind, target and to. */
const built = {
  record_payment: [],
  apply_credit: [],
  record_bill: [],
  mark_repaid: [],
  mark_bill_paid: ["day"],
  correct_payment: ["amount", "day", "invoice"],
  invoice_amount: ["amount"],
  owed_expense: ["amount", "day", "person"],
  repay_partner: [],
} as const satisfies Record<Kind, ReadonlyArray<keyof Input>>;
const later = {
  partner_received: ["amount", "day", "person"],
  handed_over: ["day"],
  platform_fee: ["amount"],
  bill_unpaid: [],
  expense_restore: [],
  undo_repaid: [],
  expense_change: ["amount", "day", "invoice"],
  bank_line_change: ["amount", "day", "invoice"],
} as const satisfies Record<string, ReadonlyArray<keyof Input>>;
const notBuilt =
  "Nothing was put to anyone: that kind isn't built yet. Say in one line that this change can't be made from here yet, and leave the entry as it is.";
const kinds = [...Object.keys(MONEY_ACTIONS), ...Object.keys(later)].join(", ");
const accepts = (input: Input, extra: ReadonlyArray<keyof Input>) =>
  Object.keys(input).every(
    (key) =>
      key === "kind" || key === "target" || key === "to" || extra.some((field) => field === key),
  );
const fields = (extra: ReadonlyArray<keyof Input>) =>
  "Use " + ["kind", "target", ...extra, "to"].join(", ") + " for this kind.";

const select = (input: Input) => {
  const kind = input.kind;
  if (!isBuilt(kind)) {
    if (!Object.hasOwn(later, kind)) return { refusal: "Kinds: " + kinds + "." };
    const extra = later[kind as keyof typeof later];
    return { refusal: accepts(input, extra) ? notBuilt : fields(extra) };
  }
  const extra = built[kind];
  if (kind === "invoice_amount" && input.amount === undefined) return { refusal: fields(extra) };
  if (!accepts(input, extra)) {
    if (extra.length > 0) return { refusal: fields(extra) };
    const fromWords =
      kind === "mark_repaid" ? (["person", "amount", "day", "keys"] as const) : undefined;
    if (fromWords !== undefined && accepts(input, fromWords)) return { refusal: notBuilt };
    return { refusal: fields([]) };
  }
  const { to: _to, kind: _kind, ...given } = input;
  return { kind, given };
};

export const proposeMoney = (
  caller: Effect.Success<ReturnType<typeof resolveLead>>,
  input: Input,
) =>
  inAskTurn(caller, "money_propose", input, (lead, chatId) =>
    Effect.gen(function* () {
      const action = select(input);
      if ("refusal" in action) return yield* refuseAsk(action.refusal);
      return yield* openMoneyCard(
        lead,
        chatId,
        "money_propose",
        input,
        input.to,
        MONEY_ACTIONS[action.kind],
        action.given,
      );
    }),
  );

/**
 * `avalon_issue` after outside text: the owner's Issue card for `entry`, and nothing issued. A retry
 * of the call answers with the card it already posted.
 */
export const proposeIssue = (
  caller: Effect.Success<ReturnType<typeof resolveLead>>,
  entry: string,
) =>
  inAskTurn(caller, "avalon_issue", { entry }, (lead, chatId) =>
    openMoneyCard(lead, chatId, "avalon_issue", { entry }, undefined, "money.issue", {
      target: entry,
    }),
  );

/**
 * The turn is only the person's own typed words: no schedule, tap, relay or attached file stands
 * in for them saying it. Unknown counts as no, which keeps the card.
 */
const saidItThemselves = Effect.fn("AvalonMoneyPropose.saidItThemselves")(
  function* (lead: Parameters<typeof askRecipient>[0]) {
    if (!(yield* turnAllTypedByPerson(lead))) return false;
    if ((yield* expenseFileRefusal(lead)) !== undefined) return false;
    const sql = yield* SqlClient.SqlClient;
    const files =
      yield* sql`SELECT 1 FROM avalon_events e JOIN avalon_messages m ON m.org_id = e.org_id
        AND m.message_id = json_extract(e.json, '$.messageId')
      WHERE e.org_id = ${lead.orgId} AND e.wakeup_id = ${lead.wakeupId}
        AND json_array_length(COALESCE(m.attachments_json, '[]')) > 0 LIMIT 1`;
    return files.length === 0;
  },
  Effect.orElseSucceed(() => false),
);

const openMoneyCard = Effect.fn("AvalonMoneyPropose.openCard")(function* (
  lead: Parameters<typeof askRecipient>[0],
  chatId: Parameters<typeof askRecipient>[1],
  tool: "money_propose" | "avalon_issue",
  input: unknown,
  to: string | undefined,
  name: (typeof MONEY_ACTIONS)[Kind] | "money.issue",
  given: unknown,
) {
  const asks = yield* AvalonAsks;
  // What someone paid is put to them, teammate or not: every other kind to the owner level.
  const owed = name === MONEY_ACTIONS.owed_expense;
  const { target, direct } = yield* askRecipient(lead, chatId, to, !owed);
  const request = askRequest(lead, chatId, target, tool, input);
  const previous = yield* asks.retry(request);
  if (previous !== undefined) {
    yield* sensitiveShown(lead);
    yield* endCarry(lead, "sensitive_read");
    return askReceipt(previous);
  }
  const prepared = yield* prepareForCall(lead, chatId, name, given);
  const plan = prepared.plan;
  if (!(isBuilt(plan.kind) || plan.kind === "issue_invoice"))
    return yield* refuseAsk("Choose a supported money proposal.");
  // What a partner paid is put to them alone, in their own chat with the agent.
  if (plan.kind === "owed_expense" && (target !== plan.personId || direct !== plan.personId))
    return yield* refuseAsk(
      `What ${plan.name} paid goes on a card to ${plan.name} alone, in their own chat with you: leave to out there. Nothing was put to anyone.`,
    );
  if (
    plan.kind === "owed_expense" &&
    (yield* saidItThemselves(lead)) &&
    (yield* owedNeedsNoCheck(lead, plan))
  ) {
    const payer = AvalonPersonId.make(plan.personId);
    const done = yield* recordOwedExpense(
      lead.orgId,
      plan,
      { actor: { _tag: "person", personId: payer }, via: "owner", askedBy: payer, chatId },
      yield* AvalonRecords,
    );
    return {
      askId: owedAbout(plan),
      to: plan.name,
      where: "Recorded, no card",
      buttons: [],
      note: `${done.text} Nothing was asked: they said it themselves.`,
    };
  }
  // An expense a partner paid has no entry until their tap: the charge itself is its subject.
  const primary =
    plan.kind === "record_payment" && "bankKey" in plan
      ? plan.bankKey
      : plan.kind === "mark_bill_paid"
        ? (plan.key ?? plan.bill.key)
        : "key" in plan
          ? plan.key
          : plan.kind === "owed_expense"
            ? owedAbout(plan)
            : plan.kind === "repay_partner"
              ? plan.entries[0]?.key
              : undefined;
  const hasLongFacts = prepared.line.length > 200;
  const line = hasLongFacts ? "See the exact figures above." : prepared.line;
  const label = prepared.button;
  // A client that draws no blocks shows the detail: it states every figure the blocks do.
  const facts = (prepared.show ?? []).flatMap((block) =>
    "text" in block
      ? [block.text]
      : "rows" in block
        ? block.rows.map((row) =>
            row.was === undefined
              ? `${row.label}: ${row.value}`
              : `${row.label}: ${row.was} → ${row.value}`,
          )
        : [],
  );
  const detail =
    facts.length > 0
      ? capText([prepared.line, ...facts].join("\n"), 2000)
      : hasLongFacts
        ? prepared.line
        : undefined;
  const blocks: AvalonAskBlocks = {
    v: AVALON_ASK_BLOCKS_VERSION,
    show: [
      ...(prepared.show ?? []),
      ...(hasLongFacts
        ? [
            {
              type: "text" as const,
              text: prepared.line,
              fallback: capText(prepared.line, 600),
            },
          ]
        : []),
    ],
    ask: [],
    buttons: [
      {
        id: "option-1",
        label,
        line,
        main: true,
        protected: true,
        does: { action: name },
      },
      { id: "option-2", label: "Not now", does: "answer" },
    ],
  };
  const opened = yield* asks.open({
    ...request,
    question: label + "?",
    options: [{ label }, { label: "Not now" }],
    ...(detail === undefined ? {} : { detail }),
    about: primary === undefined ? [] : [primary],
    plans: [{ plan, label, line }],
    blocks,
  });
  yield* sensitiveShown(lead);
  yield* endCarry(lead, "sensitive_read");
  return askReceipt(opened);
});

export const moneyPropose = Effect.fn("AvalonMoneyPropose.propose")(function* (
  scope: McpInvocationScope,
  input: Input,
) {
  return yield* proposeMoney(yield* resolveLead(scope), input);
});
