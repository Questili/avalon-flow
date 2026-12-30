import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineStatementTable } from "@t3tools/contracts/avalonEngineFeeds";
import type { AvalonEngineTransferField } from "@t3tools/contracts/avalonEngineTransfer";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import type { Statement } from "../../work/statements/statementTable.ts";
import type { FileOutcome } from "../../work/statements/statementFiles.ts";
import { readIsolated } from "../../work/statements/statementReader.ts";
import { formatMinorExact } from "../transfer/csv.ts";

type Tab = Extract<FileOutcome, { readonly _tag: "sheet" }>["tabs"][number];
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const HEADERS = [
  "Date",
  "Details",
  "Reference",
  "Amount",
  "In or out",
  "Money in",
  "Money out",
  "Change",
  "Balance",
  "Currency",
  "Account",
  "Bank",
];

const csvOf = (rows: ReadonlyArray<ReadonlyArray<string>>) =>
  rows.map((row) => row.map((value) => `"${value.replaceAll('"', '""')}"`).join(",")).join("\n");

/** One line a row, every way an amount can be asked for beside it, so the owner maps the one wanted. */
export const statementCsv = (statement: Statement) => {
  const { currency } = statement;
  const lines = statement.rows.map((row) => {
    const amount = formatMinorExact(row.amountMinor, currency);
    const into = row.direction === "credit";
    return [
      row.date,
      row.description,
      row.reference ?? "",
      amount,
      into ? "In" : "Out",
      into ? amount : "",
      into ? "" : amount,
      into ? amount : `-${amount}`,
      row.balanceMinor === null ? "" : formatMinorExact(row.balanceMinor, currency),
      // Left open when the file doesn't prove it, so the person says which.
      statement.currencyChoice === undefined ? currency : "",
      statement.account ?? "",
      statement.bank ?? "",
    ];
  });
  return csvOf([HEADERS, ...lines]);
};

const amounts = HEADERS.flatMap((header, index) =>
  ["Amount", "Money in", "Money out", "Change", "Balance"].includes(header) ? [index] : [],
);
const prepared = (statement: Statement) => ({
  csv: statementCsv(statement),
  numberColumns: [[], ...statement.rows.map(() => amounts)],
  said:
    statement.currencyChoice === undefined
      ? statement.check.line
      : `${statement.check.line} The file doesn't state its currency. Check the currency before importing.`,
});

/**
 * A plain CSV stays a sheet unless it balances, or its balances contradict each other, which has to
 * be said, and the destination takes money in both directions.
 */
export const takesStatement = (fields: ReadonlyArray<AvalonEngineTransferField>) =>
  fields.some((field) => field.kind === "money") &&
  fields.some((field) => field.kind === "date") &&
  fields.some((field) =>
    ["in", "out"].every((id) => field.choices?.some((choice) => choice.id === id)),
  );

export const bankCsv = Effect.fn("SpaceFeeds.bankCsv")(function* (
  bytes: Uint8Array,
  home: string,
  mappingWidth?: number,
) {
  // An explicit mapping to the original columns is not a mapping to the statement export.
  if (mappingWidth !== undefined && mappingWidth !== HEADERS.length) return undefined;
  const read = yield* readIsolated(bytes, home);
  return read._tag === "read" &&
    (read.statement.check.status === "adds_up" || read.statement.balancesDiffer)
    ? prepared(read.statement)
    : undefined;
});

export const readStatementTable = Effect.fn("SpaceFeeds.statementTable")(function* <E, R>(
  bytes: Uint8Array,
  home: string,
  password: Redacted.Redacted<string> | undefined,
  sheet: string | undefined,
  /** Says which sheet of several is wanted, by the top of each. */
  pick: (tabs: ReadonlyArray<Tab>) => Effect.Effect<string | undefined, E, R>,
  decimalMark?: "." | ",",
) {
  let outcome = yield* readIsolated(bytes, home, password, undefined, sheet, decimalMark);
  if (outcome._tag === "sheet" && sheet === undefined && outcome.tabs.length > 1) {
    const wanted = yield* pick(outcome.tabs);
    if (wanted !== undefined && wanted !== outcome.sheet)
      outcome = yield* readIsolated(bytes, home, password, undefined, wanted);
  }
  switch (outcome._tag) {
    case "needs_password":
      return { _tag: "password", wrong: false } satisfies AvalonEngineStatementTable;
    case "wrong_password":
      return { _tag: "password", wrong: true } satisfies AvalonEngineStatementTable;
    case "unreadable":
      return yield* invalid(outcome.reason);
    case "scanned":
      return yield* invalid(
        "This file is a scan, so its rows can't be read. Download it from the bank as CSV or Excel.",
      );
    case "sheet":
      return {
        _tag: "table",
        csv: csvOf(outcome.rows),
        numberColumns: outcome.numberColumns,
        rows: outcome.rows.length - 1,
        ...(outcome.sheet === null ? {} : { sheet: outcome.sheet }),
        ...(outcome.sheets.length > 1 ? { sheets: outcome.sheets } : {}),
      } satisfies AvalonEngineStatementTable;
    case "read": {
      const { statement } = outcome;
      if (statement.rows.length === 0) return yield* invalid("This file has no rows.");
      if (statement.check.status === "off")
        return yield* invalid(
          `${statement.check.line} Some rows may be read wrong, so none were taken. Download it from the bank as CSV or Excel.`,
        );
      return {
        _tag: "table",
        ...prepared(statement),
        ...(outcome.sheet
          ? { sheet: outcome.sheet, sheets: outcome.sheets ?? [outcome.sheet] }
          : {}),
        rows: statement.rows.length,
        currency: statement.currency,
      } satisfies AvalonEngineStatementTable;
    }
  }
});
