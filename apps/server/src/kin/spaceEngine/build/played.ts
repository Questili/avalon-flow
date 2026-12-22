import * as Effect from "effect/Effect";

import { DECIMALS, HOME } from "../engine.ts";
import type { C, Def } from "../lang.ts";
import type { Cmd, SpaceStore, Who } from "../types.ts";
import { treeOf } from "./body.ts";

/** An example writes amounts as people do and names records by their `as`. */
const givenOf = (c: C, kind: string, given: unknown, ids: ReadonlyMap<string, string>) =>
  Object.fromEntries(
    Object.entries(treeOf(given)).map(([name, value]) => {
      const type = c.kinds[kind]?.fields[name]?.ty;
      if (type?.t === "link") return [name, ids.get(String(value)) ?? value];
      if (type?.t === "money")
        return [name, Math.round(Number(value) * 10 ** (DECIMALS[HOME] ?? 2))];
      return [name, type?.t === "text" || type?.t === "file" ? String(value) : value];
    }),
  );

/** Fills a store with the records a definition's own examples make. What an example refuses is skipped. */
export const playInto = Effect.fn("SpaceBuild.play")(function* (
  store: SpaceStore,
  orgId: string,
  def: Def,
) {
  const { c } = yield* store.company(orgId);
  for (const [story, example] of (def.examples ?? []).entries()) {
    const ids = new Map<string, string>();
    const kinds = new Map<string, string>();
    const who: Who = { id: example.me ?? "owner", owner: true, roles: [] };
    for (const [at, step] of example.steps.entries()) {
      const named = String(step.edit ?? step.move ?? step.reverse ?? "");
      const id = ids.get(named) ?? named;
      const kind = String(step.add ?? kinds.get(named) ?? "");
      const given = givenOf(c, kind, step.with, ids);
      const command: Cmd | undefined =
        step.add !== undefined
          ? { do: "add", kind, with: given }
          : step.edit !== undefined
            ? { do: "edit", id, with: given }
            : step.move !== undefined
              ? { do: "move", id, by: String(step.by), with: given }
              : step.reverse !== undefined
                ? { do: "reverse", id }
                : undefined;
      if (command === undefined) continue;
      const done = yield* store.act(orgId, who, {
        requestId: `example-${story}-${at}`,
        via: "example",
        commands: [command],
      });
      const [wrote] = "ok" in done ? done.wrote : [];
      if (wrote === undefined || step.as === undefined) continue;
      ids.set(String(step.as), wrote.id);
      kinds.set(String(step.as), wrote.kind);
    }
  }
});
