import {
  AVALON_CHOICE_CARD_TTL_MS,
  AvalonChatError,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_DEFAULT_HOME_CURRENCY,
  AVALON_NO_CURRENCY,
} from "@t3tools/contracts/avalonCurrency";
import {
  AvalonCompanyLogo,
  type AvalonCompanyProfile,
  AvalonCompanyProfileData,
  AvalonCompanyProfileSetInput,
  type AvalonCompanyTax,
} from "@t3tools/contracts/avalonFinance";
import { localeOf, regionOf, unregisteredTax, usualDaysOff } from "@t3tools/contracts/avalonRegion";
import { AvalonOwnerTimeZone } from "@t3tools/contracts/avalonTriggers";
import { AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS } from "../durations.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { accessSql } from "../people/AvalonAccess.ts";
import { holds } from "../people/handoverRows.ts";
import type { setCompanyZone } from "../triggers/routines.ts";
import { PrintLook } from "../spaceEngine/prints/look.ts";
import { countryCurrency } from "./countryCurrency.ts";
import { referenceView } from "./referenceRates.ts";
import { iso, requireOwnerZone } from "./recordRows.ts";
import { homeMoneyKept, settleCurrency } from "./homeMoney.ts";

/**
 * The company profile: legal name, address, tax ids, bank details, logo and brand, one sensitive
 * record per org. The owner reads and sets it from a client. An agent reads it in a turn only the
 * owner reads, and changes it only by a card the owner confirms.
 */

// `countryPending` is written only when a company is created, and dropped by the first save that
// sets a country; a profile stored before it existed never has it, so no older company gets it.
// `countryWaiting` lists the agents a write was refused for want of it, each woken once it is set.
const Waiting = Schema.Struct({
  agentId: Schema.String,
  chatId: Schema.String,
  personId: Schema.optional(Schema.String),
  wakeupId: Schema.String,
});
const CountryAskState = Schema.Struct({
  round: Schema.Literals([1, 2]),
  nextAt: Schema.NullOr(Schema.Number),
  done: Schema.optional(Schema.Literal(true)),
});
/** How one kind's printed page looks. One put away stays, to be brought back. */
const KeptLook = Schema.Struct({ look: PrintLook, off: Schema.optional(Schema.Literal(true)) });
const decodeLook = Schema.decodeUnknownOption(KeptLook);
const encodeLook = Schema.encodeEffect(Schema.fromJsonString(KeptLook));
const ProfileJson = Schema.fromJsonString(
  Schema.Struct({
    ...AvalonCompanyProfileData.fields,
    countryPending: Schema.optional(Schema.Literal(true)),
    countryWaiting: Schema.optional(Schema.Array(Waiting)),
    countryAsk: Schema.optional(CountryAskState),
    /**
     * By kind, here so `CompanyAsOf` reads each as it was, as it does the details. Unread until asked
     * for: one another version of Avalon wrote must not lose the details beside it.
     */
    printLooks: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  }),
);
const decodeProfile = Schema.decodeUnknownOption(ProfileJson);
const encodeWaiting = Schema.encodeEffect(Schema.fromJsonString(Waiting));
const encodeProfile = Schema.encodeEffect(ProfileJson);
const EMPTY: AvalonCompanyProfileData = {
  legalName: null,
  tradeName: null,
  address: null,
  gstin: null,
  pan: null,
  placeOfSupply: null,
  sac: null,
  bank: {
    accountName: null,
    accountNumber: null,
    ifsc: null,
    bankName: null,
    branch: null,
    upi: null,
  },
  logo: null,
  brand: { primaryColor: null, secondaryColor: null, font: null, footer: null },
  homeCurrency: AVALON_DEFAULT_HOME_CURRENCY,
  rates: [],
  autoRates: true,
};
/** A new logo is the host's own copy (`keepLogo`), of a chat file or the owner's upload. */
export type ProfilePatch = Omit<AvalonCompanyProfileSetInput, "orgId" | "rev" | "logo"> & {
  readonly logo?: AvalonCompanyLogo | null | undefined;
};
/** `setCompanyZone`, handed in: its file reads this one while it loads. */
type SetZone = typeof setCompanyZone;
/** What an agent asks to change: the details, and the company's zone, which its clock keeps. */
type ProfileAsk = ProfilePatch & { readonly timeZone?: string | undefined };
export type ProfileWriter =
  | { readonly _tag: "person"; readonly personId: string }
  | { readonly _tag: "agent"; readonly agentId: string };

/** How the company's money works: its currency, its country, its year's first month and its tax. */
export interface CompanyMoney {
  readonly homeCurrency: string;
  readonly country: string | null;
  readonly financialYearStartMonth: number;
  /** Null where the tax is split by state, which the invoice works out, and for a company with none. */
  readonly tax: AvalonCompanyTax | null;
}

/** The country of a profile stored before countries: India's for rupees, else none. */
const countryBefore = (home: string) => (home === AVALON_DEFAULT_HOME_CURRENCY ? "IN" : null);

/** The tax a country starts a company with: its one tax with no rate yet. */
const taxOf = (country: string | null | undefined): AvalonCompanyTax | null => {
  const region = regionOf(country);
  return region === undefined || region.tax === null || region.byState !== undefined
    ? null
    : { name: region.tax, rate: null, pricesInclude: null };
};

/**
 * The profile as it reads: one stored before countries is in India when it keeps rupees, else in
 * no country; a country's row fills the year and tax the company never set.
 */
const moneyOf = (profile: AvalonCompanyProfileData): CompanyMoney => {
  const country =
    profile.country !== undefined ? profile.country : countryBefore(profile.homeCurrency);
  const region = regionOf(country);
  return {
    homeCurrency: profile.homeCurrency,
    country,
    financialYearStartMonth:
      profile.financialYearStartMonth ?? region?.financialYearStartMonth ?? 1,
    tax: region?.byState === undefined && profile.tax !== undefined ? profile.tax : taxOf(country),
  };
};

