import {
  formatAvalonMoney,
  formatAvalonWhen,
  type AvalonCompanyProfile,
  type AvalonEnginePrintMailHint,
  type AvalonEnginePrintOption,
} from "@t3tools/contracts";

import { walk, type C, type CKind, type Node, type T } from "../lang.ts";
import type { SpaceOutline } from "../service/compose.ts";
import type { Rights } from "../service/rights.ts";
import {
  cellOf,
  isLong,
  PRIVATE,
  stageLabels,
  titleOf,
  typeIn,
  type Lookup,
} from "../service/shapes.ts";
import { kindWords, labelOf, optionLabel, readable } from "../service/words.ts";
import type { Raw, RawRow } from "../types.ts";
import { regionOf } from "../../work/region.ts";

export interface PrintPartInput {
  readonly kind: string;
  readonly label: string;
  readonly columns: ReadonlyArray<string>;
  readonly totalColumn?: string | undefined;
  readonly totalValue?: Raw | undefined;
  readonly totalCount?: number | undefined;
  readonly rows: ReadonlyArray<RawRow>;
}

export interface PrintContext {
  readonly c: C;
  readonly outlines: ReadonlyArray<SpaceOutline>;
  readonly rights: Rights;
  readonly row: RawRow;
  readonly variant: AvalonEnginePrintOption;
  readonly parts: ReadonlyArray<PrintPartInput>;
  readonly linkedRows: ReadonlyMap<string, RawRow>;
  readonly lookup: Lookup;
  readonly company: {
    readonly name: string;
    readonly profile: AvalonCompanyProfile;
    readonly logoFileName: string | null;
  };
  readonly today: string;
  readonly locale: string;
  readonly zone: string;
}

export interface PrintFieldItem {
  readonly label: string;
  readonly value: string;
}

export interface PrintTableColumn {
  readonly label: string;
  readonly align: "left" | "right";
}

export interface PrintTable {
  readonly label: string;
  readonly columns: ReadonlyArray<PrintTableColumn>;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
  readonly totalLabel?: string | undefined;
  readonly totalValue?: string | undefined;
  readonly truncatedNote?: string | undefined;
}

export interface PrintSummaryRow {
  readonly label: string;
  readonly value: string;
  readonly emphasis: boolean;
}

export interface PrintDocumentData {
  readonly heading: string;
  readonly title: string;
  readonly serial: string | null;
  readonly unnumbered: boolean;
  readonly stage: string | null;
  readonly dates: ReadonlyArray<PrintFieldItem>;
  readonly company: {
    readonly name: string;
    readonly subtitle: string | null;
    readonly address: string | null;
    readonly lines: ReadonlyArray<string>;
    readonly logo: string | null;
    readonly primaryColor: string | null;
    readonly secondaryColor: string | null;
    readonly font: string | null;
    readonly footer: string | null;
  };
  readonly party: {
    readonly label: string;
    readonly name: string;
    readonly lines: ReadonlyArray<string>;
  } | null;
  readonly fields: ReadonlyArray<PrintFieldItem>;
  readonly tables: ReadonlyArray<PrintTable>;
  readonly summary: ReadonlyArray<PrintSummaryRow>;
  readonly notes: ReadonlyArray<PrintFieldItem>;
  readonly generatedOn: string;
}

/** Print variants offered by a kind. `prints: []` turns printing off; omitted lets any kind print. */
export const printOptionsOf = (kind: CKind): ReadonlyArray<AvalonEnginePrintOption> => {
  if (kind.d.prints !== undefined) return kind.d.prints.map((id) => ({ id, label: readable(id) }));
  return [{ id: kind.name, label: kindWords(kind.name, kind.d as never).one }];
};

