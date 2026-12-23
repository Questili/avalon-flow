import {
  kinSpaceFits,
  type KinSpaceField,
  type KinSpaceListBlock,
  type KinSpaceRow,
  type KinSpaceValue,
} from "@t3tools/contracts";

export { kinSpaceRowColumns } from "@t3tools/contracts";

export function kinSpaceCell(
  name: string,
  field: KinSpaceField | undefined,
  row: KinSpaceRow,
  text: (field: KinSpaceField | undefined, value: KinSpaceValue | undefined) => string | null,
) {
  return field?.attachment
    ? (row.files?.[field.name]?.join(", ") ?? null)
    : text(field, row.values[name]);
}

/**
 * The date a calendar files records under: its own `dateField`, else the first date it shows, else
 * the list's due or first date, as "Show as" picks one.
 */
export function kinSpaceCalendarField(
  block: KinSpaceListBlock,
  fields: ReadonlyArray<KinSpaceField>,
): KinSpaceField | undefined {
  const dated = (name: string | undefined) =>
    fields.find((one) => one.name === name && kinSpaceFits.date(one));
  return (
    (block.layout === "calendar" ? dated(block.dateField) : undefined) ??
    block.columns.map(dated).find((one) => one !== undefined) ??
    dated("due") ??
    fields.find(kinSpaceFits.date)
  );
}
