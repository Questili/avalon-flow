import type {
  KinEngineCard,
  KinEngineStatementTableInput,
  KinEngineTransferApplyInput,
  KinEngineTransferCheckInput,
  KinEngineTransferExport,
  KinEngineTransferExportFile,
  KinEngineTransferExportInput,
  KinEngineTransferFitInput,
  KinEngineTransferRunsInput,
  KinEngineTransferUndoInput,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import { createKinRpcCommand } from "../kinAccess.ts";
import type { KinEngineListPlace } from "./hooks.ts";
import { kinViewNarrowed, kinViewQuery, type KinViewQuery } from "./lists.ts";
import { kinPrintBytes } from "./prints.ts";

/** Bringing records into a Space from a spreadsheet, taking that back, and taking records out. */
export function makeKinEngineTransferClient<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  return {
    check: createKinRpcCommand<R, ER, "kin.engine.transfer.check", KinEngineTransferCheckInput>(
      runtime,
      { label: "kin:engine:transfer:check", tag: "kin.engine.transfer.check" },
    ),
    apply: createKinRpcCommand<R, ER, "kin.engine.transfer.apply", KinEngineTransferApplyInput>(
      runtime,
      { label: "kin:engine:transfer:apply", tag: "kin.engine.transfer.apply" },
    ),
    fit: createKinRpcCommand<R, ER, "kin.engine.transfer.fit", KinEngineTransferFitInput>(runtime, {
      label: "kin:engine:transfer:fit",
      tag: "kin.engine.transfer.fit",
    }),
    runs: createKinRpcCommand<R, ER, "kin.engine.transfer.runs", KinEngineTransferRunsInput>(
      runtime,
      { label: "kin:engine:transfer:runs", tag: "kin.engine.transfer.runs" },
    ),
    undo: createKinRpcCommand<R, ER, "kin.engine.transfer.undo", KinEngineTransferUndoInput>(
      runtime,
      { label: "kin:engine:transfer:undo", tag: "kin.engine.transfer.undo" },
    ),
    statement: createKinRpcCommand<
      R,
      ER,
      "kin.engine.statementTable",
      KinEngineStatementTableInput
    >(runtime, { label: "kin:engine:statementTable", tag: "kin.engine.statementTable" }),
    exportCsv: createKinRpcCommand<
      R,
      ER,
      "kin.engine.transfer.export",
      KinEngineTransferExportInput
    >(runtime, { label: "kin:engine:transfer:export", tag: "kin.engine.transfer.export" }),
  };
}

/** The kinds of record this person may bring in. */
export const kinImportKinds = (space: Pick<KinEngineCard, "kinds">) =>
  space.kinds.filter((one) => one.add === true);

/** The Spaces an import opened from this one can go to: itself, and those inside it. */
export const kinImportSpaces = (
  space: KinEngineCard,
  all: ReadonlyArray<KinEngineCard>,
): ReadonlyArray<KinEngineCard> => {
  // A page's own card also lists what it borrows from other Spaces, which rows can't go to by it.
  const own = all.find((one) => one.space === space.space) ?? space;
  return [own, ...all.filter((one) => one.inside?.space === space.space)];
};

/** One list to export, as its reader has it on screen. */
export interface KinExportList {
  readonly label: string;
  readonly ask: NonNullable<KinEngineTransferExportInput["list"]>;
  /** Only some of its records: a search or a filter is on. */
  readonly narrowed: boolean;
}

export function kinExportList(
  place: KinEngineListPlace,
  block: { readonly id: string; readonly label: string },
  query: KinViewQuery,
): KinExportList {
  const { search, filters, sort } = kinViewQuery(query);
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
    narrowed: kinViewNarrowed(query),
  };
}

export interface KinSavedFile {
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

/** The mark in front is how a spreadsheet knows the letters are UTF-8. */
export const kinCsvFile = (
  file: Pick<KinEngineTransferExportFile, "fileName" | "csv">,
): KinSavedFile => ({
  name: file.fileName,
  mimeType: "text/csv",
  bytes: new TextEncoder().encode(`\uFEFF${file.csv}`),
});

/** What an export is saved as: its one spreadsheet, or a ZIP of them all. */
export function kinExportFile(answer: KinEngineTransferExport): KinSavedFile {
  if (answer.zipBase64 !== undefined)
    return {
      name: answer.fileName,
      mimeType: "application/zip",
      bytes: kinPrintBytes(answer.zipBase64),
    };
  return kinCsvFile(answer.files[0] ?? { fileName: answer.fileName, csv: "" });
}
