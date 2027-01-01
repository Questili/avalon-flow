// What fits what when an owner sets a service up, from the names and values of its first page.
import type { AvalonEngineSyncTry } from "@t3tools/contracts/avalonEngineSync";

import { clean } from "../../connections/ResultText.ts";
import { capText } from "../../text.ts";
import type { C } from "../lang.ts";
import { guessColumns } from "../transfer/columns.ts";
import { addressOf, idOf, type Page, type Row } from "./answer.ts";
import { fillable, type Reading, readRow } from "./values.ts";

const LOOKED_AT = 50;
const MOST_COLUMNS = 200;
const SAMPLES = 3;

/** "lastMovedOn" and "last_moved_on" as somebody would write them over a column. */
const nameOfWords = (key: string) =>
  key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replaceAll(/[_\-.]+/g, " ");

const shown = (value: unknown) =>
  typeof value === "string"
    ? clean(value).trim()
    : typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : "";

export const suggest = (
  c: C,
  page: Page,
  reading: Reading,
): Extract<AvalonEngineSyncTry, { readonly _tag: "rows" }> => {
  const rows = page.rows.slice(0, LOOKED_AT);
  const keys = [...new Set(rows.flatMap((row: Row) => Object.keys(row)))]
    .filter((key) => key.length > 0 && key.length <= 120)
    .slice(0, MOST_COLUMNS);
  const isId = (key: string) => {
    const ids = rows.map((row) => idOf(row, key));
    return ids.length > 0 && !ids.includes(undefined) && new Set(ids).size === ids.length;
  };
  const isAddress = (key: string) => {
    const held = rows.map((row) => row[key]).filter((value) => value != null);
    return held.length > 0 && held.every((value) => addressOf(value) !== undefined);
  };
  const id = ["id", ...keys.filter((key) => /(?:^|[_\s])id$|Id$/.test(key))].find(
    (key) => keys.includes(key) && isId(key),
  );
  const url = ["url", ...keys].find((key) => keys.includes(key) && isAddress(key));
  const left = keys.filter((key) => key !== id && key !== url);
  const guessed = guessColumns(
    left.map(nameOfWords),
    rows.map((row) => ({ cells: left.map((key) => shown(row[key])) })),
    fillable(c, reading.plan.kind),
    c,
    reading.plan.kind,
    (field, cell) => {
      const one = {
        ...reading,
        plan: { ...reading.plan, fields: [{ field: field.name, from: "v" }] },
      };
      return readRow(one, { v: cell }).no === undefined;
    },
  );
  return {
    _tag: "rows",
    count: page.rows.length,
    more: page.next !== undefined,
    columns: keys.map((key) => ({
      key,
      samples: [...new Set(rows.map((row) => shown(row[key])).filter((one) => one !== ""))]
        .slice(0, SAMPLES)
        .map((one) => capText(one, 80)),
    })),
    fits: {
      ...(id === undefined ? {} : { id }),
      ...(url === undefined ? {} : { url }),
      fields: guessed.flatMap((one) =>
        one.target === "skip" ? [] : [{ field: one.target, from: left[one.index]! }],
      ),
    },
  };
};
