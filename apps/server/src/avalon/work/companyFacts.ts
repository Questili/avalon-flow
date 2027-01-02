import {
  AvalonCompany,
  AvalonCompanyLine,
  type AvalonCompanyValue,
} from "@t3tools/contracts/avalonCompanyFile";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

/** The company file taken apart into single values, and what differs between two of them. */

const Refs = Schema.Record(
  Schema.String,
  Schema.Struct({ id: Schema.String, name: Schema.String }),
);
/** What the text can't say of itself: who and what its names were, and the details as stored. */
export const CompanyRefs = Schema.Struct({
  profile: AvalonCompanyProfile,
  people: Refs,
  agents: Refs,
  services: Refs,
  mailboxes: Refs,
  spaces: Schema.Record(Schema.String, Schema.String),
});
export type CompanyRefs = typeof CompanyRefs.Type;
/** The company at one moment: its whole text, and the ids behind the names in it. */
export interface CompanyState {
  readonly text: string;
  readonly refs: CompanyRefs;
}

/** One value. `key` finds it again by ids, whatever anyone is called by then. */
interface Fact {
  readonly at: string;
  readonly names: ReadonlyArray<string>;
  /** As people read it. */
  readonly value: AvalonCompanyValue;
  /** As it is stored. */
  readonly raw: unknown;
}
export type CompanyFacts = ReadonlyMap<string, Fact>;

/** Where each stored detail is said in the file, under its path in the profile. */
const DETAILS: Readonly<Record<string, string>> = {
  legalName: "details.legal_name",
  tradeName: "details.trading_name",
  address: "details.address",
  phone: "details.phone",
  startedOn: "details.started_on",
  country: "details.country",
  logo: "details.logo",
  "brand/primaryColor": "details.documents.colour",
  "brand/secondaryColor": "details.documents.second_colour",
  "brand/font": "details.documents.font",
  "brand/footer": "details.documents.footer",
  daysOff: "time.days_off",
  homeCurrency: "money.currency",
  financialYearStartMonth: "money.year_starts",
  taxRegistered: "tax.registered",
  "tax/name": "tax.name",
  "tax/rate": "tax.rate",
  "tax/pricesInclude": "tax.prices_include",
  gstin: "tax.number",
  taxNumber: "tax.number",
  pan: "tax.income_tax_number",
  placeOfSupply: "tax.place_of_supply",
  sac: "tax.usual_code",
  lutNumber: "tax.export_undertaking",
  lutDate: "tax.export_undertaking_date",
  secondTax: "tax.second",
  "bank/accountName": "bank.account_name",
  "bank/accountNumber": "bank.account_number",
  "bank/ifsc": "bank.code",
  "bank/code": "bank.code",
  "bank/swift": "bank.swift",
  "bank/bankName": "bank.bank",
  "bank/branch": "bank.branch",
  "bank/upi": "bank.upi",
};
export const PROFILE_KEY = "profile/";
const HOLIDAY_KEY = `${PROFILE_KEY}holidays/`;

const decodeFile = Schema.decodeUnknownEffect(Schema.fromJsonString(AvalonCompany));

const profileFacts = (profile: AvalonCompanyProfile, file: AvalonCompany) => {
  const of = (path: string): unknown =>
    path
      .split("/")
      .reduce<unknown>(
        (from, name) =>
          typeof from === "object" && from !== null ? Reflect.get(from, name) : undefined,
        profile,
      );
  /** What a stored value reads as, where the file words it another way. */
  const worded: Readonly<Record<string, AvalonCompanyValue | undefined>> = {
    logo: profile.logo?.name,
    daysOff: file.time?.days_off ?? [],
    financialYearStartMonth: file.money?.year_starts,
    secondTax:
      profile.secondTax == null
        ? undefined
        : Object.values(profile.secondTax).flatMap((one) => one ?? []),
  };
  return Object.entries(DETAILS).flatMap(([path, at]) => {
    const raw = path === "homeCurrency" && of(path) === AVALON_NO_CURRENCY ? undefined : of(path);
    const value = Object.hasOwn(worded, path) ? worded[path] : (raw as AvalonCompanyValue | null);
    return raw == null || raw === "" || value == null
      ? []
      : [[`${PROFILE_KEY}${path}`, { at, names: [], value, raw }] as const];
  });
};