/**
 * The row a company created now starts with: its country not chosen. A company with no row was
 * made before countries and keeps reading as India (`countryBefore`).
 */
export const newCompanyProfileJson = encodeProfile({
  ...EMPTY,
  homeCurrency: AVALON_NO_CURRENCY,
  country: null,
  countryPending: true,
});

/**
 * The change of a record (`avalon_engine_changes.seq`) that everything here reads the company as of,
 * its details, currency and locale alike. Undefined is now. `setProfile` refuses inside one.
 */
export const CompanyAsOf = Context.Reference<number | undefined>(
  "t3/avalon/work/companyProfile/CompanyAsOf",
  { defaultValue: () => undefined },
);

/**
 * What a company hadn't said yet by then it says as it does now: a first invoice issued before the
 * company had a name would otherwise go out from nobody for good. Whether it was registered for tax
 * is left as it was, as that decided what was charged.
 */
const saidSince = <A extends AvalonCompanyProfileData>(
  then: A,
  now: AvalonCompanyProfileData,
): A => ({
  ...then,
  ...(then.legalName || then.tradeName
    ? {}
    : { legalName: now.legalName, tradeName: now.tradeName }),
  ...(then.address ? {} : { address: now.address }),
  ...(then.bank.accountNumber || then.bank.upi ? {} : { bank: now.bank }),
});

const storedProfile = Effect.fn("AvalonCompanyProfile.stored")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const asOf = yield* CompanyAsOf;
  const [past] =
    asOf === undefined
      ? []
      : yield* sql<{ json: string; rev: number; updatedAt: number }>`
        SELECT profile_json AS json, 0 AS rev, 0 AS "updatedAt" FROM avalon_company_profile_past
        WHERE org_id = ${orgId} AND until_seq >= ${asOf} ORDER BY until_seq LIMIT 1`;
  const [now] = yield* sql<{ json: string; rev: number; updatedAt: number }>`
    SELECT profile_json AS json, rev, updated_at AS "updatedAt" FROM avalon_company_profile
    WHERE org_id = ${orgId}`;
  const row = past ?? now;
  if (row === undefined)
    return {
      data: EMPTY,
      hasRow: false,
      pending: false,
      waiting: [],
      countryAsk: undefined,
      printLooks: undefined,
      rev: 0,
      updatedAt: null,
    };
  const { countryPending, countryWaiting, countryAsk, printLooks, ...said } = Option.getOrElse(
    decodeProfile(row.json),
    () => ({
      ...EMPTY,
      countryPending: undefined,
      countryWaiting: undefined,
      countryAsk: undefined,
      printLooks: undefined,
    }),
  );
  const since = past === undefined ? Option.none() : decodeProfile(now?.json ?? "");
  const data = Option.isNone(since) ? said : saidSince(said, since.value);
  const pending = countryPending === true;
  // One made before companies waited without a currency was stored in rupees nobody chose.
  const unchosen = pending && data.homeCurrency === AVALON_DEFAULT_HOME_CURRENCY;
  const waiting = pending ? (countryWaiting ?? []) : [];
  // The new company's row (updated_at 0) was never saved: its forms still offer the device's country.
  return {
    data: unchosen ? { ...data, homeCurrency: AVALON_NO_CURRENCY } : data,
    hasRow: true,
    pending,
    waiting,
    countryAsk,
    printLooks,
    rev: row.updatedAt === 0 ? 0 : row.rev,
    updatedAt: row.updatedAt === 0 ? null : iso(row.updatedAt),
  };
});

/** The looks of the company's printed pages by kind, those put away too. */
export const printLooks = Effect.fn("AvalonCompanyProfile.printLooks")(function* (
  orgId: AvalonOrgId,
) {
  const kept = Object.entries((yield* storedProfile(orgId)).printLooks ?? {});
  return new Map(
    kept.flatMap(([kind, one]) => Option.toArray(decodeLook(one)).map((look) => [kind, look])),
  );
});

