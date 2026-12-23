// textShapes.ts: what `as` says of a text field: how it is written, checked and kept in the company's country.
import { kinPlaces, kinPlacesNamed, KIN_GST_STATES } from "@t3tools/contracts";

import { regionOf } from "../work/region.ts";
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

const LONGEST_NAME = 60;
const readPlace = (text: string, country: Country): TextRead => {
  const places = kinPlaces(country);
  if (places.length === 0) return { value: text };
  const named = kinPlacesNamed(country, text);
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

/** Reads text: a place becomes its one name, a number loses its spaces. */
export const readText = (as: string | undefined, text: string, country: Country): TextRead => {
  if (as === undefined) return { value: text };
  const shape = Object.hasOwn(ANYWHERE, as) ? ANYWHERE[as] : undefined;
  if (shape) return shape[0].test(text) ? { value: text } : { say: shape[1] };
  if (as === "place") return readPlace(text, country);
  const known = BY_COUNTRY.find((one) => one === as);
  const written = known && regionOf(country)?.written?.[known];
  if (!written) return { value: text };
  const tidy = text.replace(/\s+/g, "").toUpperCase();
  return new RegExp(`^${written.like}$`).test(tidy) ? { value: tidy } : { say: written.say };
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
    ...KIN_GST_STATES,
    ...Object.fromEntries(Object.values(KIN_GST_STATES).map((name) => [name, name])),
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
/** A state with its code after it, as "Karnataka (29)". */
export const withStateCode = (country: Country, name: string): string => {
  const code = kinPlaces(country).find((one) => one.home && one.name === name)?.code;
  return code === undefined ? name : `${name} (${code})`;
};
