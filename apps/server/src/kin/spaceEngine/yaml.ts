import { parse } from "yaml";

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const MOST = 200_000;

export const short = (text: string) => {
  if (text.length > MOST) throw new Error("This definition is too long.");
  return text;
};
/** Reads a definition's text. Days and "yes" stay words. No aliases, so a small text can't grow into a huge one. */
export function yaml(text: string): Json {
  return parse(short(text), { schema: "core", maxAliasCount: 0, uniqueKeys: true }) as Json;
}
