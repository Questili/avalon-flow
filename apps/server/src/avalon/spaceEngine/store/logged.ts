import type { Raw, Who } from "../types.ts";
import { type KindTable, STAGE } from "./catalog.ts";

export const ANCHOR_DAY = "anchor_day";

/**
 * What a line of the log says of a record, by the names of its details, to someone who reads these
 * `cells` of it. Another detail may have had a name before: seeing the one of now says nothing of
 * that one, so only an owner reads it.
 */
export const readLogged = (
  table: KindTable,
  who: Who,
  cells: Readonly<Record<string, unknown>>,
  text: string | Record<string, Raw>,
) => {
  const out: Record<string, Raw> = {};
  const raw = typeof text === "string" ? (JSON.parse(text) as Record<string, Raw>) : text;
  for (const [key, value] of Object.entries(raw)) {
    const name = key === STAGE ? key : table.ever.get(Number(key))?.name;
    if (name === undefined) continue;
    const isNow = key === STAGE || table.live.get(name)?.field === Number(key);
    if (who.owner || (isNow && name in cells)) out[name] = value;
  }
  return out;
};

export const readLoggedPair = (
  table: KindTable,
  who: Who,
  cells: Readonly<Record<string, unknown>>,
  was: string,
  became: string,
) => {
  const before = JSON.parse(was) as Record<string, Raw>;
  return {
    was: readLogged(table, who, cells, before),
    became: readLogged(table, who, cells, became),
    ...(ANCHOR_DAY in before
      ? { wasAnchorDay: typeof before[ANCHOR_DAY] === "number" ? before[ANCHOR_DAY] : null }
      : {}),
  };
};
