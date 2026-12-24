import { avalonCurrency } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { isListed } from "../asleep.ts";
import type { C, Def, T } from "../lang.ts";
import type { Cmd, SpaceStore, Who } from "../types.ts";
import { treeOf } from "./body.ts";

/** An example writes amounts as people do and names records by their `as`. */
const givenOf = (
  c: C,
  kind: string,
  given: unknown,
  home: string,
  idOf: (name: string) => string,
) => {
  const own = treeOf(given);
  const currency = typeof own.currency === "string" ? own.currency : home;
  const valueOf = (type: T | undefined, value: unknown) => {
    if (value === null) return value;
    if (type?.t === "link") return idOf(String(value));
    if (type?.t === "links" && Array.isArray(value)) return value.map((one) => idOf(String(one)));
    if (type?.t === "money") {
      const unit = avalonCurrency(type.cur === "home" ? home : currency);
      return Math.round(Number(value) * 10 ** unit.decimals);
    }
    return type?.t === "text" || type?.t === "file" ? String(value) : value;
  };
  const fields = c.kinds[kind]?.fields ?? {};
  // A story may also fill what belongs to a Space that sleeps here.
  return Object.fromEntries(
    Object.entries(own).flatMap(([name, value]) =>
      fields[name] !== undefined && !isListed(c, kind, name)
        ? []
        : [[name, valueOf(fields[name]?.ty, value)]],
    ),
  );
};

/** The stories a Space is drawn with: its own, or the first of each Space whose records are all it shows. */
export const storiesOf = (def: Def, defs: Iterable<Def>): NonNullable<Def["examples"]> =>
  def.examples?.length
    ? def.examples
    : [...defs].flatMap((one) =>
        Object.keys(def.uses ?? {}).some((kind) => one.kinds?.[kind] !== undefined)
          ? (one.examples?.slice(0, 1) ?? [])
          : [],
      );

/** A story's step, or the steps it saves at once. */
export const stepsIn = (step: Record<string, unknown>): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(step.together) ? step.together.map(treeOf) : [step];

/** Fills a store with the records a definition's own examples make. What an example refuses is skipped. */
export const playInto = Effect.fn("SpaceBuild.play")(function* (
  store: SpaceStore,
  orgId: string,
  def: Def,
  home: string,
  onDay?: (day: string) => void,
) {
  const { c } = yield* store.company(orgId);
  for (const [story, example] of (def.examples ?? []).entries()) {
    onDay?.(example.today);
    const ids = new Map<string, string>();
    const kinds = new Map<string, string>();
    const who: Who = { id: example.me ?? "owner", owner: true, roles: [] };
    for (const [at, whole] of example.steps.entries()) {
      if (whole.day !== undefined) {
        onDay?.(String(whole.day));
        continue;
      }
      const fresh: string[] = [];
      const idOf = (name: string) => (fresh.includes(name) ? `$${name}` : (ids.get(name) ?? name));
      const commands = stepsIn(whole).flatMap((step): Cmd[] => {
        const named = String(step.edit ?? step.move ?? step.reverse ?? "");
        const kind = String(step.add ?? kinds.get(named) ?? "");
        const given = givenOf(c, kind, step.with, home, idOf);
        const id = idOf(named);
        if (step.add !== undefined) {
          const as = String(step.as ?? `unnamed_${fresh.length}`);
          kinds.set(as, kind);
          fresh.push(as);
          return [{ do: "add", kind, as, with: given }];
        }
        if (step.edit !== undefined) return [{ do: "edit", id, with: given }];
        if (step.move !== undefined) return [{ do: "move", id, by: String(step.by), with: given }];
        return step.reverse !== undefined ? [{ do: "reverse", id }] : [];
      });
      if (!commands.length) continue;
      const known = new Set(ids.values());
      const done = yield* store.act(orgId, who, {
        requestId: `example-${story}-${at}`,
        via: "example",
        commands,
      });
      if (!("ok" in done)) continue;
      const made = done.wrote.filter((one) => !known.has(one.id));
      for (const [index, as] of fresh.entries())
        if (made[index] !== undefined) ids.set(as, made[index].id);
    }
  }
});
