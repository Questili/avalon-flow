import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type { AvalonEngineColumn, AvalonEngineListBlock } from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineTransferExportFile,
  AvalonEngineTransferExportInput,
} from "@t3tools/contracts/avalonEngineTransfer";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

import { zipStream } from "../../work/zipStream.ts";
import type { C, CKind } from "../lang.ts";
import { exportVersion, outlinesFor } from "../service/compose.ts";
import { rightsOf, type Rights } from "../service/rights.ts";
import { cellOf, columnOf, mentioned, typeIn, type Lookup } from "../service/shapes.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { kindWords } from "../service/words.ts";
import type { Company, RawRow } from "../types.ts";
import type { SpaceViews } from "../views/SpaceViews.ts";
import { csvLines, formatCellForCsv, writeCsv } from "./csv.ts";

const PAGE_SIZE = 2000;
const MAX_EXPORT_BYTES = 20 * 1024 * 1024;

const notFound = new AvalonChatError({ reason: "not_found", message: "You can't open this." });
const tooBig = new AvalonChatError({
  reason: "invalid_state",
  message: "This export is too large for a single download. Filter the list and export in parts.",
});

const moved = new AvalonChatError({
  reason: "invalid_state",
  message: "A Space changed during the export. Export it again.",
});

/** Adds up what a download holds as it is read, so one too large is refused, never cut short. */
const measured = () => {
  let bytes = 0;
  return (csv: string) => {
    bytes += Buffer.byteLength(csv, "utf8") + 2;
    return bytes <= MAX_EXPORT_BYTES;
  };
};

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
): ReadonlyArray<AvalonEngineColumn> => {
  const kind = c.kinds[kindName]!;
  const ordered = [
    ...kind.title,
    ...(kind.stages.length > 0 ? ["stage"] : []),
    ...Object.keys(kind.fields),
    ...Object.keys(kind.values),
  ];
  const unique = [...new Set(ordered)];
  return unique
    .filter((name) => typeIn(kind, name) !== undefined && rights.reads(kindName, name))
    .map((name) => columnOf(c, rights, kindName, name));
};

/**
 * The company's currency, for a column that holds only that. Its amounts are then numbers a
 * spreadsheet can add up, and its heading says the currency once.
 */
const homeMoney = (asker: SpaceAsker, kind: CKind | undefined, column: string) => {
  const type = kind === undefined ? undefined : typeIn(kind, column);
  const home = asker.home ?? AVALON_NO_CURRENCY;
  return type?.t === "money" && type.cur === "home" && home !== AVALON_NO_CURRENCY ? home : null;
};
const headOf = (label: string, currency: string | null) =>
  currency === null ? label : `${label} (${currency})`;

/** Every record of a kind this person can open, a page at a time, in the order of its own list. */
export const recordPages = (asker: SpaceAsker, company: Company, kindName: string) => {
  const version = exportVersion(company, kindName);
  return Stream.paginate(undefined as string | undefined, (cursor) =>
    asker.store
      .list(asker.org, asker.who, {
        exportVersion: version,
        kind: kindName,
        size: PAGE_SIZE,
        ...(cursor === undefined ? {} : { cursor }),
      })
      .pipe(
        Effect.flatMap((page) =>
          page === undefined
            ? Effect.fail(moved)
            : Effect.succeed([
                page.rows.length === 0 ? [] : [page.rows],
                Option.fromUndefinedOr(page.next),
              ] as const),
        ),
      ),
  );
};

/** A kind's records as CSV: the line of labels, then each page's lines. `ids` puts each record's id first. */
export const kindCsv = (
  asker: SpaceAsker,
  company: Company,
  rights: Rights,
  kindName: string,
  ids = false,
): Stream.Stream<
  { readonly csv: string; readonly rows: number },
  SqlError.SqlError | AvalonChatError
> => {
  const { c } = company;
  const kind = c.kinds[kindName]!;
  const columns = readableColumns(c, rights, kindName);
  const own = kind.cur === "@";
  const money = columns.map((col) => homeMoney(asker, kind, col.name));
  const heads = columns.map((col, at) => headOf(col.label, money[at]!));
  const head = writeCsv([...(ids ? ["Id"] : []), ...heads, ...(own ? ["Currency"] : [])], []);
  return Stream.make({ csv: head, rows: 0 }).pipe(
    Stream.concat(
      recordPages(asker, company, kindName).pipe(
        Stream.mapEffect((rows) =>
          Effect.map(lookupFor(asker, c, rows), (lookup) => ({
            csv: csvLines(
              rows.map((row) => [
                ...(ids ? [{ text: row.id }] : []),
                ...columns.map((col, at) => {
                  const held = col.name === "stage" ? row.stage : row.cells[col.name];
                  const cell = cellOf(typeIn(kind, col.name)!, held, row.currency, lookup);
                  return formatCellForCsv(cell, col.type, money[at] ?? (own ? row.currency : null));
                }),
                ...(own ? [{ text: row.currency ?? "" }] : []),
              ]),
            ),
            rows: rows.length,
          })),
        ),
      ),
    ),
  );
};

