// full.ts: every part of a check, one after another, in one report. It runs in the checker's own process.
import { check, FULL, QUICK, sample, type Report, grouped } from "../check.ts";
import { playExamples } from "../examples.ts";
import { unnoticed } from "../mutate.ts";
import { parity } from "../parity.ts";
import { touchedBy } from "./touched.ts";
import type { CheckAsk, CheckReport } from "../types.ts";
import { changesBetween } from "./changes.ts";
import { ENGINE_ID } from "./engineId.ts";
import type { Step } from "./protocol.ts";
import { readCompany } from "./read.ts";

type Line = CheckReport["problems"][number];
const DEPTH = {
  quick: { limits: QUICK, early: 400, spread: 400, screens: 60 },
  full: { limits: { ...FULL, states: 120_000 }, early: 1_500, spread: 2_000, screens: 600 },
} as const;
const MOST_LINES = 60;

/** What no check can settle. An owner reads these before the tap. */
const CANNOT_KNOW =
  "The check can't know what you mean by a figure. It makes sure the examples give one clear answer each, so read those answers.";

export function fullCheck(
  ask: CheckAsk,
  opts: { readonly workMs: number; readonly onStep?: (step: Step) => void },
): CheckReport {
  const started = performance.now();
  const spent = () => performance.now() - started;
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
    ms: Math.round(spent()),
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
  ) => problems.push({ place: now.place(at), say, fits, ...(steps.length ? { steps } : {}) });
  const { c, defs } = now;
  const live = ask.before.length ? readCompany(ask.before, []) : undefined;
  of = 7 + Object.keys(c.kinds).length + Object.keys(c.roles).length;

  step("Playing the examples");
  const wrong = playExamples(c);
  for (const say of wrong) add("examples", say);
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
      `${asLive.join(", ").replaceAll("_", " ")}: unchanged since they went live, so they were tried only together with what changed.`,
    );
  if (touched) of = 7 + touched.kinds.size + Object.keys(c.roles).length;
  const looked: Report = check(defs, {
    ...(touched ? { touched } : {}),
    limits: { ...depth.limits, ms: opts.workMs * 0.5 },
    ...(live ? { before: live.defs } : {}),
    onStep: step,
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
    `Tried with up to ${looked.together} of a kind together. Amounts, days and words were tried only at the edges the formulas name.`,
  );
  const alike = looked.worlds.reduce((n, w) => n + w.statesLeft, 0);
  if (alike)
    unchecked.push(
      `${grouped(alike)} situations that differ from a followed one only in amounts, days or words were not followed.`,
    );
  if (looked.trusted)
    unchecked.push(
      `Whether a record can be finished was tried twelve times for each combination. ${grouped(looked.trusted)} more that differ only in amounts or days were taken to be the same.`,
    );

  if (!wrong.length) {
    step("Breaking the definition on purpose to see if the examples notice");
    const seen = [
      ...looked.reached.slice(0, depth.early),
      ...sample(looked.reached.slice(depth.early), depth.spread),
    ];
    const open = unnoticed(defs, seen, looked.refused, {
      late: () => spent() > opts.workMs * 0.85,
      ...(touched
        ? { asksAbout: (at) => touched.places.has(at.split(".").slice(0, 2).join(".")) }
        : {}),
    });
    for (const x of open.found) add(x.at, x.say, x.steps);
    if (open.cut) stopped("Time ran out before every planted mistake was tried on the examples.");
  } else
    stopped("The examples were not tested with planted mistakes, because some are already wrong.");

  step("Comparing the database's answers with the checker's");
  const compared = parity(
    c,
    sample(
      looked.reached.map((x) => x.s),
      depth.screens,
    ),
    { late: () => spent() > opts.workMs },
  );
  if (compared.differ)
    add(
      "engine",
      `The database answers differently from the checker. This is a fault in the app, not in the Space. ${compared.differ}`,
    );
  if (compared.cut) stopped("Time ran out before every answer was compared with the database's.");
  notices.push(CANNOT_KNOW);
  done = of;
  return report();
}
