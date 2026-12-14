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
const CARD = /\b(?:(?:debit|credit)[\s-]*)?cards?\b/i;
const CREDIT_CARD = /\bcredit[\s-]*cards?\b/i;
const CARD_BILL = /\bcredit[\s-]*card\s+(?:bill|payment)\b/i;
const CARD_SPEND = /\b(?:used|purchased?|spent|spend)\b/i;
const BALANCE = /\b(?:balance|bal)\b/i;
const NON_AMOUNT_LABEL =
  /\b(?:account|a\/c|card)(?:\s+(?:no\.?|number|ending(?:\s+(?:in|with))?))?\s*:?\s*$|\b(?:ref(?:erence)?|utr)(?:\s+(?:no\.?|number))?\s*:?\s*$/i;
const NOT_MOVED = /\b(?:not|never|will|ignore|reply|due|to be)\b/i;
// A fraud footer ("if you did not authorize...") is not a transaction status.
const UNSETTLED =
  /\b(?:reversed|reversing|reversal|suspended|rolled\s+back|scheduled|pending|upcoming|hold|blocked|requested|void(?:ed)?|unsettled|initiated|processing(?!\s+fees?\b)|in\s+progress|cancel\s+request|awaiting\s+confirmation|pre[- ]?authori[sz](?:ed|ation)|authori[sz]ation\s+only|authori[sz]e\s+(?:a\s+)?(?:payment|purchase|transfer))\b/i;
const UNCERTAIN =
  /\b(?:provisional(?:ly)?|temporary|temporarily|tentative(?:ly)?|conditional(?:ly)?|(?:may|might|would|could|should|can)\s+(?:be|have|still|appear|take|debit|credit))\b/i;
