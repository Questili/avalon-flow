import type { KinSpaceCustomField, KinSpaceValues } from "@t3tools/contracts";

type Field = KinSpaceCustomField;

export function customValues(
  fields: readonly Field[],
  stored: Readonly<Record<string, unknown>>,
): KinSpaceValues {
  return Object.fromEntries(
    fields.map((field) => {
      const value = stored[field.name];
      return [field.name, typeof value === "string" ? value : null];
    }),
  );
}