/** Only ever an owner's own tap: whoever calls this has asked. Not a change of the details, so no `rev`. */
export const setPrintLook = Effect.fn("AvalonCompanyProfile.setPrintLook")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  kind: string,
  next: { readonly look: PrintLook; readonly off?: true },
) {
  const sql = yield* SqlClient.SqlClient;
  const look = yield* encodeLook(next);
  const path = `$.printLooks."${kind}"`;
  const set = (json: string) =>
    sql`json_set(json_insert(${sql.literal(json)}, '$.printLooks', json('{}')), ${path}, json(${look}))`;
  // `updated_at` 0: a company that never saved its details still hasn't.
  yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
      updated_by_kind, updated_by_id)
    SELECT ${orgId}, ${set("e.json")}, 1, 0, 'person', ${personId}
    FROM (SELECT ${yield* encodeProfile(EMPTY)} AS json) e WHERE true
    ON CONFLICT (org_id) DO UPDATE
      SET profile_json = ${set("avalon_company_profile.profile_json")}`;
  yield* (yield* AvalonRefreshObserver).touch(orgId, "company");
});

export const countryAskProfile = Effect.fn("AvalonCompanyProfile.countryAskProfile")(function* (
  orgId: AvalonOrgId,
) {
  const stored = yield* storedProfile(orgId);
  return {
    hasRow: stored.hasRow,
    pending: stored.pending,
    ask: stored.countryAsk,
    country: moneyOf(stored.data).country,
    company: stored.data.tradeName || stored.data.legalName,
    /** Numbers only India gives. */
    indian: stored.data.gstin !== null || stored.data.pan !== null,
    homeCurrency: stored.data.homeCurrency,
  };
});

export const savedCompanyName = Effect.fn("AvalonCompanyProfile.savedName")(function* (
  orgId: AvalonOrgId,
) {
  const { data } = yield* storedProfile(orgId);
  return data.tradeName || data.legalName;
});

/** What an org is called until someone names the company: the product, never a company's name. */
export const UNNAMED_ORG = "Avalon Flow";

/** The company as people read it: the trade name, else the legal name, else the org's own name. */
export const companyName = Effect.fn("AvalonCompanyProfile.companyName")(function* (
  orgId: AvalonOrgId,
) {
  const named = yield* savedCompanyName(orgId);
  if (named) return named;
  const sql = yield* SqlClient.SqlClient;
  const [org] = yield* sql<{ name: string }>`SELECT name FROM avalon_orgs WHERE org_id = ${orgId}`;
  const name = org?.name.trim();
  return name === UNNAMED_ORG ? undefined : name || undefined;
});

const encodeCountryAsk = Schema.encodeEffect(Schema.fromJsonString(CountryAskState));
export const writeCountryAsk = Effect.fn("AvalonCompanyProfile.writeCountryAsk")(function* (
  orgId: AvalonOrgId,
  ask: typeof CountryAskState.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  const json = yield* encodeCountryAsk(ask);
  yield* sql`UPDATE avalon_company_profile
    SET profile_json = json_set(profile_json, '$.countryAsk', json(${json}))
    WHERE org_id = ${orgId}`;
});

/**
 * True while a company created now has no country chosen: Avalon records no money for it until one
 * is saved. Never true for a company made before, saved with a country or not.
 */
export const countryNeeded = Effect.fn("AvalonCompanyProfile.countryNeeded")(function* (
  orgId: AvalonOrgId,
) {
  return (yield* storedProfile(orgId)).pending;
});

const NOT_CHOSEN = "this company's country isn't chosen yet";
/**
 * How the agent's call reads it: a batch or a change saved nothing; a teammate's turn asks no one;
 * a turn answering an owner-level person tells it they choose it.
 */
export interface CountryAsk {
  readonly saved?: boolean;
  readonly forTeammate?: boolean;
  readonly answeringChooser?: boolean;
}
export const countryFirstMessage = (owner: string, ask: CountryAsk = {}) =>
  `Nothing was ${ask.saved === true ? "saved" : "created"}: ${NOT_CHOSEN}, ${
    ask.forTeammate === true
      ? "and Avalon Flow records no money until an owner chooses it."
      : `so Avalon Flow can't tell its currency or tax. ${
          ask.answeringChooser === true
            ? "A card in this chat asks the person you're answering, in one tap: say so in your reply, naming no currency for the amount. Avalon Flow wakes you here once it is chosen, so don't ask for it yourself."
            : `Only ${owner} can choose it: a card asks them once they want this themselves, in their own chat.`
        }`
  }`;
/** A refusal no fix to the call itself answers: the company's country comes first. */
export const isCountryFirst = (error: { readonly message: string }) =>
  error.message.startsWith("Nothing was ") && error.message.includes(NOT_CHOSEN);
/** What a person's own request says instead: no name in it (an older phone hides names). */
export const countryFirstForPerson = (canChoose: boolean) =>
  canChoose
    ? "Nothing was saved: choose your company's country first, in Settings, Company details."
    : "Nothing was saved: an owner needs to choose the company's country first.";

/** The refusal naming the owner, whoever saved the profile last. */
export const countryRefusal = Effect.fn("AvalonCompanyProfile.countryRefusal")(function* (
  orgId: AvalonOrgId,
  ask: CountryAsk = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const [owner] = yield* sql<{ name: string }>`SELECT p.display_name AS name FROM avalon_people p
    WHERE p.org_id = ${orgId} AND ${sql.literal(accessSql("p"))} = 'owner'
    ORDER BY p.created_at, p.person_id LIMIT 1`.pipe(Effect.orElseSucceed(() => []));
  return new AvalonChatError({
    reason: "invalid_state",
    message: countryFirstMessage(owner?.name.trim() || "the owner", ask),
  });
});

// Orgs read as not waiting on a country, per database. The state only ever ends, so a committed
// read stays true; a read inside a transaction counts only once that transaction commits.
const settled = new WeakMap<SqlClient.SqlClient, Set<string>>();
const settledIn = (sql: SqlClient.SqlClient) => {
  const known = settled.get(sql) ?? new Set<string>();
  settled.set(sql, known);
  return known;
};
const markSettled = (sql: SqlClient.SqlClient, orgId: AvalonOrgId) =>
  sql.afterCommit(Effect.sync(() => settledIn(sql).add(orgId)));

/** Refuses anything that records money while the company's country is not chosen. */
export const countryFirst = Effect.fn("AvalonCompanyProfile.countryFirst")(function* (
  orgId: AvalonOrgId,
  ask?: CountryAsk,
) {
  const sql = yield* SqlClient.SqlClient;
  if (settledIn(sql).has(orgId)) return;
  if (yield* countryNeeded(orgId)) return yield* yield* countryRefusal(orgId, ask);
  yield* markSettled(sql, orgId);
});

/**
 * The company's money for a write that turns a bare amount into money or keeps the currency it
 * reads: refused while the country is not chosen, read with that state in one query.
 */
const recordingMoney = Effect.fn("AvalonCompanyProfile.recordingMoney")(function* (
  orgId: AvalonOrgId,
  ask?: CountryAsk,
) {
  const sql = yield* SqlClient.SqlClient;
  const stored = yield* storedProfile(orgId);
  if (stored.pending) return yield* yield* countryRefusal(orgId, ask);
  yield* markSettled(sql, orgId);
  return moneyOf(stored.data);
});

/** The currency a bare amount in a write is in: refused while the country is not chosen. */
export const recordingCurrency = Effect.fn("AvalonCompanyProfile.recordingCurrency")(function* (
  orgId: AvalonOrgId,
  ask?: CountryAsk,
) {
  return (yield* recordingMoney(orgId, ask)).homeCurrency;
});

/** India's own tax fields aren't asked in a country without state taxes. */
const hidesStateTax = (country: string | null | undefined) =>
  country != null && countryCurrency(country) !== undefined && !regionOf(country)?.byState;

const profileOf = (stored: Effect.Success<ReturnType<typeof storedProfile>>) => {
  const { homeCurrency: _home, ...money } = moneyOf(stored.data);
  const hidden = hidesStateTax(money.country)
    ? { gstin: null, pan: null, placeOfSupply: null, sac: null, lutNumber: null, lutDate: null }
    : {};
  return {
    ...stored.data,
    ...hidden,
    ...money,
    daysOff: stored.data.daysOff ?? usualDaysOff(money.country),
    rev: stored.rev,
    updatedAt: stored.updatedAt,
  } satisfies AvalonCompanyProfile;
};

/** The days a company works, 0 for Sunday: those of anyone who hasn't said their own. */
export const workingDays = Effect.fn("AvalonCompanyProfile.workingDays")(function* (
  orgId: AvalonOrgId,
) {
  const { daysOff } = profileOf(yield* storedProfile(orgId));
  return [0, 1, 2, 3, 4, 5, 6].filter((day) => !daysOff.includes(day));
});

/** The reference rates a company with them on reads, into its home currency. */
const withReference = Effect.fn("AvalonCompanyProfile.withReference")(function* (
  stored: Effect.Success<ReturnType<typeof storedProfile>>,
) {
  const reference: Pick<AvalonCompanyProfile, "referenceRates" | "rateFetch"> = stored.data
    .autoRates
    ? yield* referenceView(stored.data.homeCurrency)
    : {};
  return { ...profileOf(stored), ...reference };
});

/** The profile with its country, year and tax as they read, set or not. */
export const readProfile = Effect.fn("AvalonCompanyProfile.read")(function* (orgId: AvalonOrgId) {
  return yield* withReference(yield* storedProfile(orgId));
});

/** What an agent reads instead of a currency, country, year or tax while the country waits. */
export const COUNTRY_NEEDED =
  "This company's country isn't chosen yet, so Avalon Flow knows no currency or tax for it. A card asks an owner once money needs it: don't ask for it yourself.";

/**
 * The profile as an agent reads it: `shown` drops what only Avalon's default says (a currency, a year,
 * a tax) while a new company's country waits, and `countryNeeded` says so instead. The day's
 * reference rates, about thirty, come only when asked for.
 */
export const agentProfile = Effect.fn("AvalonCompanyProfile.agentRead")(function* (
  orgId: AvalonOrgId,
  withRates = false,
) {
  const stored = yield* storedProfile(orgId);
  const profile: AvalonCompanyProfile = withRates
    ? yield* withReference(stored)
    : profileOf(stored);
  // The switch is a person's own setting, which no card proposes; an agent reads only its effect.
  const { autoRates: _autoRates, ...read } = profile;
  if (!stored.pending) return { profile, shown: read, countryNeeded: undefined };
  const {
    homeCurrency: _home,
    country: _country,
    financialYearStartMonth: _year,
    tax: _tax,
    daysOff: _daysOff,
    referenceRates: _reference,
    rates,
    ...rest
  } = read;
  const { financialYearStartMonth, tax, daysOff } = stored.data;
  return {
    profile,
    shown: {
      ...rest,
      ...(rates.length === 0 ? {} : { rates }),
      ...(financialYearStartMonth === undefined ? {} : { financialYearStartMonth }),
      ...(tax === undefined ? {} : { tax }),
      ...(daysOff === undefined ? {} : { daysOff }),
    },
    countryNeeded: COUNTRY_NEEDED,
  };
});

/** While a new company's country waits, the agents refused for want of it (`rememberRefused`). */
export const waitingOnCountry = Effect.fn("AvalonCompanyProfile.waitingOnCountry")(function* (
  orgId: AvalonOrgId,
) {
  const { pending, waiting } = yield* storedProfile(orgId);
  return { pending, waiting };
});

/**
 * An agent's write was refused for want of the country: remember its chat, once per agent and
 * chat, so saving the country wakes it there (`countryWake.ts`). One statement, so it never writes
 * over a save that set the country meanwhile.
 */
export const rememberRefused = Effect.fn("AvalonCompanyProfile.rememberRefused")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: string;
  readonly chatId: string;
  readonly personId: string | null;
  readonly wakeupId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const entry = yield* encodeWaiting({
    agentId: input.agentId,
    chatId: input.chatId,
    ...(input.personId === null ? {} : { personId: input.personId }),
    wakeupId: input.wakeupId,
  });
  yield* sql`UPDATE avalon_company_profile SET profile_json = json_set(profile_json,
      '$.countryWaiting', json_insert(COALESCE(json_extract(profile_json, '$.countryWaiting'),
        json('[]')), '$[#]', json(${entry})))
    WHERE org_id = ${input.orgId} AND json_extract(profile_json, '$.countryPending') = 1
      AND NOT EXISTS (SELECT 1 FROM json_each(profile_json, '$.countryWaiting') w
        WHERE json_extract(w.value, '$.agentId') = ${input.agentId}
          AND json_extract(w.value, '$.chatId') = ${input.chatId})`;
});

/** The wake's own line: the country now chosen, and that what was refused can be recorded. */
export const countryChosenLine = (country: string, currency: string) =>
  `This company's country is chosen now: ${country}, so Avalon Flow keeps its books in ${currency}. What Avalon Flow refused you before for want of it can be recorded now.`;

