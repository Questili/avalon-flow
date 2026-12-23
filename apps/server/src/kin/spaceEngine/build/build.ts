import {
  KIN_DEFAULT_HOME_CURRENCY,
  KinChatError,
  type KinEngineCheckProgress,
  type KinEngineCheckReport,
  type KinEngineDraftCard,
  type KinEngineCan,
  type KinEngineDraftView,
  type KinEngineNeed,
  type KinEnginePublishCard,
  type KinEnginePublished,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { SqlError } from "effect/sql/SqlError";

import { migrationNeedsLook, movingFor, onceMoved, type AdjustPlan } from "../adjust/migrate.ts";
import { makeSpaceAdjust } from "../adjust/service.ts";
import { compileSources } from "../company.ts";
import type { C, Def } from "../lang.ts";
import { near } from "../parse.ts";
import { heldIn, offeredIn } from "../roles.ts";
import { iconPart } from "../service/icons.ts";
import { makeMemoryStore, TRIED } from "../service/memoryStore.ts";
import { drawPage, drawSpaces } from "../service/pageBuilder.ts";
import type { CheckAsk, Company, HeldRole, Source, SpaceNote, SpaceStore, Who } from "../types.ts";
import { patchBody, problem, readBody, treeOf, type BodyPatch, type ProblemLine } from "./body.ts";
import type { makeJoinedChecks } from "./joinedChecks.ts";
import { canOf, needsOf } from "./can.ts";
import { cardLines, questionOf, sideOf, type NeedsLook, type Say, worksAnew } from "./card.ts";
import {
  appendCountInCards,
  COUNT_IN_YES,
  countInCandidates,
  includeInComposite,
} from "./countIn.ts";
import type { DraftCheck, DraftStore, SpaceDraft } from "./drafts.ts";
import { placeSays } from "./place.ts";
import { playInto } from "./played.ts";
import { keptBeside, secondKinds } from "./reuse.ts";
import { defsOf, neededDrafts, readWhole, withoutSpace } from "./whole.ts";
import { makeSpaceGovern, type CompanyPerson } from "./govern.ts";
import { capital, fieldWord, listed, roleWord } from "./words.ts";
import { NO_SPACES, settledAs } from "../settled.ts";

/** The person a draft is made for or a tap comes from; an agent passes on whoever asked it. */
export type Asker = {
  readonly orgId: string;
  readonly personId: string;
  readonly owner: boolean;
  /** The currency the company keeps its books in. */
  readonly home?: string;
  /** Its own day; a tool's answers name none, so there it isn't said. */
  readonly today?: string;
};

export type BuildDeps = {
  readonly store: SpaceStore;
  readonly drafts: DraftStore;
  /** Everyone who is or was in the company. */
  readonly people: (orgId: string) => Effect.Effect<ReadonlyArray<CompanyPerson>, SqlError>;
  /** Who what these Spaces do by themselves acts as now, by name. */
  readonly makers?: (
    orgId: string,
    spaces: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<string>, SqlError>;
  /** Which connected apps these name are there for this person, and what the company's agent is called. */
  readonly powers?: (
    orgId: string,
    personId: string,
    needs: ReadonlyArray<string>,
  ) => Effect.Effect<
    { readonly needs: ReadonlyArray<KinEngineNeed>; readonly agent: string | undefined },
    SqlError
  >;
  /** Runs in its own process. The last item is always the report. */
  readonly check: (ask: CheckAsk) => Stream.Stream<KinEngineCheckProgress>;
  /** Changes whenever the engine or the checker does. */
  readonly engine: string;
  /** Hears a check of this draft that is already running, or starts it. */
  readonly checks?: ReturnType<typeof makeJoinedChecks>;
};

const refuse = (message: string) => new KinChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const kept = settledAs("Building a Space failed", NO_SPACES);

const sameCards = (
  a: ReadonlyArray<KinEnginePublishCard>,
  b: ReadonlyArray<KinEnginePublishCard>,
) => JSON.stringify(a) === JSON.stringify(b);
const revsOf = (beside: ReadonlyArray<SpaceDraft>) =>
  beside.map(({ space, rev }) => `${space}@${rev}`);
const NOT_YOURS = "Only an owner or co-owner can build or change a Space.";
const NO_DRAFT = "There is no draft of that Space.";
const MOVED =
  "Something changed after the check, so this card is out of date. Check the draft again to get a new one.";

export const DIFFERENT_ANSWER =
  "This Space comes to a different answer. Say what it should be, and your agent will change it.";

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
};
type DraftTap = {
  readonly draftId: string;
  readonly checkId: string;
  readonly answer?: string | undefined;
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
};

/** Money worked out without an example would go live with nobody having agreed what it should say. */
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
      problem(
        `figures.${name}`,
        `No example says what "${name}" should come to. Agree one with the person and add it.`,
        [`{expect: {${name}: 24000}} as the last step of an example`],
      ),
    );
};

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

