import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineTransferCheck } from "@t3tools/contracts/avalonEngineTransfer";
import { msg } from "gt-i18n";

import { avalonImportKinds } from "./transfer.ts";

export const AVALON_IMPORT_FILE = {
  action: msg("Import to a Space"),
  into: msg("Choose where its rows go. Nothing is added until you say so."),
  none: msg("You can't add records to any Space."),
  loading: msg("Loading Spaces…"),
  loadFailed: msg("Couldn't load your Spaces"),
  readFailed: msg("Couldn't open that file."),
  use: (name: string) => msg`Check ${{ name }}`,
  best: msg("Best match"),
  looking: msg("Looking at its columns…"),
  unsure: msg("Nothing stands out. Choose where its rows go."),
  sum: (count: number, kind: string) => msg`${{ count }} to ${{ kind }}`,
  leftOut: (columns: string, count: number) =>
    count === 1 ? msg`${{ columns }} is left out.` : msg`${{ columns }} are left out.`,
  column: (number: number) => msg`Column ${{ number }}`,
  joins: (row: number) => msg`Same one as row ${{ row }}`,
  joinAll: msg("All are the same ones"),
  open: (space: string) => msg`Open ${{ space }}`,
  newLinks: (kind: string) => msg`${{ kind }} that aren't here yet`,
  moreNames: (names: string, count: number) => msg`${{ names }} and ${{ count }} more`,
  addLinks: (count: number) => (count === 1 ? msg("Add it too") : msg`Add all ${{ count }}`),
  linksAdded: msg("These are added along with the rows."),
  dropLinks: msg("Don't add"),
} as const;

/** A file somebody already has open here, read only once it is known where its rows go. */
export interface AvalonImportGiven {
  readonly name: string;
  /** Its bytes in base64, or why they couldn't be had. */
  readonly read: () => Promise<
    { readonly ok: true; readonly data: string } | { readonly ok: false; readonly problem: string }
  >;
}

const SHEET_ENDING = /\.(?:csv|tsv|xlsx?)$/iu;
const ENDING_OF_TYPE: Readonly<Record<string, string>> = {
  "text/csv": "csv",
  "text/comma-separated-values": "csv",
  "text/tab-separated-values": "tsv",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
};

/** The name a spreadsheet is imported under, with the ending the host reads it by; null for any other file. */
export function avalonImportFileName(file: {
  readonly name: string;
  readonly mimeType: string;
}): string | null {
  if (SHEET_ENDING.test(file.name)) return file.name;
  // Android can hand a file over under a name with no ending.
  const ending = ENDING_OF_TYPE[file.mimeType.toLowerCase().split(";", 1)[0]!.trim()];
  return ending === undefined || /\.[a-z0-9]{1,5}$/iu.test(file.name)
    ? null
    : `${file.name}.${ending}`;
}

/** The columns with something in them that go nowhere, each by its name or its place in the file. */
export const avalonImportLeftOut = (check: Pick<AvalonEngineTransferCheck, "columns">) =>
  check.columns.flatMap(({ header, index, sample, target }) =>
    target === "skip" && sample !== "" ? [{ header, number: index + 1 }] : [],
  );
/** How many go to each kind: the one asked for, then what comes in beside it. */
export const avalonImportSums = (of: {
  readonly added: number;
  readonly kindLabel: string;
  readonly beside?: AvalonEngineTransferCheck["beside"];
}) => {
  const each = [
    { count: of.added, label: of.kindLabel },
    ...(of.beside ?? []).filter((one) => one.count > 0),
  ];
  return { each, total: each.reduce((all, one) => all + one.count, 0) };
};

/** Every Space this person may add records to, and each kind of record there. */
export const avalonImportPlaces = (spaces: ReadonlyArray<AvalonEngineCard>) =>
  spaces.flatMap((space) => {
    const kinds = space.paused ? [] : avalonImportKinds(space);
    return kinds.length === 0 ? [] : [{ space, kinds }];
  });
