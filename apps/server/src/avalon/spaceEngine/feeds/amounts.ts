import {
  AVALON_CURRENCY_CODES,
  AVALON_NO_CURRENCY,
  avalonWrittenWith,
  parseAvalonMoney,
} from "@t3tools/contracts";

import { capText } from "../../text.ts";
import { fold } from "../../work/nameMatch.ts";
import { namesNoCurrency, parseMoneyValue } from "../transfer/csv.ts";
import { type Found, tidy } from "./readMail.ts";

/** An amount as a mail prints it: with the sign and the currency's mark that stand beside it. */

const isMark = (word: string) =>
  /^\p{L}{3}$/u.test(word) && word !== word.toUpperCase()
    ? avalonWrittenWith(word) !== undefined && !AVALON_CURRENCY_CODES.has(word.toUpperCase())
    : avalonWrittenWith(word) !== undefined ||
      "money" in parseAvalonMoney(`${word} 1`, AVALON_NO_CURRENCY);
/** Money owed to the holder, or by them. */
const OWED = /^(?:cr|credit)$/iu;
const OWING = /^(?:dr|debit|od|overdrawn|overdraft|negative|minus)$/iu;

/** The figure of an amount, and the words before and after it. */
const partsOf = (text: string) => {
  const [figure = ""] = /\d(?:[\d.,'’\s]*\d)?/u.exec(text) ?? [];
  const at = text.indexOf(figure);
  const words = (part: string) => part.replace(/[-−–—()]/gu, " ").trim();
  return {
    figure,
    at,
    before: words(text.slice(0, at)),
    after: words(text.slice(at + figure.length)),
  };
};
/** One letter is a mark only before the figure: after it, "L" and "K" say how many. */
const isMarkAfter = (words: string) => /\p{Sc}|\p{L}{2}/u.test(words) && isMark(words);
/** The marks among the words beside a figure: "US dollars" is one, "Rs. INR" two. */
const marksIn = (text: string) => {
  const { before, after } = partsOf(text);
  return [
    ...(isMark(before) ? [before] : before.split(/\s+/u).filter(isMark)),
    ...(isMarkAfter(after) ? [after] : after.split(/\s+/u).filter(isMarkAfter)),
  ];
};
/** Whether there is nothing beside the figure but marks and which side it is on. */
const isBare = (text: string) => {
  const { figure, before, after } = partsOf(text);
  return (
    figure !== "" &&
    [before, after].every(
      (words) =>
        words === "" ||
        isMark(words) ||
        words
          .split(/\s+/u)
          .every(
            (one) =>
              isMark(one) || [OWED, OWING].some((side) => side.test(one.replace(/\.$/u, ""))),
          ),
    )
  );
};

/** Whether an amount is written with a mark that this currency isn't written with. */
export const isOtherCurrency = (text: string, currency: string) =>
  marksIn(text).some((mark) => {
    const read = parseAvalonMoney(`${mark} 1`, currency);
    return (
      avalonWrittenWith(mark)?.has(currency) !== true &&
      !("money" in read && read.money.currency === currency)
    );
  });

/** The currency an amount names, when its mark can be no other's: "$" is several. */
export const currencyNamed = (text: string) => {
  const read = parseMoneyValue(amountCell(text), {
    fallbackCurrency: AVALON_NO_CURRENCY,
    signed: true,
  });
  return read.ok && read.currency !== AVALON_NO_CURRENCY ? read.currency : undefined;
};

/** The amount as the import reads it: without a mark it doesn't know, which is checked by itself. */
export const amountCell = (text: string) =>
  parseMoneyValue(text, { fallbackCurrency: AVALON_NO_CURRENCY, signed: true }).ok || !isBare(text)
    ? text
    : `${/^-/u.test(text) ? "-" : ""}${partsOf(text).figure}`;

const WORD = String.raw`(?:\p{L}{1,4}\.?|\p{L}{0,3}\p{Sc})`;
const BEFORE = new RegExp(`(?<![\\p{L}\\p{N}])(${WORD})([-\\u2212\\u2013\\u2014]|\\s?)$`, "u");
const AFTER = [
  /^\s?\(\s?([^()\d]{1,40}?)\s?\)/u,
  /^\s?(\p{L}+\s\p{L}+)(?![\p{L}\p{N}])/u,
  /^\s?(\p{L}+\.?|\p{L}{0,3}\p{Sc})(?![\p{L}\p{N}])/u,
];
/** From where to where the figure stands with every currency's mark that touches it. */
const marked = (mail: string, at: number, to: number): readonly [number, number] => {
  const before = BEFORE.exec(` ${mail}`.slice(Math.max(0, at - 9), at + 1));
  if (before !== null && isMark(before[1]!)) return marked(mail, at - before[0].length, to);
  const foot = mail.slice(to, to + 48);
  for (const way of AFTER) {
    const after = way.exec(foot);
    if (after !== null && isMarkAfter(after[1]!)) return marked(mail, at, to + after[0].length);
  }
  return [at, to];
};

/** After a date a figure such as "10.32" is an hour. */
const AFTER_A_DATE = /\d{1,4}([./-])\d{1,2}\1\d{1,4},?\s{1,2}$/u;
/**
 * What an amount comes to, however it is written: "5,000" and "INR 5000.00" are one. Its side and
 * currency are left out, since two figures only have to be told apart.
 */
export const figureOf = (text: string) => {
  const [, whole = "", cents = "00"] = /^(.*?)(?:[.,](\d{2}))?$/su.exec(partsOf(text).figure) ?? [];
  const digits = whole.replace(/\D/gu, "").replace(/^0+(?=\d)/u, "");
  return digits === "" ? undefined : `${digits}.${cents}`;
};
/** The two words before a place in a text, without the currency's mark: "available balance". */
const leadAt = (text: string, at: number) => {
  const words = (text.slice(Math.max(0, at - 160), at).match(/[\p{L}\p{M}]+/gu) ?? []).filter(
    (word) => !isMark(word),
  );
  return words.length < 2 ? undefined : fold(words.slice(-2).join(" "));
};
/** The two words after it. */
const tailAt = (text: string, to: number) =>
  fold((text.slice(to, to + 160).match(/[\p{L}\p{M}]+/gu) ?? []).slice(0, 2).join(" "));
type Printed = {
  readonly digits: string;
  readonly figure: string;
  readonly lead: string | undefined;
  readonly tail: string;
};
/** Each amount printed in a text, in any language: a figure with a currency's mark or two decimals. */
const printedIn = (text: string): ReadonlyArray<Printed> =>
  [...text.matchAll(/(?<![\d.,])\d(?:[\d.,'’]*\d)?/gu)].flatMap(({ 0: figure, index }) => {
    const end = index + figure.length;
    const [at, to] = marked(text, index, end);
    // "5,000円": a mark of one letter, which in Latin letters would say how many.
    const isGrouped = /[.,'’]\d{3}$/u.test(figure) && /^\p{Lo}/u.test(text.slice(end));
    const isMarked = at < index || to > end || isGrouped;
    const isDecimal =
      /[.,]\d{2}$/u.test(figure) &&
      !/^\d{1,4}\.\d{1,2}\.\d{1,4}$/u.test(figure) &&
      !/^\s?%/u.test(text.slice(end)) &&
      !AFTER_A_DATE.test(text.slice(Math.max(0, index - 16), index));
    return isMarked || isDecimal
      ? [
          {
            digits: figure.replace(/\D/gu, ""),
            figure: figureOf(figure) ?? figure,
            lead: leadAt(text, at),
            tail: tailAt(text, to),
          },
        ]
      : [];
  });
/** The amounts a mail prints. A subject that only says one of them again adds none. */
export const amountsIn = (text: string, subject = "") => {
  const amounts = printedIn(text);
  return [
    ...amounts,
    ...printedIn(subject).filter((one) => !amounts.some(({ digits }) => digits === one.digits)),
  ];
};
/**
 * How many amounts a mail prints. One printed twice in it counts twice, since whoever writes a remark
 * can repeat a figure.
 */
export const amountsPrinted = (text: string, subject = "") => amountsIn(text, subject).length;

const quoted = (text: string) => `“${capText(tidy(text.replace(/\s+/gu, " ")), 60)}”`;

/**
 * The amount at one place in the mail, with the sign that stands there whether or not the reader
 * copied it. For one that may be below zero, anything there that could be a sign and isn't plain waits.
 */
const amountAt = (mail: string, hit: RegExpExecArray, signed: boolean): Found => {
  if (!isBare(hit[0])) return { value: tidy(hit[0]) };
  const { figure, at: inside } = partsOf(hit[0]);
  const core = hit.index + inside;
  const [at, to] = marked(mail, core, core + figure.length);
  const text = tidy(mail.slice(at, to).replace(/[-\u2212\u2013\u2014]/gu, ""));
  const [before, after] = [` ${mail}`.slice(Math.max(0, at - 2), at + 1), mail.slice(to, to + 24)];
  const [, word = "", next = ""] =
    /^\s?\(?\s?(\p{L}+)(?![\p{L}\p{N}])\.?\)?(.?)/su.exec(after) ?? [];
  // "2.5 Cr" is a size, and "1,18,000.50 Cr" is a side.
  if (/^cr$/iu.test(word) && word !== "CR" && !/\d[., ]\d+[.,]\d/u.test(figure))
    return { value: `${text} ${word}` };
  const isMinus =
    /[-\u2212\u2013\u2014]/u.test(mail.slice(at, to)) ||
    /[\s(][-\u2212\u2013\u2014]$/u.test(before) ||
    (signed && /^[-\u2212\u2013](?![\p{L}\p{N}])/u.test(after));
  const value = { value: `${isMinus || (signed && OWING.test(word)) ? "-" : ""}${text}` };
  if (!signed || OWING.test(word)) return value;
  const mayBeMinus = OWED.test(word)
    ? isMinus
    : !isMinus &&
      (/[-\u2212\u2013\u2014]\s?$/u.test(before) ||
        /^[-\u2212\u2013]/u.test(after) ||
        (/\(\s?$/u.test(before) && /^\s?\)/u.test(after)) ||
        (/^\p{Lu}{1,3}$/u.test(word) && !/[\s\p{L}]/u.test(next)));
  return mayBeMinus
    ? { say: `${quoted(mail.slice(Math.max(0, at - 2), to + 6))} may be below zero.` }
    : value;
};

/** The amount that stands at these places in the mail, when all of them say the same. */
export const amountIn = (
  mail: string,
  hits: ReadonlyArray<RegExpExecArray>,
  signed: boolean,
  home: string,
): Found => {
  const all = hits.map((hit) => amountAt(mail, hit, signed));
  const doubtful = all.find((one) => "say" in one);
  if (doubtful !== undefined) return doubtful;
  const read = all.flatMap((one) => ("value" in one ? [one.value] : []));
  const named = read.filter((one) => !namesNoCurrency(one));
  const said = named.length > 0 ? named : read;
  const amounts = new Set(
    said.map((one) => {
      const money = parseMoneyValue(one, { fallbackCurrency: home, signed: true });
      return money.ok ? `${money.minor} ${money.currency}` : one;
    }),
  );
  return amounts.size === 1
    ? { value: said[0]! }
    : { say: `The mail says ${said.slice(0, 3).map(quoted).join(" and ")}.` };
};
