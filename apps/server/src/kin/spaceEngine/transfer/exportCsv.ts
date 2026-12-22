import {
  KIN_DEFAULT_HOME_CURRENCY,
  KIN_IMPORT_MAX_ROWS,
  KinChatError,
  type KinEngineCell,
  type KinEngineColumn,
  type KinEngineRow,
  type KinEngineTransferExportFile,
  type KinEngineTransferExportInput,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { zipStream } from "../../work/zipStream.ts";
import type { C } from "../lang.ts";
import { outlinesFor } from "../service/compose.ts";
import { drawList } from "../service/pageBuilder.ts";
import { rightsOf, type Rights } from "../service/rights.ts";
import { cellOf, columnOf, mentioned, typeIn, type Lookup } from "../service/shapes.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { kindWords } from "../service/words.ts";
import type { RawRow } from "../types.ts";
import { formatCellForCsv, writeCsv } from "./csv.ts";

const PAGE_SIZE = 200;
const MAX_PAGES = Math.ceil(KIN_IMPORT_MAX_ROWS / PAGE_SIZE);
const MAX_EXPORT_BYTES = 20 * 1024 * 1024;

const notFound = new KinChatError({ reason: "not_found", message: "You can't open this." });
const tooBig = new KinChatError({
  reason: "invalid_state",
  message: "This export is too large for a single download. Filter the list and export in parts.",
});

const safeSlug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "export";

const readableColumns = (
  c: C,
  rights: Rights,
  kindName: string,
): ReadonlyArray<KinEngineColumn> => {
  const kind = c.kinds[kindName]!;
  const ordered = [
    ...(kind.d.title === undefined ? [] : [kind.d.title]),
    ...(kind.stages.length > 0 ? ["stage"] : []),
    ...Object.keys(kind.fields),
    ...Object.keys(kind.values),
  ];
  const unique = [...new Set(ordered)];
  return unique
    .filter((name) => typeIn(kind, name) !== undefined && rights.reads(kindName, name))
    .map((name) => columnOf(c, rights, kindName, name));
};

const exportKindCsv = Effect.fn("SpaceTransfer.exportKind")(function* (
  asker: SpaceAsker,
  c: C,
  rights: Rights,
  space: string,
  kindName: string,
) {
  const kind = c.kinds[kindName]!;
  const columns = readableColumns(c, rights, kindName);
  const rawRows: Array<RawRow> = [];
  let cursor: string | undefined;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = yield* asker.store.list(asker.org, asker.who, {
      kind: kindName,
      size: PAGE_SIZE,
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (answer === undefined) break;
    rawRows.push(...answer.rows);
    cursor = answer.next;
    if (cursor === undefined) break;
  }

  const ids = mentioned(c, rawRows);
  const titles =
    ids.records.size === 0
      ? new Map<string, string>()
      : yield* asker.store.titles(asker.org, asker.who, [...ids.records]);
  const people =
    ids.people.size === 0 ? new Map<string, string>() : yield* asker.people([...ids.people]);
  const lookup: Lookup = {
    titles,
    people,
    home: asker.home ?? KIN_DEFAULT_HOME_CURRENCY,
  };

  const hasCurrencyCol = kind.cur === "@";
  const headers = [...columns.map((col) => col.label), ...(hasCurrencyCol ? ["Currency"] : [])];
  const csvRows = rawRows.map((row) => [
    ...columns.map((col) => {
      const ty = typeIn(kind, col.name)!;
      const rawVal = col.name === "stage" ? row.stage : row.cells[col.name];
      const cell: KinEngineCell = cellOf(ty, rawVal, row.currency, lookup);
      return formatCellForCsv(cell, col.type);
    }),
    ...(hasCurrencyCol ? [{ text: row.currency ?? "" }] : []),
  ]);

  const label = kindWords(kindName, kind.d as { words?: unknown }).many;
  const csv = writeCsv(headers, csvRows);
  return {
    kind: kindName,
    label,
    fileName: `${safeSlug(space)}-${safeSlug(kindName)}-${asker.today}.csv`,
    rows: rawRows.length,
    csv,
  };
});

export const exportTransfer = Effect.fn("SpaceTransfer.export")(function* (
  asker: SpaceAsker,
  input: KinEngineTransferExportInput,
) {
  const company = yield* asker.store.company(asker.org);
  const outline = outlinesFor(company).find((one) => one.space === input.space);
  if (outline === undefined) return yield* notFound;
  const rights = rightsOf(company.c, asker.who);

  // Mode 1: export a single list block (respecting search, filters, sort and viewer sight).
  if (input.list !== undefined) {
    const rows: Array<KinEngineRow> = [];
    let columns: ReadonlyArray<KinEngineColumn> = [];
    let label = outline.name;
    let kindName = "";
    let cursor: string | undefined;

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const block = yield* drawList(asker, {
        space: input.space,
        screen: input.list.screen,
        block: input.list.block,
        ...(input.list.record === undefined ? {} : { record: input.list.record }),
        ...(input.list.search === undefined ? {} : { search: input.list.search }),
        ...(input.list.filters === undefined ? {} : { filters: input.list.filters }),
        ...(input.list.sort === undefined ? {} : { sort: input.list.sort }),
        ...(cursor === undefined ? {} : { cursor }),
      });
      if (block === undefined) return yield* notFound;
      if (page === 0) {
        columns = block.columns;
        label = block.label;
        kindName = block.kind;
      }
      rows.push(...block.rows);
      cursor = block.next;
      if (cursor === undefined) break;
    }

    const headers = columns.map((col) => col.label);
    const csvRows = rows.map((row) =>
      columns.map((col) => formatCellForCsv(row.cells[col.name] ?? null, col.type)),
    );
    const csv = writeCsv(headers, csvRows);
    if (Buffer.byteLength(csv, "utf8") > MAX_EXPORT_BYTES) return yield* tooBig;
    const fileName = `${safeSlug(outline.name)}-${safeSlug(label)}-${asker.today}.csv`;
    return {
      space: outline.space,
      spaceName: outline.name,
      fileName,
      files: [{ kind: kindName, label, fileName, rows: rows.length, csv }],
    };
  }

  // Mode 2: export one kind or every kind in this Space that the viewer can open.
  const targetKinds =
    input.kind !== undefined
      ? outline.kinds.includes(input.kind) && rights.opens(input.kind)
        ? [input.kind]
        : []
      : outline.kinds.filter((kind) => rights.opens(kind));

  if (targetKinds.length === 0) return yield* notFound;

  const files: Array<KinEngineTransferExportFile> = [];
  let totalBytes = 0;
  for (const kindName of targetKinds) {
    const file = yield* exportKindCsv(asker, company.c, rights, outline.name, kindName);
    totalBytes += Buffer.byteLength(file.csv, "utf8");
    if (totalBytes > MAX_EXPORT_BYTES) return yield* tooBig;
    files.push(file);
  }

  if (files.length === 1) {
    return {
      space: outline.space,
      spaceName: outline.name,
      fileName: files[0]!.fileName,
      files,
    };
  }

  const now = yield* Clock.currentTimeMillis;
  const entries = Stream.fromIterable(
    files.map((file) => ({
      name: file.fileName,
      data: Stream.make(new TextEncoder().encode(file.csv)),
    })),
  );
  const chunks = yield* Stream.runCollect(zipStream(entries, now)).pipe(
    Effect.tapError((error) =>
      Effect.logWarning("Space export zip failed", { error: String(error) }),
    ),
    Effect.mapError(
      () =>
        new KinChatError({
          reason: "unavailable",
          message: "The export archive couldn't be built. Try again.",
        }),
    ),
  );
  const zipBytes = Buffer.concat(chunks);
  return {
    space: outline.space,
    spaceName: outline.name,
    fileName: `${safeSlug(outline.name)}-${asker.today}.zip`,
    files,
    zipBase64: zipBytes.toString("base64"),
  };
});
