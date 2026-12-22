import {
  type AvalonChoiceOutcome,
  type AvalonOrgId,
  AvalonPersonId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { cutLine } from "../../text.ts";
import { liveLead } from "../../lead/orgLeads.ts";
import type { ActionTap } from "../../widgets/cardActions.ts";
import type { BankAlertPlan } from "../../widgets/cardPlans.ts";
import { AvalonRecords } from "../AvalonRecords.ts";
import { formatMoney } from "../money.ts";
import { orgOwner } from "../toolNames.ts";
import { type BankAlert, recordAlert, SENDER_CHECK_MARKER } from "./bankAlerts.ts";
import { sendersOf } from "./bankSenderRows.ts";

/** A dismissed alert: not read again, and no longer told as unreadable. */
export const DISMISSED_ALERT = "dismissed";
export const SHOWN_ALERT = "shown";

const amountOf = (alert: BankAlert) =>
  formatMoney({ minor: alert.amountMinor, currency: alert.currency });

export const bankAlertShown = (plan: BankAlertPlan) =>
  plan.kind === "bank_alert_record"
    ? {
        label: "Record it",
        line: `${amountOf(plan.alert)} goes into Bank transactions for the account ending ${plan.alert.account}`,
      }
    : { label: "Dismiss", line: "Nothing is recorded" };

type AlertCard = { readonly alertId: string; readonly address: string } & (
  | { readonly date: string | null; readonly subject: string; readonly checkFailed?: boolean }
  | { readonly bankName: string; readonly alert: BankAlert; readonly checkFailed: boolean }
);

const senderWarning = (failed: boolean) =>
  failed ? "Sender check failed." : "Sender couldn't be checked.";

const content = (input: AlertCard) => {
  const dismiss: BankAlertPlan = { kind: "bank_alert_dismiss", alertId: input.alertId };
  if (!("alert" in input))
    return {
      question:
        input.checkFailed === undefined
          ? "Couldn't read this bank alert."
          : `${senderWarning(input.checkFailed)} Couldn't read this bank alert.`,
      detail: [
        `From · ${input.address}`,
        `Date · ${cutLine(input.date ?? "", 80) || "Unknown"}`,
        `Subject · ${cutLine(input.subject, 300) || "(no subject)"}`,
      ].join("\n"),
      plans: [dismiss],
    };
  const { alert, checkFailed, ...about } = input;
  return {
    question: `${senderWarning(checkFailed)} An alert that says it is from ${input.bankName}: ${amountOf(alert)} ${alert.direction === "credit" ? "in to" : "out of"} the account ending ${alert.account} on ${alert.date}. Record it?`,
    detail: [
      `Date · ${alert.date}`,
      `Reference · ${alert.reference}`,
      ...(alert.counterparty === null
        ? []
        : [`${alert.direction === "credit" ? "From" : "To"} · ${alert.counterparty}`]),
      ...(alert.balanceMinor === null
        ? []
        : [`Balance · ${formatMoney({ minor: alert.balanceMinor, currency: alert.currency })}`]),
      `Sent from ${input.address}. Nothing is recorded until you tap.`,
    ].join("\n"),
    plans: [{ kind: "bank_alert_record" as const, ...about, alert }, dismiss],
  };
};

export const askAboutAlert = Effect.fn("AvalonBankAlerts.askAboutAlert")(function* (
  orgId: AvalonOrgId,
  input: AlertCard,
) {
  const chat = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(chat)) return false;
  const sql = yield* SqlClient.SqlClient;
  // A handful open at once; the rest stay in the brief and get theirs as these are answered.
  const [open] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_card_plans p
    JOIN avalon_widgets w ON w.org_id = p.org_id AND w.widget_id = p.widget_id
    WHERE p.org_id = ${orgId} AND p.option_id = 'option-1' AND w.closed_at IS NULL
      AND json_extract(p.plan_json, '$.kind') IN ('bank_alert_record', 'bank_alert_dismiss')`;
  if ((open?.n ?? 0) >= OPEN_CARDS) return false;
  const lead = yield* liveLead(sql, orgId, { prefer: "finance" });
  if (lead === undefined) return false;
  const { question, detail, plans } = content(input);
  const choices = plans.map((plan) => ({ plan, ...bankAlertShown(plan) }));
  return yield* chat.value
    .openHostAsk({
      source: "host",
      orgId,
      agentId: lead.agentId,
      to: { holders: "books" },
      about: [],
      clientId: `${STORED_ID.bankAlert}${input.alertId}`,
      render: () => ({
        question,
        detail,
        options: choices.map(({ label }) => ({ label })),
        plans: choices,
        blocks: {
          v: 1,
          show: [{ type: "text", text: detail, fallback: question }],
          ask: [],
          buttons: choices.map(({ label }, i) => ({
            id: `option-${i + 1}`,
            label,
            does: "answer" as const,
          })),
        },
      }),
    })
    .pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
});

const OPEN_CARDS = 5;

/** Dismissed, or put back by an Undo of the card's own Dismiss (`cardAnswers.dismissChoice`). */
export const setAlertDismissed = Effect.fn("AvalonBankAlerts.setDismissed")(function* (
  orgId: AvalonOrgId,
  alertId: string,
  dismissed: boolean,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_bank_alerts SET reference =
    CASE WHEN ${dismissed} THEN ${DISMISSED_ALERT} WHEN outcome = 'unparsed' THEN ${SHOWN_ALERT}
      ELSE ${SENDER_CHECK_MARKER} END
    WHERE org_id = ${orgId} AND alert_id = ${alertId} AND outcome IN ('unverified', 'unparsed')`;
});

