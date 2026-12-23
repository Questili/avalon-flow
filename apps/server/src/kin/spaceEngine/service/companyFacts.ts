import * as Effect from "effect/Effect";
import { kinDayName, KinOrgId, type KinCompanyProfile } from "@t3tools/contracts";

import { homeStateOf } from "../../gendocs/compute.ts";
import { agentProfile } from "../../work/companyProfile.ts";
import { regionOf } from "@t3tools/contracts";
import type { CompanyDetails } from "../companyDetails.ts";
import { WEEK } from "../workdays.ts";

const undertakingOf = ({ lutNumber, lutDate }: KinCompanyProfile) =>
  !lutNumber ? null : lutDate ? `${lutNumber}, dated ${kinDayName(lutDate)}` : lutNumber;

export const factsOfProfile = (profile: KinCompanyProfile): CompanyDetails => {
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

/** What `company.<detail>` and `{company_year}` read, from the company's own profile. */
export const companyFacts = Effect.fn("SpaceEngine.companyFacts")(function* (org: string) {
  const { profile } = yield* agentProfile(KinOrgId.make(org), false).pipe(
    Effect.orElseSucceed(() => ({ profile: undefined })),
  );
  return profile ? factsOfProfile(profile) : ({} satisfies CompanyDetails);
});
