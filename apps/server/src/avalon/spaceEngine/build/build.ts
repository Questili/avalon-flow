import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineCheckProgress,
  AvalonEngineCheckReport,
  AvalonEngineDraftCard,
  AvalonEngineDraftView,
  AvalonEnginePublishCard,
  AvalonEnginePublished,
  AvalonEngineRestored,
} from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineNeed } from "@t3tools/contracts/avalonEngineTriggers";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as SqlError from "effect/sql/SqlError";

import {
  migrationNeedsLook,
  movingFor,
  onceMoved,
  remainingPlan,
  type AdjustPlan,
} from "../adjust/migrate.ts";
import { wordsInUse, wordsSay } from "../adjust/renames.ts";
import { isLooksOnly } from "../adjust/rewrite.ts";
import { makeSpaceAdjust } from "../adjust/service.ts";
import { awakeSources, asMet } from "../asleep.ts";
import { compileSources } from "../company.ts";
import { storyTold } from "../examples.ts";
import type { C, Def } from "../lang.ts";
import { near } from "../parse.ts";
import { heldIn, offeredIn } from "../roles.ts";
import { numberFields, patternOf } from "../serials.ts";
import { iconPart } from "../service/icons.ts";
import { drawSpaces } from "../service/pageBuilder.ts";
import type {
  CheckAsk,
  Company,
  RolesGiven,
  Source,
  SpaceNote,
  SpaceStore,
  SpaceVersion,
  Who,
} from "../types.ts";
import { updateStarters, wasShipped } from "./automatic.ts";
import { patchBody, problem, readBody, treeOf, type BodyPatch, type ProblemLine } from "./body.ts";
import type { makeJoinedChecks } from "./joinedChecks.ts";
import { itselfBriefly, itselfSays, named, needsOf, whoOpens } from "./can.ts";
import { goesByOf, type sqlOffers, withReady } from "./goesBy.ts";
import { makeSpaceNewer, newsOf, readySays, starterRevision, type DraftReady } from "./newer.ts";
import { stoppedBy, type Watch } from "../triggers/lost.ts";
import type { Quiet } from "../waits/goingQuiet.ts";
import { type KeptView, lostViews } from "../views/lostViews.ts";
import { cardLines, sideOf, type NeedsLook } from "./card.ts";
import { namedHolders, shownAgain } from "./peopleWords.ts";
import {
  checkKeyOf,
  goingBackIn,
  isAsked,
  markOf,
  sealOf,
  type DraftCheck,
  type DraftStore,
  type GivenRole,
  type SpaceDraft,
} from "./drafts.ts";
import type { GoingBacks } from "./goingBack.ts";
import { placeSays } from "./place.ts";
import { standsOn } from "./standsOn.ts";
import { keptBeside, secondKinds } from "./reuse.ts";
import { together, type Together } from "./together.ts";
import { defsOf, neededDrafts, withoutSpace } from "./whole.ts";
import { hasPromises, PROMISES, PROMISES_STAYS } from "../promises/builtIn.ts";
import { isStarter, readyMade, starterSources } from "../starters/starters.ts";
import { makeSpaceGovern, type CompanyPerson, type TellOpened } from "./govern.ts";
import { capital, fieldWord, listed, roleWord } from "./words.ts";
import { NO_SPACES, settledAs } from "../settled.ts";

/** The person a draft is made for or a tap comes from; an agent passes on whoever asked it. */
export type Asker = {
  readonly orgId: string;
  readonly personId: string;
  readonly owner: boolean;
  /** The agent's turn acting for them. */
  readonly turn?: string;
  /** The currency the company keeps its books in. */
  readonly home?: string;
  /** Its own day; a tool's answers name none, so there it isn't said. */
  readonly today?: string;
};

/** Puts what a card says now in the place of the one asked with that check. */
export type Redraw = (
  was: string,
  now: {
    readonly card: AvalonEnginePublishCard;
    readonly brief: ReadonlyArray<string>;
    readonly itself: ReadonlyArray<string>;
  },
) => Effect.Effect<void>;