export const alertWaits = Effect.fn("AvalonBankAlerts.waits")(function* (
  orgId: AvalonOrgId,
  plan: BankAlertPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`SELECT 1 FROM avalon_bank_alerts WHERE org_id = ${orgId}
    AND alert_id = ${plan.alertId} AND (outcome = 'unverified'
      OR (outcome = 'unparsed' AND ${plan.kind} = 'bank_alert_dismiss'))
    AND COALESCE(reference, '') <> ${DISMISSED_ALERT}`;
  return row !== undefined;
});

export const runBankAlertCard = Effect.fn("AvalonBankAlerts.runCard")(function* (
  tap: ActionTap,
  plan: BankAlertPlan,
  records: AvalonRecords["Service"],
) {
  const sql = yield* SqlClient.SqlClient;
  if (!(yield* alertWaits(tap.orgId, plan)))
    return {
      title: "No longer needed",
      text: "This alert was already recorded or dismissed.",
    } satisfies AvalonChoiceOutcome;
  if (plan.kind === "bank_alert_dismiss") {
    yield* setAlertDismissed(tap.orgId, plan.alertId, true);
    return { title: "Dismissed", text: "Nothing was recorded." } satisfies AvalonChoiceOutcome;
  }
  const sender = (yield* sendersOf(tap.orgId, plan.address)).get(plan.address);
  const owner = yield* orgOwner(tap.orgId);
  if (sender === undefined || owner === null || !sender.accounts.includes(plan.alert.account))
    return {
      title: "Nothing done",
      text: `${plan.address} is no longer an approved bank address for this account, so nothing was recorded.`,
    } satisfies AvalonChoiceOutcome;
  const done = yield* recordAlert(
    tap.orgId,
    AvalonPersonId.make(owner),
    sender,
    plan.alert,
    tap.now,
  ).pipe(Effect.provideService(AvalonRecords, records));
  yield* sql`UPDATE avalon_bank_alerts SET outcome = ${done.outcome}, bank = ${sender.bankName},
      account = ${plan.alert.account}, reference = ${plan.alert.reference},
      record_id = ${done.recordId}, currency = ${plan.alert.currency},
      balance_minor = ${plan.alert.balanceMinor}, sent_at = ${plan.alert.sentAt}
    WHERE org_id = ${tap.orgId} AND alert_id = ${plan.alertId}`;
  return done.outcome === "recorded"
    ? ({
        title: "Recorded",
        text: `${amountOf(plan.alert)} is in Bank transactions.`,
      } satisfies AvalonChoiceOutcome)
    : ({
        title: "Already recorded",
        text: "Bank transactions already had this entry, so nothing was added.",
      } satisfies AvalonChoiceOutcome);
});
