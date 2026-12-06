import type { SimHandle } from "../../types.ts";
import { type Fixture, rule } from "./read-states.ts";

export function object(value: unknown): Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("Expected an object from the isolated lifecycle seed");
  return value as Readonly<Record<string, unknown>>;
}

export function shapedAnswer(
  as: Fixture["as"],
  method: string,
  query: object,
  match: object,
  shape: (live: ReturnType<typeof object>, sim: SimHandle) => unknown | Promise<unknown>,
): NonNullable<Fixture["setup"]> {
  return async (sim) => {
    const live = object(await sim.rpc(as, method, query));
    await sim.setRules([rule(method, { kind: "replace", value: await shape(live, sim) }, match)]);
  };
}

export function rows(value: unknown): ReadonlyArray<ReturnType<typeof object>> {
  if (!Array.isArray(value)) throw new Error("Expected rows from the isolated lifecycle seed");
  return value.map(object);
}