export type BuildDeps = {
  readonly store: SpaceStore;
  readonly drafts: DraftStore;
  /** What became of a going back that outlasted whoever tapped. */
  readonly goingBacks?: GoingBacks;
  readonly offers?: Effect.Success<typeof sqlOffers>;
  /** Everyone who is or was in the company. */
  readonly people: (
    orgId: string,
  ) => Effect.Effect<ReadonlyArray<CompanyPerson>, SqlError.SqlError>;
  /** Who these automations of a Space act as now, by name. */
  readonly makers?: (
    orgId: string,
    space: string,
    parts: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<string>, SqlError.SqlError>;
  /** Which connected apps these name are there for this person, and what the company's agent is called. */
  readonly powers?: (
    orgId: string,
    personId: string,
    needs: ReadonlyArray<string>,
  ) => Effect.Effect<
    { readonly needs: ReadonlyArray<AvalonEngineNeed>; readonly agent: string | undefined },
    SqlError.SqlError
  >;
  /** Runs in its own process. The last item is always the report. */
  readonly check: (ask: CheckAsk, orgId: string) => Stream.Stream<AvalonEngineCheckProgress>;
  /** Changes whenever the engine or the checker does. */
  readonly engine: string;
  readonly opened?: TellOpened;
  /** The saved views people have, to count those a change breaks. */
  readonly views?: (orgId: string) => Effect.Effect<ReadonlyArray<KeptView>, SqlError.SqlError>;
  /** What owners have switched on themselves, to name what a change stops. */
  readonly watches?: (orgId: string) => Effect.Effect<ReadonlyArray<Watch>, SqlError.SqlError>;
  /** What nobody is reminded of any more: with a Space paused or put away, or under a change. */
  readonly quiet?: Quiet;
  /** Hears a check of this draft that is already running, or starts it. */
  readonly checks?: ReturnType<typeof makeJoinedChecks>;
};

const refuse = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const kept = settledAs("Building a Space failed", NO_SPACES);

const NOT_YOURS = "Only an owner or co-owner can build or change a Space.";
export const noDraft = new AvalonChatError({
  reason: "not_found",
  message: "There is no draft of that Space.",
});
export class ArchivedStarter extends AvalonChatError {}
export const changedStarter = invalid("This Space changed. Open it again before adding it.");
const MOVED = "This card is out of date. Open the Space to see what changed.";

const isSaid = Schema.is(AvalonChatError);
const CUT_OFF = "Avalon Flow restarted before that was done, so nothing changed. Try again.";
/** What stood in the way, for an owner who looks later. */
const whyNot = (cause: Cause.Cause<unknown>) => {
  const error = Cause.findErrorOption(cause);
  return Option.isSome(error) && isSaid(error.value)
    ? error.value.message
    : "Something went wrong, so nothing changed. Try again.";
};

/** How often one waiting card is checked again while other Spaces keep going live. */
const RECHECKS = 5;
/** The card stays as it is, and answers once this is done. */
const CHECKING_AGAIN = new AvalonChatError({
  reason: "unavailable",
  message:
    "Another Space it works with just changed, so this is being checked again. Tap again in a few minutes.",
});

/**
 * More words people read on their records would change than its card said. A tap in a chat is undone
 * whole when it is refused, so whoever catches this draws the card again outside of it.
 */
const OUTGROWN = new AvalonChatError({
  reason: "unavailable",
  message:
    "More records now show a name this changes, so nothing changed yet. The card is being written again: read it, then tap.",
});

/** Saved by this person, and by this very turn when an agent acts for them. */
const sameHand = (asker: Asker, was: SpaceDraft) =>
  was.by === asker.personId && (asker.turn === undefined || was.turn === asker.turn);

type DraftSave = {
  readonly space: string;
  readonly body: string;
  readonly rev?: number;
  /** An agent may say so too: nothing is kept beside another until an owner reads that on the card and taps. */
  readonly keepBoth?: ReadonlyArray<string>;
  /** Set only by going back, which sends that version's own body. */
  readonly back?: number;
  /** Set only by Settings when records need to move out of removed steps or choices. */
  readonly adjust?: AdjustPlan;
  /** Set only by Settings: its lines on what the owner changed. */
  readonly typed?: ReadonlyArray<string>;
  /** Set only for what a ready-made Space stands on. */
  readonly brought?: true;
  /** Set only for a draft of a ready-made Space, new or brought up to date. */
  readonly ready?: DraftReady;
  /** Only parts of the draft that was there are changed. A whole new text goes by nothing. */
  readonly patches?: true;
};
/** A draft with parts changed goes by the same ready-made text. What was said of bringing it in is over. */
const readyIn = ({ ready, patches }: DraftSave, was: SpaceDraft | undefined) => {
  if (ready !== undefined) return { ready };
  if (!patches || was?.ready === undefined) return {};
  const { text, part } = was.ready;
  return { ready: { text, ...(part ? { part } : {}) } };
};
type DraftTap = {
  readonly draftId: string;
  readonly checkId: string;
  readonly why?: string | undefined;
};

export type DraftState = {
  readonly draft: SpaceDraft;
  readonly company: Company;
  /** Other new drafts it can't work without, published in the same step. */
  readonly beside: ReadonlyArray<SpaceDraft>;
  /** The whole company as it would be. */
  readonly sources: ReadonlyArray<Source>;
  readonly def?: Def;
  readonly c?: C;
  readonly problems: ReadonlyArray<ProblemLine>;
  /** It puts back an earlier version or an archived Space, so the records there are held to it. */
  readonly returning: boolean;
  /** What a check of it is about. */
  readonly stands: string;
} & Pick<Together, "met" | "asleep" | "reworded" | "against">;

/** Whether no agent wrote any of it, so nobody is there to write sharper examples. */
const isByHand = ({ draft, beside }: DraftState) =>
  draft.ready?.joined
    ? beside.every((one) => one.brought)
    : draft.typed !== undefined && beside.length === 0;

const isSame = (some: ReadonlyArray<Source>, others: ReadonlyArray<Source>) =>
  some.length === others.length &&
  some.every((one) =>
    others.some(
      ({ space, version, body }) =>
        space === one.space && version === one.version && body === one.body,
    ),
  );

/** Money worked out without an example would go live with nothing saying what it should come to. */
const moneyNeedsExample = (def: Def, c: C, before: C): ReadonlyArray<ProblemLine> => {
  const fresh = Object.keys(def.figures ?? {}).filter((name) => {
    const key = `${def.space}__${name}`;
    return c.figures[key]?.node.ty.t === "money" && before.figures[key] === undefined;
  });
  const expected = new Set(
    (def.examples ?? []).flatMap((example) =>
      example.steps.flatMap((step) => Object.keys(treeOf(step.expect))),
    ),
  );
  return fresh
    .filter((name) => !expected.has(name))
    .map((name) =>
      problem(`figures.${name}`, `No example says what "${name}" should come to. Add one.`, [
        `{expect: {${name}: 24000}} as the last step of an example`,
      ]),
    );
};

const bodiesOf = (sources: ReadonlyArray<Source>) =>
  new Map(sources.map((one) => [one.space, one.body]));

/** The Space as the app lists it, read for an owner from whichever store holds it. */
const spaceCard = Effect.fn("SpaceBuild.card")(function* (
  store: SpaceStore,
  asker: Asker,
  space: string,
) {
  const cards = yield* drawSpaces({
    store,
    org: asker.orgId,
    who: { id: asker.personId, owner: true, roles: [] },
    today: asker.today ?? DateTime.formatIsoDateUtc(yield* DateTime.now),
    people: () => Effect.succeed(new Map()),
  });
  return cards.find((card) => card.space === space);
});

export const makeSpaceBuild = (deps: BuildDeps) => {
  const { drafts } = deps;
  /** Writes down what a publish that changes one Space and nothing else takes the place of. */
  const withStood = (
    ask: Parameters<SpaceStore["publish"]>[1],
    { definition, sources }: Company,
  ): typeof ask => {
    const [note, ...others] = ask.notes ?? [];
    if (note?.did !== "published" || others.length > 0 || ask.over !== definition) return ask;
    const { space } = note;
    const had = sources.find((one) => one.space === space);
    if (
      had === undefined ||
      !isSame(withoutSpace(ask.sources, space), withoutSpace(sources, space))
    )
      return ask;
    const stood = { version: had.version, definition, engine: deps.engine };
    return { ...ask, notes: [{ ...note, stood }] };
  };
  const store: SpaceStore = {
    ...deps.store,
    /**
     * A draft whose text people used is done once something else is live: it is no change that waits.
     * One that wakes a sleeping Space still waits, though that has the same text.
     */
    publish: Effect.fn("SpaceBuild.putLive")(function* (orgId, ask) {
      const company = yield* deps.store.company(orgId);
      const was = bodiesOf(awakeSources(company));
      const done = yield* deps.store.publish(orgId, withStood(ask, company));
      if (!done.ok) return done;
      const now = bodiesOf(ask.sources);
      for (const draft of yield* drafts.all(orgId)) {
        const next = now.get(draft.space);
        if (was.get(draft.space) === draft.body && next !== undefined && next !== draft.body)
          yield* drafts.drop(draft);
      }
      return done;
      // Whoever leaves once it is live leaves nothing half done.
    }, Effect.uninterruptible),
  };

  const stateOf = Effect.fn("SpaceBuild.state")(function* (
    draft: SpaceDraft,
    /** Drafts it may go live with: all there are, unless told. */
    others?: ReadonlyArray<SpaceDraft>,
  ) {
    const company = yield* store.company(draft.orgId);
    const kept = yield* store.kept(draft.orgId);
    const { whole, beside, ...rest } = together(
      company,
      draft,
      others ?? (yield* drafts.all(draft.orgId)),
      kept,
    );
    const live = defsOf(awakeSources(company));
    const defs = defsOf(whole.sources);
    // A kind takes its records with it, so a new Space can't pick up an archived one's by its name.
    const taken = [
      ...defsOf(kept.filter((one) => !one.live && !one.asleep && !defs.has(one.space))).values(),
    ];
    const archived = [draft, ...beside].flatMap((one) =>
      Object.keys(defs.get(one.space)?.kinds ?? {}).flatMap((kind) =>
        taken
          .filter((def) => def.kinds[kind] !== undefined)
          .map((def) =>
            problem(
              `kinds.${kind}`,
              `${def.name} is archived and still keeps its own ${kind}. An owner can bring it back, or use another name here.`,
            ),
          ),
      ),
    );
    const known = new Set([...whole.sources, ...kept].map((one) => one.space));
    const strangers = [draft, ...beside].flatMap((one) =>
      (defs.get(one.space)?.holds ?? [])
        .filter((part) => !known.has(part))
        .map((part) =>
          problem(
            "holds",
            `There is no Space called "${part}".`,
            near(
              part,
              [...known].filter((space) => space !== one.space),
            ),
          ),
        ),
    );
    const second = [draft, ...beside].flatMap((one) => {
      // One nobody meets is never the second of anything.
      const def = rest.asleep.has(one.space) ? undefined : defs.get(one.space);
      return def === undefined
        ? []
        : secondKinds({
            draft: def,
            was: live.get(one.space),
            others: new Map(
              [...defs].filter(([space]) => space !== one.space && !rest.asleep.has(space)),
            ),
            keepBoth: one.keepBoth,
          });
    });
    return {
      ...rest,
      draft,
      company,
      beside,
      sources: whole.sources,
      ...(whole.def === undefined ? {} : { def: whole.def }),
      ...(whole.c === undefined ? {} : { c: whole.c }),
      problems: [...archived, ...second, ...strangers, ...whole.problems],
      returning:
        draft.back !== undefined ||
        [draft, ...beside].some((one) => kept.some((was) => was.space === one.space && !was.live)),
      stands: standsOn(
        [draft.space, ...beside.map((one) => one.space), ...rest.reworded],
        company,
        { sources: whole.sources, asleep: rest.asleep },
      ),
    } satisfies DraftState;
  });

  const owners = (asker: Asker) => (asker.owner ? Effect.void : Effect.fail(refuse(NOT_YOURS)));
  const loaded = Effect.fn("SpaceBuild.loaded")(function* (asker: Asker, space: string) {
    yield* owners(asker);
    const draft = yield* drafts.get(asker.orgId, space);
    if (draft === undefined) return yield* noDraft;
    return yield* stateOf(draft);
  });

  const current = (state: DraftState, check: DraftCheck | undefined): check is DraftCheck =>
    check !== undefined &&
    check.rev === state.draft.rev &&
    // Whatever else went live meanwhile, together with it the whole still reads.
    (check.stands === undefined
      ? check.definition === state.company.definition
      : check.stands === state.stands && state.problems.length === 0) &&
    check.engine === deps.engine &&
    check.beside.join() === state.beside.map(markOf).join();
  const askedNow = (state: DraftState) => {
    const { asked, check } = state.draft;
    return asked !== undefined &&
      asked.lost === undefined &&
      current(state, check) &&
      (asked.now ?? asked.checkId) === sealOf(check.checkId, asked.gives, asked.names)
      ? asked
      : undefined;
  };
  /** Its card answers again once the company as it is now was checked, which `recheck` does. */
  const waits = (state: DraftState, checkId: string) =>
    state.draft.asked?.checkId === checkId &&
    state.draft.asked.lost === undefined &&
    askedNow(state) === undefined;
  /** Whom nobody meets today, by the names they go by from now on. */
  const unmet = (company: Company, sources: ReadonlyArray<Source>) => {
    const met = new Set(awakeSources(company).map((one) => one.space));
    return new Set(sources.flatMap((one) => (met.has(one.space) ? [] : [one.space])));
  };
  /** The company as people will meet it. */
  const seenIn = ({ c, asleep, company }: DraftState) => c && asMet(c, asleep, company.details);
  /** The company as people meet it today. Compiled as the new side is, whose roles go by the names their author gave them. */
  const metToday = ({ company, against }: DraftState) =>
    asMet(compileSources(against, true).c, unmet(company, against), company.details);
  /** The words people read on their records that are other words once `after` is live. */
  const wordsNow = (asker: Asker, before: C, after: C) =>
    wordsInUse({
      store,
      orgId: asker.orgId,
      who: { id: asker.personId, owner: true, roles: [] },
      before: before.def,
      after: after.def,
    });
  /** A record came to show a word that its card doesn't say would change. How many do is no news. */
  const outgrown = Effect.fn("SpaceBuild.outgrown")(function* (asker: Asker, state: DraftState) {
    const after = seenIn(state);
    if (after === undefined) return false;
    const { renames } = yield* wordsNow(asker, metToday(state), after);
    return renames.some((one) => !state.draft.asked?.names?.includes(one.id));
  });
  const isNewIn = ({ met }: DraftState, space: string) => met.includes(space);
  const isLive = (company: Company, draft: SpaceDraft) =>
    awakeSources(company).some((one) => one.space === draft.space && one.body === draft.body);
  const nameOf = (draft: SpaceDraft) =>
    readBody(draft.space, draft.body).def?.name ?? capital(draft.space.replace(/_/g, " "));
  /** What someone gets with it, by name: itself and what it can't do without. */
  const namesOf = ({ draft, sources, met }: DraftState) => {
    const defs = defsOf(sources);
    const others = met.filter((space) => space !== draft.space);
    return [nameOf(draft), ...others.map((space) => defs.get(space)?.name ?? space)];
  };
  const iconIn = (draft: SpaceDraft) =>
    iconPart(readBody(draft.space, draft.body).def ?? { space: draft.space, name: draft.space });
  const checkKey = ({ draft, stands, beside }: DraftState) => checkKeyOf(stands, draft, beside);
  const view = (state: DraftState): AvalonEngineDraftView => {
    const asked = askedNow(state);
    const { draft, company } = state;
    const { back } = draft;
    return {
      name: listed(namesOf(state)),
      ...(draft.ready?.joined === true
        ? { starterUpdate: true, starterRevision: starterRevision(draft) }
        : {}),
      ...(draft.ready?.stays?.length || draft.ready?.leaves?.length
        ? { conflicts: { stays: draft.ready.stays ?? [], leaves: draft.ready.leaves ?? [] } }
        : {}),
      ...iconIn(draft),
      ...(isLive(company, draft) ? { live: true } : {}),
      ...(deps.checks?.isRunning(checkKey(state)) ? { checking: true } : {}),
      ...(current(state, draft.check) ? { report: draft.check.report } : {}),
      draftId: draft.space,
      space: draft.space,
      body: draft.body,
      rev: draft.rev,
      savedAt: draft.at,
      over: awakeSources(company).find((one) => one.space === draft.space)?.version ?? null,
      ...(back === undefined ? {} : { backTo: back }),
      problems: state.problems,
      card: asked?.card ?? null,
    };
  };

  const save: (
    asker: Asker,
    input: DraftSave,
  ) => Effect.Effect<DraftState, AvalonChatError | SqlError.SqlError> = Effect.fn(
    "SpaceBuild.save",
  )(function* (asker, input) {
    yield* owners(asker);
    if (input.space === PROMISES && hasPromises(yield* store.company(asker.orgId)))
      return yield* invalid(PROMISES_STAYS);
    const was = yield* drafts.get(asker.orgId, input.space);
    // Sent again because its answer was lost.
    if (
      was?.by === asker.personId &&
      was.body === input.body &&
      was.brought === input.brought &&
      input.rev === was.rev - 1
    )
      return yield* stateOf(was);
    if (input.rev !== undefined && input.rev !== (was?.rev ?? 0))
      return yield* invalid(
        `Someone changed this draft; it is at rev ${was?.rev ?? 0}. Read it again first.`,
      );
    if (input.rev === undefined && was && !was.brought && !sameHand(asker, was))
      return yield* invalid(
        `Someone else is working on this draft; it is at rev ${was.rev}. Read it first, then save with that rev.`,
      );
    // Ordinary edits invalidate the Settings summary, not the instructions for moving records.
    const editing = !input.typed && input.back === undefined && !input.ready && !input.brought;
    const adjust =
      input.adjust ??
      (editing &&
      was?.adjust &&
      !(yield* store.kept(asker.orgId)).some(
        (one) => one.space === was.space && one.body === was.body,
      )
        ? remainingPlan(was.adjust, readBody(input.space, input.body).def)
        : undefined);
    const draft: SpaceDraft = {
      orgId: asker.orgId,
      space: input.space,
      body: input.body,
      rev: (was?.rev ?? 0) + 1,
      by: asker.personId,
      ...(asker.turn === undefined ? {} : { turn: asker.turn }),
      at: yield* Clock.currentTimeMillis,
      keepBoth: [...new Set([...(was?.keepBoth ?? []), ...(input.keepBoth ?? [])])],
      ...(input.back === undefined ? {} : { back: input.back }),
      ...(adjust === undefined ? {} : { adjust }),
      ...(input.typed === undefined ? {} : { typed: input.typed }),
      ...(input.brought === undefined ? {} : { brought: input.brought }),
      ...readyIn(input, was),
    };
    if (yield* drafts.save(draft, was)) return yield* stateOf(draft);
    // A check or a tap was written down meanwhile, which this replaces, or somebody's own words.
    return yield* save(asker, { ...input, rev: was?.rev ?? 0 });
  });

  /** Throws the draft away, with what was only drafted for it. What is live stays as it is. */
  const discard: (
    asker: Asker,
    input: {
      readonly space: string;
      readonly rev?: number | undefined;
      readonly savedAt?: number;
      readonly revision?: string;
    },
  ) => Effect.Effect<void, AvalonChatError | SqlError.SqlError> = Effect.fn("SpaceBuild.discard")(
    function* (asker, input) {
      yield* owners(asker);
      const { orgId, personId } = asker;
      const company = yield* store.company(orgId);
      const was = yield* drafts.get(orgId, input.space);
      if (was === undefined || was.brought || isLive(company, was)) return yield* noDraft;
      if (
        input.revision !== undefined &&
        (was.at !== input.savedAt || starterRevision(was) !== input.revision)
      )
        return yield* invalid("Someone else changed this draft. Read it again first.");
      if (input.rev === undefined ? !sameHand(asker, was) : input.rev !== was.rev)
        return yield* invalid("Someone else changed this draft. Read it again first.");
      // A check or a card was written down meanwhile, or somebody's own words, which stay.
      if (!(yield* drafts.drop(was))) return yield* discard(asker, { ...input, rev: was.rev });
      const left = yield* drafts.all(orgId);
      const ours = starterSources().filter(({ space }) => space === was.space);
      const needed = new Set(
        left.flatMap((one) =>
          one.brought
            ? []
            : neededDrafts(company.sources, one, [...left, ...ours]).map(({ space }) => space),
        ),
      );
      // Another draft can't be read without it, so it is there again as it came with that one.
      for (const { space, body } of ours)
        if (needed.has(space)) {
          const at = yield* Clock.currentTimeMillis;
          const again = { orgId, space, body, rev: 1, by: personId, at, keepBoth: [] };
          yield* drafts.save({ ...again, brought: true }, undefined);
        }
      for (const one of left)
        if (
          one.brought &&
          !needed.has(one.space) &&
          !company.sources.some(({ space }) => space === one.space)
        )
          yield* drafts.drop(one);
    },
  );

  /** Changes parts of the draft, starting from the live Space when there is no draft yet. */
  const patch = Effect.fn("SpaceBuild.patch")(function* (
    asker: Asker,
    input: {
      readonly space: string;
      readonly rev?: number;
      readonly keepBoth?: ReadonlyArray<string>;
    } & BodyPatch,
  ) {
    yield* owners(asker);
    const was = yield* drafts.get(asker.orgId, input.space);
    const live = (yield* store.company(asker.orgId)).sources.find(
      (one) => one.space === input.space,
    );
    const from = was?.body ?? live?.body;
    if (from === undefined)
      return yield* invalid(`There is no Space or draft "${input.space}". Send its whole body.`);
    const patched = patchBody(from, input);
    if (patched.problems.length) {
      const draft: SpaceDraft = was ?? {
        orgId: asker.orgId,
        space: input.space,
        body: from,
        rev: 0,
        by: asker.personId,
        at: 0,
        keepBoth: [],
      };
      return { saved: false as const, draft, problems: patched.problems };
    }
    const state = yield* save(asker, {
      space: input.space,
      body: patched.body,
      patches: true,
      ...(input.keepBoth === undefined ? {} : { keepBoth: input.keepBoth }),
      // What was changed is what was read here, so nobody's save in between is lost.
      rev: input.rev ?? was?.rev ?? 0,
    });
    return { saved: true as const, draft: state.draft, problems: state.problems };
  });

  const failed = (
    state: DraftState,
    problems: ReadonlyArray<ProblemLine>,
  ): AvalonEngineCheckProgress => ({
    _tag: "finished",
    checkId: `failed-${state.draft.rev}`,
    report: {
      result: "failed",
      problems,
      notices: [],
      unchecked: ["Examples and the search for broken rules wait until these are fixed."],
      states: 0,
      ms: 0,
      engine: deps.engine,
    },
  });
  /** What each Space that isn't in `against` was made from: a gap it had then stops nobody now. */
  const madeFrom = Effect.fn("SpaceBuild.madeFrom")(function* (
    { orgId }: Pick<Asker, "orgId">,
    { draft: { space: drafted, back }, sources }: DraftState,
    against: ReadonlyArray<Source>,
  ) {
    const made = yield* Effect.forEach(
      sources.filter(({ space }) => !against.some((one) => one.space === space)),
      ({ space }) =>
        Effect.map(store.versions(orgId, space), (all) => {
          const isBack = back !== undefined && space === drafted;
          const found = isBack ? all.find((one) => one.version === back) : all[0];
          const ready = starterSources().find((one) => one.space === space);
          return found === undefined
            ? [ready ?? []].flat()
            : [{ space, version: found.version, body: found.body }];
        }),
    );
    return made.flat();
  });
  /**
   * The compiler calls a figure "space__name"; whoever wrote it knows only the name. It calls an
   * example by its number; an owner knows it by what it tells.
   */
  const inOwnWords = (
    step: AvalonEngineCheckProgress,
    sources: ReadonlyArray<Source>,
  ): AvalonEngineCheckProgress => {
    if (step._tag !== "finished") return step;
    const defs = defsOf(sources);
    const plain = (text: string) => text.replace(/\b[a-z][a-z0-9_]*?__(?=[a-z])/g, "");
    return {
      ...step,
      report: {
        ...step.report,
        problems: step.report.problems.map((one) => {
          const example = storyTold(one.say, defs);
          return {
            ...one,
            place: plain(one.place),
            say: plain(one.say),
            ...(example === undefined ? {} : { example }),
          };
        }),
        notices: step.report.notices.map(plain),
        unchecked: step.report.unchecked.map(plain),
        ...(step.report.hard && {
          hard: step.report.hard.map((one) => ({
            ...one,
            at: plain(one.at),
            say: plain(one.say),
          })),
        }),
      },
    };
  };
  const remember: (
    state: DraftState,
    checkId: string,
    report: AvalonEngineCheckReport,
  ) => Effect.Effect<void, SqlError.SqlError> = Effect.fn("SpaceBuild.remember")(
    function* (state, checkId, report) {
      const now = yield* drafts.get(state.draft.orgId, state.draft.space);
      if (now === undefined || markOf(now) !== markOf(state.draft)) return;
      const live = yield* stateOf(now);
      if (live.stands !== state.stands) return;
      if (live.beside.map(markOf).join() !== state.beside.map(markOf).join()) return;
      if (now.check !== undefined && now.check.definition > state.company.definition) return;
      if (askedNow(live)?.checkId === sealOf(checkId, now.asked?.gives, now.asked?.names)) return;
      const { asked, ...draft } = now;
      const saved = yield* drafts.save(
        {
          ...draft,
          // Its card isn't good for this check until it is found to say the same (`askToPublish`).
          ...(asked === undefined
            ? {}
            : { asked: report.result === "passed" ? asked : { ...asked, lost: true as const } }),
          check: {
            checkId,
            rev: draft.rev,
            definition: state.company.definition,
            stands: state.stands,
            engine: report.engine,
            beside: state.beside.map(markOf),
            report,
          },
        },
        now,
      );
      if (!saved) yield* remember(state, checkId, report);
    },
  );

  const plannedFor = (asker: Asker, { draft, company }: DraftState) =>
    draft.adjust === undefined
      ? Effect.undefined
      : movingFor({
          store,
          orgId: asker.orgId,
          who: { id: asker.personId, owner: true, roles: [] },
          company,
          plan: draft.adjust,
        });

  const check = (
    asker: Asker,
    space: string,
  ): Stream.Stream<AvalonEngineCheckProgress, AvalonChatError> =>
    Stream.unwrap(
      kept(
        Effect.gen(function* () {
          const state = yield* loaded(asker, space);
          if (state.def === undefined || state.c === undefined || state.problems.length)
            return Stream.make(failed(state, state.problems));
          const { c, company, beside } = state;
          const defs = defsOf(state.sources);
          const unagreed = [state.draft, ...beside].flatMap(({ space }) => {
            const def = defs.get(space);
            return def === undefined ? [] : moneyNeedsExample(def, c, company.c);
          });
          if (unagreed.length) return Stream.make(failed(state, unagreed));
          const planned = yield* plannedFor(asker, state);
          if (planned?.ok === false)
            return Stream.make(failed(state, [problem(`space.${state.draft.space}`, planned.say)]));
          if (state.returning || company.sources.length > 0) {
            const misfits = yield* store.misfits(
              asker.orgId,
              state.sources,
              planned?.moving,
              goingBackIn(state),
            );
            if (misfits.length)
              return Stream.make(
                failed(
                  state,
                  misfits.map((one) => problem(one.place, one.say)),
                ),
              );
          }
          const had = state.draft.check;
          // The same draft gets the same answer, so whoever stopped waiting for it reads it here.
          // One that ran out of time or memory gave none, and may finish this time.
          if (current(state, had) && had.report.result !== "unfinished")
            return Stream.make<[AvalonEngineCheckProgress]>({
              _tag: "finished",
              checkId: had.checkId,
              report: had.report,
            });
          const before =
            state.draft.adjust === undefined
              ? { sources: company.sources, problems: [] }
              : onceMoved(company, state.draft.space, state.draft.adjust);
          if (before.problems.length) return Stream.make(failed(state, before.problems));
          // An earlier version is held to today's records directly, looked at above.
          const against =
            state.draft.back !== undefined
              ? withoutSpace(company.sources, state.draft.space)
              : state.draft.adjust === undefined
                ? state.against
                : before.sources;
          const asking = deps
            .check(
              {
                sources: state.sources,
                before: against,
                live: company.sources,
                was: yield* madeFrom(asker, state, against),
                depth: "full",
                ...(isByHand(state) ? { byHand: true } : {}),
                written: [state.draft, ...state.beside]
                  .filter((one) => one.back === undefined)
                  .map((one) => one.space),
              },
              asker.orgId,
            )
            .pipe(
              Stream.map((step) => inOwnWords(step, state.sources)),
              Stream.tap((step) =>
                step._tag === "finished"
                  ? kept(remember(state, step.checkId, step.report))
                  : Effect.void,
              ),
            );
          return deps.checks === undefined ? asking : deps.checks.join(checkKey(state), asking);
        }),
      ),
    );

  /** Live records the change leaves without something they now need. */
  const needsLook = Effect.fn("SpaceBuild.needsLook")(function* (
    state: DraftState,
    after: C,
    who: Who,
  ) {
    const { c } = state.company;
    const out: NeedsLook[] = [];
    const plannedStages = new Set(
      (state.draft.adjust?.stageMoves ?? []).map((one) => `${one.kind}:${one.from}`),
    );
    if (state.draft.adjust !== undefined) {
      out.push(
        ...(yield* migrationNeedsLook({
          store,
          orgId: state.draft.orgId,
          who,
          company: state.company,
          plan: state.draft.adjust,
        })),
      );
    }
    const count = (
      kind: string,
      filters?: ReadonlyArray<{ name: string; is: ReadonlyArray<string | null> }>,
    ) =>
      Effect.map(
        store.list(state.draft.orgId, who, { kind, size: 1, ...(filters ? { filters } : {}) }),
        (found) => found?.count ?? 0,
      );
    for (const [kind, now] of Object.entries(after.kinds)) {
      const was = c.kinds[kind];
      if (was === undefined) continue;
      const gone = was.stages.filter(
        (stage) => !now.stages.includes(stage) && !plannedStages.has(`${kind}:${stage}`),
      );
      if (gone.length) {
        const held = yield* count(kind, [{ name: "stage", is: gone }]);
        if (held)
          out.push({
            kind,
            count: held,
            why: `${capital(gone.map((stage) => stage.replaceAll("_", " ")).join(", "))} is going away`,
          });
      }
      for (const [name, field] of Object.entries(now.fields)) {
        if (!field.d.need || was.fields[name]?.d.need) continue;
        const empty = yield* count(
          kind,
          was.fields[name] === undefined ? undefined : [{ name, is: [null] }],
        );
        if (empty)
          out.push({
            kind,
            count: empty,
            why: `${fieldWord(after.def, kind, name)} must be filled in`,
          });
      }
    }
    return out;
  });

  /** Who gets a role of a live Space back because they still hold one that returns. */
  const peopleOf = Effect.fn("SpaceBuild.peopleOf")(function* (state: DraftState) {
    const { orgId } = state.draft;
    const defs = defsOf(state.sources);
    const held = (yield* store.held(orgId)).filter(
      ({ space, role }) =>
        state.draft.space === space &&
        !isNewIn(state, space) &&
        defs.get(space)?.roles?.[role] !== undefined &&
        state.company.c.roles[heldIn(space, role)] === undefined,
    );
    const everyone = yield* deps.people(orgId);
    return [...Map.groupBy(namedHolders(held, everyone), (one) => one.role)].map(([role, some]) =>
      some.some((one) => one.person === null)
        ? `Everyone on the team will have ${roleWord(role)} again.`
        : `${named([...new Set(some.map((one) => one.name))])} will have ${roleWord(role)} again.`,
    );
  });

  /** Which of these went live just now with roles to give and nobody given one. */
  const unheld = Effect.fn("SpaceBuild.unheld")(function* (orgId: string, state: DraftState) {
    const defs = defsOf(state.sources);
    const c = seenIn(state);
    const fresh = state.met.filter((space) => {
      const def = defs.get(space);
      return def !== undefined && offeredIn(def, c).length > 0;
    });
    const people = yield* deps.people(orgId);
    if (!people.some((one) => one.here && !one.owner)) return [];
    const held = namedHolders(yield* store.held(orgId), people);
    return fresh.filter((space) => !held.some((one) => one.space === space));
  });

  /**
   * Whoever taps the card is who a changed automation acts as from then on; the others stay as they
   * are (`triggers/SpaceTriggers.ts`, settle). Said when there is more than one owner.
   */
  const actsAs = Effect.fn("SpaceBuild.actsAs")(function* (state: DraftState, was: C, c: C) {
    const { orgId, space } = state.draft;
    const owners = (yield* deps.people(orgId)).filter((one) => one.here && one.owner);
    if (owners.length < 2 || deps.makers === undefined) return [];
    const parts = c.automations.flatMap((one) => {
      const had = was.automations.find((old) => old.space === one.space && old.name === one.name);
      const isChanged =
        had !== undefined && !Equal.equals([had.when, had.does], [one.when, one.does]);
      return one.space === space && isChanged ? [one.name] : [];
    });
    if (parts.length === 0) return [];
    const makers = yield* deps.makers(orgId, space, parts);
    if (makers.length === 0) return [];
    return [
      `What it does differently by itself is done as whoever publishes this, no longer as ${listed(makers)}.`,
    ];
  });

  const powersOf = (asker: Asker, needs: ReadonlyArray<string>) =>
    deps.powers?.(asker.orgId, asker.personId, needs) ??
    Effect.succeed({
      needs: needs.map((need): AvalonEngineNeed => ({ need, label: need, ready: false })),
      agent: undefined,
    });

  /** The view with its card as things stand: an app may have been connected since it was asked for. */
  const viewNow = Effect.fn("SpaceBuild.viewNow")(function* (asker: Asker, state: DraftState) {
    const seen = view(state);
    if (seen.card === null || seen.card.connects.length === 0) return seen;
    const { needs } = yield* powersOf(
      asker,
      seen.card.connects.map((one) => one.need),
    );
    return { ...seen, card: { ...seen.card, connects: needs.filter((one) => !one.ready) } };
  });

  /** Who would see what that was written while they couldn't, were this to go back to where it does. */
  const shownBack = Effect.fn("SpaceBuild.shownBack")(function* (
    { orgId }: Pick<Asker, "orgId">,
    { draft: { space, back }, c, company, against }: DraftState,
  ) {
    if (back === undefined || c === undefined) return { says: [] };
    const looked = {
      space,
      version: back,
      ...(yield* store.writtenSince(orgId, { space, version: back })),
    };
    const { written } = looked;
    if (written.length === 0) return { says: [], looked };
    const wanted = new Set(written.map((one) => one.version));
    const past = new Map<number, C>();
    for (const { version, body } of yield* store.versions(orgId, space)) {
      if (!wanted.has(version)) continue;
      yield* Effect.yieldNow;
      const beside = company.sources.filter((one) => one.space !== space);
      const read = compileSources([...beside, { space, version, body }], true);
      if (read.problems.length === 0) past.set(version, read.c);
    }
    const people = yield* deps.people(orgId);
    const held = namedHolders(yield* store.held(orgId), people);
    const before = compileSources(against, true).c;
    return { says: shownAgain({ before, after: c, past, written, held, people }), looked };
  });
  const cardOf = Effect.fn("SpaceBuild.cardOf")(function* (
    asker: Asker,
    state: DraftState,
    sides: { readonly def: Def; readonly c: C },
    checkId: string,
    gives: ReadonlyArray<GivenRole>,
  ) {
    const { draft, beside, company } = state;
    const defs = defsOf(state.sources);
    const fresh = state.met;
    const spaces = [...new Set([draft.space, ...fresh])];
    const isNew = fresh.includes(draft.space);
    const c = asMet(sides.c, state.asleep, company.details);
    const awake = awakeSources(state);
    const home = asker.home ?? AVALON_NO_CURRENCY;
    const { needs, agent } = yield* powersOf(
      asker,
      needsOf(c.automations.filter((one) => spaces.includes(one.space))),
    );
    const everyone = yield* deps.people(asker.orgId);
    const holders = namedHolders(yield* store.held(asker.orgId), everyone);
    const given = namedHolders(
      gives.map((one) => ({ ...one, space: draft.space })),
      everyone,
    );
    const before = metToday(state);
    const numbers = yield* Effect.forEach(
      Object.values(c.kinds).flatMap((kind) =>
        numberFields(kind).flatMap(({ name, d }) => {
          const had = before.kinds[kind.name]?.fields[name]?.d;
          return had?.type === "serial" && patternOf(had) !== patternOf(d)
            ? [[kind.name, name] as const]
            : [];
        }),
      ),
      ([kind, field]) =>
        Effect.map(
          store.numberUnder(asker.orgId, c, kind, field),
          (next) => [`${kind}.${field}`, next] as const,
        ),
    );
    const unshared = fresh.filter((space) => space !== draft.space || given.length === 0);
    const words = yield* wordsNow(asker, before, c);
    const live = company.sources.find((one) => one.space === draft.space);
    // Once anyone edits it, it holds more than our own words say.
    const began =
      draft.ready?.joined && live !== undefined
        ? yield* goesByOf(
            draft.space,
            yield* store.versions(asker.orgId, draft.space),
            live.version,
          )
        : undefined;
    const { lines, brief, says } = cardLines({
      before: sideOf(before, awakeSources(company)),
      after: sideOf(c, awake),
      typed: draft.typed,
      stops: stoppedBy(before, c, yield* deps.watches?.(asker.orgId) ?? Effect.succeed([])),
      quiet: yield* deps.quiet?.under(asker.orgId, c) ?? Effect.undefined,
      lostViews: lostViews(before, c, yield* deps.views?.(asker.orgId) ?? Effect.succeed([])),
      numbers: new Map(numbers),
      look: yield* needsLook(state, c, { id: asker.personId, owner: true, roles: [] }),
      renamed: wordsSay(words),
      held: holders,
      owners: everyone.filter((one) => one.here && one.owner),
      gives: given,
      people: [
        ...(unshared.length
          ? [
              whoOpens(
                c,
                unshared.flatMap((space) => defs.get(space) ?? []),
                holders.filter(
                  (one) =>
                    unshared.includes(one.space) &&
                    defs.get(one.space)?.roles?.[one.role] !== undefined,
                ),
                unshared.length === spaces.length,
              ),
            ]
          : []),
        ...(yield* peopleOf(state)),
        ...(yield* shownBack(asker, state)).says,
      ],
      acts: yield* actsAs(state, before, c),
      news: began === undefined ? [] : newsOf(draft.space, began),
      kept: readySays(draft.ready),
      places: [
        ...placeSays(awakeSources(company), awake),
        ...[draft, ...beside].flatMap((one) => {
          const def = defs.get(one.space);
          return def === undefined
            ? []
            : keptBeside({
                draft: def,
                was: defsOf(company.sources).get(one.space),
                others: new Map(
                  [...defs].filter(([space]) => space !== one.space && !state.asleep.has(space)),
                ),
                keepBoth: one.keepBoth,
              });
        }),
      ],
      naming: { home, agent },
    });
    const does = { c, spaces: fresh, home, agent };
    const card: AvalonEnginePublishCard = {
      draftId: draft.space,
      checkId,
      name: listed(namesOf(state)),
      ...(draft.back === undefined ? {} : { backTo: draft.back }),
      isNew,
      lines,
      itself: itselfSays(does),
      connects: needs.filter((one) => !one.ready),
      ...(isNew ? {} : { says }),
    };
    const keepsMoney = Object.values(c.kinds).some(
      ({ space, fields }) =>
        spaces.includes(space) && Object.values(fields).some(({ ty }) => ty.t === "money"),
    );
    const names = words.renames.map((one) => one.id);
    return { card, names, brief, itself: itselfBriefly(does), keepsMoney };
  });

  const askToPublish: (
    asker: Asker,
    space: string,
    /** Who the same tap gives a role in it. Left out, it stays as it was last asked. */
    gives?: ReadonlyArray<GivenRole>,
  ) => Effect.Effect<
    {
      readonly draft: SpaceDraft;
      readonly card: AvalonEnginePublishCard;
      /** Its lines as far as a chat card holds them. */
      readonly brief: ReadonlyArray<string>;
      /** What it does by itself, as short as a chat's card has room for. */
      readonly itself: ReadonlyArray<string>;
      /** Its amounts are in the company's currency, so that has to be known. */
      readonly keepsMoney: boolean;
    },
    AvalonChatError | SqlError.SqlError
  > = Effect.fn("SpaceBuild.ask")(function* (asker, space, wanted) {
    const state = yield* loaded(asker, space);
    const had = state.draft.check;
    if (state.problems.length || state.def === undefined || state.c === undefined)
      return yield* invalid("The draft still has problems. Fix them, then run space_check.");
    if (!current(state, had))
      return yield* invalid(
        "This draft hasn't been checked as it is now. Run space_check first, then ask.",
      );
    if (had.report.result !== "passed")
      return yield* invalid(
        had.report.result === "failed"
          ? "The last check found problems. Fix them and check again before asking."
          : "The last check didn't finish, so it hasn't passed. Check again before asking.",
      );
    const { asked } = state.draft;
    const before = asked?.lost === undefined ? asked : undefined;
    const gives = wanted ?? before?.gives ?? [];
    const offered = offeredIn(state.def, seenIn(state));
    const everyone = yield* deps.people(asker.orgId);
    for (const { role, person } of gives) {
      if (!offered.includes(role))
        return yield* invalid(
          `${state.def.name} has no role "${role}" to give. ${offered.length ? `Its roles: ${offered.join(", ")}.` : "It has none yet."}`,
        );
      const them = everyone.find((one) => one.id === person);
      if (person !== null && !them?.here)
        return yield* invalid("They aren't in this company any more.");
      if (them?.owner)
        return yield* invalid(`${them.name} is an owner here and already sees everything.`);
    }
    const {
      card: unsealed,
      names,
      ...said
    } = yield* cardOf(asker, state, { def: state.def, c: state.c }, had.checkId, gives);
    const seal = sealOf(had.checkId, gives, names);
    const drawn = { ...unsealed, checkId: seal };
    // Asked again for the very same thing, it stays the card it is, wherever that was put.
    const isSame =
      before !== undefined &&
      Equal.equals(before.gives ?? [], gives) &&
      Equal.equals(before.names ?? [], names) &&
      Equal.equals({ ...before.card, checkId: seal }, drawn);
    const card = isSame ? before.card : drawn;
    if (isSame && askedNow(state) !== undefined) return { draft: state.draft, card, ...said };
    const { checkId } = card;
    const draft: SpaceDraft = {
      ...state.draft,
      asked: {
        checkId,
        ...(checkId === seal ? {} : { now: seal }),
        ...(asker.home === undefined ? {} : { home: asker.home }),
        by: isSame ? before.by : asker.personId,
        ...(gives.length === 0 ? {} : { gives }),
        ...(names.length === 0 ? {} : { names }),
        card,
      },
    };
    if (yield* drafts.save(draft, state.draft)) return { draft, card, ...said };
    return yield* askToPublish(asker, space, wanted);
  });

  /**
   * Checks a draft with a card on it once more, because something linked to it went live, and puts
   * its card right: the same card when it still says the same, else the one `redraw` puts in its
   * place. Nobody has to ask for it. A card that is only `outgrown` needs no other check.
   */
  const recheck: (
    orgId: string,
    space: string,
    redraw?: Redraw,
  ) => Effect.Effect<void, AvalonChatError | SqlError.SqlError> = Effect.fn("SpaceBuild.recheck")(
    function* (orgId, space, redraw) {
      for (let tries = 1; tries <= RECHECKS; tries += 1) {
        const draft = yield* drafts.get(orgId, space);
        const asked = draft?.asked;
        if (draft === undefined || asked === undefined) return;
        const stood = yield* stateOf(draft);
        const isWaiting = waits(stood, asked.checkId);
        const owner = (yield* deps.people(orgId)).some(
          (one) => one.id === asked.by && one.here && one.owner,
        );
        const asker: Asker = {
          orgId,
          personId: asked.by,
          owner,
          ...(asked.home === undefined ? {} : { home: asked.home }),
        };
        if (!isWaiting) {
          if (askedNow(stood) === undefined || !(yield* outgrown(asker, stood))) return;
          const now = yield* askToPublish(asker, space, asked.gives).pipe(
            Effect.catchTags({ AvalonChatError: () => Effect.undefined }),
          );
          if (now !== undefined) return yield* redraw?.(asked.checkId, now) ?? Effect.void;
          // It can't be written again, as when whoever asked is no owner any more.
          if (yield* drafts.save({ ...draft, asked: { ...asked, lost: true } }, draft)) return;
          continue;
        }
        const passed = yield* Stream.runLast(check(asker, space)).pipe(
          Effect.map(
            (last) =>
              Option.isSome(last) &&
              last.value._tag === "finished" &&
              last.value.report.result === "passed",
          ),
          Effect.catchTags({ AvalonChatError: () => Effect.succeed(false) }),
        );
        const again = yield* drafts.get(orgId, space);
        // Someone saved or discarded it meanwhile, and its card goes with that.
        if (again === undefined || again.asked === undefined || markOf(again) !== markOf(draft))
          return;
        const state = yield* stateOf(again);
        // The company moved once more while this ran. A card it can't catch up with is given up.
        if (passed && !current(state, again.check) && tries < RECHECKS) continue;
        if (passed)
          yield* askToPublish(asker, space, asked.gives).pipe(
            Effect.tap((now) =>
              now.card.checkId === asked.checkId
                ? Effect.void
                : (redraw?.(asked.checkId, now) ?? Effect.void),
            ),
            Effect.catchTags({ AvalonChatError: () => Effect.void }),
          );
        const last = yield* drafts.get(orgId, space);
        if (last?.asked === undefined || !waits(yield* stateOf(last), last.asked.checkId)) return;
        if (yield* drafts.save({ ...last, asked: { ...last.asked, lost: true } }, last)) return;
      }
    },
  );
  /** Drafts a tap found `outgrown`, for the cards of them that are in chats. */
  const outgrowing = Effect.runSync(PubSub.unbounded<Pick<SpaceDraft, "orgId" | "space">>());
  const tellOutgrown = ({ orgId }: Asker, { draftId }: DraftTap) =>
    PubSub.publish(outgrowing, { orgId, space: draftId });
  const rechecking = new Set<string>();
  const placeKey = (orgId: string, space: string) => `${orgId}\n${space}`;
  const recheckOnce = (orgId: string, space: string, redraw?: Redraw) => {
    const key = placeKey(orgId, space);
    return Effect.suspend(() => {
      if (rechecking.has(key)) return Effect.void;
      rechecking.add(key);
      return recheck(orgId, space, redraw).pipe(
        Effect.ensuring(Effect.sync(() => rechecking.delete(key))),
      );
    });
  };

  /** A draft of a ready-made Space. What it stands on comes along, and nobody is told it did. */
  const startReady = Effect.fn("SpaceBuild.startReady")(function* (
    asker: Asker,
    space: string,
    adding = false,
  ) {
    yield* owners(asker);
    const company = yield* store.company(asker.orgId);
    if (awakeSources(company).some((one) => one.space === space) && isStarter(space))
      return yield* newer.takeFor(asker, space);
    const all = yield* drafts.all(asker.orgId);
    const was = all.find((one) => one.space === space);
    const [slept] = company.asleep.has(space)
      ? (yield* store.notes(asker.orgId, space)).flatMap(({ note }) =>
          note.did === "asleep" ? [note] : [],
        )
      : [];
    let found = readyMade(company).find((one) => one.space === space);
    const starters = starterSources();
    const shipped = starters.find((one) => one.space === space);
    if (adding && found && shipped && found.body !== shipped.body) {
      // Only a dependency nobody opened. A draft waiting for approval still means its old text.
      if (
        !slept ||
        slept.put ||
        company.paused.has(space) ||
        (was && was.body !== shipped.body && (!was.brought || was.asked)) ||
        !wasShipped(space, found.body)
      )
        return yield* changedStarter;
      found = shipped;
    }
    // One that went live and to sleep since is as good as none.
    const isLeft = was?.brought || (company.asleep.has(space) && was?.body === found?.body);
    if (found === undefined || (was && !isLeft))
      return yield* invalid(
        `"${space}" isn't a ready-made Space you can start from now. space_map({}) lists those under ready.`,
      );
    for (const one of neededDrafts(company.sources, found, starters))
      if (!all.some((had) => had.space === one.space))
        yield* save(asker, { space: one.space, body: one.body, brought: true });
    const isNow = shipped?.body === found.body;
    const state = yield* save(asker, {
      space,
      body: found.body,
      rev: was?.rev ?? 0,
      ...(isNow
        ? { ready: { text: found.body, ...(adding ? { adding: true as const } : {}) } }
        : {}),
    });
    // Every publish since checked the whole company, this one in it. So waking it needs no other.
    if (slept?.engine !== deps.engine || !isSame(state.sources, company.sources)) return state;
    yield* remember(state, `asleep-${company.definition}`, {
      result: "passed",
      problems: [],
      notices: [],
      unchecked: [],
      states: 0,
      ms: 0,
      engine: deps.engine,
    });
    yield* askToPublish(asker, space);
    return yield* loaded(asker, space);
  });

  /** What is written down about everything a publish of this moves. */
  const notesOf = Effect.fn("SpaceBuild.notesOf")(function* (
    state: DraftState,
    said: ReadonlyArray<string>,
  ) {
    const { draft } = state;
    const { version } = state.sources.find((one) => one.space === draft.space)!;
    const kept = yield* store.kept(draft.orgId);
    const slept = new Set(kept.flatMap((one) => (one.asleep ? [one.space] : [])));
    const isSame = kept.some((one) => one.space === draft.space && one.version === version);
    return [
      ...(isSame
        ? []
        : [
            {
              did: "published" as const,
              space: draft.space,
              version,
              said,
              ...(draft.back === undefined ? {} : { backTo: draft.back }),
            },
          ]),
      ...state.met
        .filter((space) => slept.has(space))
        .map((space) => ({
          did: "woken" as const,
          space,
          ...(space === draft.space ? { version, said } : { said: [] }),
        })),
      ...[...state.asleep]
        .filter((space) => !slept.has(space))
        .map((space) => ({ did: "asleep" as const, space, engine: deps.engine })),
      ...state.reworded.map((space) => ({
        did: "published" as const,
        space,
        version: state.sources.find((one) => one.space === space)!.version,
        beside: true as const,
        said: ["Nothing in it works differently. It only made room for another Space."],
      })),
    ] satisfies ReadonlyArray<SpaceNote>;
  });

  /**
   * An owner's tap on a card, from their own app. No tool reaches this. It publishes only what was
   * checked: the same draft, over the same live version, by the same engine.
   */
  const publish: (
    asker: Asker,
    input: DraftTap,
    shipped?: { readonly sources: ReadonlyArray<Source>; readonly awake: ReadonlySet<string> },
  ) => Effect.Effect<AvalonEnginePublished, AvalonChatError | SqlError.SqlError> = Effect.fn(
    "SpaceBuild.publish",
  )(function* (asker, input, shipped) {
    const state = yield* loaded(asker, input.draftId);
    const { draft, company } = state;
    const asked = askedNow(state);
    if (asked === undefined) {
      const repeated = draft.asked?.checkId === input.checkId && isLive(company, draft);
      const liveCard = repeated ? yield* spaceCard(store, asker, draft.space) : undefined;
      if (liveCard !== undefined) return liveCard;
      return yield* waits(state, input.checkId) ? CHECKING_AGAIN : invalid(MOVED);
    }
    if (asked.checkId !== input.checkId) return yield* invalid(MOVED);
    // Add consents only to shipped text. A linked draft could have changed and passed its own
    // check while Add was waiting, so compare the actual sources about to be committed.
    if (shipped !== undefined) {
      const adding = new Set([draft.space, ...state.met, ...state.beside.map((one) => one.space)]);
      const archived =
        state.returning &&
        (yield* store.kept(asker.orgId)).find(
          (one) => !one.live && !one.asleep && adding.has(one.space),
        );
      if (archived) {
        const name = defsOf([archived]).get(archived.space)?.name ?? archived.space;
        return yield* new ArchivedStarter({
          reason: "invalid_state",
          message: `${name} is archived. Bring it back first.`,
        });
      }
      if (
        draft.check?.report.result !== "passed" ||
        asked.gives?.length ||
        state.reworded.length ||
        state.met.some((space) => !shipped.awake.has(space)) ||
        state.sources.some(
          (one) =>
            adding.has(one.space) &&
            !shipped.sources.some((ready) => ready.space === one.space && ready.body === one.body),
        )
      )
        return yield* invalid(MOVED);
    }
    const said = [...asked.card.lines, ...asked.card.itself];
    const planned = yield* plannedFor(asker, state);
    if (planned?.ok === false) return yield* invalid(planned.say);
    const { says, looked } = yield* shownBack(asker, state);
    if (says.some((one) => !asked.card.lines.includes(one))) return yield* invalid(MOVED);
    if (yield* outgrown(asker, state)) return yield* OUTGROWN;
    const done = yield* store.publish(asker.orgId, {
      sources: state.sources,
      over: company.definition,
      checkId: draft.check!.checkId,
      by: asker.personId,
      ...(input.why === undefined ? {} : { why: input.why }),
      notes: yield* withReady(
        yield* notesOf(state, said),
        state.sources,
        company.sources,
        draft,
        yield* store.versions(asker.orgId, draft.space),
      ),
      holds: state.returning || company.sources.length > 0,
      back: goingBackIn(state),
      ...(looked === undefined ? {} : { looked }),
      ...(planned === undefined ? {} : { moving: planned.moving }),
      gives: [...Map.groupBy(asked.gives ?? [], (one) => one.person)].map(
        ([person, some]): RolesGiven => ({
          space: draft.space,
          person,
          roles: (had) => [...new Set([...had, ...some.map((one) => one.role)])],
          by: asker.personId,
        }),
      ),
    });
    if (!done.ok) {
      if (done.isNews) return yield* invalid(MOVED);
      // Another owner's tap on the same card came first, so this one got what it asked for.
      const now = yield* store.company(asker.orgId);
      const twice = now.definition !== company.definition && isLive(now, draft);
      const theirs = twice ? yield* spaceCard(store, asker, draft.space) : undefined;
      return theirs ?? (yield* invalid(done.say));
    }
    const published = yield* spaceCard(store, asker, draft.space);
    if (published === undefined)
      return yield* invalid("It was published, but can't be shown yet. Open Spaces.");
    if (deps.opened !== undefined && asked.gives?.length) {
      const by = (yield* deps.people(asker.orgId)).find((one) => one.id === asker.personId);
      for (const person of new Set(asked.gives.map((one) => one.person)))
        if (person !== null)
          yield* deps.opened({
            orgId: asker.orgId,
            person,
            by: by?.name ?? "An owner",
            spaces: [{ space: draft.space, name: published.name }],
          });
    }
    const asks = yield* unheld(asker.orgId, state);
    return { ...published, ...(asks.length === 0 ? {} : { asks }) };
  });

  /** What a version that was live needs to go live again: that it still passes, told in one line when not. */
  const stillPasses = Effect.fn("SpaceBuild.stillPasses")(function* (
    asker: Asker,
    state: DraftState,
  ) {
    const { draft, sources, company, def } = state;
    const live = defsOf(company.sources).get(draft.space);
    // Words decide nothing a check looks for, and what is live now passed with everything beside it.
    if (live !== undefined && def !== undefined && isLooksOnly(live, def)) return "looks";
    const before = withoutSpace(company.sources, draft.space);
    const last = yield* deps
      .check(
        {
          sources,
          before,
          live: company.sources,
          was: yield* madeFrom(asker, state, before),
          depth: "full",
          again: true,
          written: [],
        },
        asker.orgId,
      )
      .pipe(
        Stream.map((step) => inOwnWords(step, sources)),
        Stream.runLast,
      );
    const done = Option.isSome(last) && last.value._tag === "finished" ? last.value : undefined;
    if (done?.report.result === "passed") return done.checkId;
    const [first] = done?.report.problems ?? [];
    return yield* invalid(
      first === undefined
        ? "The check of that version didn't finish, so nothing changed. Try again."
        : `That version no longer passes its check, so nothing changed: ${first.example === undefined ? first.say : `This example no longer holds: ${first.example}`}`,
    );
  });
  /**
   * Whether this puts back exactly the company that was live until the last publish, on this very
   * engine: it was used as it is, so trying it all again says nothing new.
   */
  const isUndo = (
    { draft: { space, body }, sources, company }: DraftState,
    versions: ReadonlyArray<SpaceVersion>,
  ) => {
    const live = company.sources.find((one) => one.space === space);
    const stood = versions.find((one) => one.version === live?.version)?.stood;
    return (
      stood?.engine === deps.engine &&
      stood.definition + 1 === company.definition &&
      versions.some((one) => one.version === stood.version && one.body === body) &&
      isSame(withoutSpace(sources, space), withoutSpace(company.sources, space))
    );
  };
  type Restoring = {
    readonly space: string;
    readonly version: number;
    readonly over: number;
    /** What an owner has read that it shows again. Anything else is asked about first. */
    readonly shown?: ReadonlyArray<string> | undefined;
  };
  const restoring = Effect.fn("SpaceBuild.restoring")(function* (
    asker: Asker,
    { space, version, over, shown = [] }: Restoring,
  ): Effect.fn.Return<AvalonEngineRestored, AvalonChatError | SqlError.SqlError> {
    const { orgId } = asker;
    const isNews = (says: ReadonlyArray<string>) => says.some((one) => !shown.includes(one));
    /** What it stood on when it passed, while the rest of the company goes on. */
    let passed: { readonly stands: string; readonly checkId: string } | undefined;
    for (let tries = 1; tries <= RECHECKS; tries += 1) {
      const versions = yield* store.versions(orgId, space);
      const target = versions.find((one) => one.version === version);
      const live = awakeSources(yield* store.company(orgId)).find((one) => one.space === space);
      if (live === undefined || target === undefined)
        return yield* invalid("There is no version like that to go back to.");
      // Its answer was lost, or another owner's tap came first: it is as they asked.
      if (live.body === target.body && live.version !== over) {
        const says = versions.find((one) => one.version === live.version)?.said ?? [];
        return { _tag: "live", version: live.version, was: over, says };
      }
      if (live.version !== over)
        return yield* invalid(
          "This Space changed since then. See its history for what is live now.",
        );
      if (live.body === target.body)
        return yield* invalid("What is live now is the same as that version.");
      const draft: SpaceDraft = {
        orgId,
        space,
        body: target.body,
        rev: 0,
        by: asker.personId,
        at: yield* Clock.currentTimeMillis,
        keepBoth: Object.keys(readBody(space, target.body).def?.kinds ?? {}),
        back: version,
      };
      const state = yield* stateOf(draft, []);
      const { def, c, company, sources } = state;
      // The publish lock checks this snapshot, not the one read before preparing the restore.
      if (!awakeSources(company).some((one) => one.space === space && one.version === over))
        continue;
      if (state.problems.length || def === undefined || c === undefined)
        return yield* invalid(
          state.problems[0]?.say ?? "That version can't be read any more, so nothing changed.",
        );
      const back = [{ space, version, atOnce: true }] as const;
      const [misfit] = yield* store.misfits(orgId, sources, undefined, back);
      if (misfit !== undefined) return yield* invalid(misfit.say);
      const { says } = yield* shownBack(asker, state);
      if (isNews(says)) return { _tag: "asks", says };
      if (passed?.stands !== state.stands)
        passed = {
          stands: state.stands,
          checkId: isUndo(state, versions) ? "undo" : yield* stillPasses(asker, state),
        };
      const next = sources.find((one) => one.space === space)!.version;
      const { card } = yield* cardOf(asker, state, { def, c }, passed.checkId, []);
      // That took a while: more may have been written meanwhile.
      const { says: later, looked } = yield* shownBack(asker, state);
      if (isNews(later)) return { _tag: "asks", says: later };
      const done = yield* store.publish(orgId, {
        sources,
        over: company.definition,
        checkId: passed.checkId,
        by: asker.personId,
        holds: true,
        back,
        ...(looked === undefined ? {} : { looked }),
        notes: yield* withReady(
          yield* notesOf(state, card.lines),
          sources,
          company.sources,
          draft,
          versions,
        ),
      });
      if (!done.ok) {
        const moved = (yield* store.company(orgId)).definition !== company.definition;
        if (moved || done.isNews) continue;
        return yield* invalid(done.say);
      }
      return { _tag: "live", version: next, was: over, says: card.lines };
    }
    return yield* invalid("Other Spaces kept changing meanwhile, so nothing changed. Try again.");
  });
  type Restored = Effect.Success<ReturnType<typeof restoring>>;
  const goingBack = new Map<
    string,
    {
      readonly version: number;
      readonly ended: Deferred.Deferred<Restored, AvalonChatError | SqlError.SqlError>;
    }
  >();
  /**
   * An owner's tap on an earlier version, or on Undo: it is live again at once, as a new version.
   * It was live before, so it passed; that it still would, with the records, the Spaces beside it
   * and the checker there are now, is made sure of first, and when it wouldn't nothing changes.
   * Undo of the last publish needs only the records to fit. Otherwise that can take minutes after an update of the checker, so it goes on when whoever tapped leaves.
   */
  const restore = Effect.fn("SpaceBuild.restore")(function* (asker: Asker, input: Restoring) {
    yield* owners(asker);
    const key = placeKey(asker.orgId, input.space);
    const had = goingBack.get(key);
    if (had !== undefined)
      return had.version === input.version
        ? yield* Deferred.await(had.ended)
        : yield* invalid(`It is already going back to version ${had.version}.`);
    const ended = Deferred.makeUnsafe<Restored, AvalonChatError | SqlError.SqlError>();
    goingBack.set(key, { version: input.version, ended });
    const { goingBacks } = deps;
    const tap = { ...input, orgId: asker.orgId };
    const told = (kept: Effect.Effect<void, SqlError.SqlError> = Effect.void) =>
      Effect.andThen(
        Effect.ignore(kept, { log: true }),
        goingBacks?.tell(asker.orgId) ?? Effect.void,
      );
    yield* told(goingBacks?.began(tap)).pipe(
      Effect.andThen(restoring(asker, input)),
      Effect.onExit(
        Effect.fnUntraced(function* (exit) {
          const say = Exit.isSuccess(exit) ? undefined : whyNot(exit.cause);
          yield* Effect.ignore(goingBacks?.ended(tap, say) ?? Effect.void, { log: true });
          goingBack.delete(key);
          yield* Deferred.done(ended, exit);
          yield* told();
        }),
      ),
      Effect.exit,
      Effect.forkDetach({ startImmediately: true }),
    );
    return yield* Deferred.await(ended);
  });

  const newer = makeSpaceNewer({
    offers: deps.offers,
    retire: discard,
    store,
    drafts,
    save,
    state: stateOf,
    view,
    needsExample: moneyNeedsExample,
  });
  const govern = makeSpaceGovern({
    store,
    drafts,
    engine: deps.engine,
    people: deps.people,
    opened: deps.opened,
    quiet: deps.quiet,
    owners,
    card: spaceCard.bind(undefined, store),
    saveBack: save,
    view,
  });
  const adjust = makeSpaceAdjust({
    store,
    drafts,
    saveDraft: save,
    viewDraft: view,
  });

  return {
    store,
    updateStarters: (asker: Asker) =>
      kept(
        Effect.andThen(
          owners(asker),
          updateStarters(asker, { ...deps, store }, (space) =>
            goingBack.has(placeKey(asker.orgId, space)),
          ),
        ),
      ),
    /** Drafts that aren't live yet, for an owner to open. */
    draftCards: (asker: Asker) =>
      kept(
        Effect.gen(function* () {
          if (!asker.owner) return [];
          const company = yield* store.company(asker.orgId);
          const away = (yield* store.kept(asker.orgId)).filter((one) => !one.live);
          return (yield* drafts.all(asker.orgId))
            .filter(
              (draft) =>
                !draft.brought &&
                !isLive(company, draft) &&
                !away.some((one) => one.space === draft.space && one.body === draft.body),
            )
            .map((draft): AvalonEngineDraftCard => ({
              draftId: draft.space,
              name: nameOf(draft),
              ...iconIn(draft),
              ...(draft.ready?.joined === true ? { starterUpdate: true } : {}),
              changes: awakeSources(company).some((one) => one.space === draft.space),
            }));
        }),
      ),
    /** `avalon.engine.people`, and the rest an owner needs once a Space is live. */
    people: (...args: Parameters<typeof govern.people>) => kept(govern.people(...args)),
    /** What an owner would give a teammate who asks for a Space (`askToOpen.ts`). */
    waysIn: (...args: Parameters<typeof govern.waysIn>) => kept(govern.waysIn(...args)),
    personSpaces: (...args: Parameters<typeof govern.personSpaces>) =>
      kept(govern.personSpaces(...args)),
    /** `avalon.engine.place` */
    place: (...args: Parameters<typeof govern.place>) => kept(govern.place(...args)),
    setRoles: (...args: Parameters<typeof govern.setRoles>) => kept(govern.setRoles(...args)),
    versions: (asker: Asker, space: string) =>
      kept(
        Effect.gen(function* () {
          const seen = yield* govern.versions(asker, space);
          const last = yield* deps.goingBacks?.last(asker.orgId, space) ?? Effect.undefined;
          const going = goingBack.get(placeKey(asker.orgId, space))?.version;
          // Once another version is live, what stood in the way of leaving the one before is old news.
          const isOver = seen.versions.some((one) => one.live && one.version === last?.over);
          const refused =
            going === undefined && last !== undefined && isOver
              ? { version: last.version, say: last.say ?? CUT_OFF }
              : undefined;
          return {
            ...seen,
            ...(going === undefined ? {} : { going }),
            ...(refused === undefined ? {} : { refused }),
          };
        }),
      ),
    /** `avalon.engine.restore` */
    restore: (...args: Parameters<typeof restore>) => kept(restore(...args)),
    /** `avalon.engine.newer` */
    newer: (...args: Parameters<typeof newer.newer>) =>
      kept(Effect.andThen(owners(args[0]), newer.newer(...args))),
    dismissNewer: (...args: Parameters<typeof newer.dismiss>) =>
      kept(Effect.andThen(owners(args[0]), newer.dismiss(...args))),
    /** A draft of an earlier version, for an agent to ask with. */
    goBack: (...args: Parameters<typeof govern.goBack>) => kept(govern.goBack(...args)),
    /** Who would see what was written while they couldn't, once that draft is live. */
    shownBack: Effect.fn("SpaceBuild.draftShownBack")(function* (asker: Asker, space: string) {
      const draft = yield* kept(drafts.get(asker.orgId, space));
      return draft === undefined
        ? []
        : (yield* kept(Effect.flatMap(stateOf(draft), (state) => shownBack(asker, state)))).says;
    }),
    archived: (...args: Parameters<typeof govern.archived>) => kept(govern.archived(...args)),
    archive: (...args: Parameters<typeof govern.archive>) => kept(govern.archive(...args)),
    /** `avalon.engine.takeNewer` */
    takeNewer: (...args: Parameters<typeof newer.takeView>) =>
      kept(Effect.andThen(owners(args[0]), newer.takeView(...args))),
    bringBack: (...args: Parameters<typeof govern.bringBack>) => kept(govern.bringBack(...args)),
    notes: (...args: Parameters<typeof govern.notes>) => kept(govern.notes(...args)),
    /** What a card an agent asks for says, and the owner's tap on it. */
    propose: (...args: Parameters<typeof govern.propose>) => kept(govern.propose(...args)),
    manage: (...args: Parameters<typeof govern.manage>) => kept(govern.manage(...args)),
    /** Every draft being worked on, for the map. */
    drafts: (asker: Asker) =>
      kept(
        asker.owner
          ? Effect.map(drafts.all(asker.orgId), (all) => all.filter((one) => !one.brought))
          : Effect.succeed<ReadonlyArray<SpaceDraft>>([]),
      ),
    /** How many wait for an owner's tap, for an agent whose asker may not read them. */
    draftsWaiting: (orgId: string) =>
      kept(
        Effect.map(
          drafts.all(orgId),
          (all) => all.filter((one) => isAsked(one) && !one.brought).length,
        ),
      ),
    save: (...args: Parameters<typeof save>) => kept(save(...args)),
    patch: (...args: Parameters<typeof patch>) => kept(patch(...args)),
    startReady: (...args: Parameters<typeof startReady>) => kept(startReady(...args)),
    askToPublish: (...args: Parameters<typeof askToPublish>) => kept(askToPublish(...args)),
    /** `avalon.engine.draftDiscard` */
    discard: (...args: Parameters<typeof discard>) => kept(discard(...args)),
    /** Whether a publish card would still publish, and if not, what became of its draft. */
    cardStands: (orgId: string, draftId: string, checkId: string) =>
      kept(
        Effect.gen(function* () {
          const draft = yield* drafts.get(orgId, draftId);
          if (draft === undefined) return "gone" as const;
          const state = yield* stateOf(draft);
          if (isLive(state.company, draft)) return "live" as const;
          if (rechecking.has(placeKey(orgId, draftId))) return "checking" as const;
          if (askedNow(state)?.checkId === checkId) return "open" as const;
          if (waits(state, checkId)) return "waiting" as const;
          return draft.asked?.checkId === checkId ? ("overtaken" as const) : ("stale" as const);
        }),
      ),
    /** For a card that is waiting. A second one asked for meanwhile does nothing. */
    recheck: (orgId: string, draftId: string, redraw?: Redraw) =>
      kept(recheckOnce(orgId, draftId, redraw)),
    /** The drafts of a company a tap found to change more words than their card said. */
    outgrown: (orgId: string) =>
      Stream.fromPubSub(outgrowing).pipe(
        Stream.filter((one) => one.orgId === orgId),
        Stream.map((one) => one.space),
      ),
    /** Drafts whose card waits for another check because the company moved, not the engine. */
    waiting: (orgId: string) =>
      kept(
        Effect.gen(function* () {
          const asked = (yield* drafts.all(orgId)).filter(
            (one) => one.asked !== undefined && one.check?.engine === deps.engine,
          );
          const states = yield* Effect.forEach(asked, (draft) => stateOf(draft));
          return states.flatMap((state) =>
            !isLive(state.company, state.draft) && waits(state, state.draft.asked!.checkId)
              ? [state.draft.space]
              : [],
          );
        }),
      ),
    /** What a draft is at now, for whoever watches it. */
    pulse: (draft: SpaceDraft) =>
      kept(
        Effect.map(stateOf(draft), (state) => ({
          live: isLive(state.company, draft),
          checking: deps.checks?.isRunning(checkKey(state)) ?? false,
          hasCard: askedNow(state) !== undefined,
        })),
      ),
    /** The company of each draft as it is saved or discarded. */
    draftsMoved: drafts.moved ?? Stream.never,
    /** Saves a draft's text for the person asking; `keep` names kinds this person wants beside a similar one. */
    draftSave: (
      asker: Asker,
      input: {
        readonly space: string;
        readonly body: string;
        readonly rev?: number | undefined;
        readonly keep?: ReadonlyArray<string> | undefined;
      },
    ) =>
      kept(
        Effect.map(
          save(asker, {
            space: input.space,
            body: input.body,
            ...(input.rev === undefined ? {} : { rev: input.rev }),
            ...(input.keep === undefined ? {} : { keepBoth: input.keep }),
          }),
          view,
        ),
      ),
    /** `avalon.engine.draft` */
    draft: (asker: Asker, draftId: string) =>
      kept(
        Effect.gen(function* () {
          const state = yield* loaded(asker, draftId);
          if (state.draft.brought) return yield* noDraft;
          return yield* viewNow(asker, state);
        }),
      ),
    /** `avalon.engine.check` */
    check,
    /** `avalon.engine.publish` */
    publish: (asker: Asker, tap: DraftTap, shipped?: Parameters<typeof publish>[2]) =>
      kept(
        publish(asker, tap, shipped).pipe(
          Effect.tapError((error) =>
            error === OUTGROWN
              ? Effect.andThen(recheckOnce(asker.orgId, tap.draftId), tellOutgrown(asker, tap))
              : Effect.void,
          ),
        ),
      ),
    /** The same tap on a card in a chat, where the card is redrawn once the tap is undone. */
    publishInChat: (asker: Asker, tap: DraftTap) =>
      kept(
        publish(asker, tap).pipe(
          Effect.tapError((error) => (error === OUTGROWN ? tellOutgrown(asker, tap) : Effect.void)),
        ),
      ),
    /** `avalon.engine.adjust*` */
    adjustRead: adjust.read,
    adjustPreview: adjust.preview,
    adjustApply: adjust.apply,
  };
};
export type SpaceBuild = ReturnType<typeof makeSpaceBuild>;

/**
 * Set where the Space engine is served. Until then the engine's tools aren't listed and answer
 * that they are off, so a host without it behaves exactly as before.
 */
export const SpaceBuildHost = Context.Reference<SpaceBuild | undefined>(
  "t3/avalon/spaceEngine/SpaceBuildHost",
  { defaultValue: () => undefined },
);
