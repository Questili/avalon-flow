import { parse } from "yaml";

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const MOST = 200_000;

export const short = (text: string) => {
  if (text.length > MOST) throw new Error("This definition is too long.");
  return text;
};
/** Reads a definition's text. Days and "yes" stay words. No aliases, so a small text can't grow into a huge one. */
export function yaml(text: string): Json {
  try {
    return parse(short(text), { schema: "core", maxAliasCount: 0, uniqueKeys: true }) as Json;
  } catch (error) {
    // The parser gives a full stack its own error, so only the words tell it from a slip in the text.
    if (error instanceof Error && error.message.startsWith("Maximum call stack"))
      throw new Error("This definition has too many lists inside each other.", { cause: error });
    throw error;
  }
}

const read = new WeakMap<object, Json>();
/** What a Space's text says, read once for as long as its source is held. Nobody may change it. */
export function yamlOf(source: { readonly body: string }): Json {
  let had = read.get(source);
  if (had === undefined) read.set(source, (had = yaml(source.body)));
  return had;
}