/** What an agent is told of a company its owner said is not registered for its tax; else nothing. */
export const notRegisteredFact = (
  profile: Pick<AvalonCompanyProfile, "taxRegistered" | "country" | "tax">,
) => {
  if (profile.taxRegistered !== false) return undefined;
  const { tax, taxIdLabel } = unregisteredTax(
    profile.country ?? null,
    profile.tax?.name ?? undefined,
  );
  return `The company is not registered for ${tax}: its invoices charge no ${tax} and never show a client's ${taxIdLabel}. Don't ask for or collect clients' ${taxIdLabel}s for invoices.`;
};

/** The company's money as it reads; a company that never set one, or can't be read, is the default. */
export const companyMoney = Effect.fn("AvalonCompanyProfile.money")(function* (orgId: AvalonOrgId) {
  const stored = yield* storedProfile(orgId).pipe(Effect.orElseSucceed(() => ({ data: EMPTY })));
  return moneyOf(stored.data);
});

/** Next week's first working day is never further off than this, whatever a company closes for. */
const HOLIDAYS_AHEAD_MS = 45 * DAY_MS;
/** When the company is closed, for the days a form offers: only what isn't a plain weekend. */
export const companyClosed = Effect.fn("AvalonCompanyProfile.closed")(function* (
  orgId: AvalonOrgId,
) {
  const { data } = yield* storedProfile(orgId).pipe(Effect.orElseSucceed(() => ({ data: EMPTY })));
  const now = yield* Clock.currentTimeMillis;
  // The day before too: a company's day may still be the one this host has left.
  const [from, to] = [now - DAY_MS, now + HOLIDAYS_AHEAD_MS].map((at) => iso(at).slice(0, 10));
  const holidays = (data.holidays ?? []).flatMap(({ day }) =>
    day >= from! && day <= to! ? [day] : [],
  );
  const daysOff = [...(data.daysOff ?? [0, 6])].sort((a, b) => a - b);
  return {
    ...(daysOff.join() === "0,6" ? {} : { daysOff }),
    ...(holidays.length === 0 ? {} : { holidays }),
  };
});

