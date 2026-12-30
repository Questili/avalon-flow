// textShapes.ts: what `as` says of a text field: how it is written, checked and kept in the company's country.
import { avalonPlaces, avalonPlacesNamed } from "@t3tools/contracts/avalonPlaces";
import { regionOf } from "@t3tools/contracts/avalonRegion";
import { AVALON_GST_STATES } from "@t3tools/contracts/avalonWork";

import { EMAIL } from "./email.ts";
import { near } from "./parse.ts";

type Country = string | null | undefined;
/** Text as it is kept, or why it can't be, with the nearest that could. */
export type TextRead =
  | { readonly value: string }
  | { readonly say: string; readonly fits?: ReadonlyArray<string> };

const ANYWHERE: Readonly<Record<string, readonly [RegExp, string]>> = {
  email: [EMAIL, "This needs an email address."],
  phone: [/^(?=(?:\D*\d){5})[\d\s()+\-.x]+$/, "This needs a phone number."],
  web: [/^https?:\/\/\S+$/, "This needs a web address that starts with http."],
};
/** Written differently in each country, so checked only where we know how. */
const BY_COUNTRY = ["tax_number", "bank_code", "postcode"] as const;
export const TEXT_SHAPES: ReadonlyArray<string> = [
  "phone",
  "email",
  "address",
  "web",
  "place",
  ...BY_COUNTRY,
];

/** What says where mail, bills or money go: a stranger's words asking to change one are how money is stolen. */
export const SAYS_WHERE_TO: ReadonlySet<string> = new Set([
  "email",
  "address",
  "tax_number",
  "bank_code",
]);

const LONGEST_NAME = 60;
const readPlace = (text: string, country: Country, old: boolean): TextRead => {
  const places = avalonPlaces(country);
  if (places.length === 0) return { value: text };
  // No place is written this long, and looking for one takes far longer the longer the text.
  const all = text.length > 200 ? [] : avalonPlacesNamed(country, text);
  // MH is a state here before it is the Marshall Islands.
  const home = all.filter((one) => one.home);
  const named = home.length === 1 && !old ? home : all;
  if (named.length === 1) return { value: named[0]!.name };
  const said = `"${text.trim().slice(0, LONGEST_NAME)}"`;
  if (named.length > 1) {
    const fits = named.map((one) => one.name);
    return { say: `${said} could be ${fits.join(" or ")}.`, fits };
  }
  const called = `There is no place called ${said}.`;
  const wanted = text.trim().toLowerCase();
  const byLower = new Map(places.map((one) => [one.name.toLowerCase(), one.name]));
  const close =
    wanted.length > LONGEST_NAME
      ? []
      : near(wanted, [...byLower.keys()], Math.max(2, Math.floor(wanted.length / 3)))
          .slice(0, 3)
          .map((one) => byLower.get(one)!);
  return close.length === 0
    ? { say: `${called} Name a state, or a country for anywhere abroad.` }
    : { say: `${called} Did you mean ${close.join(" or ")}?`, fits: close };
};

/**
 * Reads text: a place becomes its one name, a number loses its spaces. `old` is for what was written
 * before states were picked, when a code such as MH counted as abroad: it is listed, never guessed.
 */
export const readText = (
  as: string | undefined,
  text: string,
  country: Country,
  old = false,
): TextRead => {
  if (as === undefined) return { value: text };
  const shape = Object.hasOwn(ANYWHERE, as) ? ANYWHERE[as] : undefined;
  if (shape) return shape[0].test(text) ? { value: text } : { say: shape[1] };
  if (as === "place") return readPlace(text, country, old);
  const known = BY_COUNTRY.find((one) => one === as);
  const written = known && regionOf(country)?.written?.[known];
  if (!written) return { value: text };
  const tidy = text.replace(/\s+/g, "").toUpperCase();
  return new RegExp(`^${written.like}$`).test(tidy)
    ? { value: tidy }
    : { say: `${written.say.slice(0, -1)}, like ${written.such}.` };
};

/** The one country whose places and numbers are all known, so a definition that has any is tried out there. */
export const SHAPES_KNOWN_IN = "IN";
export const isByCountry = (as: string | undefined): boolean =>
  as === "place" || BY_COUNTRY.some((one) => one === as);
/** Made-up text of a shape that fits in this country, another for each `n`. Undefined where any text does. */
export const madeText = (
  as: string | undefined,
  country: Country,
  n: number,
): string | undefined => {
  if (as === "place") {
    const places = avalonPlaces(country);
    return places[n % places.length]?.name;
  }
  const known = BY_COUNTRY.find((one) => one === as);
  const such = known && regionOf(country)?.written?.[known]?.such;
  return such?.replace(/(\d)\d{3}(?!\d)/, (_, first) => first + String(n % 1000).padStart(3, "0"));
};

/** How a state is looked up from a place's name or a tax number, for both readers of formulas. */
export type StateBook = {
  /** A state by the start of a tax number, and by its own name. */
  readonly named: Readonly<Record<string, string>>;
  /** What a tax number looks like, as GLOB and a regular expression both read it. */
  readonly number: string;
};
const INDIA: StateBook = {
  named: {
    ...AVALON_GST_STATES,
    ...Object.fromEntries(Object.values(AVALON_GST_STATES).map((name) => [name, name])),
  },
  number: regionOf("IN")!.written!.tax_number!.like,
};
/** Only a country whose tax numbers begin with their state's code has one. */
export const stateBookOf = (country: Country): StateBook | undefined =>
  country === "IN" ? INDIA : undefined;

/** The state a place or a tax number is in; null for one abroad or that says no state. */
export const stateOf = (country: Country, text: string): string | null => {
  const book = stateBookOf(country);
  if (book === undefined) return null;
  const key = new RegExp(`^${book.number}$`).test(text) ? text.slice(0, 2) : text;
  return !/^\d/.test(text) || key !== text ? (book.named[key] ?? null) : null;
};
/** Payment terms that say how many days and nothing else, for both readers of formulas. */
export const DAYS_SAID = [
  "net #",
  "net#",
  "net-#",
  "net # days",
  "net # day",
  "# days",
  "# day",
  "#-day",
  "# days net",
  "within # days",
];
/** Words that stand around the number in those. */
export const AROUND_DAYS = ["within", "net", "days", "day", " ", "-"];
/**
 * The days payment terms give; null for any others, since a guess would be somebody's due day. What
 * is left without those words has to make the very same terms again, or "7-9 days" would be 79.
 */
export const daysIn = (text: string): number | null => {
  const said = text.toLowerCase().replaceAll(/^ +| +$/g, "");
  const left = AROUND_DAYS.reduce((held, one) => held.replaceAll(one, ""), said);
  return /^[0-9]{1,3}$/.test(left) && DAYS_SAID.some((one) => one.replace("#", left) === said)
    ? Number(left)
    : null;
};
/** A state with its code after it, as "Karnataka (29)". */
export const withStateCode = (country: Country, name: string): string => {
  const code = avalonPlaces(country).find((one) => one.home && one.name === name)?.code;
  return code === undefined ? name : `${name} (${code})`;
};