const exportKindCsv = Effect.fn("SpaceTransfer.exportKind")(function* (
  asker: SpaceAsker,
  company: Company,
  rights: Rights,
  space: string,
  kindName: string,
  fits: ReturnType<typeof measured>,
) {
  const parts: Array<string> = [];
  let rows = 0;
  yield* kindCsv(asker, company, rights, kindName).pipe(
    Stream.runForEach((page) =>
      Effect.suspend(() => {
        if (page.rows > 0 && !fits(page.csv)) return Effect.fail(tooBig);
        parts.push(page.csv);
        rows += page.rows;
        return Effect.void;
      }),
    ),
  );
  return {
    kind: kindName,
    label: labelOfKind(company.c, kindName),
    fileName: `${safeSlug(space)}-${safeSlug(kindName)}-${asker.today}.csv`,
    rows,
    csv: parts.join("\r\n"),
  };
});

/** What a kind's records are called together, such as Clients. */
export const labelOfKind = (c: C, kindName: string) =>
  kindWords(kindName, c.kinds[kindName]!.d as { words?: unknown }).many;

export const lookupFor = Effect.fnUntraced(function* (
  asker: SpaceAsker,
  c: C,
  rows: ReadonlyArray<RawRow>,
) {
  const ids = mentioned(c, rows);
  const lookup: Lookup = {
    titles: yield* asker.store.titles(asker.org, asker.who, [...ids.records]),
    people: yield* asker.people([...ids.people]),
    files: yield* asker.store.files(asker.org, [...ids.files]),
    home: asker.home ?? AVALON_NO_CURRENCY,
  };
  return lookup;
});

export const exportTransfer = Effect.fn("SpaceTransfer.export")(function* (
  asker: SpaceAsker,
  input: AvalonEngineTransferExportInput,
  /** What draws the list on screen, so an export holds what its reader narrowed it to. */
  read: SpaceViews["Service"]["query"],
) {
  const company = yield* asker.store.company(asker.org);
  const outline = outlinesFor(company).find((one) => one.space === input.space);
  if (outline === undefined) return yield* notFound;
  const rights = rightsOf(company.c, asker.who);

  // Mode 1: export a single list block (respecting search, filters, sort and viewer sight).
  if (input.list !== undefined) {
    const fits = measured();
    const parts: Array<string> = [];
    let label = outline.name;
    let kindName = "";
    let count = 0;
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const { block }: { readonly block: AvalonEngineListBlock } = yield* read(asker, {
        orgId: input.orgId,
        size: PAGE_SIZE,
        group: null,
        space: input.space,
        screen: input.list.screen,
        block: input.list.block,
        ...(input.list.record === undefined ? {} : { record: input.list.record }),
        ...(input.list.search === undefined ? {} : { search: input.list.search }),
        ...(input.list.filters === undefined ? {} : { filters: input.list.filters }),
        ...(input.list.sort === undefined ? {} : { sort: input.list.sort }),
        ...(cursor === undefined ? {} : { cursor }),
      });
      const { columns, rows } = block;
      // View cursors cover the entire company. A changed filter can restart on a different row.
      if ((yield* asker.store.company(asker.org)).definition !== company.definition)
        return yield* moved;
      if (seen.has(rows[0]?.id ?? "")) return yield* moved;
      for (const row of rows) seen.add(row.id);
      if (parts.length === 0) {
        label = block.label;
        kindName = block.kind;
        parts.push(
          writeCsv(
            columns.map((col) =>
              headOf(col.label, homeMoney(asker, company.c.kinds[block.kind], col.name)),
            ),
            [],
          ),
        );
      }
      const csv = csvLines(
        rows.map((row) =>
          columns.map((col) =>
            formatCellForCsv(
              row.cells[col.name] ?? null,
              col.type,
              homeMoney(asker, company.c.kinds[block.kind], col.name),
            ),
          ),
        ),
      );
      if (!fits(csv)) return yield* tooBig;
      if (rows.length > 0) parts.push(csv);
      count += rows.length;
      cursor = block.next;
    } while (cursor !== undefined);
    const csv = parts.join("\r\n");
    const fileName = `${safeSlug(outline.name)}-${safeSlug(label)}-${asker.today}.csv`;
    return {
      space: outline.space,
      spaceName: outline.name,
      fileName,
      files: [{ kind: kindName, label, fileName, rows: count, csv }],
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

  const fits = measured();
  const files: ReadonlyArray<AvalonEngineTransferExportFile> = yield* Effect.forEach(
    targetKinds,
    (kindName) => exportKindCsv(asker, company, rights, outline.name, kindName, fits),
  );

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
        new AvalonChatError({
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
