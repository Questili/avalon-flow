import { KIN_CURRENCY_CODES, KinCompanyProfile } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { SimHandle, SimRule } from "../../types.ts";
import { companyProfile, replace } from "./fixtures.ts";

const decode = Schema.decodeUnknownSync(KinCompanyProfile);
const encode = Schema.encodeSync(KinCompanyProfile);
export const setCompany = "kin.work.setCompanyProfile";

export function foreignCodes(home: string) {
  return [...KIN_CURRENCY_CODES].filter((code) => code !== home);
}

export async function rateRule(sim: SimHandle, count: number) {
  const profile = decode(await sim.rpc("owner", companyProfile));
  const { referenceRates: _referenceRates, rateFetch: _rateFetch, ...rest } = profile;
  const rates = foreignCodes(profile.homeCurrency)
    .slice(0, count)
    .map((currency, i) => ({
      currency,
      rate: String(80 + i * 10),
      asOf: "2026-12-01",
    }));
  return replace(companyProfile, encode(decode({ ...rest, rates, autoRates: false })));
}

export function rateProfile(count: number, ...rules: ReadonlyArray<SimRule>) {
  return async (sim: SimHandle) => sim.setRules([await rateRule(sim, count), ...rules]);
}
