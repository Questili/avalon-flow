import { isKinCurrency, parseKinMoney } from "@t3tools/contracts";

import { oneLine as tidy } from "../../text.ts";
import { DAY_MS } from "../../durations.ts";
import type { AlertProposal } from "./BankAlertReader.ts";
import type { BankAlert } from "./bankAlerts.ts";
import { parseDay } from "./statementTable.ts";

const DEBIT =
  /\b(?:debit(?:ed)?|spent|spend|paid out|paid to|sent to|used (?:for|at)|purchased?|withdraw(?:al|n)?|money (?:out|left))\b/i;
const CREDIT = /\b(?:credit(?:ed)?|received|deposit(?:ed)?|paid in|money (?:in|arrived))\b/i;
// "Debit card" and "credit card" name a card, not a way money moved.
const CARD_NAME = /\b(?:debit|credit)\s+card\b/gi;
// A credit card's spend is the card's debt, not money out of a bank account.
const CARD_DEBT = /\bcredit\s+card\b[\s\S]*\b(?:used (?:for|at)|purchased?|spent|spend)\b/i;
const BALANCE = /\b(?:balance|bal)\b/i;
const NON_AMOUNT_LABEL =
  /\b(?:account|a\/c|card)(?:\s+(?:no\.?|number|ending(?:\s+(?:in|with))?))?\s*:?\s*$|\b(?:ref(?:erence)?|utr)(?:\s+(?:no\.?|number))?\s*:?\s*$/i;
const NOT_MOVED =
  /\b(?:not|never|failed|declined|rejected|reversed|scheduled|pending|will|ignore|reply|due|upcoming|hold|blocked|requested|to be)\b/i;
const STATUS_LABEL =
  /^(?:(?:the|this|your)\s+)?(?:(?:transaction|txn|payment|transfer)\s+)?status\s*:?$/i;
const STATUS_PREFIX =
  /^(?:(?:the|this|your)\s+)?(?:(?:transaction|txn|payment|transfer)\s+(?:status\s*:\s*)?|status\s*:\s*)(?:(?:has\s+been|was|is)\s+)?/i;
