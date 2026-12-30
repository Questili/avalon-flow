import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonSecondTax } from "@t3tools/contracts/avalonFinance";
import { paperOf, regionOf, unregisteredTax } from "@t3tools/contracts/avalonRegion";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { type CompanyMoney, readProfile, recordingCurrency } from "../work/companyProfile.ts";
import { dayIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import { logoFile, logoPath } from "./brand.ts";
import { GST_REGIME, type TaxRegime } from "./compute.ts";
import {
  type Facts,
  givesMoney,
  type InputDecl,
  type Recipe,
  sourceOf,
  type Value,
} from "./recipe.ts";

/**
 * What a recipe's inputs read of the company, gathered before it renders. A company's records are
 * printed from their Space (`spaceEngine/prints`), so a recipe reads none of them.
 */

/**
 * The tax a document charges, by the company's country: GST in India, else its own one tax; none,
 * with the line its documents say instead, for a company not registered for it.
 */
export const taxRegimeOf = (
  money: Pick<CompanyMoney, "country" | "tax"> & {
    readonly secondTax?: AvalonSecondTax | null | undefined;
    readonly taxRegistered?: false | null | undefined;
  },
): TaxRegime => {
  const unregistered =
    money.taxRegistered === false
      ? { notRegistered: unregisteredTax(money.country, money.tax?.name).line }
      : {};
  const second = money.secondTax;
  return regionOf(money.country)?.byState !== undefined
    ? { ...GST_REGIME, ...unregistered }
    : {
        _tag: "flat",
        name: money.tax?.name ?? "Tax",
        rate: money.tax?.rate ?? null,
        pricesInclude: money.tax?.pricesInclude === true,
        ...(second?.rate ? { second: { name: second.name, rate: second.rate } } : {}),
        ...unregistered,
      };
};

// Bank details and tax ids; a company's name, address and place of supply are on what it sends out.
const SENSITIVE_COMPANY = /^(?:bank\.|gstin$|taxNumber$|pan$)/;

export const gatherFacts = Effect.fn("AvalonDocFacts.gather")(function* (
  orgId: AvalonOrgId,
  recipe: Recipe,
  given: Readonly<Record<string, unknown>>,
) {
  const profile = yield* readProfile(orgId);
  const today = dayIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId));
  const wantsLogo = recipe.inputs.some((input) => sourceOf(input.from)?._tag === "logo");
  const bytes = wantsLogo && profile.logo !== null ? yield* logoFile(profile.logo) : null;
  const logo =
    bytes === null || profile.logo === null ? null : { ...bytes, sha256: profile.logo.sha256 };
  const facts: Facts = (source) => {
    switch (source._tag) {
      case "company": {
        const [head, tail] = source.key.split(".");
        const value: unknown =
          head === "bank" && tail !== undefined
            ? Reflect.get(profile.bank ?? {}, tail)
            : head === "brand" && tail !== undefined
              ? Reflect.get(profile.brand, tail)
              : head === "gstin" || head === "taxNumber"
                ? (profile.gstin ?? profile.taxNumber)
                : head === "paper"
                  ? paperOf(profile.country)
                  : Reflect.get(profile, head!);
        return typeof value === "string" && value.length > 0 ? value : null;
      }
      case "logo":
        return logo === null ? null : logoPath(logo.extension);
      case "today":
        return today;
    }
  };
  return {
    facts,
    logo,
    tax: taxRegimeOf(profile),
    country: profile.country,
    // An amount the requester gives is read in the company's currency, which waits on its country.
    currency: givesMoney(recipe, given)
      ? yield* recordingCurrency(orgId, { saved: false })
      : profile.homeCurrency,
  };
});

const reads = (input: InputDecl) => {
  const source = sourceOf(input.from);
  return (
    input.type === "money" ||
    Object.values(input.columns).includes("money") ||
    (source?._tag === "company" && SENSITIVE_COMPANY.test(source.key))
  );
};

/**
 * Whether a document is confidential: any value it was given is, by where it came from. The
 * recipe's own `sensitive` can only raise it.
 */
export const jobSensitive = (recipe: Recipe, inputs: Readonly<Record<string, Value>>) =>
  recipe.sensitive ||
  recipe.inputs.some((input) => {
    const value = inputs[input.name];
    return value !== null && value !== undefined && reads(input);
  });
