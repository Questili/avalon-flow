import { type KinChoiceOutcome, type KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { askKinCard } from "../../arrivals/ruleHeldCard.ts";
import { liveLead } from "../../lead/orgLeads.ts";
import type { ActionTap } from "../../widgets/cardActions.ts";
import type { BankAlertPlan } from "../../widgets/cardPlans.ts";
import { KinRecords } from "../KinRecords.ts";
import { formatMoney } from "../money.ts";
import { orgOwner } from "../toolNames.ts";
import { type BankAlert, recordAlert } from "./bankAlerts.ts";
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
  },
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const lead = yield* liveLead(sql, orgId, { prefer: "finance" });
  if (lead === undefined) return;
  const { alert } = input;
  const detail = [
    `Date · ${alert.date}`,
    `Reference · ${alert.reference}`,
    ...(alert.counterparty === null
      ? []
      : [`${alert.direction === "credit" ? "From" : "To"} · ${alert.counterparty}`]),
    ...(alert.balanceMinor === null
      ? []
      : [`Balance · ${formatMoney({ minor: alert.balanceMinor, currency: alert.currency })}`]),
    `The mail server couldn't confirm this came from ${input.address}. Nothing is recorded until you tap.`,
  ].join("\n");
  yield* askKinCard({
    orgId,
    agentId: lead.agentId,
    chatId: lead.ownerChatId,
    clientMessageId: `kin-bank-alert:${input.alertId}`,
    question: `A ${input.bankName} alert says ${amountOf(alert)} ${alert.direction === "credit" ? "came in to" : "went out of"} the account ending ${alert.account}. Record it?`,
    detail,
    choices: (["bank_alert_record", "bank_alert_dismiss"] as const).map((kind) => {
      const plan: BankAlertPlan = { kind, ...input, alert: { ...alert } };
      return { plan, ...bankAlertShown(plan) };
    }),
    at,
  });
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
    yield* sql`UPDATE kin_bank_alerts SET reference = ${DISMISSED_ALERT}
      WHERE org_id = ${tap.orgId} AND alert_id = ${plan.alertId}`;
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
