import {
  KinChatError,
  type KinChoiceOutcome,
  type KinOrgId,
  KinPersonId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { askKinCard } from "../../arrivals/ruleHeldCard.ts";
import { liveLead } from "../../lead/orgLeads.ts";
import type { ActionTap } from "../../widgets/cardActions.ts";
import type { BankAlertPlan } from "../../widgets/cardPlans.ts";
import { KinRecords } from "../KinRecords.ts";
import { formatMoney } from "../money.ts";
import { orgOwner } from "../toolNames.ts";
import { type BankAlert, recordAlert, SENDER_CHECK_MARKER } from "./bankAlerts.ts";
import { holds } from "../../people/handoverRows.ts";
import { sendersOf } from "./bankSenderRows.ts";

/** A dismissed unverified alert: not read again, and no longer told as unreadable. */
export const DISMISSED_ALERT = "dismissed";

const amountOf = (alert: BankAlert) =>
  formatMoney({ minor: alert.amountMinor, currency: alert.currency });

export const bankAlertShown = (plan: BankAlertPlan) =>
  plan.kind === "bank_alert_record"
    ? {
        label: "Record it",
        line: `${amountOf(plan.alert)} goes into Bank transactions for the account ending ${plan.alert.account}`,
      }
    : { label: "Dismiss", line: "Nothing is recorded" };

/** An alert whose sender the mail server couldn't confirm: its figures, asked of an owner. */
export const askAboutAlert = Effect.fn("KinBankAlerts.askAboutAlert")(function* (
  orgId: KinOrgId,
  input: {
    readonly alertId: string;
    readonly address: string;
    readonly bankName: string;
    readonly alert: BankAlert;
    readonly checkFailed: boolean;
  },
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  // A handful open at once; the rest stay in the brief and get theirs as these are answered.
  const [open] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_card_plans p
    JOIN kin_widgets w ON w.org_id = p.org_id AND w.widget_id = p.widget_id
    WHERE p.org_id = ${orgId} AND p.option_id = 'option-1' AND w.closed_at IS NULL
      AND json_extract(p.plan_json, '$.kind') = 'bank_alert_record'`;
  if ((open?.n ?? 0) >= OPEN_CARDS) return false;
  const lead = yield* liveLead(sql, orgId, { prefer: "finance" });
  if (lead === undefined) return false;
  const { alert, checkFailed, ...about } = input;
  const detail = [
    `Date · ${alert.date}`,
    `Reference · ${alert.reference}`,
    ...(alert.counterparty === null
      ? []
      : [`${alert.direction === "credit" ? "From" : "To"} · ${alert.counterparty}`]),
    ...(alert.balanceMinor === null
      ? []
      : [`Balance · ${formatMoney({ minor: alert.balanceMinor, currency: alert.currency })}`]),
    `Sent from ${input.address}. Nothing is recorded until you tap.`,
  ].join("\n");
  return yield* askKinCard({
    orgId,
    agentId: lead.agentId,
    chatId: lead.ownerChatId,
    clientMessageId: `kin-bank-alert:${input.alertId}`,
    question: `${checkFailed ? "Sender check failed." : "Sender couldn't be checked."} An alert that says it is from ${input.bankName}: ${amountOf(alert)} ${alert.direction === "credit" ? "in to" : "out of"} the account ending ${alert.account} on ${alert.date}. Record it?`,
    detail,
    choices: (["bank_alert_record", "bank_alert_dismiss"] as const).map((kind) => {
      const plan: BankAlertPlan = { kind, ...about, alert: { ...alert } };
      return { plan, ...bankAlertShown(plan) };
    }),
    at,
  });
});

const OPEN_CARDS = 5;

/** Dismissed, or put back by an Undo of the card's own Dismiss (`cardAnswers.dismissChoice`). */
export const setAlertDismissed = Effect.fn("KinBankAlerts.setDismissed")(function* (
  orgId: KinOrgId,
  alertId: string,
  dismissed: boolean,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE kin_bank_alerts SET reference = ${dismissed ? DISMISSED_ALERT : SENDER_CHECK_MARKER}
    WHERE org_id = ${orgId} AND alert_id = ${alertId} AND outcome = 'unverified'`;
});

export const runBankAlertCard = Effect.fn("KinBankAlerts.runCard")(function* (
  tap: ActionTap,
  plan: BankAlertPlan,
  records: KinRecords["Service"],
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`SELECT 1 FROM kin_bank_alerts WHERE org_id = ${tap.orgId}
    AND alert_id = ${plan.alertId} AND outcome = 'unverified'
    AND COALESCE(reference, '') <> ${DISMISSED_ALERT}`;
  if (row === undefined)
    return {
      title: "No longer needed",
      text: "This alert was already recorded or dismissed.",
    } satisfies KinChoiceOutcome;
  if (plan.kind === "bank_alert_dismiss") {
    if (!(yield* holds(tap.orgId, KinPersonId.make(tap.personId), "books")))
      return yield* new KinChatError({
        reason: "not_allowed",
        message: "Only an owner or whoever keeps the books can answer this.",
      });
    yield* setAlertDismissed(tap.orgId, plan.alertId, true);
    return { title: "Dismissed", text: "Nothing was recorded." } satisfies KinChoiceOutcome;
  }
  const sender = (yield* sendersOf(tap.orgId, plan.address)).get(plan.address);
  const owner = yield* orgOwner(tap.orgId);
  if (sender === undefined || owner === null || !sender.accounts.includes(plan.alert.account))
    return {
      title: "Nothing done",
      text: `${plan.address} is no longer an approved bank address for this account, so nothing was recorded.`,
    } satisfies KinChoiceOutcome;
  const done = yield* recordAlert(
    tap.orgId,
    KinPersonId.make(owner),
    sender,
    plan.alert,
    tap.now,
  ).pipe(Effect.provideService(KinRecords, records));
  yield* sql`UPDATE kin_bank_alerts SET outcome = ${done.outcome}, bank = ${sender.bankName},
      account = ${plan.alert.account}, reference = ${plan.alert.reference},
      record_id = ${done.recordId}, currency = ${plan.alert.currency},
      balance_minor = ${plan.alert.balanceMinor}, sent_at = ${plan.alert.sentAt}
    WHERE org_id = ${tap.orgId} AND alert_id = ${plan.alertId}`;
  return done.outcome === "recorded"
    ? ({
        title: "Recorded",
        text: `${amountOf(plan.alert)} is in Bank transactions.`,
      } satisfies KinChoiceOutcome)
    : ({
        title: "Already recorded",
        text: "Bank transactions already had this entry, so nothing was added.",
      } satisfies KinChoiceOutcome);
});
