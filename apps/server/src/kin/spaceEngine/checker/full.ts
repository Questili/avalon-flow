// full.ts: every part of a check, one after another, in one report. It runs in the checker's own process.
import { check, FULL, QUICK, sample, type Report } from "../check.ts";
import { playExamples } from "../examples.ts";
import { unnoticed } from "../mutate.ts";
import { parity } from "../parity.ts";
import { touchedBy } from "./touched.ts";
import type { CheckAsk, CheckReport } from "../types.ts";
import { changesBetween } from "./changes.ts";
import { undrawn } from "./pages.ts";
import { ENGINE_ID } from "./engineId.ts";
import { MOST_LINES, type Step } from "./protocol.ts";
import { readCompany } from "./read.ts";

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

/** What no check can settle. An owner reads these before the tap. */
const CANNOT_KNOW =
  "The check can't know what you mean by a figure. It makes sure the examples give one clear answer each, so read those answers.";

export function fullCheck(
  ask: CheckAsk,
  opts: {
    readonly onStep?: (step: Step) => void;
    /** Told each problem as soon as it is known, some of them again in the report. */
    readonly onProblem?: (problem: Line) => void;
  } = {},
): CheckReport {
  const started = performance.now();
  const depth = DEPTH[ask.depth];
  const problems: Line[] = [];
  const notices: string[] = [];
  const unchecked: string[] = [];
  let states = 0;
  let finished = true;
  let done = 0;
  let of = 1;
  const step = (say: string) => opts.onStep?.({ say, done: Math.min(done++, of), of });
  const report = (): CheckReport => ({
    result: problems.length ? "failed" : finished && ask.depth === "full" ? "passed" : "unfinished",
    problems: problems.slice(0, MOST_LINES),
    notices: [...new Set(notices)],
    unchecked: [
      ...new Set([
        ...unchecked,
        ...(problems.length > MOST_LINES
          ? [`${problems.length - MOST_LINES} more problems are not listed.`]
          : []),
        ...(ask.depth === "quick"
          ? ["This was the quick check. A full one comes before going live."]
          : []),
      ]),
    ],
    states,
    ms: Math.round(performance.now() - started),
    engine: ENGINE_ID,
  });
  const stopped = (why: string) => {
    finished = false;
    unchecked.push(why);
  };

  step("Reading the definition");
  const now = readCompany(ask.sources, problems);
  if (!now) return report();
  const add = (
    at: string,
    say: string,
    steps: ReadonlyArray<string> = [],
    fits: ReadonlyArray<string> = [],
  ) => {
    const line = { place: now.place(at), say, fits, ...(steps.length ? { steps } : {}) };
    problems.push(line);
    opts.onProblem?.(line);
  };
  const { c, defs } = now;
  const live = ask.before.length ? readCompany(ask.before, []) : undefined;
  of = 8 + Object.keys(c.kinds).length + Object.keys(c.roles).length;

  step("Playing the examples");
  const wrong = playExamples(c);
  for (const say of wrong) add("examples", say);
  if (wrong.length) {
    // Known in a moment, while the search below takes minutes and starts over once these are put right.
    stopped("The full search waits until every example step passes.");
    return report();
  }
  if (!c.def.examples?.length)
    add("examples", "There are no examples. Add at least one an owner can agree with.");

  if (ask.before.length && !live)
    stopped(
      "The version that is live now can't be read by this engine, so the two were not compared.",
    );
  if (live) {
    const changes = changesBetween(live.c, c);
    for (const { at, say } of changes.problems) add(at, say);
    notices.push(...changes.notices);
  }

  const changed = live ? touchedBy(live.c, c) : undefined;
  const touched = changed?.kinds.size ? changed : undefined;
  const asLive = touched ? Object.keys(c.kinds).filter((kind) => !touched.kinds.has(kind)) : [];
  if (asLive.length)
    notices.push(
      asLive.length > 3
        ? `${asLive.length} kinds of record haven't changed since they went live, so they were tried only together with what changed.`
        : `${asLive.join(", ").replaceAll("_", " ")}: unchanged since they went live, so they were tried only together with what changed.`,
    );
  if (touched) of = 8 + touched.kinds.size + Object.keys(c.roles).length;
  const looked: Report = check(defs, {
    ...(touched ? { touched } : {}),
    limits: depth.limits,
    ...(live ? { before: live.defs } : {}),
    onStep: step,
    onFound: (f) =>
      opts.onProblem?.({ place: now.place(f.at), say: f.why, fits: [], steps: f.steps }),
  });
  states = looked.states;
  const told = new Set(problems.map((p) => p.place));
  for (const f of looked.found) {
    // A dropped step or choice is already named by the comparison above.
    if (f.law === "version" && told.has(now.place(f.at))) continue;
    add(f.at, f.why, f.steps);
  }
  notices.push(...looked.notices);
  for (const why of looked.unchecked) stopped(why);
  unchecked.push(...looked.sampled);
  unchecked.push(
    `Tried with up to ${looked.together} of a kind together${looked.days ? `, with the day moving on ${looked.days === 1 ? "once" : `up to ${looked.days} times`}` : ""}. For amounts, days and words, only the ones where an answer changes were tried: a rule for amounts over 500 is tried at 500 and just above it.`,
  );
  step("Breaking the definition on purpose to see if the examples notice");
  const seen = [
    ...looked.reached.slice(0, depth.early),
    ...sample(looked.reached.slice(depth.early), depth.spread),
  ];
  const open = unnoticed(defs, seen, looked.refused, {
    liveOnly: looked.liveOnly,
    ...(touched
      ? { asksAbout: (at: string) => touched.places.has(at.split(".").slice(0, 2).join(".")) }
      : {}),
  });
  for (const x of open.found) add(x.at, x.say, x.steps);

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
  step("Drawing the pages the examples lead to");
  for (const { at, say } of undrawn(ask.sources, [defs].flat())) add(at, say);
  notices.push(CANNOT_KNOW);
  done = of;
  return report();
}
