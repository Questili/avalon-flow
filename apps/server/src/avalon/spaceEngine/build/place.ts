import { parseDocument } from "yaml";

import type { Def } from "../lang.ts";
import type { Company, Source, SpaceNote } from "../types.ts";
import type { Say } from "./card.ts";
import { defsOf } from "./whole.ts";
import { listed } from "./words.ts";

/** The Spaces it keeps that are live, by name; none while it is paused, as they are out already. */
export const heldNames = (company: Company, space: string): ReadonlyArray<string> => {
  const defs = defsOf(company.sources);
  if (company.paused.has(space)) return [];
  return (defs.get(space)?.holds ?? []).flatMap((part) => defs.get(part)?.name ?? []);
};
/** Said before a holder is paused or put away. */
export const partsStay = (names: ReadonlyArray<string>) =>
  names.length === 0
    ? undefined
    : `${listed(names)} ${names.length === 1 ? "stays on and gets a row of its own" : "stay on and get rows of their own"}.`;

const holderOf = (defs: ReadonlyMap<string, Def>, space: string) =>
  [...defs.values()].find((def) => def.holds?.includes(space));

/** Only the one line changes, so the author's text and comments stay as they were. */
const withHolds = (body: string, holds: ReadonlyArray<string>) => {
  const doc = parseDocument(body);
  if (holds.length === 0) doc.delete("holds");
  else doc.set("holds", doc.createNode([...holds], { flow: true }));
  return doc.toString({ lineWidth: 0 });
};

export type Placing =
  | { readonly ok: false; readonly say: string }
  | {
      readonly ok: true;
      readonly was: { readonly space: string; readonly at: number } | null;
      readonly sources: ReadonlyArray<Source>;
      readonly notes: ReadonlyArray<SpaceNote>;
    };

/**
 * The company with one Space kept inside another, last unless `at` says where, or in none; or why
 * it can't be.
 */
export function placed(company: Company, space: string, into: string | null, at?: number): Placing {
  const no = (say: string) => ({ ok: false, say }) as const;
  const defs = defsOf(company.sources);
  const part = defs.get(space);
  const host = into === null ? undefined : defs.get(into);
  if (part === undefined || (into !== null && host === undefined))
    return no("There is no Space like that here any more.");
  const from = holderOf(defs, space);
  if (host === undefined && from === undefined)
    return no(`${part.name} isn't inside another Space.`);
  if (host !== undefined) {
    if (host === part) return no(`${part.name} can't be inside itself.`);
    if (company.paused.has(host.space))
      return no(`${host.name} is paused. Turn it back on, and what it holds goes back into it.`);
    if (host === from) return no(`${part.name} is already inside ${host.name}.`);
    if (part.holds?.length)
      return no(
        `${part.name} holds ${listed(part.holds.map((one) => defs.get(one)?.name ?? one))}, so it can't go inside ${host.name}. Take them out first.`,
      );
    const above = holderOf(defs, host.space);
    if (above !== undefined)
      return no(
        `${host.name} is inside ${above.name}, so nothing can go inside it. Move ${part.name} into ${above.name} instead.`,
      );
  }
  const notes: SpaceNote[] = [];
  const sources = company.sources.map((source) => {
    const takes = source.space === host?.space;
    if (!takes && source.space !== from?.space) return source;
    const rest = (defs.get(source.space)!.holds ?? []).filter((one) => one !== space);
    const version = source.version + 1;
    notes.push({
      did: "published",
      space: source.space,
      version,
      beside: true,
      said: [takes ? `${part.name} moves into it.` : `${part.name} comes out of it.`],
    });
    return {
      ...source,
      version,
      body: withHolds(source.body, takes ? rest.toSpliced(at ?? rest.length, 0, space) : rest),
    };
  });
  const was =
    from === undefined ? null : { space: from.space, at: (from.holds ?? []).indexOf(space) };
  return { ok: true, was, sources, notes };
}

/** What a draft moves in or takes out, for the card its owner taps. */
export function placeSays(
  before: ReadonlyArray<Source>,
  after: ReadonlyArray<Source>,
): ReadonlyArray<Say> {
  const [was, now] = [defsOf(before), defsOf(after)];
  return [...now.values()].flatMap((def) => {
    const had = was.get(def.space)?.holds ?? [];
    const has = def.holds ?? [];
    const names = (spaces: ReadonlyArray<string>) =>
      spaces.flatMap((one) => now.get(one)?.name ?? []);
    const into = names(has.filter((one) => !had.includes(one)));
    const out = names(had.filter((one) => !has.includes(one)));
    return [
      ...(into.length ? [`Puts ${listed(into)} inside ${def.name}, as tabs.`] : []),
      ...(out.length ? [`Takes ${listed(out)} out of ${def.name}.`] : []),
    ].map((long): Say => ({ long, short: long }));
  });
}
