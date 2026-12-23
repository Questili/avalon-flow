import type { AvalonSpaceCustomField, AvalonSpaceValues } from "@t3tools/contracts";

type Field = AvalonSpaceCustomField;

export function customValues(
  fields: readonly Field[],
  stored: Readonly<Record<string, unknown>>,
): AvalonSpaceValues {
  return Object.fromEntries(
    fields.map((field) => {
      const value = stored[field.name];
      return [field.name, typeof value === "string" ? value : null];
    }),
  );
}
