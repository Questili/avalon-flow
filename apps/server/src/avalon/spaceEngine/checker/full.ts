// full.ts: every part of a check, one after another, in one report. It runs in the checker's own process.
import { playExamples } from "../examples.ts";
import type { CheckAsk, CheckReport, Source } from "../types.ts";
import { behaviourOf, joinedKey } from "./behaviour.ts";
import { changesBetween } from "./changes.ts";
import { ENGINE_ID } from "./engineId.ts";
import { undrawn } from "./pages.ts";
import { ofThisSearch, SEARCH_ID, type Pass } from "./passes.ts";
import { MOST_LINES, type Step } from "./protocol.ts";
import { readCompany, type Read } from "./read.ts";
import { inOrder, narrowed, search } from "./search.ts";
import { touchedBy, type Touched } from "./touched.ts";
import { unlockedMoney } from "./unlocked.ts";
import { usable } from "./usable.ts";
import type { Hard } from "./walk.ts";
import { yaml } from "../yaml.ts";

type Line = CheckReport["problems"][number];

/** What no check can settle. An owner reads these before the tap. */
const CANNOT_KNOW =
  "The check can't know what you mean by a figure. It makes sure the examples give one clear answer each, so read those answers.";

type Opts = {
  readonly onStep?: (step: Step) => void;
  /** Told each problem as soon as it is known, some of them again in the report. */
  readonly onProblem?: (problem: Line) => void;
};
/** What is asked of the search, by what the Spaces do and what was live under them. */
const questionOf = (
  now: Read,
  live: Read | undefined,
  touched: Touched | undefined,
  byHand: boolean,
  unasked: ReadonlySet<string>,
) => {
  const of = behaviourOf(now);
  const over = live && behaviourOf(live);
  const parts = touched && [[...touched.kinds].toSorted(), [...touched.places].toSorted()];
  const marks = [
    ...(byHand ? ["by hand"] : []),
    ...(unasked.size > 0 ? [{ unasked: [...unasked].toSorted() }] : []),
  ];
  const asked = marks.length > 0 ? [...(parts ?? []), ...marks] : (parts ?? null);
  return { of, over, key: joinedKey(of, over ?? null, asked) };
};
type Question = ReturnType<typeof questionOf>;
/** What there was to tell about the live version was told when it was published. */
const ONLY_WORDS =
  "Nothing works differently from what is live, so what was tried for that still holds.";
/**
 * A pass that answers this: of the same question, or of a live company that does the same as it did,
 * or `again` of one that was live before.
 */
const answering = (
  { key, of, over }: Question,
  known: ReadonlyArray<Pass>,
  again = false,
): Pass | undefined => {
  const same = known.find((pass) => pass.key === key);
  if (same !== undefined || (of !== over && !again)) return same;
  const live = known.find((pass) => pass.of === of && pass.whole);
  return live && { ...live, key, notices: of === over ? [ONLY_WORDS] : [] };
};

/** The whole check, with nothing taken from an earlier one. */
export const fullCheck = (ask: CheckAsk, opts: Opts = {}): CheckReport =>
  checkOnce(ask, { ...opts, known: [] }).report!;

const same = (some: ReadonlyArray<Source>, others: ReadonlyArray<Source>) =>
  some.length === others.length &&
  some.every((one) => others.some((other) => other.space === one.space && other.body === one.body));
/** What these Spaces are called. */
const calledIn = (sources: ReadonlyArray<Source>, spaces: ReadonlySet<string>) =>
  sources.flatMap((one) =>
    spaces.has(one.space) ? [String((yaml(one.body) as { readonly name?: unknown }).name)] : [],
  );
/** Which example a line of `playExamples` is about, by its number and Space. */
const storyOf = (say: string) => /^story [^,:]+/.exec(say)?.[0] ?? say;
/** Whose example a line of `playExamples` is about, where several Spaces are played together. */
const storyIn = (say: string) => /^story \d+ of (\w+)[,:]/.exec(say)?.[1] ?? "";

export type Checked = {
  /** Absent when only a search can answer and none was wanted. */
  readonly report?: CheckReport;
  /** What the search was asked, when it came to that. */
  readonly key?: string;
  /** What it leaves for the next one that asks the same. */
  readonly pass?: Pass;
};
/**
 * What the words of a Space can change is looked at every time: that it reads, its examples, what
 * differs from the live version and its pages. The search is left out where a known pass answers it.
 */