/** Safe PDF filename derived from the record's serial or title. */
export const printFileName = (heading: string, serial: string | null, title: string): string => {
  const stem = (serial && serial.trim() !== "" ? serial : `${heading}-${title}`)
    .trim()
    .replaceAll(/[/\\:*?"<>|]+/g, "-")
    .replaceAll(/\s+/g, "-")
    .replaceAll(/[^A-Za-z0-9._-]/g, "")
    .replaceAll(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return `${stem || "document"}.pdf`;
};

const formatIsoDay = (day: string, locale: string): string => {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (parts === null) return day;
  const ms = Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  return formatAvalonWhen(ms, "dayYear", { zone: "UTC", locale });
};

const formatDateTime = (value: string, locale: string, zone: string): string => {
  const parsed = Date.parse(
    value.endsWith("Z") || /[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`,
  );
  if (Number.isNaN(parsed)) return value;
  return formatAvalonWhen(parsed, "dayTime", { zone, locale });
};

const formatNumber = (value: number, type: Extract<T, { t: "num" }>, locale: string): string => {
  const places = type.places ?? 0;
  const text = new Intl.NumberFormat(locale, {
    maximumFractionDigits: places,
    minimumFractionDigits: places > 0 && !Number.isInteger(value) ? Math.min(2, places) : 0,
  }).format(value);
  if (!type.unit) return text;
  return type.unit === "%" ? `${text}%` : `${text} ${type.unit}`;
};

const isZeroRaw = (type: T, raw: Raw | undefined): boolean => {
  if (raw === null || raw === undefined) return true;
  if (type.t === "num") return raw === 0;
  if (type.t === "money") {
    if (typeof raw === "number") return raw === 0;
    if (typeof raw === "object" && !Array.isArray(raw))
      return Object.values(raw).every((minor) => minor === 0);
  }
  return false;
};

export const formatPrintValue = (
  kind: CKind,
  name: string,
  raw: Raw | undefined,
  currency: string | null,
  lookup: Lookup,
  locale: string,
  zone: string,
): string | null => {
  const type = typeIn(kind, name);
  if (type === undefined || raw === null || raw === undefined) return null;
  const cell = cellOf(type, raw, currency, lookup);
  if (cell === null) return null;
  switch (type.t) {
    case "money": {
      if (typeof cell !== "object" || cell._tag !== "money") return null;
      if (cell.amounts.length === 0)
        return formatAvalonMoney(0, currency ?? lookup.home, { cents: "always" });
      return cell.amounts
        .map((one) => formatAvalonMoney(one.minor, one.currency, { cents: "always" }))
        .join(" · ");
    }
    case "date": {
      if (typeof cell !== "string" || cell.trim() === "") return null;
      return type.time ? formatDateTime(cell, locale, zone) : formatIsoDay(cell, locale);
    }
    case "num":
      return typeof cell === "number" ? formatNumber(cell, type, locale) : null;
    case "choice": {
      if (typeof cell !== "string") return null;
      if (name === "stage")
        return stageLabels(kind).find((one) => one.id === cell)?.label ?? readable(cell);
      return optionLabel(cell, kind.d.fields[name] as never);
    }
    case "bool":
      return cell === true ? "Yes" : "No";
    case "link":
    case "links": {
      if (typeof cell !== "object" || cell._tag !== "links" || cell.to.length === 0) return null;
      return cell.to.map((one) => one.title).join(", ");
    }
    case "person":
    case "people": {
      if (typeof cell !== "object" || cell._tag !== "people" || cell.who.length === 0) return null;
      return cell.who.map((one) => one.name).join(", ");
    }
    case "texts": {
      if (typeof cell !== "object" || cell._tag !== "texts" || cell.texts.length === 0) return null;
      return cell.texts.join(", ");
    }
    case "file":
    case "files":
      return null;
    default: {
      const text = String(cell).trim();
      return text === "" ? null : text;
    }
  }
};

const wordsOf = (kind: CKind, name: string) => {
  const from = kind.d.fields[name] ?? kind.d.values?.[name];
  return typeof from === "object" ? (from as { words?: unknown }) : undefined;
};

/** Screen defined for a single record of `kindName`, if any Space writes one. */
export const recordScreenOf = (outlines: ReadonlyArray<SpaceOutline>, kindName: string) => {
  for (const outline of outlines)
    for (const [id, screen] of Object.entries(outline.screens))
      if (screen.of === kindName) return { outline, id, screen };
  return undefined;
};

type ScreenBlock = {
  readonly record?: ReadonlyArray<string>;
  readonly list?: string;
  readonly show?: ReadonlyArray<string>;
  readonly total?: string;
  readonly words?: unknown;
};

/** Part kinds (`part: true`) pointing at `parentKind`, with columns from the record screen if any. */
export const partSpecsOf = (
  c: C,
  outlines: ReadonlyArray<SpaceOutline>,
  rights: Rights,
  parentKind: string,
): ReadonlyArray<{
  readonly kind: string;
  readonly linkField: string;
  readonly label: string;
  readonly columns: ReadonlyArray<string>;
  readonly listId?: string | undefined;
  readonly totalColumn?: string | undefined;
}> => {
  const screen = recordScreenOf(outlines, parentKind);
  const blocks = Object.entries(screen?.screen ?? {}).flatMap(([name, held]) =>
    typeof held === "object" && held !== null ? [{ name, block: held as ScreenBlock }] : [],
  );
  const out: Array<{
    readonly kind: string;
    readonly linkField: string;
    readonly label: string;
    readonly columns: ReadonlyArray<string>;
    readonly listId?: string | undefined;
    readonly totalColumn?: string | undefined;
  }> = [];
  for (const part of Object.values(c.kinds)) {
    if (part.part?.to !== parentKind) continue;
    if (!rights.opens(part.name) || !rights.reads(part.name, part.part.field)) continue;
    const match = blocks.find(({ block }) => block.list === part.name);
    const listId =
      match && screen ? `${screen.outline.space}__${screen.id}.${match.name}` : undefined;
    const rawCols =
      match?.block.show && match.block.show.length > 0
        ? match.block.show
        : [...Object.keys(part.fields), ...Object.keys(part.values)];
    const columns = rawCols.filter((name) => {
      if (name === part.part!.field) return false;
      const type = typeIn(part, name);
      if (type === undefined || type.t === "file" || type.t === "files") return false;
      return rights.reads(part.name, name);
    });
    const totalColumn =
      match?.block.total && rights.reads(part.name, match.block.total)
        ? match.block.total
        : undefined;
    out.push({
      kind: part.name,
      linkField: part.part.field,
      label: match ? labelOf(match.name, match.block) : kindWords(part.name, part.d as never).many,
      columns,
      ...(listId === undefined ? {} : { listId }),
      ...(totalColumn === undefined ? {} : { totalColumn }),
    });
  }
  return out;
};

/** Names mentioned only in a role's `see` formula (access helpers, never meant for printing). */
const accessHelperValues = (c: C, kind: CKind): ReadonlySet<string> => {
  const seenInSee = new Set<string>();
  for (const grants of Object.values(c.roles)) {
    const grant = grants[kind.name];
    if (grant?.see)
      walk(grant.see, (node: Node) => {
        if (node.op === "value" && node.kind === kind.name) seenInSee.add(node.name);
      });
  }
  const shownInLists = new Set<string>();
  for (const list of c.lists)
    if (list.kind === kind.name) for (const col of list.show) shownInLists.add(col);
  const helpers = new Set<string>();
  for (const name of seenInSee) if (!shownInLists.has(name)) helpers.add(name);
  return helpers;
};

const companyHeaderOf = (
  name: string,
  profile: AvalonCompanyProfile,
  logoFileName: string | null,
): PrintDocumentData["company"] => {
  const legal = profile.legalName?.trim() || null;
  const trade = profile.tradeName?.trim() || null;
  const mainName = legal ?? trade ?? name;
  const subtitle = legal !== null && trade !== null && trade !== legal ? trade : null;
  const region = regionOf(profile.country);
  const taxLabel = region?.taxIdLabel ?? "Tax ID";
  const lines: Array<string> = [];
  const ids: Array<string> = [];
  if (profile.gstin) ids.push(`${taxLabel}: ${profile.gstin}`);
  if (profile.pan) ids.push(`PAN: ${profile.pan}`);
  if (ids.length > 0) lines.push(ids.join(" · "));
  if (profile.placeOfSupply) lines.push(profile.placeOfSupply);
  return {
    name: mainName,
    subtitle,
    address: profile.address?.trim() || null,
    lines,
    logo: logoFileName,
    primaryColor: profile.brand.primaryColor,
    secondaryColor: profile.brand.secondaryColor,
    font: profile.brand.font,
    footer: profile.brand.footer?.trim() || null,
  };
};

/** Builds the complete, viewer-scoped A4 print model from the definition's shape. */
export const buildPrintDocument = (
  ctx: PrintContext,
): {
  readonly data: PrintDocumentData;
  readonly fileName: string;
  readonly mail: Omit<AvalonEnginePrintMailHint, "canSend">;
} => {
  const { c, outlines, rights, row, variant, parts, linkedRows, lookup, locale, zone } = ctx;
  const kind = c.kinds[row.kind]!;
  const reads = (name: string) => rights.reads(kind.name, name) && row.cells[name] !== undefined;
  const fmt = (name: string) =>
    formatPrintValue(kind, name, row.cells[name], row.currency, lookup, locale, zone);

  const screen = recordScreenOf(outlines, kind.name);
  const screenFields = Object.values(screen?.screen ?? {}).flatMap((held) =>
    typeof held === "object" && held !== null && Array.isArray((held as ScreenBlock).record)
      ? (held as ScreenBlock).record!
      : [],
  );
  const helpers = accessHelperValues(c, kind);
  const orderedNames =
    screenFields.length > 0
      ? screenFields.filter(reads)
      : [...Object.keys(kind.fields), ...Object.keys(kind.values)].filter(
          (name) => reads(name) && !helpers.has(name),
        );

  const serialField = Object.values(kind.fields).find(
    (field) => field.d.type === "serial" && rights.reads(kind.name, field.name),
  );
  const serial =
    serialField !== undefined && typeof row.cells[serialField.name] === "string"
      ? (row.cells[serialField.name] as string).trim() || null
      : null;
  const unnumbered = serialField !== undefined && serialField.d.at !== undefined && serial === null;

  const title = titleOf(c, row, lookup);
  const stage =
    row.stage !== null && rights.reads(kind.name, "stage")
      ? (stageLabels(kind).find((one) => one.id === row.stage)?.label ?? readable(row.stage))
      : null;

  // Dates shown in the header block: readable dates from the record screen (up to 3).
  const used = new Set<string>(["stage"]);
  if (serialField) used.add(serialField.name);
  const dateCandidates = [...new Set([...orderedNames, ...Object.keys(kind.fields)])].filter(
    (name) => !used.has(name) && reads(name) && typeIn(kind, name)?.t === "date",
  );
  const dates: Array<PrintFieldItem> = [];
  for (const name of dateCandidates) {
    if (dates.length >= 3) break;
    const text = fmt(name);
    if (text === null) continue;
    dates.push({ label: labelOf(name, wordsOf(kind, name)), value: text });
    used.add(name);
  }

  // Addressee / linked party block: derived generically from the first readable link + contact fields.
  const contactAs = new Set(["address", "email", "phone", "web"]);
  const ownContactFields = Object.values(kind.fields).filter(
    (field) => field.d.as !== undefined && contactAs.has(field.d.as) && reads(field.name),
  );
  const firstLinkName = [...new Set([...orderedNames, ...Object.keys(kind.fields)])].find(
    (name) => {
      if (!reads(name)) return false;
      const type = typeIn(kind, name);
      return type?.t === "link" && typeof row.cells[name] === "string";
    },
  );
  let party: PrintDocumentData["party"] = null;
  let mailTo: string | undefined;

  // Prefer an email field directly on the record, then fall back to an openable linked record's email.
  for (const field of ownContactFields) {
    if (field.d.as === "email" && typeof row.cells[field.name] === "string") {
      const value = (row.cells[field.name] as string).trim();
      if (value.includes("@")) {
        mailTo = value;
        break;
      }
    }
  }

  if (firstLinkName !== undefined) {
    const targetId = row.cells[firstLinkName] as string;
    const partyName = lookup.titles.get(targetId) ?? PRIVATE;
    const lines: Array<string> = [];
    const seenAs = new Set<string>();
    for (const field of ownContactFields) {
      const text = fmt(field.name);
      if (text === null) continue;
      lines.push(text);
      seenAs.add(field.d.as!);
      used.add(field.name);
    }
    const targetRow = linkedRows.get(targetId);
    if (targetRow !== undefined) {
      const targetKind = c.kinds[targetRow.kind]!;
      for (const field of Object.values(targetKind.fields)) {
        if (field.d.as === undefined || !contactAs.has(field.d.as)) continue;
        if (!rights.reads(targetKind.name, field.name)) continue;
        const raw = targetRow.cells[field.name];
        const text = formatPrintValue(
          targetKind,
          field.name,
          raw,
          targetRow.currency,
          lookup,
          locale,
          zone,
        );
        if (text === null) continue;
        if (field.d.as === "email" && mailTo === undefined && text.includes("@")) mailTo = text;
        if (!seenAs.has(field.d.as)) {
          lines.push(text);
          seenAs.add(field.d.as);
        }
      }
    }
    party = { label: labelOf(firstLinkName, wordsOf(kind, firstLinkName)), name: partyName, lines };
    used.add(firstLinkName);
  } else {
    // No primary link, but check any openable linked record for an email hint if none yet.
    if (mailTo === undefined) {
      for (const targetRow of linkedRows.values()) {
        const targetKind = c.kinds[targetRow.kind]!;
        for (const field of Object.values(targetKind.fields)) {
          if (field.d.as !== "email" || !rights.reads(targetKind.name, field.name)) continue;
          const raw = targetRow.cells[field.name];
          if (typeof raw === "string" && raw.trim().includes("@")) {
            mailTo = raw.trim();
            break;
          }
        }
        if (mailTo !== undefined) break;
      }
    }
  }

  // Summary block: worked-out money values on the record screen (or kind) kept in exact order.
  const workedMoneyNames = orderedNames.filter(
    (name) =>
      !used.has(name) && kind.values[name] !== undefined && typeIn(kind, name)?.t === "money",
  );
  const summary: Array<PrintSummaryRow> = [];
  if (workedMoneyNames.length > 0) {
    const keep = workedMoneyNames.filter((name, index) => {
      if (workedMoneyNames.length <= 2) return true;
      if (index === 0 || index === workedMoneyNames.length - 1) return true;
      return !isZeroRaw(typeIn(kind, name)!, row.cells[name]);
    });
    for (const [index, name] of keep.entries()) {
      const text = fmt(name);
      if (text === null) continue;
      summary.push({
        label: labelOf(name, wordsOf(kind, name)),
        value: text,
        emphasis: keep.length === 1 || index === 0 || index === keep.length - 1,
      });
    }
    for (const name of workedMoneyNames) used.add(name);
  }

  // Long text notes and remaining scalar fields.
  const notes: Array<PrintFieldItem> = [];
  const fields: Array<PrintFieldItem> = [];
  for (const name of orderedNames) {
    if (used.has(name) || name === kind.d.title) continue;
    const type = typeIn(kind, name);
    if (type === undefined || type.t === "file" || type.t === "files") continue;
    const text = fmt(name);
    if (text === null) continue;
    const item = { label: labelOf(name, wordsOf(kind, name)), value: text };
    if (isLong(kind, name)) notes.push(item);
    else fields.push(item);
    used.add(name);
  }

  // Parts as tables: every part kind with rows renders cleanly with aligned numeric/money columns.
  const tables: Array<PrintTable> = [];
  for (const part of parts) {
    if (part.rows.length === 0 || part.columns.length === 0) continue;
    const partKind = c.kinds[part.kind]!;
    const columns: Array<PrintTableColumn> = part.columns.map((col) => {
      const type = typeIn(partKind, col);
      return {
        label: labelOf(col, wordsOf(partKind, col)),
        align: type?.t === "money" || type?.t === "num" ? "right" : "left",
      };
    });
    const rows = part.rows.map((partRow) =>
      part.columns.map(
        (col) =>
          formatPrintValue(
            partKind,
            col,
            partRow.cells[col],
            partRow.currency ?? row.currency,
            lookup,
            locale,
            zone,
          ) ?? "-",
      ),
    );
    const totalValue =
      part.totalColumn !== undefined && part.totalValue !== undefined
        ? formatPrintValue(
            partKind,
            part.totalColumn,
            part.totalValue,
            row.currency,
            lookup,
            locale,
            zone,
          )
        : null;
    const truncatedNote =
      part.totalCount !== undefined && part.totalCount > part.rows.length
        ? `Showing first ${new Intl.NumberFormat(locale).format(part.rows.length)} of ${new Intl.NumberFormat(locale).format(part.totalCount)}`
        : undefined;
    tables.push({
      label: part.label,
      columns,
      rows,
      ...(totalValue === null
        ? {}
        : {
            totalLabel: labelOf(part.totalColumn!, wordsOf(partKind, part.totalColumn!)),
            totalValue,
          }),
      ...(truncatedNote === undefined ? {} : { truncatedNote }),
    });
  }

  const data: PrintDocumentData = {
    heading: variant.label,
    title,
    serial,
    unnumbered,
    stage,
    dates,
    company: companyHeaderOf(ctx.company.name, ctx.company.profile, ctx.company.logoFileName),
    party,
    fields,
    tables,
    summary,
    notes,
    generatedOn: formatIsoDay(ctx.today, locale),
  };

  const subject =
    serial !== null
      ? `${variant.label} ${serial}${title !== serial ? `: ${title}` : ""}`
      : `${variant.label}: ${title}`;
  const mail: Omit<AvalonEnginePrintMailHint, "canSend"> = {
    ...(mailTo === undefined ? {} : { to: mailTo }),
    subject,
    body: `Please find ${variant.label.toLowerCase()} ${serial ?? title} attached.`,
  };

  return { data, fileName: printFileName(variant.label, serial, title), mail };
};