/** What the company keeps its books in: an amount that names no currency is in it. */
export const homeCurrency = Effect.fn("AvalonCompanyProfile.homeCurrency")(function* (
  orgId: AvalonOrgId,
) {
  return (yield* companyMoney(orgId)).homeCurrency;
});

/** The zone a person reads a time in and the locale the company's text is written in. */
export interface TextClock {
  readonly zone: string;
  readonly locale: string;
}

/**
 * The locale of what the server writes for this company's people: its country's (a 12-hour clock
 * in India, the month first in the US), `AVALON_TEXT_LOCALE` where it has none.
 * Agent-facing text stays in `AVALON_TEXT_LOCALE` so prompts don't move.
 */
export const textLocale = Effect.fn("AvalonCompanyProfile.textLocale")(function* (
  orgId: AvalonOrgId,
) {
  return localeOf((yield* companyMoney(orgId)).country) ?? AVALON_TEXT_LOCALE;
});

/**
 * A change of country brings that country's currency, year and tax for whichever of them the
 * same change doesn't give. The currency stays where money is already kept in it: those amounts
 * have no other, and would read as so many of the new one.
 */
const followCountry = (data: AvalonCompanyProfileData, patch: ProfilePatch, keeps: boolean) => {
  if (patch.country === undefined || patch.country === moneyOf(data).country) return {};
  const currency = patch.country === null ? undefined : countryCurrency(patch.country);
  return {
    ...(currency === undefined || keeps ? {} : { homeCurrency: currency }),
    financialYearStartMonth: regionOf(patch.country)?.financialYearStartMonth ?? 1,
    daysOff: undefined,
    tax: taxOf(patch.country),
    secondTax: undefined,
    taxNumber: undefined,
  };
};

export const unknownCountry = (country: string) =>
  new AvalonChatError({
    reason: "invalid_state",
    message: `Country: ${country} isn't a country Avalon Flow knows. Write its two-letter code, like GB, US or IN.`,
  });