export function checkOnce(
  ask: CheckAsk,
  opts: Opts & {
    readonly known: ReadonlyArray<Pass>;
    /** Whether to search when no pass answers. */
    readonly searches?: boolean;
  },
): Checked {
  const started = performance.now();
  const problems: Line[] = [];
  const notices: string[] = [];
  const unchecked: string[] = [];
  let hard: ReadonlyArray<Hard> = [];
  let states = 0;
  let finished = true;
  const known = ask.depth === "full" ? ofThisSearch(opts.known) : [];
  const [sources, before] = [inOrder(ask.sources), inOrder(ask.before)];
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
    ...(hard.length ? { hard: hard.slice(0, MOST_LINES) } : {}),
    states,
    ms: Math.round(performance.now() - started),
    engine: ENGINE_ID,
  });
  const stopped = (why: string) => {
    finished = false;
    unchecked.push(why);
  };

  step("Reading the definition");
  const now = readCompany(sources, problems, [...(ask.live ?? before), ...(ask.was ?? [])]);
  if (!now) return { report: report() };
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
  // Without a live version to stand on, everything is new and has to be shown.
  const byHand = ask.byHand === true && before.length > 0;
  const live = before.length ? readCompany(before, [], before) : undefined;
  of = 9 + Object.keys(c.kinds).length + Object.keys(c.roles).length;

  step("Playing the examples");
  // One untrue live, in a Space this leaves as it is, says nothing about this.
  const liveNow = inOrder(ask.live ?? ask.before);
  const running =
    ask.live === undefined || same(liveNow, before)
      ? live
      : liveNow.length > 0
        ? readCompany(liveNow, [], liveNow)
        : undefined;
  const already = new Set(running && playExamples(running.c).map(storyOf));
  const untouched = new Set(
    sources.flatMap((one) =>
      liveNow.some((had) => had.space === one.space && had.body === one.body) ? [one.space] : [],
    ),
  );
  const isOld = (say: string) => already.has(storyOf(say)) && untouched.has(storyIn(say));
  const played = playExamples(c);
  const wrong = played.filter((say) => !isOld(say));
  const untrue = new Set(played.filter(isOld).map(storyIn));
  if (untrue.size > 0)
    notices.push(
      `Some examples in ${calledIn(sources, untrue).join(", ")} were untrue already. This doesn't change them.`,
    );
  for (const say of wrong) add("examples", say);
  if (wrong.length) {
    // Known in a moment, while the search below takes minutes and starts over once these are put right.
    stopped("The full search waits until every example step passes.");
    return { report: report() };
  }
  if (!c.def.examples?.length && !byHand)
    add("examples", "There are no examples. Add at least one an owner can agree with.");

  for (const { at, say } of unlockedMoney(c, live?.c, ask.written)) add(at, say);
  step("Opening it as each of its people");
  const made = inOrder([...before, ...(ask.was ?? [])]);
  const was = made.length === before.length ? live : readCompany(made, [], made);
  const met = usable({ now, sources, was, made, byHand });
  hard = met.hard;
  for (const { at, say } of met.block) add(at, say);
  if (met.block.length) {
    stopped("The full search waits until people can use it.");
    return { report: report() };
  }

  if (before.length && !live)
    stopped(
      "The version that is live now can't be read by this engine, so the two were not compared.",
    );
  if (live) {
    const changes = changesBetween(live.c, c);
    for (const { at, say } of changes.problems) add(at, say);
    notices.push(...changes.notices);
  }

  const { touched, asLive } = narrowed(c, live && touchedBy(live.c, c));
  // One of a live version nobody can read says nothing about it.
  const question = finished ? questionOf(now, live, touched, byHand, untrue) : undefined;
  const had = question && answering(question, known, ask.again);
  if (had === undefined && opts.searches === false)
    return question === undefined ? {} : { key: question.key };
  if (asLive.length && question?.of !== question?.over)
    notices.push(
      asLive.length > 3
        ? `${asLive.length} kinds of record haven't changed since they went live, so they were tried only together with what changed.`
        : `${asLive.join(", ").replaceAll("_", " ")}: unchanged since they went live, so they were tried only together with what changed.`,
    );
  if (touched) of = 9 + touched.kinds.size + Object.keys(c.roles).length;
  const found =
    had === undefined
      ? search({
          now,
          live,
          touched,
          depth: ask.depth,
          byHand,
          unasked: untrue,
          told: new Set(problems.map((p) => p.place)),
          add,
          step,
          onProblem: opts.onProblem,
        })
      : { ...had, stopped: [] };
  states = found.states;
  notices.push(...found.notices);
  for (const why of found.stopped) stopped(why);
  unchecked.push(...found.unchecked);
  step("Drawing the pages the examples lead to");
  for (const { at, say } of undrawn(sources, [defs].flat())) add(at, say);
  notices.push(CANNOT_KNOW);
  done = of;
  const whole = report();
  if (question === undefined || whole.result !== "passed") return { report: whole };
  if (had !== undefined) return { report: whole, pass: had };
  const isWhole =
    touched === undefined || known.some((pass) => pass.whole && pass.of === question.over);
  const { notices: told, unchecked: left } = found;
  const pass: Pass = {
    key: question.key,
    of: question.of,
    search: SEARCH_ID,
    whole: isWhole,
    states,
    notices: told,
    unchecked: left,
  };
  return { report: whole, key: question.key, pass };
}
