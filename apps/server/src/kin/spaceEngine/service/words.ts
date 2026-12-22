type Worded = { readonly words?: unknown } | undefined;

const held = (of: Worded): Readonly<Record<string, unknown>> =>
  typeof of?.words === "object" && of.words !== null
    ? (of.words as Readonly<Record<string, unknown>>)
    : typeof of?.words === "string"
      ? { one: of.words }
      : {};
const text = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

/** "looks_after" as a person reads it. */
export const readable = (name: string) => {
  const spaced = name.replaceAll("_", " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

export const labelOf = (name: string, of: Worded) => {
  const words = held(of);
  return text(words.one) ?? text(words.label) ?? readable(name);
};
/** What a choice or a stage is called: its field's own words, else its name. */
export const optionLabel = (option: string, of: Worded) => {
  const options = held(of).options as Readonly<Record<string, unknown>> | undefined;
  return text(options?.[option]) ?? readable(option);
};
export const kindWords = (kind: string, of: Worded) => {
  const words = held(of);
  const one = text(words.one) ?? readable(kind);
  return {
    one,
    many: text(words.many) ?? readable(kind),
    add: text(words.add) ?? `Add ${one.toLowerCase()}`,
  };
};
