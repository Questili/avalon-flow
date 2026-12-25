// words.ts: what a kind says its printed pages hold, by name, as a screen does. Nothing here knows what a page is for.
import type { AvalonEnginePrintOption } from "@t3tools/contracts";

import { COMPANY_DETAIL_TYPES, type CompanyDetailName } from "../companyDetails.ts";
import type { CKind, KindDef, T, Words } from "../lang.ts";
import { near, Problem } from "../parse.ts";
import type { Rights } from "../service/rights.ts";
import { labelOf, readable } from "../service/words.ts";

/** A field or value by name, or one with what is said beside it. */
export type PrintLineDef =
  | string
  | {
      readonly show: string;
      readonly words?: Words;
      /** The field, value or `company.<detail>` that says what this is called. */
      readonly called?: string;
      /** A number said after its name, as in "VAT at 20%". */
      readonly at?: string;
      /** `place`: a state is said with its code after it, as in "Karnataka (29)". */
      readonly as?: string;
      /** Taken off what stands above it. */
      readonly less?: boolean;
      /** Stands out, and stays when it comes to nothing. */
      readonly big?: boolean;
    };
export type PrintLine = Exclude<PrintLineDef, string>;
/** Totals said once for each different answer in one of the page's lists, as one tax line for each rate. */
export type PrintEachDef = {
  /** One of this page's `lists`, by name. */
  readonly each: string;
  /** What its records are told apart by. */
  readonly by: string;
  /** Read from the first record with that answer. */
  readonly show: ReadonlyArray<PrintLineDef>;
  /** With no records in the list, what the record itself says instead. */
  readonly none?: ReadonlyArray<PrintLineDef>;
};
export type PrintTotalDef = PrintLineDef | PrintEachDef;
export const isEach = (total: PrintTotalDef): total is PrintEachDef =>
  typeof total === "object" && "each" in total;
export type PrintListDef = {
  readonly list: string;
  readonly words?: Words;
  readonly show: ReadonlyArray<PrintLineDef>;
  readonly sort?: string;
  /** With no records in the list, one row said by the record itself: column by column. */
  readonly none?: Readonly<Record<string, string>>;
};
export type PrintDef = {
  readonly words?: Words;
  /** The field or value the page is headed with, where it isn't always the same. */
  readonly heading?: string;
  /** Written across the page at a stage. */
  readonly stamps?: Readonly<Record<string, Words>>;
  readonly to?: {
    readonly words?: Words;
    readonly name: string;
    readonly show?: ReadonlyArray<PrintLineDef>;
  };
  readonly dates?: ReadonlyArray<PrintLineDef>;
  readonly facts?: ReadonlyArray<PrintLineDef>;
  /** The first stands above the totals, the rest below them. */
  readonly lists?: Readonly<Record<string, PrintListDef>>;
  readonly totals?: ReadonlyArray<PrintTotalDef>;
  /** The first of these amounts there is, written out in words. One whose `words` a company hasn't is left out. */
  readonly in_words?: ReadonlyArray<PrintLineDef>;
  readonly notes?: ReadonlyArray<PrintLineDef>;
  readonly company?: ReadonlyArray<string>;
  readonly foot?: Words;
};

/** What a page may carry from the company's own details, beside its name and logo. */
const PRINT_COMPANY = ["address", "tax_number", "state", "bank", "upi", "signature"] as const;

export const lineOf = (line: PrintLineDef): PrintLine =>
  typeof line === "string" ? { show: line } : line;
const eachOf = (said: PrintDef) => (said.totals ?? []).filter(isEach);
/** The totals the record itself says. */
const ownTotals = (said: PrintDef): ReadonlyArray<PrintLineDef> =>
  (said.totals ?? []).flatMap((one) => (isEach(one) ? (one.none ?? []) : [one]));

/** Its pages by name. One with nothing said about it is laid out from the record's screen. */
export const printsOf = (d: KindDef, kind: string): ReadonlyMap<string, PrintDef | undefined> =>
  d.prints === undefined
    ? new Map([[kind, undefined]])
    : Array.isArray(d.prints)
      ? new Map(d.prints.map((id) => [id, undefined]))
      : new Map(Object.entries(d.prints).map(([id, said]) => [id, said ?? undefined]));

/** The doc a page's PDFs are filed as: `print:<n>:<record>:<page>`, `n` counting its deleted docs. */
export const PRINT_DOC = /^print:\d+:([^:]+:[^:]+):(.+)$/s;

const saidOf = (d: KindDef, kind: string) =>
  [...printsOf(d, kind).values()].flatMap((said) => said ?? []);
/** Whether one of its pages tells whoever gets it where to pay. */
export const printsBank = ({ d, name }: CKind) =>
  saidOf(d, name).some((said) => said.company?.some((one) => one === "bank" || one === "upi"));
