import type {
  AvalonEngineCheckProgress,
  AvalonEngineDraftPulse,
  AvalonEngineDraftView,
} from "@t3tools/contracts";
import { msg, type M } from "gt-i18n";
import { useEffect, useEffectEvent, useRef } from "react";

export type AvalonEngineProblem = AvalonEngineDraftView["problems"][number];

/** The role a draft or a ready-made Space is looked at in until another is picked. */
export const AVALON_DRAFT_OWNER = "__owner__";

/** What the last check said, and what still has to be fixed: the check's own list before the draft's. */
export function avalonDraftStanding(
  draft: AvalonEngineDraftView,
  progress: AvalonEngineCheckProgress | null,
) {
  const report = progress?._tag === "finished" ? progress.report : draft.report;
  return {
    report,
    problems: report !== undefined && report.problems.length > 0 ? report.problems : draft.problems,
  };
}

/** What changed since the last draft, and the lines against live that it doesn't say already. */
export const avalonDraftChanges = (studio: {
  readonly sinceLast: ReadonlyArray<string>;
  readonly sinceLive: ReadonlyArray<string>;
}) => ({
  last: studio.sinceLast,
  besides: studio.sinceLive.filter((line) => !studio.sinceLast.includes(line)),
});

/**
 * Hears what someone else does to a draft that is open here. `saved` says its text changed, and not
 * only its check or that it went live.
 */
export function useAvalonDraftMoves(
  pulse: AvalonEngineDraftPulse | null,
  moved: (pulse: AvalonEngineDraftPulse, saved: boolean) => void,
) {
  const last = useRef<AvalonEngineDraftPulse | null>(null);
  const tell = useEffectEvent(moved);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reacts to the host's live word of a draft others are working on
  useEffect(() => {
    if (pulse === null) return;
    const before = last.current;
    last.current = pulse;
    if (before === null) return;
    const saved = before.rev !== pulse.rev;
    if (
      saved ||
      before.checking !== pulse.checking ||
      before.live !== pulse.live ||
      before.hasCard !== pulse.hasCard
    )
      tell(pulse, saved);
  }, [pulse]);
}

/** Once a draft open here is gone, reads again what is listed, so it isn't there either. */
export function useAvalonDraftGone(gone: boolean, refreshShown: () => void) {
  const refresh = useEffectEvent(refreshShown);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reacts to the host's word that someone else discarded it
  useEffect(() => {
    if (gone) refresh();
  }, [gone]);
}

const COPY = {
  changedBy: (name: string) =>
    msg`${{ name }} changed this draft. The sample records started again.`,
  changed: msg("This draft was changed. The sample records started again."),
  definition: msg("Definition"),
  fields: msg("fields"),
  steps: msg("steps"),
  actions: msg("actions"),
  rules: msg("rules"),
  calculations: msg("calculations"),
  reminders: msg("reminders"),
  title: msg("title"),
  role: (role: string) => msg`${{ role }} role`,
  roles: msg("Roles"),
  figure: (figure: string) => msg`${{ figure }} figure`,
  figures: msg("Figures"),
  screen: (screen: string) => msg`${{ screen }} screen`,
  screens: msg("Screens"),
  examples: msg("Worked examples"),
  connection: (target: string) => msg`Connection to ${{ target }}`,
  connected: msg("Connected Spaces"),
  unsaid: msg("The check found something here that doesn't work yet."),
  fixSteps: (space: string, where: string, say: string, steps: string) =>
    msg`Please fix this problem in the "${{ space }}" draft (${{ where }}): ${{ say }} How it happens: ${{ steps }}. Then check it again.`,
  fixOne: (space: string, where: string, say: string) =>
    msg`Please fix this problem in the "${{ space }}" draft (${{ where }}): ${{ say }} Then check it again.`,
  fixAll: (space: string, summary: string) =>
    msg`Please fix these problems in the "${{ space }}" draft, then check it again:\n${{ summary }}`,
  fixAllMore: (space: string, summary: string, more: number) =>
    msg`Please fix these problems in the "${{ space }}" draft, then check it again:\n${{ summary }}\n(plus ${{ more }} more in the check report)`,
  newSpace: (clean: string) =>
    msg({
      context: "chat box carrying the user's words for a new Space",
    })`I'd like a new Space to keep track of: ${{ clean }}`,
  newSpaceFor: msg({
    context: "chat box, the person finishes the sentence",
  })`I'd like a new Space for `,
  likeStarter: (name: string) =>
    msg({
      context: "chat box, the person finishes the sentence",
    })`I'd like a Space like ${{ name }}, adjusted so that `,
  changeDraft: (space: string) =>
    msg({
      context: "chat box, the person finishes the sentence",
    })`On the "${{ space }}" draft, please change `,
  changeLive: (space: string) =>
    msg({
      context: "chat box, the person finishes the sentence",
    })`In the "${{ space }}" Space, please change `,
} as const;

/** Throwing a draft away, asked once, and what anyone else looking at it reads then. */
export const AVALON_DRAFT_DISCARD = {
  action: msg({ context: "button, throws a Space's draft away" })`Discard`,
  title: msg("Discard this draft?"),
  detail: msg("This can't be undone."),
  /** For a draft that would change a live Space. */
  titleChanges: msg("Discard these changes?"),
  gone: msg("This draft was discarded"),
} as const;

/** Said over a draft that someone else changed while it was open here. */
export const avalonDraftChanged = (m: M, pulse: AvalonEngineDraftPulse) =>
  m(pulse.savedBy === null ? COPY.changed : COPY.changedBy(pulse.savedBy.name));

