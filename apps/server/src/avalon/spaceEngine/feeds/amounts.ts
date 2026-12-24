import {
  AVALON_CURRENCY_CODES,
  AVALON_NO_CURRENCY,
  avalonWrittenWith,
  parseAvalonMoney,
} from "@t3tools/contracts";

import { capText } from "../../text.ts";
import { namesNoCurrency, parseMoneyValue } from "../transfer/csv.ts";
import { type Found, tidy } from "./readMail.ts";

/** An amount as a mail prints it: with the sign and the currency's mark that stand beside it. */

const isMark = (word: string) =>
  /^\p{L}{3}$/u.test(word) && word !== word.toUpperCase()
    ? avalonWrittenWith(word) !== undefined && !AVALON_CURRENCY_CODES.has(word.toUpperCase())
    : avalonWrittenWith(word) !== undefined ||
      "money" in parseAvalonMoney(`${word} 1`, AVALON_NO_CURRENCY);
/** One letter is a mark only before the figure: after it, "L" and "K" say how many. */
const marksIn = (text: string) =>
  (text.match(/\p{L}{0,3}\p{Sc}|\p{L}+\.?/gu) ?? []).filter(
    (one) => isMark(one) && (/\p{Sc}|\p{L}{2}/u.test(one) || text.startsWith(one)),
  );

/** Whether an amount is written with a mark that this currency isn't written with. */
export const isOtherCurrency = (text: string, currency: string) =>
  marksIn(text).some((mark) => {
    const read = parseAvalonMoney(`${mark} 1`, currency);
    return (
      avalonWrittenWith(mark)?.has(currency) !== true &&
      !("money" in read && read.money.currency === currency)
    );
  });

/** The amount as the import reads it: without a mark it doesn't know, which is checked by itself. */
export const amountCell = (text: string) =>
  parseMoneyValue(text, { fallbackCurrency: AVALON_NO_CURRENCY, signed: true }).ok
    ? text
    : marksIn(text)
        .reduce((rest, mark) => rest.replace(mark, ""), text)
        .trim();

const WORD = String.raw`(?:\p{L}{1,4}\.?|\p{L}{0,3}\p{Sc})`;
const BEFORE = new RegExp(`(?<![\\p{L}\\p{N}])(${WORD})\\s?$`, "u");
const AFTER = new RegExp(`^\\s?(${WORD})(?![\\p{L}\\p{N}])`, "u");
const MINUS = new RegExp(`(?:(?<=[\\s(])|(?<![\\p{L}\\p{N}])(${WORD}))[-−]$`, "u");
/** Money owed to the holder, or by them. */
const SIDE = /\s?(cr|dr)\.?$/iu;

/** The figure with every mark, sign and bracket that touches it. */
const whole = (mail: string, at: number, to: number): string => {
  const head = ` ${mail}`.slice(Math.max(0, at - 9), at + 1);
  const foot = mail.slice(to, to + 9);
  const before = BEFORE.exec(head);
  if (before !== null && isMark(before[1]!)) return whole(mail, at - before[0].length, to);
  const minus = MINUS.exec(head);
  if (minus !== null && (minus[1] === undefined || isMark(minus[1])))
    return whole(mail, at - 1, to);
  if (head.endsWith("(") && foot.startsWith(")")) return whole(mail, at - 1, to + 1);
  const after = AFTER.exec(foot);
  return after !== null && (SIDE.test(after[1]!) || (after[1]!.length > 1 && isMark(after[1]!)))
    ? whole(mail, at, to + after[0].length)
    : mail.slice(at, to);
};

const quoted = (text: string) => `“${capText(text, 60)}”`;

/** The amount that stands at these places in the mail, when all of them say the same. */
export const amountIn = (
  mail: string,
  hits: ReadonlyArray<RegExpExecArray>,
  signed: boolean,
  home: string,
): Found => {
  const all = hits.map((hit): Found => {
    const text = tidy(whole(mail, hit.index, hit.index + hit[0].length));
    const inside = text.replace(/^\((.*)\)$/u, "$1");
    // In a sentence brackets mean nothing, in a table they are a minus.
    if (inside !== text && signed) return { say: `${quoted(text)} may be below zero.` };
    const [ending = "", side = ""] = SIDE.exec(inside) ?? [];
    // "2.5 Cr" is a size, and "1,18,000.50 Cr" is a side.
    if (side === "" || (/^cr$/iu.test(side) && side !== "CR" && !/\d[., ]\d+[.,]\d/u.test(inside)))
      return { value: inside };
    const figure = inside.slice(0, -ending.length);
    const isMinus = signed && /^dr$/iu.test(side) && !/[-−]/u.test(figure);
    return { value: `${isMinus ? "-" : ""}${figure}` };
  });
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
