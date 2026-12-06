import { KIN_CURRENCY_CODES, KinCompanyProfile } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { SimHandle, SimRule } from "../../types.ts";
import { companyProfile, replace } from "./fixtures.ts";

const decode = Schema.decodeUnknownSync(KinCompanyProfile);
const encode = Schema.encodeSync(KinCompanyProfile);
export const setCompany = "kin.work.setCompanyProfile";

export function rateProfile(count: number, ...rules: ReadonlyArray<SimRule>) {
  return async (sim: SimHandle) => {
    const profile = decode(await sim.rpc("owner", companyProfile));
    const { referenceRates: _referenceRates, rateFetch: _rateFetch, ...rest } = profile;
    const currencies = [...KIN_CURRENCY_CODES].filter((code) => code !== profile.homeCurrency);
    const rates = currencies.slice(0, count).map((currency, i) => ({
      currency,
      rate: String(80 + i * 10),
      asOf: "2026-12-01",
    }));
    await sim.setRules([
      replace(companyProfile, encode(decode({ ...rest, rates, autoRates: false }))),
      ...rules,
    ]);
  };
}