const wordsOf = (raw: string) =>
  raw
    .replaceAll("_", " ")
    .replaceAll("-", " ")
    .trim()
    .replace(/^[a-z]/, (c) => c.toUpperCase());

const AREAS: Readonly<Record<string, Parameters<M>[0]>> = {
  fields: COPY.fields,
  stages: COPY.steps,
  moves: COPY.actions,
  rules: COPY.rules,
  values: COPY.calculations,
  waits: COPY.reminders,
  title: COPY.title,
};

/** Translates a dotted definition path into plain words a company owner can read. */
export function avalonDraftPlace(m: M, place: string): string {
  const clean = place.trim();
  if (!clean || clean === "the text") return m(COPY.definition);
  // A check of several Spaces together says first which one it is in.
  const [, space, inside] = /^([a-z]\w*): (.+)$/.exec(clean) ?? [];
  if (space !== undefined && inside !== undefined) {
    const at = avalonDraftPlace(m, inside);
    return at.startsWith(wordsOf(space)) ? at : `${wordsOf(space)} · ${at}`;
  }
  const parts = clean.split(".").filter(Boolean);
  const [section, name, sub, detail] = parts;
  if (section === "kinds" && name) {
    const kind = wordsOf(name);
    if (!sub) return kind;
    const said = Object.hasOwn(AREAS, sub) ? AREAS[sub] : undefined;
    const area = said === undefined ? sub.replaceAll("_", " ") : m(said);
    return detail ? `${kind} · ${area} (${detail.replaceAll("_", " ")})` : `${kind} · ${area}`;
  }
  if (section === "roles") return m(name ? COPY.role(wordsOf(name)) : COPY.roles);
  if (section === "figures") return m(name ? COPY.figure(wordsOf(name)) : COPY.figures);
  if (section === "screens") return m(name ? COPY.screen(wordsOf(name)) : COPY.screens);
  if (section === "examples") return m(COPY.examples);
  if (section === "uses") return m(name ? COPY.connection(wordsOf(name)) : COPY.connected);
  return wordsOf(parts.join(" · "));
}

/** Names, formulas and settings as a definition spells them, which only an agent can do something with. */
const CODE = /[`{}=<>[\]]|\w_\w|\b[a-z]\w*\.[a-z]|\bkinds?\b|'[^']*'/;
const isPlain = (text: string) => !CODE.test(text);
export type AvalonDraftProblemShown = {
  readonly problem: AvalonEngineProblem;
  readonly where: string;
  readonly say: string;
  readonly steps: ReadonlyArray<string>;
  readonly fits: ReadonlyArray<string>;
};
/**
 * What keeps a draft from going live, as its owner reads it: where it is and, when the check said it
 * in plain words, what. The rest stays in the report, which the agent asked to fix it reads itself.
 */
export function avalonDraftProblems(
  m: M,
  problems: ReadonlyArray<AvalonEngineProblem>,
): ReadonlyArray<AvalonDraftProblemShown> {
  const shown = problems.map((problem): AvalonDraftProblemShown => {
    const where = avalonDraftPlace(m, problem.place);
    if (!isPlain(problem.say)) return { problem, where, say: m(COPY.unsaid), steps: [], fits: [] };
    const steps = problem.steps ?? [];
    return {
      problem,
      where,
      say: problem.say,
      steps: steps.every(isPlain) ? steps : [],
      fits: problem.fits.filter(isPlain).slice(0, FITS_SHOWN),
    };
  });
  // Said the same way, two are one to whoever reads them.
  return shown.filter(
    (one, at) => shown.findIndex((o) => o.where === one.where && o.say === one.say) === at,
  );
}
const FITS_SHOWN = 3;

/** What the Chief of staff is asked, to fix one problem in a draft. */
export function avalonDraftFixOne(m: M, space: string, problem: AvalonEngineProblem): string {
  const [{ where, say, steps }] = avalonDraftProblems(m, [problem]) as [AvalonDraftProblemShown];
  return steps.length > 0
    ? m(COPY.fixSteps(space, where, say, steps.join(" -> ")))
    : m(COPY.fixOne(space, where, say));
}

const FIXES_NAMED = 5;
/** What the Chief of staff is asked, to fix everything in a draft at once. */
export function avalonDraftFixAll(
  m: M,
  space: string,
  problems: ReadonlyArray<AvalonEngineProblem>,
): string {
  const shown = avalonDraftProblems(m, problems);
  const [first] = shown;
  if (shown.length === 1 && first !== undefined) return avalonDraftFixOne(m, space, first.problem);
  const summary = shown
    .slice(0, FIXES_NAMED)
    .map((one, index) => `${index + 1}. (${one.where}) ${one.say}`)
    .join("\n");
  const more = shown.length - FIXES_NAMED;
  return m(more > 0 ? COPY.fixAllMore(space, summary, more) : COPY.fixAll(space, summary));
}

/** What starts the chat for a new Space: the person's own words, or a sentence for them to finish. */
export const avalonNewSpaceAsk = (m: M, words: string): string => {
  const clean = words.trim();
  return m(clean === "" ? COPY.newSpaceFor : COPY.newSpace(clean));
};
/** Starts the chat for a Space like a ready-made one, which the person finishes. */
export const avalonLikeStarterAsk = (m: M, name: string): string => m(COPY.likeStarter(name));
/** Starts the chat that changes how a Space works, which the person finishes. */
export const avalonChangeRulesAsk = (m: M, name: string, draft: boolean): string =>
  m(draft ? COPY.changeDraft(name) : COPY.changeLive(name));
