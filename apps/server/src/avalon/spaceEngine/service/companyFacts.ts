import * as Effect from "effect/Effect";
import { AvalonOrgId } from "@t3tools/contracts";

import { agentProfile } from "../../work/companyProfile.ts";
import type { CompanyDetails } from "../companyDetails.ts";

/** What `company.<detail>` and `{company_year}` read, from the company's own profile. */
export const companyFacts = Effect.fn("SpaceEngine.companyFacts")(function* (org: string) {
  const { profile } = yield* agentProfile(AvalonOrgId.make(org), false).pipe(
    Effect.orElseSucceed(() => ({ profile: undefined })),
  );
  if (!profile) return {} satisfies CompanyDetails;
  const rate = profile.tax?.rate == null ? Number.NaN : Number(profile.tax.rate);
  return {
    country: profile.country ?? null,
    state: profile.placeOfSupply,
    tax_registered: profile.taxRegistered === false ? "no" : "yes",
    tax_rate: Number.isFinite(rate) ? rate : null,
    year_start_month: profile.financialYearStartMonth,
    home_currency: profile.homeCurrency,
    name: profile.tradeName ?? profile.legalName,
  } satisfies CompanyDetails;
});
