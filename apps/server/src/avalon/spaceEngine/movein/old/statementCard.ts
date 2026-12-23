import type { KnownRow } from "./bankList.ts";
import type { AlertCheck } from "./bankAlerts.ts";
import type { RowMatch } from "./statementMatch.ts";
import type { Statement } from "../../../work/statements/statementTable.ts";

/**
 * A statement's review card and the owner's selection on it. The card carries the first rows
 * of each section and the counts; the selection lives on the server, so Confirm applies exactly
 * what the owner chose, rows the device never loaded included.
 */

/** A bank row this statement recorded before that a fresh reading has no row for. */
export type Missing = {
  readonly key: string;
  readonly date: string | null;
  readonly amountMinor: number | null;
  readonly direction: "debit" | "credit" | null;
};

export type Review = {
  readonly statement: Statement;
  readonly format: string | null;
  readonly source: "file" | "agent";
  readonly withheldTax?: string | undefined;
  readonly known: ReadonlyMap<number, KnownRow>;
  /** Every row not already explained in Bank transactions. */
  readonly matches: ReadonlyMap<number, RowMatch>;
  readonly missing?: ReadonlyArray<Missing>;
  /** How its rows and the account's bank alerts agree, when Avalon has alerts of it. */
  readonly alerts?: AlertCheck;
};
