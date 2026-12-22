import {
  type AvalonSpaceCustomField,
  type AvalonSpaceField,
  type AvalonSpaceList,
  type AvalonSpaceShapeInput,
  type AvalonSpaceValues,
} from "@t3tools/contracts";

type Field = AvalonSpaceCustomField;
export function editFields(
  current: readonly Field[],
  op: NonNullable<AvalonSpaceShapeInput["field"]>,
  name: string,
  builtIns: readonly AvalonSpaceField[],
) {
  const previous = op._tag === "add" ? undefined : current.find((field) => field.name === op.name);
  if (op._tag !== "add" && !previous) return "That field is no longer here.";
  const list = op._tag === "add" ? op.list : previous?.list;
  const label = op._tag === "retire" ? previous?.label : op.label;
  if (!label || !list) return "Choose a list and a field name.";
  const same = (other: string) => other.trim().toLowerCase() === label.trim().toLowerCase();
  if (
    builtIns.some((field) => same(field.label)) ||
    current.some((field) => field !== previous && field.list === list && same(field.label))
  )
    return "This list already has a field with that name.";
  switch (op._tag) {
    case "add": {
      if (current.length >= 20) return "A space can have up to 20 added fields and steps.";
      const choices = op.choices?.map((choice) => choice.trim());
      if (op.kind === "choice") {
        if (
          !choices ||
          choices.length < 2 ||
          new Set(choices.map((choice) => choice.toLowerCase())).size !== choices.length
        )
          return "Give at least two different choices.";
      } else if (choices !== undefined) return "Only a choice field takes options.";
      const field: Field = {
        list,
        label,
        name,
        ...(op.kind === "date" ? { kind: "text", format: "date" } : { kind: op.kind }),
        ...(choices ? { choices } : {}),
      };
      return [...current, field];
    }
    case "rename":
      return current.map((field) => (field === previous ? { ...field, label } : field));
    case "retire":
      return current.map((field) => {
        if (field !== previous) return field;
        const { retired: _, ...spec } = field;
        return op.retired ? { ...spec, retired: true as const } : spec;
      });
  }
}

export const customFor = (fields: readonly Field[], list: AvalonSpaceList) =>
  fields.filter((field) => field.list === list && !field.retired);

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

export function customSpec(field: Field, writes: boolean): AvalonSpaceField {
  const choices = field.kind === "step" ? ["To do", "Done"] : field.choices;
  return {
    name: field.name,
    label: field.label,
    writes,
    kind: choices ? "choice" : (field.format ?? "text"),
    ...(choices ? { options: choices.map((name) => ({ id: name, name })) } : {}),
  };
}
