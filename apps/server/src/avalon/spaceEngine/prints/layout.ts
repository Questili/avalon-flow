// layout.ts: one record as a page. What a kind says its page holds is laid out as said; guess.ts does the rest.
import type {
  AvalonEnginePrintMailHint,
  AvalonEnginePrintResult,
  AvalonEnginePrintOption,
} from "@t3tools/contracts/avalonEnginePrints";
import type { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import { numberLocaleOf, paperOf, regionOf, regionWords } from "@t3tools/contracts/avalonRegion";

import { amountInWords } from "../../gendocs/compute.ts";
import { companyDetailValue, type CompanyDetails } from "../companyDetails.ts";
import type { C, CKind } from "../lang.ts";
import type { SpaceOutline } from "../service/compose.ts";
import type { Rights } from "../service/rights.ts";
import { cellOf, PRIVATE, titleOf, typeIn, type Lookup } from "../service/shapes.ts";
import { labelOf, partLabel } from "../service/words.ts";
import { withStateCode } from "../textShapes.ts";
import type { Raw, RawRow } from "../types.ts";
import { formatPrintValue, saysNothing } from "./format.ts";
import { guessed } from "./guess.ts";
import {
  companyDetailOf,
  isEach,
  lineOf,
  linkingField,
  printsOf,
  type PrintDef,
  type PrintLine,
  type PrintLineDef,
} from "./words.ts";

/** Records of one kind that go on the page: what to read, and how each column is told. */
export interface PrintListSpec {
  /** What its kind's page calls it. */
  readonly name?: string | undefined;
  readonly kind: string;
  readonly linkField: string;
  readonly label: string;
  readonly columns: ReadonlyArray<PrintLine>;
  readonly listId?: string | undefined;
  readonly sort?: { readonly name: string; readonly down: boolean } | undefined;
  readonly totalColumn?: string | undefined;
  readonly none?: Readonly<Record<string, string>> | undefined;
}
export interface PrintListRows extends PrintListSpec {
  readonly rows: ReadonlyArray<RawRow>;
  readonly totalValue?: Raw | undefined;
}

export interface PrintContext {
  readonly c: C;
  readonly outlines: ReadonlyArray<SpaceOutline>;
  readonly rights: Rights;
  readonly row: RawRow;
  readonly variant: AvalonEnginePrintOption;
  readonly lists: ReadonlyArray<PrintListRows>;
  readonly linkedRows: ReadonlyMap<string, RawRow>;
  /** What the one who gets its invoices has for an address, when nothing above says one. */
  readonly contactAddress?: Raw | undefined;
  readonly lookup: Lookup;
  readonly company: {
    /** Null until anyone has said what it is called. */
    readonly name: string | null;
    readonly profile: AvalonCompanyProfile;
    readonly details: CompanyDetails;
    readonly logoFileName: string | null;
  };
  readonly today: string;
  readonly locale: string;
  readonly zone: string;
  /** Whole amounts without their zero decimals, as the page's look may ask. */
  readonly whole: boolean;
}

export interface PrintItem {
  readonly label: string;
  readonly value: string;
}
export interface PrintTable {
  readonly label: string;
  readonly columns: ReadonlyArray<{ readonly label: string; readonly align: "left" | "right" }>;
  /** The column that takes the room the others leave. */
  readonly wide: number;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
  readonly total?: PrintItem | undefined;
}
export interface PrintTotal extends PrintItem {
  readonly big: boolean;
}

/** What the record itself puts on the page, said by its kind or guessed. */
export interface PrintBody {
  readonly heading: string;
  /** What the record is called, where its number and lines don't say. */
  readonly title: string | null;
  readonly stamp: string | null;
  readonly dates: ReadonlyArray<PrintItem>;
  readonly party: {
    readonly label: string;
    readonly name: string;
    readonly lines: ReadonlyArray<string>;
  } | null;
  readonly facts: ReadonlyArray<PrintItem>;
  readonly tables: ReadonlyArray<PrintTable>;
  readonly totals: ReadonlyArray<PrintTotal>;
  readonly inWords: PrintItem | null;
  /** Lists that stand below the totals. */
  readonly below: ReadonlyArray<PrintTable>;
  readonly notes: ReadonlyArray<PrintItem>;
  readonly foot: string | null;
  readonly printedOn: string | null;
}
export interface PrintDocumentData extends PrintBody {
  readonly serial: string | null;
  readonly unnumbered: boolean;
  readonly company: {
    readonly name: string;
    readonly subtitle: string | null;
    readonly address: ReadonlyArray<string>;
    readonly lines: ReadonlyArray<string>;
    readonly logo: string | null;
    readonly primaryColor: string | null;
    readonly secondaryColor: string | null;
    readonly font: string | null;
    readonly footer: string | null;
  };
  readonly pay: ReadonlyArray<string>;
  /** Whom someone signs for, with room above the line. */
  readonly sign: string | null;
  readonly paper: string;
}

/** Safe PDF filename derived from the record's serial or title. */
const printFileName = (heading: string, serial: string | null, title: string): string => {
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

const linesOf = (text: string | null | undefined): ReadonlyArray<string> =>
  (text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** The lists a page says it holds, each with how its records belong to this one. */
export const saidLists = (c: C, kind: CKind, said: PrintDef): ReadonlyArray<PrintListSpec> =>
  Object.entries(said.lists ?? {}).flatMap(([name, one]) => {
    const linkField = linkingField(c.kinds[one.list]!, kind.name);
    return linkField === undefined
      ? []
      : [
          {
            name,
            kind: one.list,
            linkField,
            label: labelOf(name, one),
            columns: one.show.map(lineOf),
            ...(one.sort === undefined
              ? {}
              : { sort: { name: one.sort.replace(/^-/, ""), down: one.sort.startsWith("-") } }),
            ...(one.none === undefined ? {} : { none: one.none }),
          },
        ];
  });

export type Printing = ReturnType<typeof printing>;
/** What both ways of laying out a page read the record with. */
const printing = (ctx: PrintContext) => {
  const { c, rights, row, lookup, locale, zone } = ctx;
  const numberLocale = numberLocaleOf(ctx.company.details.country) ?? locale;
  const kind = c.kinds[row.kind]!;
  const reads = (name: string) => rights.reads(kind.name, name) && row.cells[name] !== undefined;
  const say = (name: string): string | null => {
    if (!reads(name)) return null;
    const type = typeIn(kind, name);
    const text = formatPrintValue(
      kind,
      name,
      row.cells[name],
      row.currency,
      lookup,
      locale,
      zone,
      ctx.whole,
      numberLocale,
    );
    return (type?.t === "link" || type?.t === "links") && text === PRIVATE ? null : text;
  };
  /** Whether it is blank or comes to nothing. */
  const isEmpty = (name: string) => saysNothing(typeIn(kind, name)!, row.cells[name]);

  const serialField = Object.values(kind.fields).find(
    (field) => field.d.type === "serial" && rights.reads(kind.name, field.name),
  );
  const held = serialField === undefined ? undefined : row.cells[serialField.name];
  const serial = typeof held === "string" ? held.trim() || null : null;

  const table = (list: PrintListRows): PrintTable | undefined => {
    const of = c.kinds[list.kind]!;
    const itself = list.rows.length === 0 ? list.none : undefined;
    const said = itself
      ? [
          list.columns.map(({ show }) => {
            const from = itself[show];
            return from === undefined || isEmpty(from) ? undefined : (say(from) ?? undefined);
          }),
        ]
      : list.rows.map((one) =>
          list.columns.map(({ show }) =>
            saysNothing(typeIn(of, show)!, one.cells[show])
              ? undefined
              : (formatPrintValue(
                  of,
                  show,
                  one.cells[show],
                  one.currency ?? row.currency,
                  lookup,
                  locale,
                  zone,
                  ctx.whole,
                  numberLocale,
                ) ?? undefined),
          ),
        );
    // A column no row has anything in says nothing to whoever reads the page.
    const kept = list.columns.flatMap((_, at) =>
      said.some((cells) => cells[at] !== undefined) ? [at] : [],
    );
    if (kept.length === 0) return undefined;
    const typeAt = (at: number) => typeIn(of, list.columns[at]!.show)!;
    /** Something left out of one row while others say it: its nothing is worth a figure. */
    const nothing = (cells: number, at: number) => {
      const raw = itself ? undefined : list.rows[cells]!.cells[list.columns[at]!.show];
      return raw === undefined || raw === null
        ? ""
        : (formatPrintValue(
            of,
            list.columns[at]!.show,
            raw,
            list.rows[cells]!.currency ?? row.currency,
            lookup,
            locale,
            zone,
            ctx.whole,
            numberLocale,
          ) ?? "");
    };
    const total =
      list.totalColumn === undefined || list.totalValue === undefined
        ? null
        : formatPrintValue(
            of,
            list.totalColumn,
            list.totalValue,
            row.currency,
            lookup,
            locale,
            zone,
            ctx.whole,
            numberLocale,
          );
    return {
      label: list.label,
      columns: kept.map((at) => {
        const line = list.columns[at]!;
        const { t } = typeAt(at);
        return {
          label: line.words === undefined ? partLabel(of, line.show) : labelOf(line.show, line),
          align: t === "money" || t === "num" ? "right" : "left",
        };
      }),
      wide: Math.max(
        0,
        kept.findIndex((at) => typeAt(at).t === "text"),
      ),
      rows: said.map((cells, one) => kept.map((at) => cells[at] ?? nothing(one, at))),
      ...(total === null
        ? {}
        : { total: { label: partLabel(of, list.totalColumn!), value: total } }),
    };
  };
  return { ctx, kind, reads, say, isEmpty, serialField, serial, table, numberLocale };
};

const said = (page: Printing, print: PrintDef): PrintBody => {
  const { ctx, kind, say, isEmpty, numberLocale } = page;
  const { row, lookup, locale, zone } = ctx;
  const { details } = ctx.company;
  type Told = {
    readonly kind: CKind;
    readonly say: (name: string) => string | null;
    readonly isEmpty: (name: string) => boolean;
  };
  const own: Told = { kind, say, isEmpty };
  const told = ({ kind: of, ...at }: Told, line: PrintLine) => {
    const detail = line.called === undefined ? undefined : companyDetailOf(line.called);
    const called =
      detail === undefined
        ? line.called === undefined
          ? null
          : at.say(line.called)
        : companyDetailValue(details, ctx.today, lookup.home, detail);
    const name =
      called !== null && called !== ""
        ? String(called)
        : line.words === undefined
          ? partLabel(of, line.show)
          : labelOf(line.show, line);
    // No rate for the whole says nothing; one of several is a rate, also when it is 0%.
    return line.at === undefined || (of === kind && at.isEmpty(line.at))
      ? name
      : `${name} at ${at.say(line.at)}`;
  };
  const label = (line: PrintLine) => told(own, line);
  const items = (lines: ReadonlyArray<PrintLineDef> | undefined): ReadonlyArray<PrintItem> =>
    (lines ?? []).map(lineOf).flatMap((line) => {
      const value = say(line.show);
      if (value === null) return [];
      const shown = line.as === "place" ? withStateCode(details.country, value) : value;
      return [{ label: label(line), value: shown }];
    });

  const totals: Array<PrintTotal> = [];
  const total = (at: Told, line: PrintLine, alone: boolean) => {
    const amount = at.say(line.show);
    if (amount === null || (at.isEmpty(line.show) && !line.big)) return;
    const value = line.less ? `\u2212${amount}` : amount;
    const before = totals.at(-1);
    // Two lines on top of each other with one amount are one line: the one that stands out, or the first.
    if (alone && before !== undefined && before.value === value) {
      if (before.big) return;
      if (line.big) totals.pop();
    }
    totals.push({ label: told(at, line), value, big: line.big === true });
  };
  for (const one of print.totals ?? []) {
    if (!isEach(one)) {
      total(own, lineOf(one), true);
      continue;
    }
    const list = ctx.lists.find((other) => other.name === one.each);
    const rows = list?.rows ?? [];
    if (rows.length === 0) for (const line of one.none ?? []) total(own, lineOf(line), true);
    const of = list && ctx.c.kinds[list.kind]!;
    const met = new Set<Raw>();
    for (const each of rows) {
      const answer = each.cells[one.by] ?? null;
      if (of === undefined || met.has(answer)) continue;
      met.add(answer);
      const at: Told = {
        kind: of,
        say: (name) =>
          formatPrintValue(
            of,
            name,
            each.cells[name],
            each.currency ?? row.currency,
            lookup,
            locale,
            zone,
            ctx.whole,
            numberLocale,
          ),
        isEmpty: (name) => saysNothing(typeIn(of, name)!, each.cells[name]),
      };
      for (const line of one.show) total(at, lineOf(line), false);
    }
  }

  const spelled = (print.in_words ?? []).map(lineOf).flatMap((line) => {
    if ("words" in line && line.words === undefined) return [];
    const name = line.show;
    const type = typeIn(kind, name);
    if (type === undefined || !page.reads(name) || isEmpty(name)) return [];
    const cell = cellOf(type, row.cells[name], row.currency, ctx.lookup);
    const amounts =
      typeof cell === "object" && cell !== null && cell._tag === "money" ? cell.amounts : [];
    return amounts.length === 1
      ? [{ label: labelOf("Amount in words", line), value: amountInWords(amounts[0]!) }]
      : [];
  });

  const tables = ctx.lists.map(page.table);
  const stamp = row.stage === null ? undefined : print.stamps?.[row.stage];
  const partyName = print.to === undefined ? null : say(print.to.name);
  const heading = print.heading === undefined ? null : say(print.heading);
  return {
    heading: heading ?? ctx.variant.label,
    title: null,
    stamp: stamp === undefined ? null : labelOf(row.stage!, { words: stamp }),
    dates: items(print.dates),
    party:
      print.to === undefined || partyName === null
        ? null
        : {
            label: labelOf("To", print.to),
            name: partyName,
            lines: (print.to.show ?? []).map(lineOf).flatMap((line) => {
              const value = say(line.show);
              if (value === null) return [];
              const plain = line.words === undefined && line.called === undefined;
              return plain ? linesOf(value) : [`${label(line)} ${value}`];
            }),
          },
    facts: items(print.facts),
    tables: tables.slice(0, 1).flatMap((one) => one ?? []),
    totals,
    inWords: spelled[0] ?? null,
    below: tables.slice(1).flatMap((one) => one ?? []),
    notes: items(print.notes),
    foot: print.foot === undefined ? null : labelOf("", { words: print.foot }),
    printedOn: null,
  };
};

const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;

/** The company's name and look, with the details this page carries. */
const companyOf = (
  { name, profile, details, logoFileName }: PrintContext["company"],
  carries: ReadonlySet<string>,
): Pick<PrintDocumentData, "company" | "pay" | "sign" | "paper"> => {
  const legal = profile.legalName?.trim() || null;
  const trade = profile.tradeName?.trim() || null;
  const called = legal ?? trade ?? name ?? "Company";
  const region = regionOf(profile.country);
  const words = regionWords(profile.country);
  const { bank, secondTax } = profile;
  const code = region?.byState ? bank.ifsc : bank.code;
  const ids = [
    details.tax_number ? `${region?.taxIdLabel ?? words.taxNumber} ${details.tax_number}` : "",
    secondTax?.number ? `${secondTax.name} number ${secondTax.number}` : "",
    region?.byState && profile.pan ? `PAN ${profile.pan}` : "",
  ].filter((one) => one !== "");
  const account = [
    bank.accountNumber
      ? `${IBAN.test(bank.accountNumber.replace(/\s/g, "")) ? "IBAN" : words.accountNumber} ${bank.accountNumber}`
      : "",
    bank.accountNumber && code ? `${region?.bankCode?.label ?? words.bankCode} ${code}` : "",
    bank.accountNumber && bank.swift ? `SWIFT ${bank.swift}` : "",
  ].filter((one) => one !== "");
  const branch = [bank.bankName, bank.branch].filter((one) => one !== null);
  return {
    company: {
      name: called,
      subtitle: legal !== null && trade !== null && trade !== legal ? trade : null,
      address: carries.has("address") ? linesOf(profile.address) : [],
      lines: [
        ...(carries.has("address") && profile.phone ? [`Phone ${profile.phone}`] : []),
        ...(carries.has("tax_number") && ids.length > 0 ? [ids.join(" · ")] : []),
        ...(carries.has("state") && details.state
          ? [`State: ${withStateCode(details.country, details.state)}`]
          : []),
      ],
      logo: logoFileName,
      primaryColor: profile.brand.primaryColor,
      secondaryColor: profile.brand.secondaryColor,
      font: profile.brand.font,
      footer: profile.brand.footer?.trim() || null,
    },
    pay: [
      ...(carries.has("bank") && account.length > 0
        ? [
            bank.accountName ?? called,
            account.join(" · "),
            ...(branch.length > 0 ? [branch.join(", ")] : []),
          ]
        : []),
      ...(carries.has("upi") && region?.byState && bank.upi ? [`UPI ${bank.upi}`] : []),
    ],
    sign: carries.has("signature") ? called : null,
    paper: paperOf(profile.country),
  };
};

const addressesIn = (held: Raw | undefined): ReadonlyArray<string> =>
  (Array.isArray(held) ? held : [held]).flatMap((one) =>
    typeof one === "string" && one.trim().includes("@") ? [one.trim()] : [],
  );

/** Whom mail with a record's page goes to, as this person may read it. */
export const mailToOf = (
  ctx: Pick<PrintContext, "c" | "rights" | "row" | "linkedRows" | "contactAddress">,
): string | undefined => {
  const emails = (row: RawRow, may: (name: string) => boolean) =>
    Object.values(ctx.c.kinds[row.kind]!.fields).flatMap((field) => {
      if (field.d.as !== "email" || !may(field.name)) return [];
      return addressesIn(row.cells[field.name]);
    });
  return [
    ...emails(ctx.row, (name) => ctx.rights.reads(ctx.row.kind, name)),
    ...[...ctx.linkedRows.values()].flatMap((one) =>
      emails(one, (name) => ctx.rights.reads(one.kind, name)),
    ),
    ...addressesIn(ctx.contactAddress),
  ][0];
};

/** What the page has room for and nobody has given, by the parts of the company's details. */
const lacksOf = (
  { profile }: PrintContext["company"],
  carries: ReadonlySet<string>,
  pay: PrintDocumentData["pay"],
): NonNullable<AvalonEnginePrintResult["lacks"]> => [
  "name",
  ...(carries.has("address") && !profile.address?.trim() ? (["address"] as const) : []),
  ...(carries.has("bank") && pay.length === 0 ? (["account"] as const) : []),
];

/** What a page carries of the company when its kind doesn't say. */
const USUAL: ReadonlyArray<string> = ["address", "tax_number", "state"];

/** The whole page of one record, as this person may read it. */
export const buildPrintDocument = (
  ctx: PrintContext,
): {
  readonly data: PrintDocumentData;
  readonly fileName: string;
  readonly mail: Omit<AvalonEnginePrintMailHint, "canSend">;
  readonly lacks: AvalonEnginePrintResult["lacks"];
} => {
  const page = printing(ctx);
  const { kind, serial, serialField } = page;
  const print = printsOf(kind.d, kind.name).get(ctx.variant.id);
  const body = print === undefined ? guessed(page) : said(page, print);
  const carries = new Set(print?.company ?? USUAL);
  const data: PrintDocumentData = {
    ...body,
    serial,
    unnumbered: serialField?.d.at !== undefined && serial === null,
    ...companyOf(ctx.company, carries),
  };

  const { label } = ctx.variant;
  const title = titleOf(ctx.c, ctx.row, ctx.lookup);
  const to = mailToOf(ctx);
  return {
    data,
    lacks: ctx.company.name === null ? lacksOf(ctx.company, carries, data.pay) : undefined,
    fileName: printFileName(label, serial, title),
    mail: {
      ...(to === undefined ? {} : { to }),
      subject: serial === null ? `${label}: ${title}` : `${label} ${serial}`,
      body: `Please find ${label.toLowerCase()} ${serial ?? title} attached.`,
    },
  };
};