/** Only the fields given change. A `rev` other than the stored one is refused unless nothing would change. */
export const setProfile = Effect.fn("AvalonCompanyProfile.set")(function* (
  orgId: AvalonOrgId,
  writer: ProfileWriter,
  patch: ProfilePatch,
  rev: number | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  // It would save what the company said then over what it says now.
  if ((yield* CompanyAsOf) !== undefined)
    return yield* Effect.die(new Error("Company details can't be changed while read as of then."));
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const stored = yield* storedProfile(orgId);
      const { data, pending, waiting, countryAsk, rev: storedRev } = stored;
      if (pending && patch.country != null && countryCurrency(patch.country) === undefined)
        return yield* unknownCountry(patch.country);
      const hasNumber = typeof patch.gstin === "string" || typeof patch.taxNumber === "string";
      if (patch.taxRegistered === false && hasNumber)
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: "A company with a tax number is registered for its tax: send one or the other.",
        });
      const keeps = !pending && (yield* homeMoneyKept(orgId));
      if (keeps && patch.homeCurrency !== undefined && patch.homeCurrency !== data.homeCurrency)
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: `Your books already hold amounts in ${data.homeCurrency}, so they stay in it. An invoice, quote or bill can be in any currency.`,
        });
      const country = patch.country === undefined ? moneyOf(data).country : patch.country;
      const own = regionOf(country)?.ownTaxNumber;
      if (
        typeof patch.taxNumber === "string" &&
        own &&
        !new RegExp(`^${own.like}$`).test(patch.taxNumber)
      )
        return yield* new AvalonChatError({ reason: "invalid_state", message: own.say });
      const { bank, brand, ...rest } = patch;
      if (patch.taxRegistered === false) rest.taxNumber = null;
      const given = <A extends object>(value: A | undefined) =>
        Object.fromEntries(Object.entries(value ?? {}).filter(([, one]) => one !== undefined));
      const { taxRegistered: _said, ...merged }: AvalonCompanyProfileData = {
        ...data,
        ...followCountry(data, patch, keeps),
        ...given(rest),
        bank: { ...data.bank, ...given(bank) },
        brand: { ...data.brand, ...given(brand) },
      };
      // A tax number and "not registered" exclude each other: the newer word wins. Another
      // country's tax is another question, so a new country unsays it.
      const moved = patch.country !== undefined && patch.country !== moneyOf(data).country;
      const notRegistered =
        patch.taxRegistered !== undefined
          ? patch.taxRegistered === false
          : data.taxRegistered === false && !hasNumber && !moved;
      const next: AvalonCompanyProfileData = notRegistered
        ? { ...merged, gstin: null, taxRegistered: false }
        : merged;
      // Only a saved country ends the wait; a logo, a name or "no country" keeps it.
      const stillPending = pending && (next.country ?? null) === null;
      const preserved = (profile: AvalonCompanyProfileData, pending: boolean) => ({
        ...profile,
        ...(countryAsk === undefined ? {} : { countryAsk }),
        ...(stored.printLooks === undefined ? {} : { printLooks: stored.printLooks }),
        ...(pending ? { countryPending: true as const } : {}),
        ...(pending && waiting.length > 0 ? { countryWaiting: waiting } : {}),
      });
      if (pending && !stillPending) yield* settleCurrency(orgId, next.homeCurrency);
      const json = yield* encodeProfile(preserved(next, stillPending));
      if (json === (yield* encodeProfile(preserved(data, pending))))
        return yield* readProfile(orgId);
      if (rev !== undefined && rev !== storedRev)
        return yield* new AvalonChatError({
          reason: "conflict",
          message: `The company profile changed since you read it; it is at revision ${storedRev} now.`,
        });
      const now = yield* Clock.currentTimeMillis;
      const by = writer._tag === "person" ? writer.personId : writer.agentId;
      yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
          updated_by_kind, updated_by_id)
        VALUES (${orgId}, ${json}, 1, ${now}, ${writer._tag}, ${by})
        ON CONFLICT (org_id) DO UPDATE SET profile_json = excluded.profile_json,
          rev = avalon_company_profile.rev + 1, updated_at = excluded.updated_at,
          updated_by_kind = excluded.updated_by_kind, updated_by_id = excluded.updated_by_id`;
      yield* (yield* AvalonRefreshObserver).touch(orgId, "company");
      return yield* readProfile(orgId);
    }),
  );
});

const {
  orgId: _orgId,
  rev: _rev,
  logo: _logo,
  ...patchFields
} = AvalonCompanyProfileSetInput.fields;
const PatchJson = Schema.fromJsonString(
  Schema.Struct({
    ...patchFields,
    logo: Schema.optional(Schema.NullOr(AvalonCompanyLogo)),
    timeZone: Schema.optional(AvalonOwnerTimeZone.fields.timeZone),
  }),
);
const encodePatch = Schema.encodeEffect(PatchJson);
const decodePatch = Schema.decodeUnknownEffect(PatchJson);
// Home currency, rates, country, year and tax are the owner's own settings; no agent card proposes them.
const LABELS: Record<
  Exclude<
    keyof ProfilePatch,
    | "bank"
    | "brand"
    | "logo"
    | "homeCurrency"
    | "rates"
    | "autoRates"
    | "country"
    | "financialYearStartMonth"
    | "tax"
    | "secondTax"
    | "taxRegistered"
    | "daysOff"
    | "holidays"
    | "openHours"
  >,
  string
> = {
  taxNumber: "Tax number",
  gstin: "GSTIN",
  pan: "PAN",
  placeOfSupply: "Place of supply",
  sac: "SAC",
  lutNumber: "LUT number",
  lutDate: "LUT date",
  legalName: "Legal name",
  tradeName: "Trade name",
  address: "Address",
};
const BANK_LABELS: Record<keyof AvalonCompanyProfileData["bank"], string> = {
  accountName: "Bank account name",
  accountNumber: "Bank account number",
  ifsc: "Bank IFSC",
  bankName: "Bank name",
  branch: "Bank branch",
  upi: "UPI",
  code: "Bank code",
  swift: "SWIFT or BIC",
};
const BRAND_LABELS: Record<keyof AvalonCompanyProfileData["brand"], string> = {
  primaryColor: "Brand colour",
  secondaryColor: "Second brand colour",
  font: "Document font",
  footer: "Document footer",
};
const ZONE_LINE = "Time zone";
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const daysLine = (days: ReadonlyArray<number>) =>
  days.length === 0 ? "none" : days.map((day) => DAYS[day]).join(", ");
const hoursLine = (hours: AvalonCompanyProfileData["openHours"]) =>
  hours === undefined ? "09:00 to 17:00" : `${hours.from} to ${hours.to}`;
type Holidays = NonNullable<AvalonCompanyProfileData["holidays"]>;
/** What a new list adds and drops, each by its day and name. */
const holidayLines = (from: Holidays, to: Holidays | undefined) => {
  const only = (these: Holidays, those: Holidays) =>
    these
      .filter((one) => !those.some((two) => two.day === one.day && two.name === one.name))
      .map((one) => `${one.day} ${one.name}`)
      .join(", ");
  if (to === undefined) return [];
  const added = only(to, from);
  const dropped = only(from, to);
  return [
    ...(added === "" ? [] : [`Holidays added: ${added}`]),
    ...(dropped === "" ? [] : [`Holidays removed: ${dropped}`]),
  ];
};
const logoLine = (logo: AvalonCompanyLogo | null) =>
  logo === null
    ? "none"
    : `${logo.name} (${logo.mimeType === "image/svg+xml" ? "SVG" : logo.mimeType === "image/png" ? "PNG" : "JPEG"}${logo.width === null || logo.height === null ? "" : `, ${logo.width} × ${logo.height} px`}, ${Math.max(1, Math.round(logo.bytes / 1024))} KB)`;

/**
 * Each field the patch changes, old value beside new, as the owner's card shows it: bank details
 * and tax ids first, since they go on invoices.
 */
export const changeLines = (
  current: AvalonCompanyProfileData & { readonly timeZone?: string },
  patch: ProfileAsk,
) => {
  const region = regionOf(patch.country === undefined ? moneyOf(current).country : patch.country);
  const labels = { ...LABELS, taxNumber: region?.taxIdLabel ?? LABELS.taxNumber };
  const bankLabels = { ...BANK_LABELS, code: region?.bankCode?.label ?? BANK_LABELS.code };
  const line = (label: string, from: string | null, to: string | null | undefined) =>
    to === undefined || to === from ? [] : [`${label}: ${from ?? "none"} → ${to ?? "cleared"}`];
  return [
    ...(Object.keys(BANK_LABELS) as Array<keyof typeof BANK_LABELS>).flatMap((key) =>
      line(bankLabels[key], current.bank[key] ?? null, patch.bank?.[key]),
    ),
    ...(Object.keys(LABELS) as Array<keyof typeof LABELS>).flatMap((key) =>
      line(labels[key], current[key] ?? null, patch[key]),
    ),
    ...(patch.daysOff === undefined
      ? []
      : line("Days off", daysLine(current.daysOff ?? []), daysLine(patch.daysOff))),
    ...(patch.openHours === undefined
      ? []
      : line("Open", hoursLine(current.openHours), hoursLine(patch.openHours))),
    ...holidayLines(current.holidays ?? [], patch.holidays),
    ...line(ZONE_LINE, current.timeZone ?? null, patch.timeZone),
    ...(patch.logo === undefined || patch.logo?.sha256 === current.logo?.sha256
      ? []
      : [
          `Logo: ${logoLine(current.logo)} → ${patch.logo === null ? "cleared" : logoLine(patch.logo)}`,
        ]),
    ...(Object.keys(BRAND_LABELS) as Array<keyof typeof BRAND_LABELS>).flatMap((key) =>
      line(BRAND_LABELS[key], current.brand[key], patch.brand?.[key]),
    ),
  ];
};

/**
 * Whether the patch changes bank details, a tax id or the documents' footer: what every invoice,
 * quote and receipt prints, and where clients pay. Text an earlier turn read can sit unmarked in
 * chat or memory, so these always wait on a Confirm.
 */
export const changesInvoiceFacts = (current: AvalonCompanyProfileData, patch: ProfileAsk) => {
  const {
    bank: _bank,
    gstin: _gstin,
    taxNumber: _taxNumber,
    pan: _pan,
    placeOfSupply: _placeOfSupply,
    sac: _sac,
    lutNumber: _lutNumber,
    lutDate: _lutDate,
    brand,
    ...rest
  } = patch;
  const { footer: _footer, ...look } = brand ?? {};
  const others = brand === undefined ? rest : { ...rest, brand: look };
  return changeLines(current, others).length !== changeLines(current, patch).length;
};

/** An agent's change, stored as asked against the profile at `baseRev`; the same one twice is one. */
export const proposeChange = Effect.fn("AvalonCompanyProfile.proposeChange")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly changeId: string;
  readonly agentId: string;
  readonly wakeupId: string;
  readonly patch: ProfileAsk;
  readonly baseRev: number;
  readonly now: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_profile_changes (org_id, change_id, agent_id, wakeup_id, patch_json,
      base_rev, proposed_at)
    VALUES (${input.orgId}, ${input.changeId}, ${input.agentId}, ${input.wakeupId},
      ${yield* encodePatch(input.patch)}, ${input.baseRev}, ${input.now})
    ON CONFLICT (org_id, change_id) DO NOTHING`;
});