/** The amount its pages are about: the first that stands out. */
export const printedAmount = ({ d, name }: CKind): string | undefined =>
  saidOf(d, name)
    .flatMap((said) => ownTotals(said).map(lineOf))
    .find((line) => line.big)?.show;

/** The one field through which these records belong to `to`. */
export const linkingField = (listed: CKind, to: string): string | undefined => {
  const links = Object.values(listed.fields).filter((f) => f.ty.t === "link" && f.ty.to === to);
  const own = links.filter((f) => f.from === undefined);
  const ways = own.length > 0 ? own : links;
  return ways.length === 1 ? ways[0]!.name : undefined;
};

const COMPANY = "company.";
/** Which company detail `called` names, when it names one. */
export const companyDetailOf = (called: string): CompanyDetailName | undefined =>
  called.startsWith(COMPANY) ? (called.slice(COMPANY.length) as CompanyDetailName) : undefined;

const beside = (line: PrintLine) =>
  [line.show, line.at, line.called].flatMap((name) =>
    name === undefined || companyDetailOf(name) ? [] : [name],
  );
/** Everything of the record itself a page says. */
const namesIn = (said: PrintDef): ReadonlyArray<string> => [
  ...(said.heading === undefined ? [] : [said.heading]),
  ...(said.stamps === undefined ? [] : ["stage"]),
  ...(said.to === undefined ? [] : [said.to.name]),
  ...[said.to?.show, said.dates, said.facts, ownTotals(said), said.in_words, said.notes].flatMap(
    (lines) => (lines ?? []).flatMap((line) => beside(lineOf(line))),
  ),
  ...Object.values(said.lists ?? {}).flatMap((one) => Object.values(one.none ?? {})),
];

/**
 * The pages this person may make. One that says what it holds is made whole or not at all: whoever
 * may not read a part of it isn't offered it. One that says nothing holds what they can read.
 */
export const printOptionsOf = (
  kind: CKind,
  rights: Rights,
): ReadonlyArray<AvalonEnginePrintOption> =>
  [...printsOf(kind.d, kind.name)].flatMap(([id, said]) => {
    const whole =
      said === undefined ||
      (namesIn(said).every((name) => rights.reads(kind.name, name)) &&
        Object.values(said.lists ?? {}).every(
          (one) =>
            rights.opens(one.list) &&
            one.show.every((line) => rights.reads(one.list, lineOf(line).show)),
        ) &&
        eachOf(said).every(({ each, by, show }) => {
          const of = said.lists![each]!.list;
          return [by, ...show.flatMap((line) => beside(lineOf(line)))].every((name) =>
            rights.reads(of, name),
          );
        }));
    if (!whole) return [];
    const label =
      kind.d.prints === undefined
        ? labelOf(kind.name, { words: kind.d.words })
        : labelOf(readable(id), said);
    return [{ id, label }];
  });

const TEXTS: ReadonlyArray<T["t"]> = ["text", "choice"];
const NUMBERS: ReadonlyArray<T["t"]> = ["num", "money"];

