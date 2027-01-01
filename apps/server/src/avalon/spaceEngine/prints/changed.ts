import type { PrintFacts } from "../../files/printedPages.ts";

/** What happened to a record's page since a mail with it was written. */
export type PageChange = {
  /** What the record goes by, as its page says it: "INV/26-27/001". */
  readonly title: string;
  /** What was added to the page's lists since, such as the one payment, "Payment of ₹10,000.00". */
  readonly added: { readonly what: string; readonly many: boolean } | undefined;
  /** The amount that stood out on the page, and the one that does now. */
  readonly was: string | undefined;
  readonly now: PrintFacts["amount"];
  /** A bill that has nothing left to pay, and did when the mail was written. */
  readonly isPaid: boolean;
};

/** The same change without an amount, for a chat where not everyone may open the record. */
export const unnamed = ({ title }: PageChange): PageChange => ({
  title,
  added: undefined,
  was: undefined,
  now: null,
  isPaid: false,
});

const causeOf = ({ title, added }: PageChange) =>
  added === undefined
    ? `${title} changed after this was written.`
    : `${added.what} ${added.many ? "were" : "was"} recorded after this was written.`;

/** As many as a card has room for are named one by one. */
const NAMED = 3;
const causes = (changes: ReadonlyArray<PageChange>) =>
  changes.length > NAMED
    ? `${changes.length} of the attached PDFs changed after this was written.`
    : [...new Set(changes.map(causeOf))].join(" ");

/** The card of a mail whose bills are all paid by now: it isn't offered again. */
export const paidSince = (changes: ReadonlyArray<PageChange>) =>
  `${causes(changes)} Nothing is left to pay on ${changes.length > NAMED ? "them" : changes.map((one) => one.title).join(", ")}, so nothing was sent.`;

const UPDATED_BELOW = "The mail is below with the updated PDF.";
/** The refused card, once the same mail is on a card below it. */
export const updatedBelow = (changes: ReadonlyArray<PageChange>) =>
  `${causes(changes)} Nothing was sent. ${UPDATED_BELOW}`;

const digits = (text: string) => text.replaceAll(/\D/g, "");
/** An amount as the letter writes it, if it still gives this one: "₹47,200" for "₹47,200.00". */
const stillSaid = (letter: string, amount: string) => {
  const wanted = new Set([digits(amount), digits(amount.replace(/[.,]00$/, ""))]);
  wanted.delete("");
  return letter.match(/(?:\p{Sc}\s?)?\d(?:[\d.,]*\d)?/gu)?.find((one) => wanted.has(digits(one)));
};

/** Beside the letter of a mail that came back: its PDF is new, its words are as they were. */
export const letterNote = (changes: ReadonlyArray<PageChange>, letter: string) => {
  const moved = changes.filter((one) => one.was !== undefined && one.was !== one.now?.value);
  const old = moved.flatMap((one) => stillSaid(letter, one.was!) ?? []);
  const now = (moved.length > NAMED ? [] : moved).flatMap(({ now }) =>
    now === null ? [] : [`${now.label} ${now.value}`],
  );
  return [
    causes(changes),
    `The PDF is updated${now.length === 0 ? "." : `: ${now.join(", ")}.`}`,
    old.length === 0
      ? "Check that the letter still fits."
      : `The letter was written with ${[...new Set(old)].join(", ")}, so change it before you send.`,
  ].join(" ");
};
