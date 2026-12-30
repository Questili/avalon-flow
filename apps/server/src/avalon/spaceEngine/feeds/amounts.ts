import {
  AVALON_FIGURE,
  avalonAmountSpan,
  avalonFigure,
  avalonWrittenWith,
  parseAvalonMoney,
  type AvalonMoneyOptions,
} from "@t3tools/contracts/avalonCurrency";
import { capText } from "../../text.ts";
import { type Found, tidy } from "./readMail.ts";

/** After a date a figure such as "10.32" is an hour. */
const AFTER_A_DATE = /\d{1,4}([./-])\d{1,2}\1\d{1,4},?\s{1,2}$/u;
/** Count the chosen figure even when bare, and marked, grouped or decimal alternatives. */
const printedIn = (text: string, chosen?: string) =>
  [...text.matchAll(new RegExp(AVALON_FIGURE, "gu"))].flatMap(({ 0: figure, index }) => {
    if (/^\d{1,4}\.\d{1,2}\.\d{1,4},?\s+\d{1,2}\.\d{2}$/u.test(figure)) return [];
    const end = index + figure.length;
    if (
      /[\d][-/:]$/u.test(text.slice(Math.max(0, index - 2), index)) ||
      /^[-/:]\d/u.test(text.slice(end))
    )
      return [];
    const { start: at, end: to } = avalonAmountSpan(text, index, end);
    const isMarked = to > end || (at < index && !/(?:\+|^[−–—-])\s*$/u.test(text.slice(at, index)));
    const isFigure =
      (/[.,'’_٫٬]/u.test(figure) ||
        (/\p{Zs}/u.test(figure) && avalonFigure(figure) !== undefined)) &&
      !/^\d{1,4}\.\d{1,2}\.\d{1,4}$/u.test(figure) &&
      !/^\s?%/u.test(text.slice(end)) &&
      !AFTER_A_DATE.test(text.slice(Math.max(0, index - 16), index));
    if (!isMarked && !isFigure && figure !== chosen) return [];
    const printed = tidy(text.slice(at, to));
    const result = parseAvalonMoney(printed, "XXX", { source: "bank" });
    return ["money" in result ? result.money.currency + ":" + result.money.minor : printed];
  });
/**
 * How many amounts a mail prints. One printed twice in it counts twice, since whoever writes a remark
 * can repeat a figure; a subject that only says one of them again adds none.
 */
export const amountsPrinted = (text: string, subject = "", chosen?: string) => {
  const amounts = printedIn(text, chosen);
  return amounts.length + printedIn(subject, chosen).filter((one) => !amounts.includes(one)).length;
};

const quoted = (text: string) => `“${capText(tidy(text.replace(/\s+/gu, " ")), 60)}”`;

/** Never shorten the quote, even when it includes text we cannot read. */
export function amountIn(
  mail: string,
  hits: ReadonlyArray<RegExpExecArray>,
  home: string,
  format: AvalonMoneyOptions,
): Found {
  if (!hits.length) return { say: "Give the whole amount." };
  const values = new Map<string, string>();
  for (const hit of hits) {
    const figure = AVALON_FIGURE.exec(hit[0]);
    if (!figure) return { say: quoted(hit[0]) + " isn't an amount." };
    const index = hit.index + figure.index;
    const first =
      index -
      (index > 0 && /[.,]/u.test(mail[index - 1]!) && !/rs\.$/iu.test(mail.slice(0, index))
        ? 1
        : 0);
    const span = avalonAmountSpan(mail, first, index + figure[0].length, home);
    const around =
      mail[span.start] === "(" ? avalonAmountSpan(mail, span.start, span.end, home) : span;
    const start = Math.min(hit.index, around.start);
    const end = Math.max(hit.index + hit[0].length, around.end);
    let text = tidy(mail.slice(start, end)).replace(/^\(\s*([-−–—][^()]+|[^()]+\/-)\s*\)$/u, "$1");
    if (format.source !== "bank") text = text.replace(/^dr\.?\s*(?=\d)/iu, "");
    const left = mail.slice(Math.max(0, start - 64), start);
    const right = mail.slice(end, end + 64);
    const decimal = /[.,٫]\d/u.test(figure[0]);
    const finished = (mark: string) =>
      (!mark && decimal) || avalonWrittenWith(mark.toUpperCase(), home);
    if (
      /[\p{L}\p{N}\p{Sc}_٫٬]$/u.test(left) ||
      /^[\p{L}\p{N}\p{Sc}_٫٬−–—-]/u.test(right) ||
      (/\d\p{Zs}*$/u.test(left) && !finished(mail.slice(start, first).trim())) ||
      (/^\p{Zs}*\d/u.test(right) && !finished(mail.slice(index + figure[0].length, end).trim())) ||
      /\d\p{Zs}*(?:&|to|\/-)\p{Zs}*$/iu.test(left) ||
      /^\p{Zs}*(?:&|to|\/-)\p{Zs}*\p{Sc}?\p{Zs}*\d/iu.test(right) ||
      /\s[-−–—]$/u.test(text)
    )
      return { say: quoted(text) + " may be only part of the amount." };
    if (/(?<![\d/])[-−–—]\s|\([^()]*\d[^()]*\)/u.test(text))
      return { say: quoted(text) + " may be below zero." };
    // The import checks one reading in the currency of the actual account.
    if (hits.length === 1) return { value: text };
    const read = parseAvalonMoney(text, home, format);
    if ("error" in read) return { say: read.error };
    values.set(read.money.currency + ":" + read.money.minor, text);
  }
  return values.size === 1
    ? { value: [...values.values()][0]! }
    : { say: `The mail says ${[...values.values()].slice(0, 3).map(quoted).join(" and ")}.` };
}
