import type { Raw, Who } from "../types.ts";
import { type KindTable, STAGE } from "./catalog.ts";

/**
 * What a line of the log says of a record, by the names of its details, to someone who reads these
 * `cells` of it. Another detail may have had a name before: seeing the one of now says nothing of
 * that one, so only an owner reads it.
 */
export const readLogged = (
  table: KindTable,
  who: Who,
  cells: Readonly<Record<string, unknown>>,
  text: string,
) => {
  const out: Record<string, Raw> = {};
  for (const [key, value] of Object.entries(JSON.parse(text) as Record<string, Raw>)) {
    const name = key === STAGE ? key : table.ever.get(Number(key))?.name;
    if (name === undefined) continue;
    const isNow = key === STAGE || table.live.get(name)?.field === Number(key);
    if (who.owner || (isNow && name in cells)) out[name] = value;
  }
  return out;
};
