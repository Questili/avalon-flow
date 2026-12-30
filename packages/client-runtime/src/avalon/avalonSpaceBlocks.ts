import {
  avalonSpaceFits,
  type AvalonSpaceField,
  type AvalonSpaceListBlock,
  type AvalonSpaceRow,
  type AvalonSpaceValue,
} from "@t3tools/contracts/avalonSpace";

export { avalonSpaceRowColumns } from "@t3tools/contracts/avalonSpace";

export function avalonSpaceCell(
  name: string,
  field: AvalonSpaceField | undefined,
  row: AvalonSpaceRow,
  text: (field: AvalonSpaceField | undefined, value: AvalonSpaceValue | undefined) => string | null,
) {
  return field?.attachment
    ? (row.files?.[field.name]?.join(", ") ?? null)
    : text(field, row.values[name]);
}

/**
 * The date a calendar files records under: its own `dateField`, else the first date it shows, else
 * the list's due or first date, as "Show as" picks one.
 */
export function avalonSpaceCalendarField(
  block: AvalonSpaceListBlock,
  fields: ReadonlyArray<AvalonSpaceField>,
): AvalonSpaceField | undefined {
  const dated = (name: string | undefined) =>
    fields.find((one) => one.name === name && avalonSpaceFits.date(one));
  return (
    (block.layout === "calendar" ? dated(block.dateField) : undefined) ??
    block.columns.map(dated).find((one) => one !== undefined) ??
    dated("due") ??
    fields.find(avalonSpaceFits.date)
  );
}
