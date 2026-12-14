import { isKinCurrency, parseKinMoney } from "@t3tools/contracts";

import { oneLine as tidy } from "../../text.ts";
import { DAY_MS } from "../../durations.ts";
import type { AlertProposal } from "./BankAlertReader.ts";
import type { BankAlert } from "./bankAlerts.ts";
import { parseDay } from "./statementTable.ts";

const DEBIT =
  /\b(?:debit(?:ed)?|spent|spend|paid out|paid to|sent to|used (?:for|at)|purchased?|withdraw(?:al|n)?|money (?:out|left))\b/i;
const CREDIT =
  /\b(?:credit(?:ed)?|received(?!\s+(?:this|the)\s+(?:e?mail|message|alert|by\s+mistake)\b)|deposit(?:ed)?|paid in|money (?:in|arrived))\b/i;
// Short markers alone are ambiguous (including inside references). Require the amount
// followed by a direction and explicit account, or a transfer out of that account.
const DEBIT_FROM =
  /(?:\d\s+dr|\bwe\s+transferred\s+(?:(?:[A-Z]{3}|rs\.?|\p{Sc})\s*)?\d[\d,.]*)\s+from\s+(?:your\s+)?(?:account|a\/c)\b/iu;
const CREDIT_TO = /\d\s+cr\s+to\s+(?:your\s+)?(?:account|a\/c)\b/i;
const CARD_NAME = /\b(?:debit|credit)[\s-]*cards?\b/gi;
const CREDIT_CARD = /\bcredit[\s-]*cards?\b(?! offers?\b)/i;
const CARD_BILL = /\bcredit[\s-]*card\s+(?:bill|payment)\b/i;
const BALANCE = /\b(?:balance|bal)\b/i;
const NON_AMOUNT_LABEL =
  /\b(?:account|a\/c|card)(?:\s+(?:no\.?|number|ending(?:\s+(?:in|with))?))?\s*:?\s*$|\b(?:ref(?:erence)?|utr)(?:\s+(?:no\.?|number))?\s*:?\s*$/i;
const NOT_MOVED =
  /\b(?:not|never|failed|declined|rejected|reversed|scheduled|pending|will|ignore|reply|due|upcoming|hold|blocked|requested|to be)\b/i;
const CURRENCY_LABEL = /\bcurrency(?: code)?\s*:\s*(\S+)/gi;
const CURRENCY_TOKEN = String.raw`(?:[A-Z]{3}|[A-Za-z]{0,3}\p{Sc}|[Rr][Ss]\.?)`;
const currencyBefore = new RegExp(
  String.raw`(?<![\p{L}\p{Sc}])(${CURRENCY_TOKEN})[ \t\u00a0]*$`,
  "u",
);
const currencyAfter = new RegExp(
  String.raw`^[ \t\u00a0]*(${CURRENCY_TOKEN})(?![\p{L}\p{Sc}])`,
  "u",
);
const ENDING =
  /(?:\b(account|acct|a\/c|card)(?:\s+(?:no\.?|number|ending(?:\s+(?:in|with))?))?\s*:?\s*[*x•]*|[*x•]{2,})(\d{4,})(?!\d)/gi;

const currencyCode = (token: string) => {
  if (!/^(?:[A-Za-z]{3}|[A-Za-z]{0,3}\p{Sc}|rs\.?)$/iu.test(token)) return undefined;
  const result = parseKinMoney(`${token} 0`, "");
  return "money" in result ? result.money.currency : undefined;
};

