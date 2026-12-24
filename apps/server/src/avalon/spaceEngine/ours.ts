/*
 * A definition is written once for companies everywhere. Its words may name a company detail
 * (`words: company.tax_id_name`) and a field may go only with some (`applies: { company.x: [yes] }`),
 * so what a country calls things stays in one table and no definition lists countries.
 */
import {
  companyDetailValue,
  type CompanyDetailName,
  type CompanyDetails,
} from "./companyDetails.ts";
import { named, type C, type CKind, type KindDef } from "./lang.ts";

type Said = (name: CompanyDetailName) => string | null;
const DETAIL = /^company\.([a-z_]+)$/;
export const detailNamed = (word: unknown): CompanyDetailName | undefined =>
  typeof word === "string" ? (DETAIL.exec(word)?.[1] as CompanyDetailName | undefined) : undefined;

/** Everything under a `words` with each detail it names said; one that says nothing is left out. */
const worded = (words: unknown, said: Said): unknown => {
  const detail = detailNamed(words);
  if (detail !== undefined) return said(detail) ?? undefined;
  if (typeof words !== "object" || words === null) return words;
  return Object.fromEntries(
    Object.entries(words).flatMap(([key, one]) => {
      const own = worded(one, said);
      return own === undefined ? [] : [[key, own]];
    }),
  );
};
const saidIn = (part: unknown, said: Said): unknown => {
  if (Array.isArray(part)) return part.map((one) => saidIn(one, said));
  if (typeof part !== "object" || part === null) return part;
  return named(
    Object.entries(part).map(([key, one]) => [
      key,
      key === "words" || key === "foot" ? worded(one, said) : saidIn(one, said),
    ]),
  );
};

/** What a company's own details change of a definition, as one text: the same answer, the same pages. */
export const oursKey = (c: C, details: CompanyDetails | undefined): string =>
  JSON.stringify(
    [...detailsIn(c)].map((name) => companyDetailValue(details, "2000-01-01", "", name)),
  );
const known = new WeakMap<C, ReadonlySet<CompanyDetailName>>();
const detailsIn = (c: C): ReadonlySet<CompanyDetailName> => {
  const had = known.get(c);
  if (had !== undefined) return had;
  const found = new Set<CompanyDetailName>();
  const look = (part: unknown): void => {
    if (typeof part === "string") {
      const detail = detailNamed(part);
      if (detail !== undefined) found.add(detail);
    } else if (typeof part === "object" && part !== null) Object.values(part).forEach(look);
  };
  for (const kind of Object.values(c.kinds)) {
    look(Object.values(kind.d.fields).map((field) => field.words));
    look(kind.d.prints);
    for (const field of Object.values(kind.fields))
      for (const one of field.only ?? []) found.add(one.detail);
  }
  known.set(c, found);
  return found;
};

/** The definition in this company's words, and the fields it has no use for. */
export const inOurWords = (
  c: C,
  details: CompanyDetails | undefined,
): { readonly c: C; readonly unused: (kind: string, field: string) => boolean } => {
  const unused = (kind: string, field: string) =>
    c.kinds[kind]?.fields[field]?.only?.some(
      ({ detail, is }) =>
        !is.includes(String(companyDetailValue(details, "2000-01-01", "", detail))),
    ) === true;
  if (detailsIn(c).size === 0) return { c, unused: () => false };
  const said: Said = (name) => {
    const value = companyDetailValue(details, "2000-01-01", "", name);
    return value === null || value === "" ? null : String(value);
  };
  const kindOf = (kind: CKind): CKind => {
    const d: KindDef = {
      ...kind.d,
      fields: saidIn(kind.d.fields, said) as KindDef["fields"],
      ...(kind.d.prints === undefined
        ? {}
        : { prints: saidIn(kind.d.prints, said) as NonNullable<KindDef["prints"]> }),
    };
    return {
      ...kind,
      d,
      fields: named(
        Object.entries(kind.fields).map(([name, field]) => [
          name,
          {
            ...field,
            d: {
              ...field.d,
              ...(d.fields[name]?.words === undefined
                ? { words: undefined }
                : { words: d.fields[name].words }),
            },
          },
        ]),
      ),
    } as CKind;
  };
  const kinds = named(Object.entries(c.kinds).map(([name, kind]) => [name, kindOf(kind)]));
  return {
    c: {
      ...c,
      kinds,
      def: { ...c.def, kinds: named(Object.entries(kinds).map(([name, kind]) => [name, kind.d])) },
    },
    unused,
  };
};
