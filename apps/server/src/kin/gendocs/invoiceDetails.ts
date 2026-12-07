import { KinCompanyBank, KinCompanyBrand, KinCompanyProfileSetInput } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { Recipe, Value } from "./recipe.ts";

export const InvoiceDetails = Schema.Struct({
  address: KinCompanyProfileSetInput.fields.address,
  bank: KinCompanyProfileSetInput.fields.bank,
  footer: Schema.optional(KinCompanyBrand.fields.footer),
});
const decodeDetails = Schema.decodeUnknownOption(InvoiceDetails);
export const readDetails = Schema.decodeUnknownOption(Schema.fromJsonString(InvoiceDetails));
const bankKeys = Object.keys(KinCompanyBank.fields) as Array<keyof typeof KinCompanyBank.fields>;

export const printedInvoiceDetails = (recipe: Recipe, inputs: Readonly<Record<string, Value>>) => {
  const printed = (from: string) => {
    const input = recipe.inputs.find((one) => one.from === from);
    const value = input === undefined ? undefined : inputs[input.name];
    return typeof value === "string" && value.trim() !== "" ? value : undefined;
  };
  const address = printed("company.address");
  const footer = printed("company.brand.footer");
  const bank = Object.fromEntries(
    bankKeys.flatMap((key) => {
      const value = printed(`company.bank.${key}`);
      return value === undefined ? [] : [[key, value]];
    }),
  );
  if (address === undefined && footer === undefined && Object.keys(bank).length === 0)
    return undefined;
  const decoded = decodeDetails({ address, bank, footer });
  return decoded._tag === "Some" ? decoded.value : undefined;
};
