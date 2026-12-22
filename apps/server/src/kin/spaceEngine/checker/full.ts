// full.ts: every part of a check, one after another, in one report. It runs in the checker's own process.
import { check, FULL, QUICK, sample, type Report } from "../check.ts";
import { playExamples } from "../examples.ts";
import { compile, type C, type Def } from "../lang.ts";
import { unnoticed } from "../mutate.ts";
import { parity } from "../parity.ts";
import type { CheckAsk, CheckReport, Source } from "../types.ts";
import { changesBetween } from "./changes.ts";
import { ENGINE_ID } from "./engineId.ts";
import { joinSources, type Joined } from "./join.ts";
import type { Step } from "./protocol.ts";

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
        ...(ask.depth === "quick" ? ["This was the quick check. A full one comes before going live."] : []),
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
  const now = read(ask.sources, problems);
  if (!now) return report();
  const add = (at: string, say: string, steps: ReadonlyArray<string> = [], fits: ReadonlyArray<string> = []) =>
    problems.push({ place: now.joined.place(at), say, fits, ...(steps.length ? { steps } : {}) });
  const { c } = now;
  const { def } = now.joined;
  const live = ask.before.length ? read(ask.before, []) : undefined;
  of = 6 + Object.keys(c.kinds).length + Object.keys(c.roles).length + (live ? 1 : 0);

  step("Playing the examples");
  const wrong = playExamples(c, def);
  for (const say of wrong) add("examples", say);
  if (!def.examples?.length) add("examples", "There are no examples. Add at least one an owner can agree with.");

  if (ask.before.length && !live)
    stopped("The version that is live now can't be read by this engine, so the two were not compared.");
  if (live) {
    const changes = changesBetween(live.c, c);
    for (const { at, say } of changes.problems) add(at, say);
    notices.push(...changes.notices);
  }

  const looked: Report = check(def, {
    limits: { ...depth.limits, ms: opts.workMs * 0.5 },
    ...(live ? { before: live.joined.def } : {}),
    onStep: step,
  });
  states = looked.states;
  const told = new Set(problems.map((p) => p.place));
  for (const f of looked.found) {
    // A dropped step or choice is already named by the comparison above.
    if (f.law === "version" && told.has(now.joined.place(f.at))) continue;
    add(f.at, f.why, f.steps);
  }
  notices.push(...looked.notices);
  for (const why of looked.unchecked) stopped(why);
  unchecked.push(...looked.sampled);
  const alike = looked.worlds.reduce((n, w) => n + w.statesLeft, 0);
  if (alike)
    unchecked.push(
      `${looked.worlds.some((w) => w.outlinesLeft) ? "" : "Every combination of records, steps, choices and blanks was followed. "}${alike.toLocaleString("en")} situations that differ from a followed one only in amounts or days were not.`,
    );
  if (looked.trusted)
    unchecked.push(
      `Whether a record can be finished was tried twelve times for each combination. ${looked.trusted.toLocaleString("en")} more that differ only in amounts or days were taken to be the same.`,
    );

  if (!wrong.length) {
    step("Breaking the definition on purpose to see if the examples notice");
    const seen = [
      ...looked.reached.slice(0, depth.early),
      ...sample(looked.reached.slice(depth.early), depth.spread),
    ];
    const open = unnoticed(def, seen, looked.refused, { late: () => spent() > opts.workMs * 0.85 });
    for (const x of open.found) add(x.at, x.say, x.steps);
    if (open.cut) stopped("Time ran out before every planted mistake was tried on the examples.");
  } else stopped("The examples were not tested with planted mistakes, because some are already wrong.");

  step("Comparing the database's answers with the checker's");
  const compared = parity(
    def,
    sample(looked.reached.map((x) => x.s), depth.screens),
    undefined,
    () => spent() > opts.workMs,
  );
  if (compared.differ)
    add("engine", `The database answers differently from the checker. This is a fault in the app, not in the Space. ${compared.differ}`);
  if (compared.cut) stopped("Time ran out before every answer was compared with the database's.");
  notices.push(CANNOT_KNOW);
  done = of;
  return report();
}

function read(sources: ReadonlyArray<Source>, problems: Line[]): { joined: Joined; c: C } | undefined {
  const joined = joinSources(sources);
  if ("problems" in joined) {
    problems.push(...joined.problems);
    return undefined;
  }
  const { c, problems: found } = compile(joined.def as Def);
  for (const p of found)
    problems.push({ place: joined.place(p.place), say: p.message, fits: p.fits });
  return found.length ? undefined : { joined, c };
}