/** Every value of the company, from its text and the ids behind it. */
export const factsOf = Effect.fn("AvalonCompanyFacts.of")(function* (state: CompanyState) {
  const { refs } = state;
  const file = yield* decodeFile(state.text);
  const facts = new Map<string, Fact>(profileFacts(refs.profile, file));
  const say = (
    key: string,
    at: string,
    names: ReadonlyArray<string>,
    value: AvalonCompanyValue | undefined,
    raw: unknown = value,
  ) => {
    if (value !== undefined) facts.set(key, { at, names, value, raw });
  };
  say("zone", "details.time_zone", [], file.details?.time_zone);
  say(`${PROFILE_KEY}openHours`, "time.open", [], file.time?.open, {
    from: file.time?.open?.[0],
    to: file.time?.open?.[1],
  });
  for (const [day, name] of Object.entries(file.time?.holidays ?? {}))
    say(`${HOLIDAY_KEY}${day}`, "time.holidays.*", [day], name);

  const team = refs.agents[file.agents?.answers_for_the_team ?? ""];
  say("agents/team", "agents.answers_for_the_team", [], team?.name, team?.id);
  for (const [what, most] of Object.entries(file.agents?.daily_limit ?? {}))
    say(`agents/limit/${what}`, `agents.daily_limit.${what}`, [], most);
  say("agents/memory", "agents.company_memory", [], file.agents?.company_memory);
  for (const [key, { open_to }] of Object.entries(file.services ?? {})) {
    const service = refs.services[key];
    if (service !== undefined)
      say(`services/${service.id}`, "services.*.open_to", [service.name], open_to);
  }

  type Roles = { readonly [space: string]: ReadonlyArray<string> };
  const roles = (
    who: string,
    at: string,
    names: ReadonlyArray<string>,
    has: { readonly spaces?: Roles; readonly spaces_closed?: Roles },
  ) => {
    for (const [place, spaces, raw] of [
      ["spaces_closed", has.spaces_closed, "closed"],
      ["spaces", has.spaces, "open"],
    ] as const)
      for (const [space, some] of Object.entries(spaces ?? {}))
        for (const role of some)
          say(
            `${who}/space/${space}/${role}`,
            `${at}.${place}`,
            [...names, refs.spaces[space] ?? space],
            role,
            raw,
          );
  };
  roles("everyone", "everyone", [], file.everyone ?? {});
  for (const [handle, one] of Object.entries(file.people ?? {})) {
    const person = refs.people[handle];
    if (person === undefined) continue;
    const key = `people/${person.id}`;
    say(`${key}/kind`, "people.*.kind", [person.name], one.kind);
    for (const thing of one.holds ?? [])
      say(`${key}/holds/${thing}`, "people.*.holds", [person.name], thing);
    for (const box of one.mailboxes ?? []) {
      const mailbox = refs.mailboxes[box];
      if (mailbox !== undefined)
        say(
          `${key}/mailbox/${mailbox.id}`,
          "people.*.mailboxes",
          [person.name],
          mailbox.name,
          true,
        );
    }
    roles(key, "people.*", [person.name], one);
  }
  for (const kind of ["people", "agents"] as const)
    for (const [first, others] of Object.entries(file.kept_apart?.[kind] ?? {}))
      for (const second of others) {
        const [a, b] = [refs[kind][first], refs.people[second]];
        if (a !== undefined && b !== undefined)
          say(`apart/${kind}/${a.id}/${b.id}`, `kept_apart.${kind}`, [a.name, b.name], true);
      }
  return facts as CompanyFacts;
});

/** One changed value, with what it takes to find it again and put it back. */
export const ChangedLine = Schema.Struct({
  ...AvalonCompanyLine.fields,
  key: Schema.String,
  /** `was` and `now` as stored. */
  from: Schema.optionalKey(Schema.Unknown),
  to: Schema.optionalKey(Schema.Unknown),
  /** Nobody can put it back from here: someone joined or left, or a Space or service came or went. */
  fixed: Schema.optionalKey(Schema.Literal(true)),
});
export type ChangedLine = typeof ChangedLine.Type;

const idsIn = ({ people, agents, services, mailboxes }: CompanyRefs) =>
  new Set(
    [people, agents, services, mailboxes].flatMap((some) =>
      Object.values(some).map((one) => one.id),
    ),
  );

export const changesBetween = Effect.fn("AvalonCompanyFacts.between")(function* (
  before: CompanyState,
  after: CompanyState,
) {
  const [had, has] = [yield* factsOf(before), yield* factsOf(after)];
  const [knew, knows] = [idsIn(before.refs), idsIn(after.refs)];
  return [...new Set([...had.keys(), ...has.keys()])].flatMap((key): Array<ChangedLine> => {
    const [was, now] = [had.get(key), has.get(key)];
    if (Equal.equals(was?.raw, now?.raw)) return [];
    // A computer that stops keeping to the limit changed no limit.
    if (key.startsWith("agents/limit/") && (was === undefined || now === undefined)) return [];
    // The role is still theirs: its Space closed over it, or opened again.
    if (was !== undefined && now !== undefined && was.at !== now.at) {
      const open = was.raw === "open" ? was : now;
      const { at, names, value } = open;
      return [{ key, at, names, fixed: true, ...(open === was ? { was: value } : { now: value }) }];
    }
    const { at, names } = (now ?? was)!;
    const isFixed =
      key.split("/").some((id) => knew.has(id) !== knows.has(id)) || at.endsWith("spaces_closed");
    return [
      {
        key,
        at,
        names,
        ...(was === undefined ? {} : { was: was.value, from: was.raw }),
        ...(now === undefined ? {} : { now: now.value, to: now.raw }),
        ...(isFixed ? { fixed: true as const } : {}),
      },
    ];
  });
});
