import type { MailArrival, MailAutomation } from "./MailProvider.ts";
import { looksLikeSignInMail } from "./mailSecretGuard.ts";
import { senderVerdictForAddress } from "./MailText.ts";

const AUTOMATED_SENDER =
  /^(?:no-?reply|do-?not-?reply|donotreply|notifications?|notify|mailer-daemon|postmaster|bounces?|news(?:letter)?|marketing|digest|alerts?|updates?|receipts|billing|bills|invoices?|payments|orders|statements)(?:[+._-]|@)/i;
const NO_REPLY_SENDER = /^(?:no-?reply|do-?not-?reply|donotreply)(?:[+._-]|@)/i;
const BULK_DOMAIN = /@(?:em|email|mail|mailer|bounce|news|newsletter|marketing|send|e)\d*\./i;

export const automationOf = (mail: MailAutomation, from: string) => {
  const autoSubmitted = mail.autoSubmitted?.split(";", 1)[0]?.trim().toLowerCase();
  if (autoSubmitted === "no") return undefined;
  if (
    autoSubmitted ||
    /^\s*(?:bulk|junk)\s*$/i.test(mail.precedence ?? "") ||
    (mail.listUnsubscribe && NO_REPLY_SENDER.test(from))
  )
    return "notice";
  if (mail.bulk || AUTOMATED_SENDER.test(from) || BULK_DOMAIN.test(from)) return "automated";
  return undefined;
};

const ADDRESS = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
export const normalizeAddress = (value: string | null | undefined) => {
  const address = value?.trim().toLowerCase();
  return address !== undefined && address.length <= 254 && address.match(ADDRESS)?.[0] === address
    ? address
    : undefined;
};

/** A reply or forward cannot be authorized as a fresh message from a sender. */
const isReplyOrForward = (subject: string) =>
  /^\s*(?:re|fwd?|aw|wg|tr|rv|antw|doorst|res|enc|sv|vb|vs|vl|odp|pd|回复|转发|回覆|轉寄|返信|転送|회신|전달)\s*[:：]/iu.test(
    subject,
  );

export type BillingSenderCheck = "passed" | "not_checked" | "failed";

export const billingSenderOf = (
  mail: Pick<MailArrival, "from" | "fromAddress" | "subject" | "authResults">,
): { readonly address: string; readonly check: BillingSenderCheck } | undefined => {
  const address = normalizeAddress(mail.fromAddress);
  if (
    address === undefined ||
    isReplyOrForward(mail.subject) ||
    (mail.from?.match(ADDRESS) ?? []).some((written) => written.toLowerCase() !== address)
  )
    return undefined;
  const verdict = senderVerdictForAddress(mail.authResults, address);
  return {
    address,
    check: verdict === "passed" ? "passed" : verdict === "failed" ? "failed" : "not_checked",
  };
};

const BILL_WORD =
  /(?<![\p{L}\p{M}\p{N}_])(?:invoice|receipt|bill|statement|payment|order|renewal)(?![\p{L}\p{M}\p{N}_])/iu;

/** The address and subject hint after checking only what arrived in the message headers. */
export const billingHint = (mail: MailAutomation & Parameters<typeof billingSenderOf>[0]) => {
  const sender = billingSenderOf(mail);
  if (sender === undefined || sender.check === "failed" || looksLikeSignInMail(mail.subject, ""))
    return undefined;
  const automated = automationOf(mail, sender.address) !== undefined;
  return {
    address: sender.address,
    check: sender.check,
    automated,
    billSubject: automated && BILL_WORD.test(mail.subject),
  };
};

const isBillFile = (name: string | undefined, mimeType: string | undefined) => {
  if (!name?.trim() || mimeType === undefined) return false;
  const mime = mimeType.split(";", 1)[0]?.trim().toLowerCase();
  return mime === "application/pdf" || mime?.startsWith("image/") === true;
};

/**
 * For automated senders, any non-inline PDF or image counts. For people, require a PDF or a bill
 * word in the subject or file name so signature logos or ordinary photos do not propose a card.
 */
export const isCandidateBillFile = (
  name: string | undefined,
  mimeType: string | undefined,
  options: { readonly automated: boolean; readonly subject: string },
) => {
  if (!isBillFile(name, mimeType)) return false;
  const mime = mimeType!.split(";", 1)[0]?.trim().toLowerCase();
  if (options.automated || mime === "application/pdf") return true;
  return BILL_WORD.test(options.subject) || BILL_WORD.test(name ?? "");
};
