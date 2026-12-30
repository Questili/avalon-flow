import { avalonCurrency } from "@t3tools/contracts/avalonCurrency";

import { avalonShutParts } from "./avalonReadDates.ts";

const RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
/** A cell that is one amount and nothing else: "$24,178", "**-$5,309.95**", "KWD 5.250". */
const AMOUNT =
  /^(\s*\**[-\u2212]?)((?:[A-Z]{1,3}\s?)?\p{Sc}|[A-Z]{3}\s)(\d[\d,]*)(\.\d+)?(\**\s*)$/u;
/** "€1.234" is over a thousand where a point groups them: only as many digits as its cents are cents. */
const isCents = (unit: string, decimals: string) => {
  const code = /^[A-Z]{3}(?=\s)/.exec(unit)?.[0];
  return decimals.length - 1 === (code === undefined ? 2 : avalonCurrency(code).decimals);
};
const cellsOf = (line: string) => line.split(/(?<!\\)\|/);

/** An agent's table with the amounts of one currency in a column written with the same decimals. */
export function avalonEvenTables(text: string): string {
  if (!text.includes("|") || !/\d\.\d/.test(text)) return text;
  const lines = text.split("\n");
  const shut = avalonShutParts(text).filter((one) => text.slice(one.at, one.end).includes("\n"));
  const isShut = (at: number) => shut.some((one) => at >= one.at && at < one.end);
  let at = 0;
  const starts = lines.map((line) => {
    const start = at;
    at += line.length + 1;
    return start;
  });
  for (let rule = 1; rule < lines.length; rule += 1) {
    if (!lines[rule]!.includes("|") || !RULE.test(lines[rule]!) || isShut(starts[rule]!)) continue;
    let end = rule + 1;
    while (end < lines.length && lines[end]!.includes("|")) end += 1;
    const rows = lines.slice(rule + 1, end).map(cellsOf);
    const decimals = new Map<string, string>();
    const keyOf = (column: number, unit: string) => `${column}:${unit.trim()}`;
    for (const row of rows)
      for (const [column, cell] of row.entries()) {
        const said = AMOUNT.exec(cell);
        if (said?.[4] !== undefined && isCents(said[2]!, said[4]))
          decimals.set(keyOf(column, said[2]!), said[4]);
      }
    for (const [index, row] of rows.entries())
      lines[rule + 1 + index] = row
        .map((cell, column) => {
          const said = AMOUNT.exec(cell);
          const like = said === null ? undefined : decimals.get(keyOf(column, said[2]!));
          if (said === null || said[4] !== undefined || like === undefined) return cell;
          return `${said[1]}${said[2]}${said[3]}.${"0".repeat(like.length - 1)}${said[5]}`;
        })
        .join("|");
    rule = end - 1;
  }
  return lines.join("\n");
}
