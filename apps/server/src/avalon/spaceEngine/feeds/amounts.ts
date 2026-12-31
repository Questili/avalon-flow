import {
  AVALON_FIGURE,
  AVALON_SCALE_WORD,
  avalonAmountSpan,
  avalonFigure,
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

/** Words that say the money came back. A credit card doesn't, nor do credits someone buys. */
const MONEY_BACK =
  /\brefund(?:s|ed|ing)?\b|\bcredit(?!s|\s+(?:or\s+debit\s+)?(?:cards?|top|packs?|purchas\p{L}*)\b)|\bcashback\b|\brevers(?:ed|al)\b|erstattung|gutschrift|\brembours|\breembols|\brimbors/iu;
/** The clearer of them, where the amount itself prints no doubt: "credit" alone can be how it was paid. */
const REFUND =
  /(?<!\b(?:no|non|not|without)[\s-])\brefund(?:s|ed|ing)?\b(?!\s+polic)|\bcredit\s+(?:note|memo)\b|\brevers(?:ed|al)\b|erstattung|gutschrift|\brembours|\breembols|\brimbors/iu;
export const saysRefund = (words: string) => REFUND.test(words);
/** A table's cells come one per line, so an amount's label can be the line above it. */
const LABEL_ABOVE = /(?:^|\n)([^\n.!?]{1,40})\n\s*$/u;
const sentenceAt = (text: string, start: number, end: number) =>
  `${text
    .slice(Math.max(0, start - 200), start)
    .split(/[.!?]\s|\n/u)
    .at(-1)} ${text.slice(end, end + 200).split(/[.!?]\s|\n/u)[0]}`;
/** "$20.00 $14.00": a mark between two figures is the second one's when the first has its own. */
const OWN_MARK = /(?:\p{Sc}|\b\p{L}{3}|\brs\.?)\p{Zs}*$/iu;
const NEXT_MARK = /(?:\p{Zs}[-−–—])?\p{Zs}(?:\p{L}{0,3}\p{Sc}|\p{Lu}{3})\p{Zs}*$/u;
/** "2 to 3 lakh", "2 L 30 k": the figure beside it says how large this one is. */
const SHARED_SCALE = new RegExp(
  String.raw`^\p{Zs}*(?:(?:&|to|and|\p{Pd}|−)\p{Zs}*)?\p{Sc}?\p{Zs}*\d[\d.,]*\p{Zs}*(?:${AVALON_SCALE_WORD})(?!\p{L})`,
  "iu",
);

/** Never shorten the quote, even when it includes text we cannot read. */
export function amountIn(
  mail: string,
  hits: ReadonlyArray<RegExpExecArray>,
  home: string,
  format: AvalonMoneyOptions,
  /** The mail's subject; none where something else says which way the money went. */
  subject?: string,
): Found {
  if (!hits.length) return { say: "Give the whole amount." };
  const isBank = format.source === "bank";
  const values = new Map<string, string>();
  for (const hit of hits) {
    const figure = AVALON_FIGURE.exec(hit[0]);
    if (!figure) return { say: quoted(hit[0]) + " isn't an amount." };
    const index = hit.index + figure.index;
    const last = index + figure[0].length;
    const first =
      index -
      (index > 0 && /[.,]/u.test(mail[index - 1]!) && !/rs\.$/iu.test(mail.slice(0, index))
        ? 1
        : 0);
    const span = avalonAmountSpan(mail, first, last, home);
    if (OWN_MARK.test(mail.slice(span.start, first)) && /^\p{Zs}*\d/u.test(mail.slice(span.end)))
      span.end -= NEXT_MARK.exec(mail.slice(last, span.end))?.[0].length ?? 0;
    const around =
      mail[span.start] === "(" ? avalonAmountSpan(mail, span.start, span.end, home) : span;
    const start = Math.min(hit.index, around.start);
    const end = Math.max(hit.index + hit[0].length, around.end);
    const printed = tidy(mail.slice(start, end));
    let text = printed
      .replace(/^\(\s*([-−–—])\s*([^()]+)\)$/u, "$1$2")
      .replace(/^\(\s*([^()]+\/-)\s*\)$/u, isBank ? "$1" : "$&");
    const left = mail.slice(Math.max(0, start - 64), start);
    const right = mail.slice(end, end + 64);
    // Beside it, only a bare group of digits can be the rest of this number: "1 250,00".
    if (
      /[\p{L}\p{N}\p{Sc}_٫٬]$/u.test(left) ||
      /^[\p{L}\p{N}\p{Sc}_٫٬−–—-]/u.test(right) ||
      (mail.slice(start, first).trim() === "" &&
        /^(?:\d{2}\p{Zs})*\d{3}(?!\d)/u.test(figure[0]) &&
        /(?<![\d.,])\d{1,3}\p{Zs}+$/u.test(left)) ||
      (mail.slice(last, end).trim() === "" &&
        !/[.,٫]\d/u.test(figure[0]) &&
        /^\p{Zs}+(?:\d{2}\p{Zs}+)*\d{3}(?!\d)/u.test(right)) ||
      (!/[.,]\d\d$/u.test(figure[0]) && SHARED_SCALE.test(right))
    )
      return { say: quoted(text) + " may be only part of the amount." };
    if (isBank) {
      if (/(?<![\d/])[-−–—]\s|\s[-−–—]$|\([^()]*\d[^()]*\)/u.test(text))
        return { say: quoted(text) + " may be below zero." };
    } else {
      // In a sentence, a dash with a space or brackets only set the price apart.
      const bare = text
        .replace(/(?<![\d/])[-−–—]\s+|\s+[-−–—]$/gu, "")
        .replace(/\(\s*([^()]*\d[^()]*?)\s*\)/u, "$1");
      if (
        subject !== undefined &&
        bare !== text &&
        MONEY_BACK.test(`${subject}\n${sentenceAt(mail, start, end)}`)
      )
        return { say: quoted(text) + " may be below zero." };
      text = bare.replace(/^dr\.?\s*(?=\d)/iu, "");
      const label = LABEL_ABOVE.exec(left)?.[1] ?? "";
      if (
        subject !== undefined &&
        !/(?<!\/)[-−–—]/u.test(text) &&
        saysRefund(`${subject}\n${label}\n${sentenceAt(mail, start, end)}`)
      )
        return { say: quoted(text) + " looks like a refund, so it wasn't added." };
    }
    // The import checks one reading in the currency of the actual account.
    if (hits.length === 1) return { value: text };
    const read = parseAvalonMoney(text, home, format);
    // The import also asks which currency a "$" is, once for the whole mail.
    if ("money" in read) values.set(read.money.currency + ":" + read.money.minor, text);
    else if (read.reason === "currency") values.set(text, text);
    else return { say: read.error };
  }
  return values.size === 1
    ? { value: [...values.values()][0]! }
    : { say: `The mail says ${[...values.values()].slice(0, 3).map(quoted).join(" and ")}.` };
}
