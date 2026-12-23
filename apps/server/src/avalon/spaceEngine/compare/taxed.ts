import type { AvalonMoney } from "@t3tools/contracts";

import { homeStateOf } from "../../gendocs/compute.ts";
import type { CompanyDetails } from "../companyDetails.ts";

/** One line of an old invoice or quote, as its last page had it. */
export type SaidLine = {
  readonly what: string;
  readonly code: string | null;
  readonly quantity: string;
  readonly unit: string | null;
  readonly rate: AvalonMoney | undefined;
  readonly percent: number | null;
};
export type Asked = {
  readonly company: CompanyDetails;
  readonly billed: {
    readonly taxNumber: string | null;
    readonly place: string | null;
    /** The client pays the tax themselves. */
    readonly own: boolean;
  };
  readonly currency: string;
  readonly amount: number | null;
  /** The tax written on the entry, or on its last page. */
  readonly tax: number | null;
  readonly lines: ReadonlyArray<SaidLine>;
  /** The rate somebody gave for the whole of it. */
  readonly percent: number | null;
  readonly underUndertaking: boolean;
};
export type Taxed = {
  /** None when they don't come to the amount: that stands, and they stay on the old page. */
  readonly lines: ReadonlyArray<SaidLine & { readonly rate: AvalonMoney }>;
  readonly percent: number;
  readonly parts: 1 | 2;
  /** Its two halves, each rounded by itself, don't come to the whole tax rounded once. */
  readonly halved: boolean;
  readonly exportTaxed: boolean;
  readonly included: boolean;
  /** Only an amount was ever written, and its page would take this tax out of it. */
  readonly workedOut: boolean;
};

const share = (amount: number, percent: number) => Math.round((amount * percent) / 100);
/** A quantity has three decimals at most, so this never rounds by accident. */
const amountOf = (line: SaidLine) =>
  Math.round((Math.round(Number(line.quantity) * 1000) * (line.rate?.minor ?? Number.NaN)) / 1000);

/**
 * How the old app taxed an invoice or quote, as the answers its Space asks for. India's 18% was the
 * rate of any page nobody gave another; elsewhere it is the company's own. The lines come over when
 * one way of charging them comes to exactly the amount and the tax that are written down.
 */
export const taxedAs = (one: Asked): Taxed => {
  const { company, billed, amount, tax } = one;
  const split = company.country === "IN";
  const state = split ? homeStateOf(billed.taxNumber, billed.place)?.name : undefined;
  const abroad =
    split && state === undefined && !billed.taxNumber && (billed.place ?? "").trim() !== "";
  const usual = split ? (one.percent ?? 18) : (company.tax_rate ?? 0);
  const charges =
    company.tax_registered !== "no" &&
    (!split || company.tax_number != null) &&
    !billed.own &&
    !(abroad && one.underUndertaking);
  const here = state !== undefined && state === company.state ? 2 : 1;
  const included = company.prices_include_tax === "yes";

  const amounts = Map.groupBy(one.lines, (line) => line.percent ?? usual);
  const comesTo = (charged: boolean, parts: 1 | 2, inside: boolean) => {
    let [net, added, within] = [0, 0, 0];
    for (const [percent, lines] of amounts) {
      const sum = lines.reduce((all, line) => all + amountOf(line), 0);
      net += sum;
      if (!charged) continue;
      if (inside) within += sum - Math.round((sum * 100) / (100 + percent));
      else added += parts * share(sum, percent / parts);
    }
    return { total: net + added, tax: added + within };
  };
  const ways = [
    { charged: charges, parts: here, inside: included },
    { charged: true, parts: 2, inside: false },
    { charged: true, parts: 1, inside: false },
    { charged: true, parts: 1, inside: true },
    { charged: false, parts: here, inside: included },
  ] as const;
  const sound = one.lines.every((line) => line.rate?.currency === one.currency);
  const way =
    one.lines.length === 0 || !sound
      ? undefined
      : ways.find(({ charged, parts, inside }) => {
          const sum = comesTo(charged, parts, inside);
          return (
            Number.isSafeInteger(sum.total) &&
            (amount === null || sum.total === amount) &&
            (tax === null || sum.tax === tax)
          );
        });
  // With no lines to go by, a page that says there was no tax is believed over today's settings.
  const charged = way?.charged ?? (tax === null ? charges : tax > 0);
  return {
    lines: way === undefined ? [] : (one.lines as Taxed["lines"]),
    percent: charged ? usual : 0,
    parts: way?.parts ?? here,
    halved: way?.parts === 2 && comesTo(true, 2, false).tax !== comesTo(true, 1, false).tax,
    exportTaxed: charged && abroad,
    included: way?.inside ?? included,
    workedOut: way === undefined && tax === null && amount !== null && charged && usual > 0,
  };
};
