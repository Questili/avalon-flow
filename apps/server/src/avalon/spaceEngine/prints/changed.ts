import { AVALON_SCALE_WORD } from "@t3tools/contracts/avalonCurrency";

import type { PrintFacts } from "../../files/printedPages.ts";

/** What happened to a record's page since the PDF on a mail was made. */
export type PageChange = {
  /** What the record goes by, as its page says it: "INV/26-27/001". A draft may have no name yet. */
  readonly title: string | undefined;
  /** What it is, for one without a name: "invoice". */
  readonly noun: string;
  /** Whether what it says of the record changed, and whether what it says of the company did. */
  readonly record: boolean;
  readonly company: boolean;
  /** What was added to the page's lists since, such as the one payment, "Payment of ₹10,000.00". */
  readonly added: { readonly what: string; readonly many: boolean } | undefined;
  /** The amount that stands out on the page now, when another did. */
  readonly now: PrintFacts["amount"];
  /** What was left to pay, when that is what moved and the page gives that amount nowhere now. */
  readonly owed: string | undefined;
  /** A bill that has nothing left to pay, and did when its PDF was made. */
  readonly isPaid: boolean;
};

/** The same change without an amount, for a chat where not everyone may open the record. */
export const unnamed = (change: PageChange): PageChange => ({
  ...change,
  added: undefined,
  now: null,
  owed: undefined,
  isPaid: false,
});

const calledOf = ({ title, noun }: PageChange) => title ?? `the ${noun}`;
const causesOf = (change: PageChange) => {
  const { title, noun, record, company, added } = change;
  const known = [
    ...(added !== undefined
      ? [`${added.what} ${added.many ? "were" : "was"} recorded after the PDF was made.`]
      : record
        ? [`${title ?? `The ${noun}`} changed after the PDF was made.`]
        : []),
    ...(company ? ["Your company details changed after the PDF was made."] : []),
  ];
  // Its look, or a PDF from before it was kept what it said: no cause is known to name.
  return known.length > 0 ? known : [`The PDF of ${calledOf(change)} is out of date.`];
};

/** As many as a card has room for are named one by one. */
const NAMED = 3;
const causes = (changes: ReadonlyArray<PageChange>) => {
  const all = [...new Set(changes.flatMap(causesOf))];
  return all.length > NAMED
    ? `The PDFs of ${changes.length} records are out of date.`
    : all.join(" ");
};

/** The card of a mail whose bills are all paid by now: it isn't offered again. */
export const paidSince = (changes: ReadonlyArray<PageChange>) =>
  `${causes(changes)} Nothing is left to pay on ${changes.length > NAMED ? "them" : changes.map(calledOf).join(", ")}, so nothing was sent.`;

const UPDATED_BELOW = "The mail is below with the updated PDF.";
/** The refused card, once the same mail is on a card below it. */
export const updatedBelow = (changes: ReadonlyArray<PageChange>) =>
  `${causes(changes)} Nothing was sent. ${UPDATED_BELOW}`;

/**
 * An amount the page gave, as the letter writes it: "₹47,200" for "₹47,200.00". Only the whole
 * amount with its currency counts, so never the 27 of "INV/26-27/001" or of "₹27 lakh".
 */
const stillSaid = (letter: string, amount: string) => {
  const [, mark, whole, cents] = /^(\D+)(.*?)([.,]00)?$/su.exec(amount) ?? [];
  if (mark === undefined || whole === undefined) return undefined;
  const fraction = cents === undefined ? "" : `(?:${RegExp.escape(cents)})?`;
  return new RegExp(
    `(?<![\\p{L}\\p{N}\\p{Sc}])${RegExp.escape(mark.trim())}\\s?${RegExp.escape(whole)}${fraction}(?![.,]?\\d|\\s?(?:${AVALON_SCALE_WORD}|cr)(?!\\p{L}))`,
    "iu",
  ).exec(letter)?.[0];
};

/** Beside the letter of a mail that came back: its PDF is new, its words are as they were. */
export const letterNote = (changes: ReadonlyArray<PageChange>, letter: string) => {
  const old = changes.flatMap((one) =>
    one.owed === undefined ? [] : (stillSaid(letter, one.owed) ?? []),
  );
  const moved = changes.flatMap(({ now }) => (now === null ? [] : [`${now.label} ${now.value}`]));
  return [
    causes(changes),
    `The PDF is updated${moved.length === 0 || moved.length > NAMED ? "." : `: ${moved.join(", ")}.`}`,
    old.length === 0
      ? "Check that the letter still fits."
      : `The letter was written with ${[...new Set(old)].join(", ")}, so change it before you send.`,
  ].join(" ");
};