// Shell, numbers and unconfirmed client details cards (`shell/changes.ts`, `numbers/watch.ts`,
// `unconfirmedFacts.ts`) share this table under `sc_`, `nw_` and `uf_` ids; these skip them.
/**
 * A newer change card replaces every older one still unanswered: they can never be confirmed, so
 * an emptier, older card can't overwrite what the newer one shows. Returns their cards to close.
 */
export const replaceOlderChanges = Effect.fn("AvalonCompanyProfile.replaceOlderChanges")(function* (
  orgId: AvalonOrgId,
  changeId: string,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const older = yield* sql<{ changeId: string; widgetId: string }>`
    SELECT change_id AS "changeId", widget_id AS "widgetId" FROM avalon_profile_changes
    WHERE org_id = ${orgId} AND change_id != ${changeId} AND widget_id IS NOT NULL
      AND applied_at IS NULL AND declined_at IS NULL AND substr(change_id, 1, 3) NOT IN ('sc_', 'nw_', 'uf_')
    ORDER BY change_id`;
  if (older.length === 0) return [];
  yield* sql`UPDATE avalon_profile_changes SET declined_at = ${now}
    WHERE org_id = ${orgId} AND change_id IN ${sql.in(older.map((row) => row.changeId))}`;
  return older.map((row) => row.widgetId);
});