const CONDITIONAL = /\b(?:if|unless|subject\s+to)\b/i;
const NEGATED =
  /\b(?:not|never|\w+n['’]t|will\s+be|no\s+(?:money|funds|amount|debit|credit|payment|transaction))\b/i;
const FAILED =
  /\b(?:failed|declined|rejected|cancelled|canceled|unsuccessful|could not be processed)\b/i;
const FINAL_STATUS = /^(?:successful|success|completed?|posted|settled|processed|confirmed|done)$/i;
const CURRENCY_LABEL = /\bcurrency(?: code)?\s*:\s*(\S+)/gi;
const CURRENCY_TOKEN = String.raw`(?:[A-Z]{3}|[A-Za-z]{0,3}\p{Sc}|[Rr][Ss]\.?)`;
const currencyBefore = new RegExp(String.raw`(?<![\p{L}\p{Sc}])(${CURRENCY_TOKEN})[ \t]*$`, "u");
const currencyAfter = new RegExp(String.raw`^[ \t]*(${CURRENCY_TOKEN})(?![\p{L}\p{Sc}])`, "u");
const ENDING =
  /(?:\b(account|a\/c|card)(?:\s+(?:no\.?|number|ending(?:\s+(?:in|with))?))?\s*:?\s*[*x•]*|[*x•]{2,})(\d{4,})(?!\d)/gi;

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
      ? block.replace(/\breceived from (?=(?:your )?(?:account|a\/c)\b)/i, "debited from ")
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
    ? BALANCE.test(block) || NOT_MOVED.test(block)
      ? null
      : way
    : null;
};

const BLOCK = /[\r\n;!?]|\.(?=\s|$)(?<!\b(?:rs|no|ref|avl|bal)\.)/i;

function* figuresIn(text: string) {
  for (const block of text.split(BLOCK)) {
    for (const match of block.matchAll(/[-−]?\d+(?:[,.]\d+)*/g)) {
      const before = block.slice(0, match.index);
      const after = block.slice(match.index + match[0].length);
      if (NON_AMOUNT_LABEL.test(before)) continue;
      const prefix = currencyBefore.exec(before)?.[1];
      const suffix = currencyAfter.exec(after)?.[1];
      if (
        (prefix === undefined && /[\p{L}\d*/#-]$/u.test(before)) ||
        (suffix === undefined && /^[\p{L}\d/]|^[-−]\d/u.test(after))
      )
        continue;
      const currencies = [prefix, suffix].filter((v) => v !== undefined);
      yield {
        printed: match[0],
        currencies,
        // A bare figure without a separator is as likely a phone number, a code or a count.
        moneyLike: currencies.length > 0 || /[,.]\d/.test(match[0]),
        before: before.replace(currencyBefore, "").trim(),
        after: after.replace(currencyAfter, "").trim(),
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

// An unfamiliar sentence is neutral. Only a status field, a movement claim,
// or a direct correction can contradict the posting.
const STATUS_FIELD = /\bstatus\s*[:=：-]\s*(.*)$/i;
const CORRECTION =
  /^(?:(?:this|your|the)\s+)?(?:transaction|payment|transfer|amount|debit|credit)\b|^(?:not settled|pending|on hold|reversed|in progress|initiated|scheduled)$/i;
const TRANSLATED_CORRECTION =
  /交易已撤销|(?:paiement|transaction)\s+annulée?|transaction:\s*rückgängig gemacht|estado:\s*pendiente|स्थिति:\s*लंबित/iu;
const NO_POSTING =
  /\b(?:no\s+(?:money|funds|amount)\s+(?:(?:was|were|has been|have been|is)\s+)?|(?:not|never)\s+(?:been\s+)?)(?:debited|credited|withdrawn|transferred)\b/gi;
const POSTING =
  /\b(?:debited|credited|deposited|received|withdrawn|spent|transferred|paid out|paid in|paid to|sent to)\b/i;
const PAYMENT = /\b(?:transaction|transfer|payment|purchase|withdrawal|debit|credit)\b/i;
const SAFETY_NOTICE =
  /^(?:(?:please\s+)?(?:do not|never)\s+(?:share|disclose|reply|give)|not you|(?:if|for|in case of)\b.*\b(?:call|contact|report|notify|inform|block)\b)/i;

export const alertStatus = (subject: string, text: string) => {
  if (/\bstatus\s*[:=：-][^;\n]*;\s*for review\b/i.test(text)) return "unparsed";
  let failed = false;
  let posted = false;
  const body = text.replace(/(\bstatus\s*[:=：-])\s+/gi, "$1 ");
  for (const [index, part] of [subject, ...body.split(BLOCK)].entries()) {
    const line = part.trim();
    if (!line) continue;
    const status = STATUS_FIELD.exec(line)?.[1];
    const claim = line.replace(NO_POSTING, "");
    const way = wayOf(claim);
    const saysPosted =
      way !== null && (POSTING.test(claim) || DEBIT_FROM.test(claim) || CREDIT_TO.test(claim));
    if (status === undefined && !saysPosted && SAFETY_NOTICE.test(line)) continue;
    if (saysPosted) posted = true;
    if (TRANSLATED_CORRECTION.test(line)) return "unparsed";
    const heading = index === 0;
    if (
      (claim !== line && /\bno (?:money|funds|amount)\b/i.test(line)) ||
      (FAILED.test(line) && (heading || status !== undefined || way !== null || PAYMENT.test(line)))
    ) {
      failed = true;
      continue;
    }
    if (status !== undefined && !FINAL_STATUS.test(status)) return "unparsed";
    const related = claim !== line || way !== null || CORRECTION.test(line.replace(CARD_NAME, " "));
    if (!heading && !related) continue;
    // A reversal can itself be the posted credit. Don't erase a separate
    // "reversed" or "pending" qualifier on that credit.
    const assertion =
      way === "credit" || (heading && way === null)
        ? line.replace(/\breversal of (?:charges?|fees?)\b/i, "")
        : line;
    if (
      UNSETTLED.test(assertion) ||
      UNCERTAIN.test(line) ||
      ((related ||
        PAYMENT.test(line) ||
        /\b(?:settled|approved|go through|confirmed|processed|success|completed?)\b/i.test(line)) &&
        (CONDITIONAL.test(line) || NEGATED.test(line)))
    )
      return "unparsed";
  }
  // An unsuccessful attempt isn't a missed transaction. A claimed posting
  // beside a failure is ambiguous, so keep it unread for a later parser.
  if (failed) return posted ? "unparsed" : "no_movement";
  return undefined;
};

// Short and nominal markers need to sit next to the amount.
const MOVEMENT_AFTER =
  /^(?:(?:is|was|has been)\s+)?(?:successfully\s+)?(?:debited|credited|deposited|received|withdrawn|spent|paid out|paid in|paid to|sent to|dr|cr)\b/i;
const MOVEMENT_BEFORE =
  /\b(?:we transferred|(?:direct debit|withdrawal|debit card purchase) of|card spend|(?:debited|credited|deposited|received|withdrawn|spent|paid out|paid in)(?:\s+(?:with|for|by))?(?:\s+(?:an )?amount of)?|money (?:out|in))\s*:?$/i;
const AMOUNT_FIELD = /^amount(?:\s+(?:debited|credited|deposited|received|withdrawn))?\s*[:=：]$/i;

const accountMatches = (
  subject: string,
  block: string,
  account: string,
  direction: BankAlert["direction"],
) => {
  const evidence = subject + "\n" + block;
  const creditCard = CREDIT_CARD.test(evidence);
  if (creditCard && (!CARD_BILL.test(evidence) || CARD_SPEND.test(block))) return false;
  const [primary, other, extra] = block.matchAll(ENDING);
  if (!primary || !primary[2]!.endsWith(account) || extra) return false;
  const before = (index: number) =>
    block
      .slice(0, index)
      .trim()
      .replace(/\s+your$/i, "");
  // For a transfer the second account must be the other end, not another
  // possible source. A card number must never serve as the first account.
  if (other) {
    const opposite = direction === "debit" ? /\bto$/i : /\bfrom$/i;
    const viaCard =
      direction === "debit" &&
      other[1]?.toLowerCase() === "card" &&
      /\bvia\s+(?:your\s+)?debit$/i.test(before(other.index));
    if (!viaCard && !opposite.test(before(other.index))) return false;
  }
  const prefix = before(primary.index);
  if (!primary[1]) {
    // Only a direct bank debit/credit can use an unlabelled mask.
    return !CARD.test(evidence) && /\b(?:debited from|credited to)$/i.test(prefix);
  }
  if (primary[1].toLowerCase() === "card") return false;
  if (!prefix || /\byour$/i.test(prefix) || prefix.endsWith(",")) {
    const verb = block.slice(primary.index + primary[0].length).trimStart();
    return MOVEMENT_AFTER.test(verb);
  }
  return direction === "credit"
    ? /(?:\b(?:credited|received|deposited|cr)|\d)\s+(?:in|into|to)$/i.test(prefix)
    : /(?:\b(?:debited|spent|withdrawn|received|dr)|\d)\s+(?:from|on)$/i.test(prefix);
};

export const printedAccountEndings = (text: string) => new Set(endingsIn(text));

// A provider can return both copies of the same mail. Only collapse an exact
// repeat of the whole body, never two movements that happen to have equal amounts.
const once = (body: string) => {
  const mid = Math.floor(body.length / 2);
  const first = body.slice(0, mid).trimEnd();
  return first === body.slice(mid).trimStart() ? first : body;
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
  // Count occurrences, not distinct amounts: two equal debits are still two
  // transactions. A date printed with dots can look like a currency-free amount.
  const [at, extra] = figures.filter(
    ({ moneyLike, printed, currencies, block, before, after }) =>
      (moneyLike || MOVEMENT_AFTER.test(after) || /\banother (?:debit|credit) of$/i.test(before)) &&
      !(printed === printedDay && currencies.length === 0) &&
      !(BALANCE.test(block) && wayOf(block) === null),
  );
  if (!at?.moneyLike || extra || at.printed !== read.amount) return null;
  const named = [...at.currencies, ...currencyLabels];
  if (
    read.currency !== null &&
    (!named.some((token) => currencyCode(token) === currency) ||
      named.some(
        (token) =>
          currencyCode(token) !== currency &&
          (currencyCode(token) !== undefined || /\p{Sc}/u.test(token)),
      ))
  )
    return null;

  const lastFour = read.account.slice(-4);
  const blocks = text.split(BLOCK);
  const contradicts = (line: string) => {
    const way = wayOf(line);
    return way !== null && way !== direction;
  };
  if (
    contradicts(subject) ||
    blocks.some((line) => /^\s*direction\s*[:=：]/i.test(line) && contradicts(line))
  )
    return null;
  if (AMOUNT_FIELD.test(at.before) && !at.after) {
    // A labelled alert can put its direction or account on a separate line.
    // Never borrow the subject's direction or card digits to fill a missing field.
    const claims = blocks.filter((line) => !SAFETY_NOTICE.test(line.trim())).join("\n");
    if (CARD.test(subject) || CARD.test(at.block) || wayOf(claims) !== direction) return null;
    if (movedWay(at.block) !== direction && NOT_MOVED.test(text)) return null;
    const records = blocks.filter((line) => endingsIn(line).length > 0);
    if (records.length !== 1) return null;
    const line = records[0]!.trim();
    if (/^(?:account|a\/c)(?:\s+(?:no\.?|number))?\s*[:=：]?\s*[*x•]*\d{4,}$/i.test(line)) {
      if (endingsIn(line)[0] !== lastFour) return null;
    } else if (
      movedWay(line) !== direction ||
      !accountMatches(subject, line, lastFour, direction)
    ) {
      return null;
    }
  } else if (
    movedWay(at.block) !== direction ||
    !(MOVEMENT_AFTER.test(at.after) || MOVEMENT_BEFORE.test(at.before)) ||
    !accountMatches(subject, at.block, lastFour, direction)
  )
    return null;

  const balanceMinor =
    read.balance !== null &&
    figures.some(
      ({ printed, block, currencies }) =>
        printed === read.balance &&
        BALANCE.test(block) &&
        currencies.every((token) => currencyCode(token) === currency),
    )
      ? (minorOf(read.balance, currency) ?? null)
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
