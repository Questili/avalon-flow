import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineStatementTableInput } from "@t3tools/contracts/avalonEngineFeeds";
import type {
  AvalonEngineTransferApplyInput,
  AvalonEngineTransferCheckInput,
  AvalonEngineTransferExport,
  AvalonEngineTransferExportFile,
  AvalonEngineTransferExportInput,
  AvalonEngineTransferFitInput,
  AvalonEngineTransferRunsInput,
  AvalonEngineTransferUndoInput,
} from "@t3tools/contracts/avalonEngineTransfer";
import type * as Atom from "effect/reactivity/Atom";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createAvalonRpcCommand } from "../avalonAccess.ts";
import type { AvalonEngineListPlace } from "./hooks.ts";
import { avalonViewNarrowed, avalonViewQuery, type AvalonViewQuery } from "./lists.ts";
import { avalonPrintBytes } from "./prints.ts";

/** Bringing records into a Space from a spreadsheet, taking that back, and taking records out. */
export function makeAvalonEngineTransferClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  return {
    check: createAvalonRpcCommand<
      R,
      ER,
      "avalon.engine.transfer.check",
      AvalonEngineTransferCheckInput
    >(runtime, { label: "avalon:engine:transfer:check", tag: "avalon.engine.transfer.check" }),
    apply: createAvalonRpcCommand<
      R,
      ER,
      "avalon.engine.transfer.apply",
      AvalonEngineTransferApplyInput
    >(runtime, { label: "avalon:engine:transfer:apply", tag: "avalon.engine.transfer.apply" }),
    fit: createAvalonRpcCommand<R, ER, "avalon.engine.transfer.fit", AvalonEngineTransferFitInput>(
      runtime,
      {
        label: "avalon:engine:transfer:fit",
        tag: "avalon.engine.transfer.fit",
      },
    ),
    runs: createAvalonRpcCommand<
      R,
      ER,
      "avalon.engine.transfer.runs",
      AvalonEngineTransferRunsInput
    >(runtime, { label: "avalon:engine:transfer:runs", tag: "avalon.engine.transfer.runs" }),
    undo: createAvalonRpcCommand<
      R,
      ER,
      "avalon.engine.transfer.undo",
      AvalonEngineTransferUndoInput
    >(runtime, { label: "avalon:engine:transfer:undo", tag: "avalon.engine.transfer.undo" }),
    statement: createAvalonRpcCommand<
      R,
      ER,
      "avalon.engine.statementTable",
      AvalonEngineStatementTableInput
    >(runtime, { label: "avalon:engine:statementTable", tag: "avalon.engine.statementTable" }),
    exportCsv: createAvalonRpcCommand<
      R,
      ER,
      "avalon.engine.transfer.export",
      AvalonEngineTransferExportInput
    >(runtime, { label: "avalon:engine:transfer:export", tag: "avalon.engine.transfer.export" }),
  };
}

/** The kinds of record this person may bring in. */
export const avalonImportKinds = (space: Pick<AvalonEngineCard, "kinds">) =>
  space.kinds.filter((one) => one.add === true);

/** The Spaces an import opened from this one can go to: itself, and those inside it. */
export const avalonImportSpaces = (
  space: AvalonEngineCard,
  all: ReadonlyArray<AvalonEngineCard>,
): ReadonlyArray<AvalonEngineCard> => {
  // A page's own card also lists what it borrows from other Spaces, which rows can't go to by it.
  const own = all.find((one) => one.space === space.space) ?? space;
  return [own, ...all.filter((one) => one.inside?.space === space.space)];
};

/** One list to export, as its reader has it on screen. */
export interface AvalonExportList {
  readonly label: string;
  readonly ask: NonNullable<AvalonEngineTransferExportInput["list"]>;
  /** Only some of its records: a search or a filter is on. */
  readonly narrowed: boolean;
}

export function avalonExportList(
  place: AvalonEngineListPlace,
  block: { readonly id: string; readonly label: string },
  query: AvalonViewQuery,
): AvalonExportList {
  const { search, filters, sort } = avalonViewQuery(query);
  return {
    label: block.label,
    ask: {
      screen: place.screen,
      block: block.id,
      ...(place.record === undefined ? {} : { record: place.record }),
      ...(search === undefined ? {} : { search }),
      ...(filters === undefined ? {} : { filters }),
      ...(sort === undefined ? {} : { sort }),
    },
    narrowed: avalonViewNarrowed(query),
  };
}

export interface AvalonSavedFile {
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

/** The mark in front is how a spreadsheet knows the letters are UTF-8. */
export const avalonCsvFile = (
  file: Pick<AvalonEngineTransferExportFile, "fileName" | "csv">,
): AvalonSavedFile => ({
  name: file.fileName,
  mimeType: "text/csv",
  bytes: new TextEncoder().encode(`\uFEFF${file.csv}`),
});

/** What an export is saved as: its one spreadsheet, or a ZIP of them all. */
export function avalonExportFile(answer: AvalonEngineTransferExport): AvalonSavedFile {
  if (answer.zipBase64 !== undefined)
    return {
      name: answer.fileName,
      mimeType: "application/zip",
      bytes: avalonPrintBytes(answer.zipBase64),
    };
  return avalonCsvFile(answer.files[0] ?? { fileName: answer.fileName, csv: "" });
}