/** What this agent already asked for on a card that can still be confirmed, for its newer card to carry along. */
export const waitingPatch = Effect.fn("AvalonCompanyProfile.waitingPatch")(function* (
  orgId: AvalonOrgId,
  agentId: string,
  rev: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const askedSince = iso((yield* Clock.currentTimeMillis) - AVALON_CHOICE_CARD_TTL_MS);
  const [row] = yield* sql<{
    patch: string;
  }>`SELECT patch_json AS patch FROM avalon_profile_changes c
    WHERE org_id = ${orgId} AND agent_id = ${agentId} AND base_rev = ${rev}
      AND EXISTS (SELECT 1 FROM avalon_widgets w WHERE w.org_id = c.org_id
        AND w.widget_id = c.widget_id AND w.closed_at IS NULL AND w.updated_at > ${askedSince})
      AND applied_at IS NULL AND declined_at IS NULL AND substr(change_id, 1, 3) NOT IN ('sc_', 'nw_', 'uf_')
    ORDER BY proposed_at DESC, change_id LIMIT 1`;
  return row === undefined ? undefined : yield* decodePatch(row.patch);
});

/** The older ask with the newer over it, field by field. */
export const patchOver = (older: ProfileAsk, newer: ProfileAsk): ProfileAsk => ({
  ...older,
  ...newer,
  ...(older.bank === undefined ? {} : { bank: { ...older.bank, ...newer.bank } }),
  ...(older.brand === undefined ? {} : { brand: { ...older.brand, ...newer.brand } }),
});

export const attachChangeCard = Effect.fn("AvalonCompanyProfile.attachChangeCard")(function* (
  orgId: AvalonOrgId,
  changeId: string,
  widgetId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_profile_changes SET widget_id = ${widgetId}
    WHERE org_id = ${orgId} AND change_id = ${changeId} AND widget_id IS NULL`;
});

/**
 * The owner's answer on a profile change card: a tap on Confirm applies exactly the stored patch,
 * once, and only to the profile revision the card showed. A reaction answers nothing here. Any
 * other card is not this one's business.
 */
export const answerChange = Effect.fn("AvalonCompanyProfile.answerChange")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly widgetId: string;
  readonly personId: string;
  readonly confirmed: boolean;
  readonly via: "tap" | "reaction";
  readonly now: number;
  readonly setZone: SetZone;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    changeId: string;
    patch: string;
    baseRev: number;
    done: number;
  }>`SELECT c.change_id AS "changeId", c.patch_json AS patch, c.base_rev AS "baseRev",
      (c.applied_at IS NOT NULL OR c.declined_at IS NOT NULL) AS done
    FROM avalon_profile_changes c
    WHERE c.org_id = ${input.orgId} AND c.widget_id = ${input.widgetId}
      AND substr(c.change_id, 1, 3) NOT IN ('sc_', 'nw_', 'uf_')`;
  if (row === undefined) return;
  // Cancel changes nothing, so someone who no longer manages the company can still tap it.
  if (
    input.confirmed &&
    !(yield* holds(input.orgId, AvalonPersonId.make(input.personId), "company").pipe(Effect.orDie))
  )
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message:
        "Only owners and teammates who manage company settings can change the company profile.",
    });
  if (input.via === "reaction")
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Tap Change it or No on the card to answer a company profile change.",
    });
  if (row.done === 1)
    return yield* new AvalonChatError({
      reason: "widget_changed",
      message: "This change was already answered or replaced by a newer one.",
    });
  if (!input.confirmed) {
    yield* sql`UPDATE avalon_profile_changes SET declined_at = ${input.now}
      WHERE org_id = ${input.orgId} AND change_id = ${row.changeId}`;
    return { title: "Not changed", text: "You said no, so the company details stay as they were." };
  }
  const lines = yield* applyChange(
    input.orgId,
    row.changeId,
    input.personId,
    input.now,
    input.setZone,
  );
  // The card above already lists each change, old beside new.
  return {
    title: "Company details changed",
    text:
      lines.length === 0
        ? "Saved; nothing in the details was different."
        : lines.every((line) => line.startsWith(ZONE_LINE))
          ? "Saved. Check-ins and due days follow the new time zone from now on."
          : "Saved. Documents made from now on use these details.",
  };
});

/**
 * Confirm's writer: the stored change, as `personId`, only at the revision it was asked against,
 * marked applied. Returns each field it changed, old beside new.
 */
export const applyChange = Effect.fn("AvalonCompanyProfile.applyChange")(function* (
  orgId: AvalonOrgId,
  changeId: string,
  personId: string,
  now: number,
  setZone: SetZone,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ patch: string; baseRev: number }>`SELECT patch_json AS patch,
      base_rev AS "baseRev" FROM avalon_profile_changes
    WHERE org_id = ${orgId} AND change_id = ${changeId}`;
  if (row === undefined)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "That change can no longer be read, so nothing was changed.",
    });
  const patch = yield* decodePatch(row.patch);
  const current = yield* readProfile(orgId);
  if (current.rev !== row.baseRev)
    return yield* new AvalonChatError({
      reason: "conflict",
      message:
        "The company profile changed since this change was asked for, so nothing was changed. Ask for the change again.",
    });
  const zone = yield* requireOwnerZone(orgId);
  const { timeZone, ...details } = patch;
  yield* setProfile(orgId, { _tag: "person", personId }, details, row.baseRev);
  if (timeZone !== undefined && timeZone !== zone)
    yield* setZone(orgId, timeZone).pipe(
      Effect.tapError((cause) => Effect.logWarning("Avalon time zone not saved", { orgId, cause })),
      Effect.mapError(
        () =>
          new AvalonChatError({
            reason: "unavailable",
            message: "The time zone couldn't be saved, so nothing was changed. Try again.",
          }),
      ),
    );
  yield* sql`UPDATE avalon_profile_changes SET applied_at = ${now}
    WHERE org_id = ${orgId} AND change_id = ${changeId}`;
  return changeLines({ ...current, timeZone: zone }, patch);
});