/** What was given to people still here, by the name a card gives them. Owners hold no role. */
const namedHolders = (held: ReadonlyArray<HeldRole>, everyone: ReadonlyArray<CompanyPerson>) =>
  held.flatMap(({ space, role, person }) => {
    if (person === null) return [{ space, role, name: "everyone", everyone: true }];
    const them = everyone.find((one) => one.id === person);
    return them?.here && !them.owner ? [{ space, role, name: them.name, everyone: false }] : [];
  });

export const makeSpaceBuild = (deps: BuildDeps) => {
  const { store, drafts } = deps;

  const stateOf = Effect.fn("SpaceBuild.state")(function* (draft: SpaceDraft) {
    const company = yield* store.company(draft.orgId);
    const beside = neededDrafts(company.sources, draft, yield* drafts.all(draft.orgId));
    const kept = yield* store.kept(draft.orgId);
    const last = new Map(kept.map((one) => [one.space, one.version]));
    const whole = readWhole(company.sources, draft, beside, last);
    const live = defsOf(company.sources);
    const defs = defsOf(whole.sources);
    // A kind takes its records with it, so a new Space can't pick up an archived one's by its name.
    const taken = [...defsOf(kept.filter((one) => !one.live && !defs.has(one.space))).values()];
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
      const def = defs.get(one.space);
      return def === undefined
        ? []
        : secondKinds({
            draft: def,
            was: live.get(one.space),
            others: new Map([...defs].filter(([space]) => space !== one.space)),
            keepBoth: one.keepBoth,
          });
    });
    return {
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
    } satisfies DraftState;
  });

  const owners = (asker: Asker) => (asker.owner ? Effect.void : Effect.fail(refuse(NOT_YOURS)));
  const loaded = Effect.fn("SpaceBuild.loaded")(function* (asker: Asker, space: string) {
    yield* owners(asker);
    const draft = yield* drafts.get(asker.orgId, space);
    if (draft === undefined) return yield* invalid(NO_DRAFT);
    return yield* stateOf(draft);
  });

  const current = (state: DraftState, check: DraftCheck | undefined): check is DraftCheck =>
    check !== undefined &&
    check.rev === state.draft.rev &&
    check.definition === state.company.definition &&
    check.engine === deps.engine &&
    check.beside.join() === revsOf(state.beside).join();
  const askedNow = (state: DraftState) => {
    const { asked, check } = state.draft;
    return asked !== undefined && current(state, check) && asked.checkId === check.checkId
      ? asked
      : undefined;
  };
  const isLive = (company: Company, draft: SpaceDraft) =>
    company.sources.some((one) => one.space === draft.space && one.body === draft.body);
  const nameOf = (draft: SpaceDraft) =>
    readBody(draft.space, draft.body).def?.name ?? capital(draft.space.replace(/_/g, " "));
  const iconIn = (draft: SpaceDraft) =>
    iconPart(readBody(draft.space, draft.body).def ?? { space: draft.space, name: draft.space });
  const checkKey = ({ draft, company, beside }: DraftState) =>
    JSON.stringify([
      draft.orgId,
      company.definition,
      `${draft.space}@${draft.rev}`,
      ...revsOf(beside),
    ]);
  const view = (state: DraftState): KinEngineDraftView => {
    const asked = askedNow(state);
    const { draft, company } = state;
    const { back } = draft;
    return {
      name: listed([draft, ...state.beside].map(nameOf)),
      ...iconIn(draft),
      ...(isLive(company, draft) ? { live: true } : {}),
      ...(deps.checks?.isRunning(checkKey(state)) ? { checking: true } : {}),
      ...(current(state, draft.check) ? { report: draft.check.report } : {}),
      draftId: draft.space,
      space: draft.space,
      body: draft.body,
      rev: draft.rev,
      over: company.sources.find((one) => one.space === draft.space)?.version ?? null,
      ...(back === undefined ? {} : { backTo: back }),
      problems: state.problems,
      card: asked?.cards.find((card) => !asked.tapped.includes(card.checkId)) ?? null,
    };
  };

  const save: (
    asker: Asker,
    input: DraftSave,
  ) => Effect.Effect<DraftState, KinChatError | SqlError> = Effect.fn("SpaceBuild.save")(
    function* (asker, input) {
      yield* owners(asker);
      const was = yield* drafts.get(asker.orgId, input.space);
      // Sent again because its answer was lost.
      if (was?.by === asker.personId && was.body === input.body && input.rev === was.rev - 1)
        return yield* stateOf(was);
      if (input.rev !== undefined && input.rev !== (was?.rev ?? 0))
        return yield* invalid(
          `Someone changed this draft; it is at rev ${was?.rev ?? 0}. Read it again first.`,
        );
      if (input.rev === undefined && was !== undefined && was.by !== asker.personId)
        return yield* invalid(
          `Someone else is working on this draft; it is at rev ${was.rev}. Read it first, then save with that rev.`,
        );
      const draft: SpaceDraft = {
        orgId: asker.orgId,
        space: input.space,
        body: input.body,
        rev: (was?.rev ?? 0) + 1,
        by: asker.personId,
        at: yield* Clock.currentTimeMillis,
        keepBoth: [...new Set([...(was?.keepBoth ?? []), ...(input.keepBoth ?? [])])],
        ...(input.back === undefined ? {} : { back: input.back }),
        ...(input.adjust === undefined ? {} : { adjust: input.adjust }),
      };
      if (yield* drafts.save(draft, was)) return yield* stateOf(draft);
      // A check or a tap was written down meanwhile, which this replaces, or somebody's own words.
      return yield* save(asker, { ...input, rev: was?.rev ?? 0 });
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
      ...(input.keepBoth === undefined ? {} : { keepBoth: input.keepBoth }),
      // What was changed is what was read here, so nobody's save in between is lost.
      rev: input.rev ?? was?.rev ?? 0,
    });
    return { saved: true as const, draft: state.draft, problems: state.problems };
  });

  const failed = (
    state: DraftState,
    problems: ReadonlyArray<ProblemLine>,
  ): KinEngineCheckProgress => ({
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
  /** The compiler calls a figure "space__name"; whoever wrote it knows only the name. */
  const inOwnWords = (step: KinEngineCheckProgress): KinEngineCheckProgress => {
    if (step._tag !== "finished") return step;
    const plain = (text: string) => text.replace(/\b[a-z][a-z0-9_]*?__(?=[a-z])/g, "");
    return {
      ...step,
      report: {
        ...step.report,
        problems: step.report.problems.map((one) => ({
          ...one,
          place: plain(one.place),
          say: plain(one.say),
        })),
        notices: step.report.notices.map(plain),
        unchecked: step.report.unchecked.map(plain),
      },
    };
  };
  const remember: (
    state: DraftState,
    checkId: string,
    report: KinEngineCheckReport,
  ) => Effect.Effect<void, SqlError> = Effect.fn("SpaceBuild.remember")(
    function* (state, checkId, report) {
      const live = yield* store.company(state.draft.orgId);
      if (live.definition !== state.company.definition) return;
      const now = yield* drafts.get(state.draft.orgId, state.draft.space);
      if (now === undefined || now.rev !== state.draft.rev) return;
      const beside = neededDrafts(live.sources, now, yield* drafts.all(state.draft.orgId));
      if (revsOf(beside).join() !== revsOf(state.beside).join()) return;
      if (now.check !== undefined && now.check.definition > state.company.definition) return;
      if (now.asked !== undefined && now.asked.checkId === checkId) return;
      const { asked: _old, ...draft } = now;
      const saved = yield* drafts.save(
        {
          ...draft,
          check: {
            checkId,
            rev: draft.rev,
            definition: state.company.definition,
            engine: report.engine,
            beside: revsOf(state.beside),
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
  ): Stream.Stream<KinEngineCheckProgress, KinChatError> =>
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
            const misfits = yield* store.misfits(asker.orgId, state.sources, planned?.moving);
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
          if (current(state, had))
            return Stream.make<[KinEngineCheckProgress]>({
              _tag: "finished",
              checkId: had.checkId,
              report: had.report,
            });
          const before =
            state.draft.adjust === undefined
              ? { sources: company.sources, problems: [] }
              : onceMoved(company, state.draft.space, state.draft.adjust);
          if (before.problems.length) return Stream.make(failed(state, before.problems));
          const asking = deps
            .check({
              sources: state.sources,
              // An earlier version is held to today's records directly, looked at above.
              before:
                state.draft.back === undefined
                  ? before.sources
                  : withoutSpace(company.sources, state.draft.space),
              depth: "full",
            })
            .pipe(
              Stream.map(inOwnWords),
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

  /** Who this lets in by name: nobody for a new Space, or whoever still holds a role that returns. */
  const peopleOf = Effect.fn("SpaceBuild.peopleOf")(function* (state: DraftState) {
    const { orgId } = state.draft;
    const defs = defsOf(state.sources);
    const spaces = [state.draft, ...state.beside].map((one) => one.space);
    const held = (yield* store.held(orgId)).filter(
      ({ space, role }) =>
        spaces.includes(space) &&
        defs.get(space)?.roles?.[role] !== undefined &&
        state.company.c.roles[heldIn(space, role)] === undefined,
    );
    const everyone = yield* deps.people(orgId);
    return [...Map.groupBy(namedHolders(held, everyone), (one) => one.role)].map(
      ([role, some]): Say => {
        const who = [...new Set(some.map((one) => one.name))];
        return some.some((one) => one.everyone)
          ? {
              long: `Everyone on the team will have ${roleWord(role)} again.`,
              short: `Everyone gets ${roleWord(role)} back.`,
            }
          : {
              long: `${listed(who)} will have ${roleWord(role)} again.`,
              short: `${who.length} ${who.length === 1 ? "person gets" : "people get"} ${roleWord(role)} back.`,
            };
      },
    );
  });

  /** Which of these went live just now with roles to give and nobody given one. */
  const unheld = Effect.fn("SpaceBuild.unheld")(function* (orgId: string, state: DraftState) {
    const defs = defsOf(state.sources);
    const fresh = [state.draft, ...state.beside]
      .map((one) => one.space)
      .filter(
        (space) =>
          !state.company.sources.some((one) => one.space === space) &&
          offeredIn(defs.get(space) ?? {}).length > 0,
      );
    const people = yield* deps.people(orgId);
    if (!people.some((one) => one.here && !one.owner)) return [];
    const held = namedHolders(yield* store.held(orgId), people);
    return fresh.filter((space) => !held.some((one) => one.space === space));
  });

  /** Whoever taps the card is who it acts as from then on. Said when there is more than one owner. */
  const actsAs = Effect.fn("SpaceBuild.actsAs")(function* (state: DraftState, c: C) {
    const { orgId } = state.draft;
    const spaces = [state.draft, ...state.beside].map((one) => one.space);
    const owners = (yield* deps.people(orgId)).filter((one) => one.here && one.owner);
    if (owners.length < 2 || !c.automations.some((one) => spaces.includes(one.space))) return [];
    const makers = deps.makers === undefined ? [] : yield* deps.makers(orgId, spaces);
    if (makers.length === 0) return [];
    const who = listed(makers);
    return [
      {
        long: `What it does by itself acts as ${who} now. After this it acts as whoever publishes it.`,
        short: `Acts as whoever publishes it, not ${who}.`,
      } satisfies Say,
    ];
  });

  const powersOf = (asker: Asker, needs: ReadonlyArray<string>) =>
    deps.powers?.(asker.orgId, asker.personId, needs) ??
    Effect.succeed({
      needs: needs.map((need): KinEngineNeed => ({ need, label: need, ready: false })),
      agent: undefined,
    });

  /** All these Spaces can do once live, for the end of the last card. */
  const canNow = Effect.fn("SpaceBuild.can")(function* (state: DraftState, c: C, asker: Asker) {
    const spaces = [state.draft, ...state.beside].map((one) => one.space);
    const defs = defsOf(state.sources);
    const everyone = yield* deps.people(asker.orgId);
    const held = namedHolders(
      (yield* store.held(asker.orgId)).filter(
        (one) => spaces.includes(one.space) && defs.get(one.space)?.roles?.[one.role] !== undefined,
      ),
      everyone,
    );
    const { needs, agent } = yield* powersOf(
      asker,
      needsOf(c.automations.filter((one) => spaces.includes(one.space))),
    );
    const home = asker.home ?? KIN_DEFAULT_HOME_CURRENCY;
    return { agent, can: canOf({ c, spaces, people: held, home, needs, agent }) };
  });

  /** The view with its card as things stand: an app may have been connected since it was asked for. */
  const viewNow = Effect.fn("SpaceBuild.viewNow")(function* (asker: Asker, state: DraftState) {
    const seen = view(state);
    const can = seen.card?.can;
    if (!seen.card || can === undefined || can.connects.length === 0) return seen;
    const { needs } = yield* powersOf(
      asker,
      can.connects.map((one) => one.need),
    );
    return { ...seen, card: { ...seen.card, can: { ...can, connects: needs } } };
  });

  const cardsOf = (
    state: DraftState,
    sides: { def: Def; c: C },
    checkId: string,
    look: ReadonlyArray<NeedsLook>,
    people: ReadonlyArray<Say>,
    home: string,
    { can, agent }: { readonly can: KinEngineCan; readonly agent: string | undefined },
  ) => {
    const { back } = state.draft;
    const isNew = !state.company.sources.some((one) => one.space === state.draft.space);
    // Compiled as the new side is, whose roles go by the names their author gave them.
    const { c: live } = compileSources(state.company.sources);
    const before = sideOf(live, state.company.sources);
    const after = sideOf(sides.c, state.sources);
    const groups = cardLines({
      before: isNew && !state.company.sources.length ? undefined : before,
      after,
      look,
      people,
      places: [
        ...placeSays(state.company.sources, state.sources),
        ...[state.draft, ...state.beside].flatMap((one) => {
          const all = defsOf(state.sources);
          const def = all.get(one.space);
          const others = new Map([...all].filter(([other]) => other !== one.space));
          const was = defsOf(state.company.sources).get(one.space);
          return def === undefined
            ? []
            : keptBeside({ draft: def, was, others, keepBoth: one.keepBoth });
        }),
      ],
      naming: { home, agent },
    });
    // An owner agreed to an earlier version's examples when it first went live, and new words change no answer.
    const question =
      back === undefined && (isNew || worksAnew(before, after))
        ? questionOf(sides.def, sides.c, home)
        : undefined;
    return {
      right: question?.right,
      cards: groups.map((lines, at): KinEnginePublishCard => ({
        draftId: state.draft.space,
        checkId: groups.length === 1 ? checkId : `${checkId}:${at + 1}`,
        name: listed([
          sides.def.name,
          ...state.beside.map(({ space }) => defsOf(state.sources).get(space)?.name ?? space),
        ]),
        ...(back === undefined ? {} : { backTo: back }),
        lines: [...lines],
        ...(groups.length === 1 ? {} : { part: { at: at + 1, of: groups.length } }),
        ...(at === groups.length - 1 ? { can } : {}),
        ...(question !== undefined && at === groups.length - 1
          ? { question: { ask: question.ask, answers: question.answers } }
          : {}),
      })),
    };
  };

  const askToPublish: (
    asker: Asker,
    space: string,
  ) => Effect.Effect<
    { readonly draft: SpaceDraft; readonly cards: ReadonlyArray<KinEnginePublishCard> },
    KinChatError | SqlError
  > = Effect.fn("SpaceBuild.ask")(function* (asker, space) {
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
    const who: Who = { id: asker.personId, owner: true, roles: [] };
    const look = yield* needsLook(state, state.c, who);
    const sides = { def: state.def, c: state.c };
    const home = asker.home ?? KIN_DEFAULT_HOME_CURRENCY;
    const people = [...(yield* peopleOf(state)), ...(yield* actsAs(state, state.c))];
    const { cards: baseCards, right } = cardsOf(
      state,
      sides,
      had.checkId,
      look,
      people,
      home,
      yield* canNow(state, state.c, asker),
    );
    const defs = defsOf(state.sources);
    const candidates =
      state.draft.back === undefined
        ? countInCandidates({
            company: state.company,
            draft: state.draft,
            beside: state.beside,
            c: state.c,
            defs,
          })
        : [];
    const { cards, countIn } = appendCountInCards({
      cards: baseCards,
      candidates,
      draftId: state.draft.space,
      draftName: listed([
        sides.def.name,
        ...state.beside.map(({ space }) => defs.get(space)?.name ?? space),
      ]),
      checkId: had.checkId,
    });
    const draft: SpaceDraft = {
      ...state.draft,
      asked: {
        checkId: had.checkId,
        by: asker.personId,
        cards,
        tapped: [],
        ...(right === undefined ? {} : { answer: right }),
        ...(countIn.length === 0 ? {} : { countIn }),
      },
    };
    // Asked again for the very same thing, what was already tapped stays tapped.
    const before = askedNow(state);
    if (before !== undefined && sameCards(before.cards, cards))
      return { draft: state.draft, cards };
    if (yield* drafts.save(draft, state.draft)) return { draft, cards };
    return yield* askToPublish(asker, space);
  });

  /**
   * An owner's tap on a card, from their own app. No tool reaches this. It publishes only what was
   * checked: the same draft, over the same live version, by the same engine.
   */
  const publish: (
    asker: Asker,
    input: DraftTap,
  ) => Effect.Effect<KinEnginePublished, KinChatError | SqlError> = Effect.fn("SpaceBuild.publish")(
    function* (asker, input) {
      const state = yield* loaded(asker, input.draftId);
      const { draft, company } = state;
      const live = company.sources.find((one) => one.space === draft.space);
      const asked = askedNow(state);
      if (asked === undefined) {
        // Told by the body alone, since the tap is written down only after the new version is live.
        const repeated =
          draft.asked?.cards.some((one) => one.checkId === input.checkId) === true &&
          live?.body === draft.body;
        const liveCard = repeated ? yield* spaceCard(store, asker, draft.space) : undefined;
        if (liveCard !== undefined) return liveCard;
        return yield* invalid(MOVED);
      }
      const card = asked.cards.find((one) => one.checkId === input.checkId);
      if (card === undefined) return yield* invalid(MOVED);
      // Any order: a chat opens at the last card, and nothing is live until each has been tapped.
      const countChoice = asked.countIn?.find((one) => one.checkId === card.checkId);
      if (countChoice !== undefined) {
        if (input.answer === undefined || !card.question?.answers.includes(input.answer))
          return yield* invalid("Answer the question on the card first.");
      } else if (card.question !== undefined && input.answer !== asked.answer)
        return yield* invalid(
          input.answer === undefined ? "Answer the question on the card first." : DIFFERENT_ANSWER,
        );
      const tapped = [...new Set([...asked.tapped, card.checkId])];
      const countIn = asked.countIn?.map((one) =>
        one.checkId === card.checkId ? { ...one, included: input.answer === COUNT_IN_YES } : one,
      );
      const answered = {
        ...draft,
        asked: { ...asked, tapped, ...(countIn === undefined ? {} : { countIn }) },
      };
      if (asked.cards.some((one) => !tapped.includes(one.checkId))) {
        if (!(yield* drafts.save(answered, draft))) return yield* publish(asker, input);
        const pretend = makeMemoryStore({
          sources: state.sources,
          today: () => "2026-01-01",
        });
        const shown = yield* spaceCard(live === undefined ? pretend : store, asker, draft.space);
        return shown === undefined
          ? yield* invalid(MOVED)
          : { ...shown, version: live?.version ?? 0 };
      }
      let finalSources = state.sources;
      const notes: Array<SpaceNote> = [
        {
          did: "published",
          space: draft.space,
          version: state.sources.find((one) => one.space === draft.space)!.version,
          // The first version's lines say nothing of these: they are all under "By itself".
          said: asked.cards.flatMap((one) => [
            ...one.lines,
            ...(live === undefined ? (one.can?.itself ?? []) : []),
          ]),
          ...(draft.back === undefined ? {} : { backTo: draft.back }),
        },
      ];
      const chosen = (countIn ?? []).filter((one) => one.included === true);
      if (chosen.length > 0 && state.c !== undefined) {
        const updated = new Map<string, Source>();
        for (const choice of chosen) {
          const host = finalSources.find((one) => one.space === choice.host);
          const next = host && includeInComposite(host, choice.kinds, state.c);
          if (next === undefined) continue;
          updated.set(next.space, next);
          notes.push({
            did: "published",
            space: next.space,
            version: next.version,
            said: [`Included ${card.name}.`],
            beside: true,
          });
        }
        if (updated.size > 0) {
          finalSources = finalSources.map((one) => updated.get(one.space) ?? one);
          const checked = compileSources(finalSources);
          if (checked.problems.length > 0) return yield* invalid(checked.problems[0]!.message);
        }
      }
      const planned = yield* plannedFor(asker, state);
      if (planned?.ok === false) return yield* invalid(planned.say);
      const done = yield* store.publish(asker.orgId, {
        sources: finalSources,
        over: company.definition,
        checkId: asked.checkId,
        by: asker.personId,
        ...(input.why === undefined ? {} : { why: input.why }),
        notes,
        holds: state.returning || company.sources.length > 0,
        ...(planned === undefined ? {} : { moving: planned.moving }),
      });
      if (!done.ok) {
        // Another owner's tap on the same card came first, so this one got what it asked for.
        const now = yield* store.company(asker.orgId);
        const twice = now.definition !== company.definition && isLive(now, draft);
        const theirs = twice ? yield* spaceCard(store, asker, draft.space) : undefined;
        return theirs ?? (yield* invalid(done.say));
      }
      // Only for the draft's own page: whether it is live is told by its words.
      yield* drafts.save(answered, draft);
      const published = yield* spaceCard(store, asker, draft.space);
      if (published === undefined)
        return yield* invalid("It was published, but can't be shown yet. Open Spaces.");
      const asks = yield* unheld(asker.orgId, state);
      return { ...published, ...(asks.length === 0 ? {} : { asks }) };
    },
  );

  /** The draft's own page over its examples' records, so nothing real is read or written. */
  const draftPage = Effect.fn("SpaceBuild.draftPage")(function* (
    asker: Asker,
    input: {
      readonly draftId: string;
      readonly screen?: string | undefined;
      readonly record?: string | undefined;
    },
  ) {
    const state = yield* loaded(asker, input.draftId);
    if (state.problems.length || state.def === undefined)
      return yield* invalid("Fix the draft's problems to see its page.");
    const { sources } = state;
    const defs = defsOf(sources);
    const used = Object.keys(state.def.uses ?? {});
    const examples =
      (state.def.examples?.length ?? 0) > 0
        ? state.def.examples!
        : [...defs.values()].flatMap((def) =>
            def.space !== state.def!.space && used.some((kind) => def.kinds[kind] !== undefined)
              ? (def.examples?.slice(0, 1) ?? [])
              : [],
          );
    let at = examples[0]?.today ?? "2026-01-01";
    const { orgId, home = KIN_DEFAULT_HOME_CURRENCY } = asker;
    const pretend = makeMemoryStore({ sources, today: () => at, home, c: state.c, most: TRIED });
    yield* playInto(pretend, orgId, { ...state.def, examples }, home, (next) => {
      at = next;
    });
    const page = yield* drawPage(
      {
        store: pretend,
        org: orgId,
        who: { id: asker.personId, owner: true, roles: [] },
        today: at.slice(0, 10),
        ...(at.length > 10 ? { now: at } : {}),
        home,
        // An example's people are made up; their ids are their names.
        people: (ids) => Effect.succeed(new Map(ids.map((id) => [id, capital(id)] as const))),
      },
      {
        space: state.draft.space,
        ...(input.screen === undefined ? {} : { screen: input.screen }),
        ...(input.record === undefined ? {} : { record: input.record }),
      },
    );
    return page ?? (yield* invalid("The draft has no such page."));
  });

  const govern = makeSpaceGovern({
    store,
    drafts,
    engine: deps.engine,
    people: deps.people,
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
                !isLive(company, draft) &&
                !away.some((one) => one.space === draft.space && one.body === draft.body),
            )
            .map((draft): KinEngineDraftCard => ({
              draftId: draft.space,
              name: nameOf(draft),
              ...iconIn(draft),
              changes: company.sources.some((one) => one.space === draft.space),
            }));
        }),
      ),
    /** `kin.engine.people`, and the rest an owner needs once a Space is live. */
    people: (...args: Parameters<typeof govern.people>) => kept(govern.people(...args)),
    personSpaces: (...args: Parameters<typeof govern.personSpaces>) =>
      kept(govern.personSpaces(...args)),
    /** `kin.engine.place` */
    place: (...args: Parameters<typeof govern.place>) => kept(govern.place(...args)),
    setRoles: (...args: Parameters<typeof govern.setRoles>) => kept(govern.setRoles(...args)),
    versions: (...args: Parameters<typeof govern.versions>) => kept(govern.versions(...args)),
    goBack: (...args: Parameters<typeof govern.goBack>) => kept(govern.goBack(...args)),
    archived: (...args: Parameters<typeof govern.archived>) => kept(govern.archived(...args)),
    archive: (...args: Parameters<typeof govern.archive>) => kept(govern.archive(...args)),
    bringBack: (...args: Parameters<typeof govern.bringBack>) => kept(govern.bringBack(...args)),
    notes: (...args: Parameters<typeof govern.notes>) => kept(govern.notes(...args)),
    /** What a card an agent asks for says, and the owner's tap on it. */
    propose: (...args: Parameters<typeof govern.propose>) => kept(govern.propose(...args)),
    manage: (...args: Parameters<typeof govern.manage>) => kept(govern.manage(...args)),
    /** Every draft being worked on, for the map. */
    drafts: (asker: Asker) =>
      kept(asker.owner ? drafts.all(asker.orgId) : Effect.succeed<ReadonlyArray<SpaceDraft>>([])),
    save: (...args: Parameters<typeof save>) => kept(save(...args)),
    patch: (...args: Parameters<typeof patch>) => kept(patch(...args)),
    askToPublish: (...args: Parameters<typeof askToPublish>) => kept(askToPublish(...args)),
    /** `kin.engine.draftSave`; `keep` names kinds this person wants beside a similar one. */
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
    /** `kin.engine.draft` */
    draft: (asker: Asker, draftId: string) =>
      kept(Effect.flatMap(loaded(asker, draftId), (state) => viewNow(asker, state))),
    /** `kin.engine.draftPage` */
    draftPage: (...args: Parameters<typeof draftPage>) => kept(draftPage(...args)),
    /** `kin.engine.check` */
    check,
    /** `kin.engine.publish` */
    publish: (...args: Parameters<typeof publish>) => kept(publish(...args)),
    /** `kin.engine.adjust*` */
    adjustRead: adjust.read,
    adjustPreview: adjust.preview,
    adjustApply: adjust.apply,
    adjustUndo: adjust.undoLooks,
  };
};
export type SpaceBuild = ReturnType<typeof makeSpaceBuild>;

/**
 * Set where the Space engine is served. Until then the engine's tools aren't listed and answer
 * that they are off, so a host without it behaves exactly as before.
 */
export const SpaceBuildHost = Context.Reference<SpaceBuild | undefined>(
  "t3/kin/spaceEngine/SpaceBuildHost",
  { defaultValue: () => undefined },
);