/** Every name a kind's pages use exists and is of a sort that fits where it stands. */
export const checkPrints = (
  ck: CKind,
  tools: {
    readonly kindOf: (kind: string, place: string) => CKind;
    /** Refuses a kind of another Space that isn't named under uses. */
    readonly declared: (kind: string, place: string) => void;
    readonly names: (kind: string) => ReadonlyArray<string>;
    readonly checkWords: (words: unknown, place: string) => void;
    readonly guard: (check: () => void) => void;
  },
) => {
  const { kindOf, declared, names, checkWords, guard } = tools;
  /** The type of a field or value; a value that is wrong itself has none, and is named at its own place. */
  const typeOf = (of: CKind, name: string, place: string): T | undefined => {
    if (!names(of.name).includes(name))
      throw new Problem(place, `${of.name} has no "${name}".`, near(name, [...names(of.name)]));
    if (name === "stage") return { t: "choice", of: of.stages };
    return (of.fields[name] ?? of.values[name]?.node ?? of.facts[name])?.ty;
  };
  const fits = (
    of: CKind,
    name: string,
    place: string,
    among: ReadonlyArray<T["t"]> | undefined,
    needs: string,
  ) => {
    const ty = typeOf(of, name, place);
    if (ty === undefined) return;
    if (among ? !among.includes(ty.t) : ty.t === "file" || ty.t === "files")
      throw new Problem(
        place,
        `This needs ${needs}, and "${name}" isn't.`,
        names(of.name).filter((one) => {
          const other = (of.fields[one] ?? of.values[one]?.node ?? of.facts[one])?.ty;
          return other !== undefined && (among?.includes(other.t) ?? false);
        }),
      );
  };
  const lines = (
    of: CKind,
    all: ReadonlyArray<PrintLineDef> | undefined,
    place: string,
    among?: ReadonlyArray<T["t"]>,
    needs = "something a page can say",
  ) => {
    for (const one of all ?? []) {
      const line = lineOf(one);
      guard(() => fits(of, line.show, place, among, needs));
      checkWords(line.words, `${place}.${line.show}.words`);
      const { called, at } = line;
      if (line.as !== undefined)
        guard(() => {
          if (line.as !== "place")
            throw new Problem(
              `${place}.${line.show}.as`,
              `A page can't say this as "${line.as}".`,
              ["place"],
            );
          fits(of, line.show, `${place}.${line.show}.as`, ["text"], "the name of a place");
        });
      if (at !== undefined)
        guard(() => fits(of, at, `${place}.${line.show}.at`, ["num"], "a number"));
      if (called === undefined) continue;
      const detail = companyDetailOf(called);
      const spot = `${place}.${line.show}.called`;
      if (detail === undefined) guard(() => fits(of, called, spot, TEXTS, "a name in words"));
      else if (!TEXTS.includes(COMPANY_DETAIL_TYPES[detail]?.t))
        guard(() => {
          throw new Problem(
            spot,
            `Company has no name in words called "${detail}".`,
            near(detail, Object.keys(COMPANY_DETAIL_TYPES)),
          );
        });
    }
  };
  for (const [id, said] of printsOf(ck.d, ck.name)) {
    if (said === undefined) continue;
    const at = `kinds.${ck.name}.prints.${id}`;
    checkWords(said.words, `${at}.words`);
    checkWords(said.to?.words, `${at}.to.words`);
    const { heading, to } = said;
    if (heading !== undefined)
      guard(() => fits(ck, heading, `${at}.heading`, TEXTS, "a field or value in words"));
    if (to !== undefined)
      guard(() =>
        fits(ck, to.name, `${at}.to.name`, [...TEXTS, "link", "person"], "someone's name"),
      );
    for (const [stage, words] of Object.entries(said.stamps ?? {})) {
      checkWords(words, `${at}.stamps.${stage}`);
      if (!ck.stages.includes(stage))
        guard(() => {
          throw new Problem(
            `${at}.stamps`,
            `There is no stage "${stage}".`,
            near(stage, ck.stages),
          );
        });
    }
    lines(ck, to?.show, `${at}.to.show`);
    lines(ck, said.dates, `${at}.dates`, ["date"], "a date");
    lines(ck, said.facts, `${at}.facts`);
    lines(ck, ownTotals(said), `${at}.totals`, NUMBERS, "a number or money");
    for (const one of eachOf(said))
      guard(() => {
        const place = `${at}.totals.${one.each}`;
        const list = said.lists?.[one.each];
        if (list === undefined)
          throw new Problem(
            place,
            `This page has no list called "${one.each}".`,
            near(one.each, Object.keys(said.lists ?? {})),
          );
        const listed = kindOf(list.list, place);
        fits(listed, one.by, `${place}.by`, [...TEXTS, ...NUMBERS, "date"], "one plain answer");
        lines(listed, one.show, `${place}.show`, NUMBERS, "a number or money");
      });
    lines(ck, said.in_words, `${at}.in_words`, ["money"], "money");
    lines(ck, said.notes, `${at}.notes`);
    for (const part of said.company ?? [])
      if (!PRINT_COMPANY.includes(part as never))
        guard(() => {
          throw new Problem(`${at}.company`, `A page can't carry the company's "${part}".`, [
            ...PRINT_COMPANY,
          ]);
        });
    for (const [name, one] of Object.entries(said.lists ?? {}))
      guard(() => {
        const place = `${at}.lists.${name}`;
        checkWords(one.words, `${place}.words`);
        const listed = kindOf(one.list, place);
        declared(one.list, place);
        if (linkingField(listed, ck.name) === undefined)
          throw new Problem(
            place,
            `A page lists what belongs to its record, and ${one.list} doesn't link to ${ck.name} in one way.`,
          );
        lines(listed, one.show, `${place}.show`);
        if (one.sort !== undefined) typeOf(listed, one.sort.replace(/^-/, ""), `${place}.sort`);
        const columns = one.show.map((line) => lineOf(line).show);
        for (const [column, from] of Object.entries(one.none ?? {})) {
          if (!columns.includes(column))
            throw new Problem(
              `${place}.none`,
              `"${column}" isn't in this list's \`show\`.`,
              near(column, columns),
            );
          fits(ck, from, `${place}.none.${column}`, undefined, "something a page can say");
        }
      });
  }
};