const minorOf = (printed: string, currency: string) => {
  if (printed.length > 40 || !/^[-−]?\d+(?:[,.]\d+)*$/.test(printed)) return undefined;
  const result = parseKinMoney(printed, currency);
  return "money" in result ? result.money.minor : undefined;
};

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const wayOf = (block: string) => {
  // For a card bill, "received from A/c" names the source, not a credit to it.
  const words = (
    CARD_BILL.test(block)
      ? block.replace(/\breceived from (?=[^,;]*\b(?:account|a\/c)\b)/i, "debited from ")
      : block
  ).replace(CARD_NAME, " ");
  const debit = DEBIT.test(words) || DEBIT_FROM.test(words);
  return debit === (CREDIT.test(words) || CREDIT_TO.test(words))
    ? debit
      ? ("both" as const)
      : null
    : debit
      ? "debit"
      : "credit";
};
/** A block that says, plainly and once, that money moved one way. */
const movedWay = (block: string) => {
  const way = wayOf(block);
  return way === "debit" || way === "credit"
    ? BALANCE.test(block) ||
      NOT_MOVED.test(block) ||
      UNSETTLED.test(block) ||
      UNCERTAIN.test(block) ||
      PROCESSING.test(block) ||
      /\bsubject to\b/i.test(block) ||
      /\b(?:if|unless|no (?:money|funds|amount)|\w+n['’]t)\b/i.test(block) ||
      (way === "debit" && /\breversal\b/i.test(block))
      ? null
      : way
    : null;
};

const BLOCK = /[\r\n;!]|(?<=\?)|\.(?=\s|$)(?<!\b(?:rs|no|ref|avl|bal)\.)/i;

function* figuresIn(text: string) {
  for (const block of text.split(BLOCK)) {
    for (const match of block.matchAll(/[-−]?\d+(?:[,.]\d+)*/g)) {
      const before = block.slice(0, match.index);
      const after = block.slice(match.index + match[0].length);
      if (NON_AMOUNT_LABEL.test(before)) continue;
      const prefix = currencyBefore.exec(before)?.[1];
      const negative = prefix !== undefined && /[-−]\s*$/.test(before.replace(currencyBefore, ""));
      const suffix = currencyAfter.exec(after)?.[1];
      if (
        (prefix === undefined && /[\p{L}\d*/#-]$/u.test(before)) ||
        (suffix === undefined && /^[\p{L}\d/]|^[-−]\d/u.test(after))
      )
        continue;
      const currencies = [prefix, suffix].filter((v) => v !== undefined);
      yield {
        printed: match[0],
        negative,
        currencies,
        // A bare figure without a separator is as likely a phone number, a code or a count.
        moneyLike: currencies.length > 0 || /[,.]\d/.test(match[0]),
        before,
        block,
      };
    }
  }
}

const hasReference = (text: string, reference: string) =>
  reference.length >= 6 &&
  reference.length <= 40 &&
  /^[a-z0-9](?:[a-z0-9/_.-]*[a-z0-9])?$/i.test(reference) &&
  /\d/.test(reference) &&
  parseDay(reference, "dmy") === undefined &&
  parseDay(reference, "mdy") === undefined &&
  new RegExp(String.raw`(?<![a-z0-9/_])${escaped(reference)}(?![a-z0-9/_]|[.-][a-z0-9])`, "i").test(
    text,
  );

const endingsIn = (text: string) => [...text.matchAll(ENDING)].map((m) => m[2]!.slice(-4));

export const printedAccountEndings = (text: string) => new Set(endingsIn(text));

const STATUS = /\bstatus\s*[:=：-]/i;
const UNSETTLED =
  /\b(?:pending|unsettled|unconfirmed|scheduled|upcoming|on hold|held|blocked|requested|bounced|revers(?:ed|ing)|rolled back|suspended|void(?:ed)?|initiated|cancel(?:led|ed|lation| request)|in progress|awaiting|waiting for|under review|pre[- ]?auth(?:ori[sz](?:ed|ation))?|authori[sz]ation only|authori[sz]e (?:a )?(?:payment|purchase|transfer)|provisional(?:ly)?|temporar(?:y|ily)|tentative(?:ly)?|conditional(?:ly)?|to be (?:debited|credited)|will (?:be|debit|credit)|due)\b/i;
const DENIED =
  /\b(?:not (?:yet |been )?(?:debited|credited|settled|successful|approved|confirmed|processed|completed?|go through)|never (?:debited|credited)|didn['’]t go through|no (?:money|funds|amount) (?:was |were )?(?:debited|credited))\b/i;
const FAILED = /\b(?:failed|declined|rejected|unsuccessful|could not be processed)\b/i;
const NO_POSTING =
  /\b(?:no (?:money|funds|amount) (?:(?:was|were|has been|have been|is) )?|(?:has not been|was not|could not be) )(?:debited|credited|withdrawn|transferred)\b/gi;
const POSTED =
  /\b(?:debited|credited|deposited|received|withdrawn|spent|transferred|paid out|paid in|paid to|sent to|direct debit|(?:debit|credit|withdrawal|purchase) of)\b|\b(?:debit|credit)(?: amount)?\s*:/i;
const CORRECTION =
  /^(?:(?:this|your|the) )?(?:transaction|payment|transfer|amount|debit|credit)\b/i;
const TRANSLATED_CORRECTION =
  /交易已撤销|(?:paiement|transaction)\s+annulée?|transaction:\s*rückgängig gemacht|estado:\s*pendiente|स्थिति:\s*लंबित|status[:：]\s*处理中/iu;
const UNCERTAIN = /\b(?:may|might|would|could|should|can)\s+(?:be|have|still|debit|credit)\b/i;
const PROCESSING = /(?:^|\(|\b(?:status:|is|transaction|payment)\s+)processing\b(?! fees?)/i;
const ATTEMPT =
  /^(?:(?:your|the|this) )?(?:\w+ )?(?:payment|transaction|transfer|purchase|withdrawal|debit|credit)\b|^the bank rejected (?:your |the )?(?:payment|transaction|transfer)\b/i;

// Failure is permanent; an optimistic reader must not turn it into money,
// nor may a support link or a contradictory posting hide a real debit.
export const alertStatus = (subject: string, text: string) => {
  let failed = false;
  let posted = false;
  const body = text.replace(/(\bstatus\s*[:=：-])\s+/gi, "$1 ");
  for (const [index, part] of [subject, ...body.split(/\r?\n/)].entries()) {
    if (TRANSLATED_CORRECTION.test(part)) return "unparsed";
    let inStatus = false;
    for (const block of part.split(BLOCK)) {
      const line = block.trim().replace(/\s+/g, " ");
      if (!line) continue;
      const claim = line.replace(NO_POSTING, "");
      if (POSTED.test(claim) || DEBIT_FROM.test(claim) || CREDIT_TO.test(claim)) posted = true;

      const field = STATUS.test(line);
      // A status can continue after a full stop or semicolon. A conditional
      // help sentence on the same line isn't part of that status.
      if (
        !field &&
        /^(?:if |in case |for (?!review\b)|help|please |call |contact )|https?:\/\/|\?$/i.test(line)
      )
        continue;
      inStatus ||= field;
      if (inStatus && /\b(?:checking|for review|reversal|processing(?! fee))\b/i.test(line))
        return "unparsed";
      const heading = index === 0;
      if (
        (heading || inStatus || CORRECTION.test(line.replace(CARD_NAME, ""))) &&
        (UNSETTLED.test(line) ||
          PROCESSING.test(line) ||
          (claim === line && DENIED.test(line)) ||
          /\btransaction reversal\b/i.test(line))
      )
        return "unparsed";
      if (claim === line && !FAILED.test(line)) continue;
      if (
        /\b(?:if|unless|in case|help|visit|call|contact|not (?:been )?(?:failed|declined|unsuccessful|rejected))\b/i.test(
          line,
        ) ||
        UNCERTAIN.test(line)
      )
        continue;
      if (claim !== line || field || ATTEMPT.test(line)) failed = true;
      else if (heading || inStatus) return "unparsed";
    }
  }
  if (failed) return posted ? "unparsed" : "no_movement";
};

// A provider may deliver two copies of the whole message. Two identical
// amounts within one message, however, need not be the same transaction.
const once = (body: string) => {
  const mid = Math.floor(body.length / 2);
  const first = body.slice(0, mid).trimEnd();
  return first === body.slice(mid).trimStart() ? first : body;
};

const accountMatches = (
  text: string,
  subject: string,
  block: string,
  account: string,
  direction: BankAlert["direction"],
) => {
  const [first, second, extra] = block.matchAll(ENDING);
  // A debit card may come first, but only "from" proves the bank source;
  // an account it is merely linked to need not have funded the purchase.
  const cardFirst =
    first?.[1]?.toLowerCase() === "card" &&
    second?.[1] !== undefined &&
    direction === "debit" &&
    /\bdebit card\b/i.test(block) &&
    /\bfrom\b/i.test(block.slice(first.index, second.index));
  const primary = cardFirst ? second : first;
  const endings = printedAccountEndings(text);
  if (!endings.has(account) || (endings.size > 1 && !primary) || extra) return false;
  if (primary) {
    if (!primary[2]!.endsWith(account) || primary[1]?.toLowerCase() === "card") return false;
    const before = block.slice(0, primary.index).trimEnd();
    if (
      /\b(?:visa|mastercard|card)$/i.test(before) ||
      (!primary[1] && /\b(?:spent|used|purchase|card)\b/i.test(before))
    )
      return false;
    // Reject an explicit destination on a debit or source on a credit,
    // without needing to know the bank name or the type of account.
    if (
      direction === "credit"
        ? /\b(?:credited|deposited) from\b/i.test(before)
        : /\b(?:debited|withdrawn) (?:to|towards)\b/i.test(before)
    )
      return false;
    if (!cardFirst && second && second[1]?.toLowerCase() !== "card") {
      const between = block.slice(primary.index + primary[0].length, second.index);
      if (!(direction === "debit" ? /\b(?:to|towards)\b/i : /\bfrom\b/i).test(between))
        return false;
    }
  } else if (![...text.matchAll(ENDING)].some((m) => m[1] && m[1].toLowerCase() !== "card"))
    return false;

  // A generic Account field on a card statement can have the very same
  // ending. A bill needs evidence of the bank endpoint in the posting.
  const context = subject + "\n" + text.slice(0, text.indexOf(block) + block.length);
  if (CREDIT_CARD.test(context)) {
    return (
      CARD_BILL.test(context) &&
      !!primary?.[1] &&
      /\b(?:debited|withdrawn|received (?:in|into|from)|credited to)\b/i.test(block)
    );
  }
  if (/\bcard\b[^\n.]*\bused (?:at|for)\b/i.test(context))
    return !!primary?.[1] && /\bdebit card\b.*\bfrom\b/i.test(block);
  return !/\bcard\b/i.test(block) || !!primary?.[1];
};

export const verifyBankAlert = (
  body: string,
  subject: string,
  read: AlertProposal,
  fallbackCurrency: string,
  sentAt: number,
): BankAlert | null => {
  const text = once(body.trim());
  const { direction, date, date_printed: printedDay, reference } = read;
  const day = Date.parse(`${date}T00:00:00Z`);
  if (
    printedDay === "" ||
    !text.includes(printedDay) ||
    (parseDay(printedDay, "dmy") !== date && parseDay(printedDay, "mdy") !== date) ||
    day < sentAt - 8 * DAY_MS ||
    day > sentAt + DAY_MS ||
    reference === null ||
    !hasReference(text, reference) ||
    !/^\d{4,34}$/.test(read.account)
  )
    return null;

  const figures = [...figuresIn(text)];
  const currencyLabels = [...text.matchAll(CURRENCY_LABEL)].map((m) => m[1]!);
  const currency = read.currency === null ? fallbackCurrency : currencyCode(read.currency);
  if (currency === undefined || !isKinCurrency(currency)) return null;
  if (
    read.currency === null &&
    (currencyLabels.length > 0 ||
      figures.some((figure) =>
        figure.currencies.some(
          (token) => currencyCode(token) !== undefined || /\p{Sc}/u.test(token),
        ),
      ))
  )
    return null;

  const amountMinor = minorOf(read.amount, currency);
  if (amountMinor === undefined || amountMinor <= 0) return null;
  const moneyOf = (figure: (typeof figures)[number]) => {
    const named = figure.currencies.map(currencyCode).filter((code) => code !== undefined);
    return (named.length === 0 ? [currency] : named).flatMap((code) => {
      const minor = minorOf(figure.printed, code);
      return minor === undefined || minor <= 0 ? [] : [{ code, minor }];
    });
  };
  const isAmount = (figure: (typeof figures)[number]) =>
    moneyOf(figure).every(({ code, minor }) => code === currency && minor === amountMinor);
  // A labelled layout's amount line may name no way: then the mail as a whole must, one way
  // only, with nothing in it negated or not yet done, and no other money in it.
  const mailWay = () => {
    if (NOT_MOVED.test(text) || UNSETTLED.test(text)) return null;
    if (figures.some((f) => f.moneyLike && !BALANCE.test(f.block) && !isAmount(f))) return null;
    return wayOf(
      text
        .split(BLOCK)
        .filter((block) => !BALANCE.test(block))
        .join("\n"),
    );
  };
  const at = figures.find(({ printed, block, currencies, moneyLike, negative }) => {
    const named = [...currencies, ...currencyLabels];
    return (
      printed === read.amount &&
      !negative &&
      moneyLike &&
      (movedWay(block) === direction ||
        (wayOf(block) === null && !BALANCE.test(block) && mailWay() === direction)) &&
      (read.currency === null ||
        (named.some((token) => currencyCode(token) === currency) &&
          named.every(
            (token) =>
              currencyCode(token) === currency ||
              (currencyCode(token) === undefined && !/\p{Sc}/u.test(token)),
          )))
    );
  });
  if (at === undefined) return null;

  const subjectWay = wayOf(subject);
  if (
    (subjectWay !== null && subjectWay !== "both" && subjectWay !== direction) ||
    (direction === "debit" && /\breversal\b/i.test(subject)) ||
    text
      .split(BLOCK)
      .some((part) => /^\s*direction\s*[:=：]/i.test(part) && wayOf(part) !== direction)
  )
    return null;

  // Only another movement competes with this one. Limits, charges, dates
  // and balances are not payments, and summaries often repeat the amount.
  for (const figure of figures) {
    if (figure === at || (figure.printed === printedDay && !figure.currencies.length)) continue;
    if (BALANCE.test(figure.before) || /\blimit\b/i.test(figure.before)) continue;
    if (/\banother (?:debit of |credit of )?$/i.test(figure.before)) return null;
    if (!figure.moneyLike) continue;
    if (wayOf(figure.block) === null) {
      if (/^\s*(?:transaction )?amount\s*:/i.test(figure.before) && !isAmount(figure)) return null;
      continue;
    }
    if (
      !isAmount(figure) ||
      movedWay(figure.block) !== direction ||
      !/^\s*(?:amount (?:debited|credited|received)|(?:debit|credit) amount)\s*:/i.test(
        figure.before,
      )
    )
      return null;
  }
  const lastFour = read.account.slice(-4);
  if (!accountMatches(text, subject, at.block, lastFour, direction)) return null;

  const balance = figures.find(
    ({ printed, negative, before, currencies }) =>
      (printed === read.balance || (negative && "-" + printed === read.balance)) &&
      BALANCE.test(before) &&
      currencies.every((token) => currencyCode(token) === currency),
  );
  const balanceMinor = balance
    ? (minorOf((balance.negative ? "-" : "") + balance.printed, currency) ?? null)
    : null;
  const counterparty =
    read.counterparty === null || read.counterparty.length > 120 ? "" : tidy(read.counterparty);
  return {
    direction,
    amountMinor,
    currency,
    account: lastFour,
    date,
    reference,
    counterparty:
      counterparty !== "" && tidy(text).toLowerCase().includes(counterparty.toLowerCase())
        ? counterparty
        : null,
    balanceMinor,
    sentAt,
  };
};
