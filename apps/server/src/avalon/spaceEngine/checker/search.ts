// search.ts: the long part of a check, whose answer rests only on what the Spaces do. What reads their words is in full.ts.
import { check, FULL, QUICK, sample, type Report } from "../check.ts";
import type { C } from "../lang.ts";
import { unnoticed } from "../mutate.ts";
import { parity } from "../parity.ts";
import type { CheckAsk, CheckReport, Source } from "../types.ts";
import type { Step } from "./protocol.ts";
import type { Read } from "./read.ts";
import type { Touched } from "./touched.ts";

type Line = CheckReport["problems"][number];
const DEPTH = {
  quick: { limits: QUICK, early: 400, spread: 400, screens: 20 },
  full: {
    limits: FULL,
    early: 1_500,
    spread: 2_000,
    screens: 40,
  },
} as const;

type Asked = {
  readonly now: Read;
  readonly live: Read | undefined;
  readonly touched: Touched | undefined;
  readonly depth: CheckAsk["depth"];
  readonly byHand: boolean;
  /** Spaces this leaves as they are whose examples were untrue already: they can't show anything. */
  readonly unasked: ReadonlySet<string>;
  /** Places the comparison with the live version named already. */
  readonly told: ReadonlySet<string>;
  readonly add: (at: string, say: string, steps?: ReadonlyArray<string>) => void;
  readonly step: (say: Step["say"]) => void;
  readonly onProblem?: ((problem: Line) => void) | undefined;
};
export type Searched = {
  readonly states: number;
  readonly notices: ReadonlyArray<string>;
  /** Why it isn't a whole answer. Nothing here when it is. */
  readonly stopped: ReadonlyArray<string>;
  readonly unchecked: ReadonlyArray<string>;
};

/** The same Spaces are searched in the same order whichever of them was drafted, so they get one answer. */
export const inOrder = (sources: ReadonlyArray<Source>) =>
  sources.toSorted((a, b) => (a.space < b.space ? -1 : a.space > b.space ? 1 : 0));

/** The Space that wrote what is at a place: another may have added it to the kind. */
const homeOf = (c: C, at: string) => {
  const [part, name = "", , item = ""] = at.split(".");
  if (part === "figures") return name.slice(0, name.indexOf("__"));
  const kind = c.kinds[name];
  return (kind?.values[item]?.from ?? kind?.fields[item]?.from ?? kind?.space) || "";
};

/** What of a company is tried again: all of it, or only what differs from the live one. */
export const narrowed = (c: C, changed: Touched | undefined) => {
  const touched = changed?.kinds.size ? changed : undefined;
  return {
    touched,
    asLive: touched ? Object.keys(c.kinds).filter((kind) => !touched.kinds.has(kind)) : [],
  };
};

export function search({
  now,
  live,
  touched,
  depth: how,
  byHand,
  unasked,
  told,
  add,
  step,
  onProblem,
}: Asked): Searched {
  const { c, defs } = now;
  const depth = DEPTH[how];
  const looked: Report = check(defs, {
    ...(touched ? { touched } : {}),
    byHand,
    limits: depth.limits,
    ...(live ? { before: live.defs } : {}),
    onStep: step,
    onFound: (f) => onProblem?.({ place: now.place(f.at), say: f.why, fits: [], steps: f.steps }),
  });
  for (const f of looked.found) {
    // A dropped step or choice is already named by the comparison with the live version.
    if (f.law === "version" && told.has(now.place(f.at))) continue;
    add(f.at, f.why, f.steps);
  }
  if (!byHand) {
    step("Breaking the definition on purpose to see if the examples notice");
    const seen = [
      ...looked.reached.slice(0, depth.early),
      ...sample(looked.reached.slice(depth.early), depth.spread),
    ];
    const open = unnoticed(defs, seen, looked.refused, {
      liveOnly: looked.liveOnly,
      asksAbout: (at: string) =>
        touched?.places.has(at.split(".").slice(0, 2).join(".")) !== false &&
        !unasked.has(homeOf(c, at)),
    });
    for (const x of open.found) add(x.at, x.say, x.steps);
  }

  step("Comparing the database's answers with the checker's");
  const compared = parity(
    c,
    sample(
      looked.reached.map((x) => x.s),
      depth.screens,
    ),
  );
  if (compared.differ)
    add(
      "engine",
      `The database answers differently from the checker. This is a fault in the app, not in the Space. ${compared.differ}`,
    );
  return {
    states: looked.states,
    notices: looked.notices,
    stopped: looked.unchecked,
    unchecked: [
      ...looked.sampled,
      `Tried with up to ${looked.together} of a kind together${looked.days ? `, with the day moving on ${looked.days === 1 ? "once" : `up to ${looked.days} times`}` : ""}. For amounts, days and words, only the ones where an answer changes were tried: a rule for amounts over 500 is tried at 500 and just above it.`,
    ],
  };
}
