import * as Effect from "effect/Effect";

import { isReplyOrForward } from "../../connections/MailSignals.ts";
import type { MailAuthResults } from "../../connections/MailProvider.ts";
import { dmarcPassedFor, senderCheck } from "../../connections/MailText.ts";
import type { AlertMail, AlertReading, AlertRejection } from "./bankAlerts.ts";
import type * as BankAlertReader from "./BankAlertReader.ts";
import { printedAccountEndings, verifyBankAlert } from "./bankAlertGuard.ts";

const rejected = (reason: AlertRejection): AlertReading => ({ _tag: "rejected", reason });

/** The receiving server's DMARC pass for the sender's own domain, read by the one shared parser. */
export const senderDmarcPassed = (results: MailAuthResults, address: string) =>
  dmarcPassedFor(results, address.slice(address.lastIndexOf("@") + 1));

export const authenticationRejection = (
  mail: AlertMail,
  address: string,
): "sender" | "unverified" | undefined =>
  isReplyOrForward(mail.subject)
    ? "sender"
    : senderDmarcPassed(mail.authResults, address)
      ? undefined
      : "unverified";

const MAX_TEXT = 20_000;
const unsure = { _tag: "rejected", reason: "unparsed", unsure: true } as const;

export const readApprovedAlert = Effect.fn("AvalonBankAlerts.readApproved")(function* (
  mail: AlertMail,
  address: string,
  accounts: ReadonlyArray<string>,
  fallbackCurrency: string,
  reader: BankAlertReader.BankAlertReader["Service"] | "unsure",
) {
  const notVouched = authenticationRejection(mail, address);
  if (notVouched === "sender") return rejected(notVouched);
  const reading =
    reader === "unsure" ? unsure : yield* readAlert(mail, accounts, fallbackCurrency, reader);
  if (notVouched === undefined) return reading;
  // Never recorded by itself: what it reads goes on a card for a person to record (`bankAlertCard.ts`).
  if (reading._tag !== "alert" && !reading.unsure) return rejected("unverified");
  const domain = address.slice(address.lastIndexOf("@") + 1);
  return {
    _tag: "rejected",
    reason: "unverified",
    ...(reading._tag === "alert" ? { alert: reading.alert } : { unsure: true as const }),
    checkFailed: senderCheck(mail.authResults, domain).verdict === "failed",
  } as const;
});

const readAlert = Effect.fn("AvalonBankAlerts.readAlert")(function* (
  mail: AlertMail,
  accounts: ReadonlyArray<string>,
  fallbackCurrency: string,
  reader: BankAlertReader.BankAlertReader["Service"],
) {
  const sentAt = mail.date === null ? Number.NaN : Date.parse(mail.date);
  if (!Number.isFinite(sentAt) || mail.text.length + mail.subject.length > MAX_TEXT)
    return rejected("unparsed");

  const printed = printedAccountEndings(mail.text);
  if (!accounts.some((account) => printed.has(account)))
    return rejected(printed.size === 0 ? "unparsed" : "other_account");

  const proposal = yield* reader.read({ subject: mail.subject, text: mail.text });
  if (proposal === "unsure") return unsure;
  if (proposal === "not_one_transaction") return rejected("unparsed");
  const alert = verifyBankAlert(mail.text, proposal, fallbackCurrency, sentAt);
  if (alert === null) return rejected("unparsed");
  if (!accounts.includes(alert.account)) return rejected("other_account");
  return { _tag: "alert", alert, unlabelled: proposal.currency === null } as const;
});