const UNDONE_WORD = /^(?:failed|declined|cancelled|canceled|unsuccessful|reversed|refunded)$/i;
// Keep “Payment failed?” as a question; entities and abbreviations don't end a sentence.
const STATUS_BREAK = /(?<!&[a-z0-9#]{1,12});|!|\.(?=\s|$)(?<!\b(?:e\.g|i\.e)\.)|(?<=\?)/i;
const CURRENCY_LABEL = /\bcurrency(?: code)?\s*:\s*(\S+)/gi;
const CURRENCY_TOKEN = String.raw`(?:[A-Z]{3}|[A-Za-z]{0,3}\p{Sc}|[Rr][Ss]\.?)`;
const currencyBefore = new RegExp(String.raw`(?<![\p{L}\p{Sc}])(${CURRENCY_TOKEN})[ \t]*$`, "u");
const currencyAfter = new RegExp(String.raw`^[ \t]*(${CURRENCY_TOKEN})(?![\p{L}\p{Sc}])`, "u");
// Banks also print a non-breaking space there. Across one, only a real currency counts, so
// "DEC\u00a010" and "14:05\u00a0IST" read as they did before.
const currencyBeforeWide = new RegExp(
  String.raw`(?<![\p{L}\p{Sc}])(${CURRENCY_TOKEN})[ \t\u00a0]*$`,
  "u",
);
const currencyAfterWide = new RegExp(
  String.raw`^[ \t\u00a0]*(${CURRENCY_TOKEN})(?![\p{L}\p{Sc}])`,
  "u",
);
const ENDING =
  /(?:\b(?:account|a\/c|card)(?:\s+(?:no\.?|number|ending(?:\s+(?:in|with))?))?\s*:?\s*[*x•]*|[*x•]{2,})(\d{4,})(?!\d)/gi;

const currencyCode = (token: string) => {
  if (!/^(?:[A-Za-z]{3}|[A-Za-z]{0,3}\p{Sc}|rs\.?)$/iu.test(token)) return undefined;
  const result = parseKinMoney(`${token} 0`, "");
  return "money" in result ? result.money.currency : undefined;
};

const acrossWide = (found: RegExpExecArray | null) =>
  found !== null && (currencyCode(found[1]!) !== undefined || /\p{Sc}/u.test(found[1]!))
    ? found
    : null;

const minorOf = (printed: string, currency: string) => {
  if (printed.length > 40 || !/^[-−]?\d+(?:[,.]\d+)*$/.test(printed)) return undefined;
  const result = parseKinMoney(printed, currency);
  return "money" in result ? result.money.minor : undefined;
};

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const hasUndoneStatus = (text: string) => {
  // A bare word like “Cancelled” can refer to a mandate or a card. Only bind it to the
  // movement when the bank put the status label immediately above the value.
  let afterStatusLabel = false;
  for (const line of text.split(/\r\n?|\n/)) {
    const blocks = line.split(STATUS_BREAK);
    for (const [index, part] of blocks.entries()) {
      const block = part.trim();
      const prefix = STATUS_PREFIX.exec(block);
      if (!prefix && !(index === 0 && afterStatusLabel)) continue;
      if (UNDONE_WORD.test(prefix ? block.slice(prefix[0].length) : block)) return true;
    }
    afterStatusLabel = STATUS_LABEL.test(blocks.at(-1)!.trim());
  }
  return false;
};

const wayOf = (block: string) => {
  const words = block.replace(CARD_NAME, " ");
  const debit = DEBIT.test(words);
  return debit === CREDIT.test(words)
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
    ? BALANCE.test(block) || NOT_MOVED.test(block) || CARD_DEBT.test(block)
      ? null
      : way
    : null;
};

const BLOCK = /[\r\n;!?]|\.(?=\s|$)(?<!\b(?:rs|no|ref|avl|bal)\.)/i;

function* figuresIn(text: string) {
  for (const block of text.split(BLOCK)) {
    const wide = block.includes("\u00a0");
    for (const match of block.matchAll(/[-−]?\d+(?:[,.]\d+)*/g)) {
      const before = block.slice(0, match.index);
      const after = block.slice(match.index + match[0].length);
      if (NON_AMOUNT_LABEL.test(before)) continue;
      const lead =
        currencyBefore.exec(before) ?? (wide ? acrossWide(currencyBeforeWide.exec(before)) : null);
      const prefix = lead?.[1];
      // "Avl bal: -INR 500.00": the sign sits before the currency, outside the figure. It counts
      // only when it touches the currency, follows a space or bracket, and the balance's own
      // label comes right before it. "Bal:-INR 500.00" and "bal - INR 500.00" are separators.
      const head = lead === null ? "" : before.slice(0, lead.index);
      const negative =
        lead !== null &&
        /(?:^|[\s(])[-−]$/.test(head) &&
        BALANCE.test(head.slice(head.search(/\d\D*$/) + 1));
      const suffix = (
        currencyAfter.exec(after) ?? (wide ? acrossWide(currencyAfterWide.exec(after)) : null)
      )?.[1];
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

const endingsIn = (text: string) => [...text.matchAll(ENDING)].map((m) => m[1]!.slice(-4));

export const printedAccountEndings = (text: string) => new Set(endingsIn(text));

export const verifyBankAlert = (
  text: string,
  read: AlertProposal,
  fallbackCurrency: string,
  sentAt: number,
): BankAlert | null => {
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

  // A failed payment can be followed by a real credit back to the account.
  if (direction === "debit" && hasUndoneStatus(text)) return null;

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
    if (NOT_MOVED.test(text) || CARD_DEBT.test(text)) return null;
    if (figures.some((f) => f.moneyLike && !BALANCE.test(f.block) && !isAmount(f))) return null;
    return wayOf(
      text
        .split(BLOCK)
        .filter((block) => !BALANCE.test(block))
        .join("\n"),
    );
  };
  const at = figures.find(({ printed, block, currencies, moneyLike }) => {
    const named = [...currencies, ...currencyLabels];
    return (
      printed === read.amount &&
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

  // Every other figure that a line about money moving prints must be this same movement, or the
  // balance that line names before it: a mail with a second movement is not one transaction.
  for (const figure of figures) {
    if (!figure.moneyLike || wayOf(figure.block) === null) continue;
    if (figure.printed === read.balance && BALANCE.test(figure.before)) continue;
    if (!isAmount(figure)) return null;
    const way = movedWay(figure.block);
    if (way !== null && way !== direction && moneyOf(figure).length > 0) return null;
  }

  // The account's last four, printed as an account or card; with several, the movement's own.
  const lastFour = read.account.slice(-4);
  const endings = new Set(endingsIn(text));
  if (!endings.has(lastFour) || (endings.size > 1 && endingsIn(at.block)[0] !== lastFour))
    return null;

  const balanceShown = (matches: (figure: { printed: string; negative: boolean }) => boolean) =>
    figures.some(
      (figure) =>
        matches(figure) &&
        BALANCE.test(figure.block) &&
        figure.currencies.every((token) => currencyCode(token) === currency),
    );
  // A balance the mail signs before its currency is negative only when the reader read the
  // sign too. Read without it, the balance stays as it always was.
  const signed = read.balance === null ? null : /^[-−](.+)$/.exec(read.balance)?.[1];
  const balanceMinor =
    read.balance === null
      ? null
      : balanceShown(({ printed }) => printed === read.balance)
        ? (minorOf(read.balance, currency) ?? null)
        : signed != null && balanceShown(({ printed, negative }) => negative && printed === signed)
          ? (minorOf(`-${signed}`, currency) ?? null)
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
