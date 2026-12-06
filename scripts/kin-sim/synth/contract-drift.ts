/** An explicit invalid-wire mutation, never an example of schema synthesis succeeding. */
export function unknownEnum(
  input: unknown,
  path: ReadonlyArray<string | number>,
  declared: ReadonlyArray<string>,
  replacement = "__sim_new_host_enum_member__",
): unknown {
  if (path.length === 0 || declared.includes(replacement))
    throw new Error("Enum drift requires a field path and an unknown literal");
  function patch(value: unknown, index: number): unknown {
    if (index === path.length) {
      if (typeof value !== "string" || !declared.includes(value))
        throw new Error("Enum drift path did not point to a declared literal");
      return replacement;
    }
    const key = path[index]!;
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, key))
      throw new Error("Enum drift path is missing");
    if (Array.isArray(value)) {
      if (typeof key !== "number" || !Number.isSafeInteger(key) || key < 0)
        throw new Error("Enum drift array path needs a numeric index");
      return value.map((item: unknown, offset) => (offset === key ? patch(item, index + 1) : item));
    }
    const fields = value as Record<string, unknown>;
    return { ...fields, [key]: patch(fields[key], index + 1) };
  }
  return patch(input, 0);
}
