type Worded = { readonly words?: unknown } | undefined;

const held = (of: Worded): Readonly<Record<string, unknown>> =>
  typeof of?.words === "object" && of.words !== null
    ? (of.words as Readonly<Record<string, unknown>>)
    : typeof of?.words === "string"
      ? { one: of.words }
      : {};
/** One label, or the English one (else the first) when there is one for each language. */
const text = (value: unknown): string | undefined => {
  if (typeof value === "string") return value.trim() || undefined;
  if (typeof value !== "object" || value === null) return undefined;
  const each = value as Readonly<Record<string, unknown>>;
  return (
    text(each.en) ??
    Object.values(each)
      .map(text)
      .find((one) => one !== undefined)
  );
};

/** "looks_after" as a person reads it. */
export const readable = (name: string) => {
  const spaced = name.replaceAll("_", " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

export const labelOf = (name: string, of: Worded) => {
  const words = held(of);
  return (
    text(words.one) ??
    text(words.label) ??
    (of?.words === undefined ? undefined : text(words)) ??
    readable(name)
  );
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
