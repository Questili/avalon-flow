import * as Effect from "effect/Effect";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonCompanyProfile } from "@t3tools/contracts/avalonFinance";
import { regionOf } from "@t3tools/contracts/avalonRegion";
import { avalonDayName } from "@t3tools/contracts/avalonWhen";

import { homeStateOf } from "../../gendocs/compute.ts";
import { agentProfile, countryFirst } from "../../work/companyProfile.ts";
import type { CompanyDetails } from "../companyDetails.ts";
import { typeOf } from "../build/words.ts";
import { kindOfId } from "../engine.ts";
import type { C } from "../lang.ts";
import type { Cmd } from "../types.ts";
import { WEEK } from "../workdays.ts";

const undertakingOf = ({ lutNumber, lutDate }: AvalonCompanyProfile) =>
  !lutNumber ? null : lutDate ? `${lutNumber}, dated ${avalonDayName(lutDate)}` : lutNumber;

export const factsOfProfile = (profile: AvalonCompanyProfile): CompanyDetails => {
  const rateOf = (tax: { readonly rate: string | null } | null | undefined) =>
    tax?.rate == null ? null : Number(tax.rate);
  const region = regionOf(profile.country);
  // Only a region that taxes a sale at home in two halves says who the second one goes to.
  const home = region?.byState ? homeStateOf(profile.gstin, profile.placeOfSupply) : undefined;
  return {
    country: profile.country ?? null,
    state: home?.name ?? profile.placeOfSupply,
    tax_registered: profile.taxRegistered === false ? "no" : "yes",
    tax_rate: rateOf(profile.tax),
    // As documents have it: a tax split by state always goes on top of the prices.
    prices_include_tax: home === undefined && profile.tax?.pricesInclude === true ? "yes" : "no",
    year_start_month: profile.financialYearStartMonth,
    home_currency: profile.homeCurrency,
    name: profile.tradeName ?? profile.legalName,
    tax_number: (region?.byState ? profile.gstin : profile.taxNumber) ?? null,
    tax_id_name: region?.taxIdLabel ?? null,
    tax_name: profile.tax?.name ?? region?.tax ?? null,
    state_tax_name: home?.tax ?? null,
    second_tax_name: profile.secondTax?.name ?? null,
    second_tax_rate: rateOf(profile.secondTax),
    tax_code: profile.sac,
    export_undertaking: undertakingOf(profile),
    ...(profile.daysOff === undefined
      ? {}
      : { days_off: profile.daysOff.map((day) => WEEK[day]!) }),
    ...(profile.openHours
      ? { hours: [profile.openHours.from, profile.openHours.to] as const }
      : {}),
    holidays: (profile.holidays ?? []).map(({ day }) => day),
  };
};

/** Refuses commands that say an amount while the company's country, and so its currency, isn't chosen. */
export const countryBeforeAmounts = Effect.fn("SpaceEngine.countryBeforeAmounts")(function* (
  orgId: AvalonOrgId,
  c: C,
  commands: ReadonlyArray<Cmd>,
) {
  if (saysAmount(c, commands)) yield* countryFirst(orgId, { saved: true });
});
export const saysAmount = (c: C, commands: ReadonlyArray<Cmd>) =>
  commands.some(
    (one) =>
      "with" in one &&
      Object.entries(one.with ?? {}).some(
        ([name, value]) =>
          value !== null &&
          typeOf(c, one.do === "add" ? one.kind : kindOfId(one.id), name)?.t === "money",
      ),
  );

/** What `company.<detail>` and `{company_year}` read, from the company's own profile. */
export const companyFacts = Effect.fn("SpaceEngine.companyFacts")(function* (org: string) {
  const { profile } = yield* agentProfile(AvalonOrgId.make(org), false).pipe(
    Effect.orElseSucceed(() => ({ profile: undefined })),
  );
  return profile ? factsOfProfile(profile) : ({} satisfies CompanyDetails);
});
