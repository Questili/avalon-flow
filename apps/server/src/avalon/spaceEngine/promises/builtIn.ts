import { AVALON_PROMISES_SPACE } from "@t3tools/contracts/avalonEngine";

import { bodyOf } from "../starters/bodies.ts";
import type { CheckAsk, Company, Source } from "../types.ts";

/** The one list every company has. Its Space, and the only kind in it, go by the same name. */
export const PROMISES = AVALON_PROMISES_SPACE;
/** The text it ships as, beside the ready-made ones. */
export const promisesBody = () => bodyOf(PROMISES);
/** The field that names the record an entry is about, by its id. */
export const KEPT_IN = "record";
/**
 * Held as words, so the list never stands in the way of removing or changing that record. Shown as
 * the link it is, to whoever can open it, and asked of nobody on a form.
 */
export const isKeptIn = (kind: string, name: string) => kind === PROMISES && name === KEPT_IN;

/** Whether this company has it, and the name isn't a Space of its own from before. */
export const hasPromises = ({ c }: Pick<Company, "c">) =>
  c.kinds[PROMISES]?.space === PROMISES && c.kinds[PROMISES].fields[KEPT_IN] !== undefined;

export const PROMISES_STAYS =
  "Promises and dates is part of the app, so it stays on and as it is. To add to it, build a Space that uses it.";

const isBuiltOn = (sources: ReadonlyArray<Source>) =>
  sources.some((one) => one.space !== PROMISES && one.body.includes(PROMISES));
const without = (sources: ReadonlyArray<Source>) => sources.filter((one) => one.space !== PROMISES);

/**
 * What a check is asked, without the list where nothing is built on it: it passed before it shipped,
 * and no Space beside it does anything differently for it.
 */
export const withoutPromises = <Ask extends Pick<CheckAsk, "sources" | "before" | "live">>(
  ask: Ask,
): Ask =>
  [ask.sources, ask.before, ask.live ?? []].some(isBuiltOn)
    ? ask
    : {
        ...ask,
        sources: without(ask.sources),
        before: without(ask.before),
        ...(ask.live === undefined ? {} : { live: without(ask.live) }),
      };
