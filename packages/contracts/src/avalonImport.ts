import * as Schema from "effect/Schema";

import { AvalonCurrency } from "./avalonMoney.ts";

/**
 * Bringing clients, contacts and deals in from a spreadsheet saved as CSV: the owner level checks
 * a file with its columns, decides what Avalon can't, imports it, and can take a batch away again.
 * The file travels as base64 in the first check; the host holds it in memory for a while after
 * (`upload`) and keeps nothing of it but what it imports.
 */

export const AVALON_IMPORT_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const AVALON_IMPORT_MAX_ROWS = 50_000;
export const AVALON_IMPORT_MAX_COLUMNS = 200;

/** Where a column of the file goes; `skip` leaves it out. */
const AVALON_IMPORT_TARGETS = [
  "skip",
  "client.name",
  "client.kind",
  "client.address",
  "client.notes",
  "client.source",
  "client.tags",
  "contact.name",
  "contact.role",
  "contact.email",
  "contact.phone",
  "deal.title",
  "deal.stage",
  "deal.value",
  "deal.currency",
  "deal.expected",
  "owner",
] as const;
export const AvalonImportTarget = Schema.Literals(AVALON_IMPORT_TARGETS);
export type AvalonImportTarget = typeof AvalonImportTarget.Type;

/** How the file writes its days: 2026-04-03, 03/04/2026 as day first, or 04/03/2026 month first. */
export const AvalonImportDateFormat = Schema.Literals(["ymd", "dmy", "mdy"]);
export type AvalonImportDateFormat = typeof AvalonImportDateFormat.Type;

/** A file the host holds for the import under way, from the check that first carried it. */
export const AvalonImportUpload = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{8,64}$/)),
  /** SHA-256 of the file's bytes, in hex: the host refuses an id whose file isn't this one. */
  hash: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
});
export type AvalonImportUpload = typeof AvalonImportUpload.Type;

export const AvalonImportMapping = Schema.Struct({
  /** One per column of the file, in its order. */
  columns: Schema.Array(AvalonImportTarget).check(Schema.isMaxLength(AVALON_IMPORT_MAX_COLUMNS)),
  /** For deal values written without a currency; never assumed. */
  currency: Schema.optional(AvalonCurrency),
  /** Only disambiguates amounts with two valid readings in the chosen currency. */
  decimalMark: Schema.optional(Schema.Literals([".", ","])),
  dateFormat: Schema.optional(AvalonImportDateFormat),
});
export type AvalonImportMapping = typeof AvalonImportMapping.Type;
