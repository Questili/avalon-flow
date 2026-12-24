import { countryBefore } from "../../../work/companyProfile.ts";
import { presetFor, type PresetId } from "./registers.ts";

export const presetDefinition = (id: PresetId, currency: string) => ({
  ...presetFor(id, { homeCurrency: currency, country: countryBefore(currency) }),
  currency,
});
