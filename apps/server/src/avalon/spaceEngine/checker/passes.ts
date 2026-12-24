// passes.ts: what a passed search leaves behind, so the same question isn't searched twice.
import * as Schema from "effect/Schema";

import shipped from "../starters/passes.json" with { type: "json" };
import { ENGINE_ID } from "./engineId.ts";

export const Pass = Schema.Struct({
  /** What was asked: what the Spaces do, what was live under them, and which parts were narrowed to. */
  key: Schema.String,
  /** What the Spaces do, whatever was live under them. */
  of: Schema.String,
  /** The search that passed it, as `SEARCH_ID` names one. */
  search: Schema.String,
  /** Every part was tried by this very search, now or when it went live. */
  whole: Schema.Boolean,
  states: Schema.Int,
  notices: Schema.Array(Schema.String),
  unchecked: Schema.Array(Schema.String),
});
export type Pass = typeof Pass.Type;

/** Changes only when a file the search stands on does, so work elsewhere in the engine keeps its passes. */
export const SEARCH_ID = ENGINE_ID.split("-").at(-1)!;
type Shipped = {
  readonly search: string;
  /** Most of what passes say is alike, so each says which of these it says. */
  readonly texts: ReadonlyArray<string>;
  readonly passes: ReadonlyArray<
    Omit<Pass, "search" | "notices" | "unchecked"> & {
      readonly notices: ReadonlyArray<number>;
      readonly unchecked: ReadonlyArray<number>;
    }
  >;
};
/** Those of the ready-made Spaces, written by `starters/makePasses.ts`. */
export const shippedPasses = (): ReadonlyArray<Pass> => {
  const { search, texts, passes } = shipped as Shipped;
  const said = (at: ReadonlyArray<number>) => at.map((one) => texts[one]!);
  return passes.map((pass) => ({
    ...pass,
    search,
    notices: said(pass.notices),
    unchecked: said(pass.unchecked),
  }));
};
/** Another search's prove nothing. */
export const ofThisSearch = (passes: ReadonlyArray<Pass>) =>
  passes.filter((pass) => pass.search === SEARCH_ID);
