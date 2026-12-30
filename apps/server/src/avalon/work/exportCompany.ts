import { regionOf, regionWords } from "@t3tools/contracts/avalonRegion";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { profiles } from "../lead/AvalonLeadProvision.ts";
import { agentCharacterFor } from "../lead/agentPage.ts";
import { companyProfile } from "./companyDetails.ts";

export const companyFor = Effect.fn("AvalonExport.company")(function* (
  viewer: PersonIdentity,
  name: string,
) {
  const profile = yield* companyProfile([viewer], { orgId: viewer.orgId });
  const {
    legalName,
    tradeName,
    address,
    country,
    placeOfSupply,
    gstin,
    taxNumber,
    pan,
    sac,
    lutNumber,
    lutDate,
    homeCurrency,
    financialYearStartMonth,
    tax,
    secondTax,
    taxRegistered,
    daysOff,
    holidays = [],
    openHours,
    brand,
    rates,
    autoRates,
  } = profile;
  const row = {
    name,
    legalName,
    tradeName,
    address,
    country,
    placeOfSupply,
    gstin,
    taxNumber,
    pan,
    sac,
    lutNumber,
    lutDate,
    homeCurrency,
    financialYearStartMonth,
    tax,
    secondTax,
    taxRegistered,
    daysOff,
    holidays,
    openHours,
    brand,
    rates,
    autoRates,
  };
  const text = [
    name,
    legalName !== name && legalName,
    tradeName !== name && tradeName,
    address,
    country,
    `Home currency: ${homeCurrency}`,
    financialYearStartMonth && `Financial year starts in month ${financialYearStartMonth}`,
    placeOfSupply && `Place of supply: ${placeOfSupply}`,
    (gstin ?? taxNumber) &&
      `${regionOf(country)?.taxIdLabel ?? "Tax number"}: ${gstin ?? taxNumber}`,
    pan && `PAN: ${pan}`,
    sac && `${regionWords(country).itemCode}: ${sac}`,
    lutNumber && `LUT: ${lutNumber} ${lutDate ?? ""}`,
    tax && `${tax.name}: ${tax.rate === null ? "not set" : tax.rate + "%"}`,
    secondTax && `${secondTax.name}: ${secondTax.rate ?? "not set"}% ${secondTax.number ?? ""}`,
    taxRegistered === false && "Not registered for tax",
    openHours && `Open: ${openHours.from} to ${openHours.to}`,
    ...holidays.map(({ day, name: called }) => `Holiday: ${day} ${called}`),
    ...rates.map((rate) => `1 ${rate.currency} = ${rate.rate} ${homeCurrency}`),
  ]
    .filter(Boolean)
    .join("\n");
  return { row, text, logo: profile.logo };
});

export const agentsFor = (viewer: PersonIdentity) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const visible = yield* profiles(viewer, { includeRetired: true });
      return Stream.fromIterable(visible).pipe(
        Stream.mapEffect((agent) =>
          Effect.gen(function* () {
            const { agentId, name, domain, charter, intro, roleTags, paused, retired } = agent;
            const { character, avalonCharacter, ownCharacter } = yield* agentCharacterFor({
              by: viewer,
              orgId: viewer.orgId,
              agentId,
            });
            const status = retired ? "Retired" : paused ? "Paused" : "Active";
            return {
              row: {
                agentId,
                name,
                domain,
                charter,
                intro,
                roleTags,
                status,
                character,
                avalonCharacter,
                ownCharacter,
              },
              text: [
                `# ${name} · ${domain} (${status})`,
                intro,
                charter,
                character?.body ?? avalonCharacter,
              ]
                .filter(Boolean)
                .join("\n"),
            };
          }),
        ),
      );
    }),
  );
