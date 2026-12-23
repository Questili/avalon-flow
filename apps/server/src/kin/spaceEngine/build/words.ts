import { formatKinMoney } from "@t3tools/contracts";

import type { C, Def, T } from "../lang.ts";
import { figureLabel } from "../service/words.ts";
import { treeOf } from "./body.ts";

const spaced = (id: string) => id.replace(/_/g, " ");
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const lower = (text: string) =>
  /^\p{Lu}\p{Ll}/u.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;

/** What people call a part, from its own words or else its id. */
const saidOf = (part: unknown, which: string, id: string) => {
  const words = treeOf(part).words;
  if (typeof words === "string" && words.trim()) return words.trim();
  const said = treeOf(words)[which];
  // One label, or one for each language, the first being how it was written.
  const first = typeof said === "string" ? said : Object.values(treeOf(said ?? words))[0];
  return typeof first === "string" && first.trim() ? first.trim() : spaced(id);
};
export const manyOf = (def: Def, kind: string) => lower(saidOf(def.kinds[kind], "many", kind));
export const oneOf = (def: Def, kind: string) => lower(saidOf(def.kinds[kind], "one", kind));
export const fieldWord = (def: Def, kind: string, field: string) =>
  lower(saidOf(def.kinds[kind]?.fields?.[field] ?? def.kinds[kind]?.values?.[field], "one", field));
export const moveWord = (def: Def, kind: string, move: string) =>
  lower(saidOf(def.kinds[kind]?.moves?.[move], "one", move));
export const stageWord = (def: Def, kind: string, stage: string) =>
  lower(saidOf(def.kinds[kind]?.stages?.[stage], "one", stage));
/** What people call a figure in a definition not read yet. */
export const figureSaid = (def: Def, figure: string) =>
  capital(saidOf(def.figures?.[figure], "one", figure));
/** A figure is known company-wide as "space__figure"; people read its own words, else the second half. */
export const figureWord = (c: C, figure: string) => lower(figureLabel(c, figure));
export const roleWord = (role: string) => capital(spaced(role));

export const listed = (words: ReadonlyArray<string>) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
export const either = (words: ReadonlyArray<string>) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
export const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

export const typeOf = (c: C, kind: string, name: string): T | undefined =>
  c.kinds[kind]?.values[name]?.node.ty ?? c.kinds[kind]?.fields[name]?.ty;

/** A worked-out answer as a person reads it. Amounts arrive in minor units. */
export const amountText = (minor: number, currency: string) => formatKinMoney(minor, currency);
