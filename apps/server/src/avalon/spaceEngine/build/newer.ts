import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineDraftView, AvalonEngineNewer } from "@t3tools/contracts/avalonEngine";
import { avalonStarterUpdates, avalonStarterNews } from "@t3tools/shared/avalonStarterUpdates";
import * as Effect from "effect/Effect";
import type * as SqlError from "effect/sql/SqlError";

import { shortHash } from "../../shortHash.ts";
import { awakeSources } from "../asleep.ts";
import { changesBetween } from "../checker/changes.ts";
import { unlockedMoney } from "../checker/unlocked.ts";
import { compileSources } from "../company.ts";
import { brokenStories } from "../examples.ts";
import type { C, Def } from "../lang.ts";
import { holdersOf, outlinesFor } from "../service/compose.ts";
import { labelOf } from "../service/words.ts";
import { isStarter, starterSources } from "../starters/starters.ts";
import type { Company, Source, SpaceStore, SpaceVersion } from "../types.ts";
import { treeOf, type ProblemLine } from "./body.ts";
import type { Asker, BuildDeps, DraftState } from "./build.ts";
import type { DraftStore, SpaceDraft } from "./drafts.ts";
import { type GoesBy, goesByOf, mayHaveBegunAs } from "./goesBy.ts";
import { type Joined, joinReady, type Part, type Told } from "./newerJoin.ts";
import { defsOf, neededDrafts, readWhole } from "./whole.ts";
import { fieldLabel, listed, manyOf, moveWord, roleWord, stageWord } from "./words.ts";

/** On a draft: the ready-made text it goes by, and what its card says of bringing in a newer one. */
export type DraftReady = GoesBy & {
  /** What both changed, by name: theirs stays. */
  readonly stays?: ReadonlyArray<string>;
  /** What is new there and left out, by name. */
  readonly leaves?: ReadonlyArray<string>;
  /** What it replaces, by name, that they may have put there themselves. */
  readonly unsure?: ReadonlyArray<string>;
  /**
   * It holds only what shipped and what was live, and both had their examples tried out then. Nobody
   * wrote it, so nobody is asked for sharper ones. Any edit makes it an ordinary draft.
   */
  readonly joined?: true;
  readonly revision?: string;
  /** A direct Add is consent for this Space only, not an invitation to publish it from another draft. */
  readonly adding?: true;
};

const latestRevision = (space: string) =>
  avalonStarterUpdates[space]?.find(([, line]) => line !== null)?.[0];

// Older partial joins have no release identity. Retire the draft without hiding a newer offer.
const UNVERSIONED = "unversioned";
export const starterRevision = ({ ready, space }: SpaceDraft) => {
  if (ready?.joined !== true) return undefined;
  if (ready.revision) return ready.revision;
  if (!ready.part && starterSources().some((one) => one.space === space && one.body === ready.text))
    return latestRevision(space) ?? UNVERSIONED;
  return UNVERSIONED;
};

const NAMED = 4;
const some = (names: ReadonlyArray<string>) =>
  names.length <= NAMED + 1
    ? listed(names)
    : listed([...names.slice(0, NAMED), `${names.length - NAMED} more`]);
/** The lines a card has for a newer ready-made text, few words each. */
export const readySays = (ready: DraftReady | undefined): ReadonlyArray<string> => [
  ...(ready?.stays?.length ? [`Stays as you have it: ${some(ready.stays)}.`] : []),
  ...(ready?.unsure?.length
    ? [`Replaces what may be your own change: ${some(ready.unsure)}.`]
    : []),
  ...(ready?.leaves?.length ? [`New, but doesn't fit what you have: ${some(ready.leaves)}.`] : []),
];

/** What people are told is new in a ready-made Space since the text theirs goes by. */
export const newsOf = (space: string, { text }: GoesBy) =>
  avalonStarterNews(avalonStarterUpdates[space] ?? [], shortHash(text, 16));

const same = (one: ReadonlyArray<string>, other: ReadonlyArray<string>) =>
  one.join("\0") === other.join("\0");
const quote = (word: string) => `“${word}”`;
/** Whether people meet it: a form or list shows it, or its author gave it words. */
const isNamed = (defs: ReadonlyArray<Def>, kind: string, name: string) =>
  defs.some(
    (def) =>
      def.kinds[kind]?.fields[name] !== undefined ||
      treeOf(def.kinds[kind]?.values?.[name]).words !== undefined ||
      Object.values(def.screens ?? {}).some((blocks) =>
        Object.values(blocks ?? {}).some((block) => {
          const { list, show } = treeOf(block);
          return list === kind && Array.isArray(show) && show.includes(name);
        }),
      ),
  );
/** What people call the part at a place, in whichever text has it. */
const nameOf = (defs: ReadonlyArray<Def>, path: ReadonlyArray<string>): string => {
  const [section = "", name = "", group = "", item = ""] = path;
  const has = (def: Def) =>
    path.reduce<unknown>((here, key) => treeOf(here)[key], def) !== undefined;
  const def = defs.find(has) ?? defs[0]!;
  const label = (part: unknown, id: string) =>
    quote(labelOf(id, treeOf(part) as { readonly words?: unknown }));
  if (section === "kinds" || section === "uses") {
    const many = manyOf(def, name);
    if (group === "fields" || group === "values")
      return section === "uses"
        ? `${item.replaceAll("_", " ")} on ${many}`
        : isNamed(defs, name, item)
          ? `${fieldLabel(def, name, item)} on ${many}`
          : `how some details on ${many} are worked out`;
    if (group === "stages") return `${quote(stageWord(def, name, item))} on ${many}`;
    if (group === "moves") return `${quote(moveWord(def, name, item))} on ${many}`;
    if (group === "rules") return `a rule on ${many}`;
    return group === "" ? many : `how ${many} are kept`;
  }
  if (section === "figures") return label(def.figures?.[name], name);
  if (section === "screens")
    return group === ""
      ? label(def.screens?.[name], name)
      : label(treeOf(def.screens?.[name])[group], group);
  if (section === "roles")
    return group === ""
      ? `the role ${roleWord(name)}`
      : `${roleWord(name)} with ${manyOf(def, group)}`;
  if (section === "automations") return "what it does by itself";
  return section === "name" ? "its name" : section === "icon" ? "its icon" : "what is inside it";
};
const namesOf = (defs: ReadonlyArray<Def>, paths: ReadonlyArray<ReadonlyArray<string>>) => [
  ...new Set(paths.map((path) => nameOf(defs, path))),
];

type Trouble = { readonly place: string; readonly say: string };
type Tried = {
  readonly look: (body: string) => Effect.Effect<Look>;
  /** Stories of theirs, by their place, that aren't true today either. They hold nothing back. */
  readonly untrueNow: ReadonlyArray<number>;
};
type Look = {
  readonly troubles: ReadonlyArray<Trouble>;
  /** Its own stories that don't come out as told, by their place in it. */
  readonly untrue: ReadonlyArray<number>;
};
type Fitted = {
  readonly body: string;
  readonly taken: ReadonlyArray<Part>;
  readonly left: ReadonlyArray<Part>;
  readonly told: ReadonlyArray<Told>;
};

const isAt = (place: string, path: ReadonlyArray<string>) => {
  const here = path.join(".");
  return place === here || place.startsWith(`${here}.`) || here.startsWith(`${place}.`);
};
const names = (part: Part, say: string) =>
  part.path.some((one) => new RegExp(`\\b${RegExp.escape(one)}\\b`).test(say));

/**
 * As much of what is new as works with what they have. A part that can't be read there is left out,
 * and so is whatever makes a story untrue that holds today.
 */
const fitted = Effect.fn("SpaceNewer.fitted")(function* (
  joined: Joined,
  { look, untrueNow }: Tried,
  refused: ReadonlySet<Part> = new Set(),
) {
  const isHeld = ({ story }: Told) =>
    story.holds && !story.tells.some(({ from, at }) => from === "mine" && untrueNow.includes(at));
  /** Leaves out parts until the rest can be read, and picks the tellings that hold. */
  const settle = Effect.fnUntraced(function* (out: ReadonlySet<Part>) {
    const left = new Set(out);
    let told = joined.stories.map((story): Told => ({ story, pick: 0 }));
    let settled: (Fitted & { readonly says: ReadonlyArray<string> }) | undefined;
    while (settled === undefined) {
      yield* Effect.yieldNow;
      const taken = joined.parts.filter((one) => !left.has(one));
      const body = joined.write(taken, told);
      const { troubles, untrue } = yield* look(body);
      const at = taken.filter((one) => troubles.some(({ place }) => isAt(place, one.path)));
      for (const one of at) left.add(one);
      if (at.length > 0) continue;
      const wrong = told.filter((_, index) => untrue.includes(index));
      const loose = wrong.filter((one) => !isHeld(one));
      if (loose.length > 0) {
        told = told.flatMap((one) =>
          !loose.includes(one)
            ? [one]
            : one.pick + 1 < one.story.tells.length
              ? [{ ...one, pick: one.pick + 1 }]
              : [],
        );
        continue;
      }
      const says = [
        ...troubles.map((one) => one.say),
        ...wrong.map(({ story }) => `${JSON.stringify(story.say)} no longer holds`),
      ];
      settled = { body, taken, left: [...left], told, says };
    }
    return settled;
  });
  let now = yield* settle(refused);
  while (now.says.length > 0 && now.taken.length > 0) {
    const [first] = now.says;
    const likely = now.taken.toSorted(
      (a, b) => Number(names(b, first!)) - Number(names(a, first!)),
    );
    let best: typeof now | undefined;
    for (const part of likely) {
      const next = yield* settle(new Set([...now.left, part]));
      if (next.says.includes(first!)) continue;
      if (best === undefined || next.taken.length > best.taken.length) best = next;
      if (best.taken.length === now.taken.length - 1) break;
    }
    now = best ?? (yield* settle(new Set(joined.parts)));
  }
  const { body, taken, left, told } = now;
  return { body, taken, left, told } satisfies Fitted;
});

/** The version that brought this ready-made text in, when what is live went back from it since. */
const undoneSince = (versions: ReadonlyArray<SpaceVersion>, live: number, text: string) => {
  const took = versions.findLast(
    ({ ready, body, backTo }) => ready && backTo === undefined && (ready.text ?? body) === text,
  );
  let at = live;
  while (took !== undefined && at > took.version) {
    const back = versions.find((one) => one.version === at)?.backTo;
    at = back !== undefined && back < at ? back : at - 1;
  }
  return took !== undefined && at < took.version ? took : undefined;
};

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
/** Another draft is there, which this would replace. */
const WAITS = { _tag: "waits" } as const;

type NewerDeps = {
  readonly retire: (
    asker: Asker,
    input: {
      readonly space: string;
      readonly rev: number;
      readonly savedAt: number;
      readonly revision: string;
    },
  ) => Effect.Effect<void, AvalonChatError | SqlError.SqlError>;
  readonly offers: BuildDeps["offers"];
  readonly store: SpaceStore;
  readonly drafts: DraftStore;
  readonly save: (
    asker: Asker,
    input: {
      readonly space: string;
      readonly body: string;
      readonly rev?: number;
      readonly keepBoth?: ReadonlyArray<string>;
      readonly ready?: DraftReady;
      readonly brought?: true;
    },
  ) => Effect.Effect<DraftState, AvalonChatError | SqlError.SqlError>;
  readonly state: (draft: SpaceDraft) => Effect.Effect<DraftState, SqlError.SqlError>;
  readonly view: (state: DraftState) => AvalonEngineDraftView;
  readonly needsExample: (def: Def, c: C, before: C) => ReadonlyArray<ProblemLine>;
};

/** What a release's ready-made Space has that a company's own copy doesn't yet. */
export const makeSpaceNewer = (deps: NewerDeps) => {
  const { store, drafts } = deps;

  const joinedOf = Effect.fnUntraced(function* (
    versions: ReadonlyArray<SpaceVersion>,
    live: Source | undefined,
  ) {
    const ready = starterSources().find((one) => one.space === live?.space);
    const goesBy = live && ready && (yield* goesByOf(ready.space, versions, live.version));
    if (live === undefined || ready === undefined || goesBy === undefined) return undefined;
    if (goesBy.text === ready.body) return { ready, goesBy, joined: undefined };
    const joined = yield* joinReady({ base: goesBy.text, mine: live.body, ready: ready.body });
    return { ready, goesBy, joined: joined.parts.length > 0 ? joined : undefined };
  });

  /** How a draft of this Space works with everything live beside it. */
  const lookIn = Effect.fn("SpaceNewer.lookIn")(function* (orgId: string, company: Company) {
    const kept = yield* store.kept(orgId);
    // One they have stays as it is, and an archived one keeps its records: neither is drafted anew.
    const ours = starterSources().filter(
      (one) => !kept.some((had) => had.space === one.space && (had.live || !had.asleep)),
    );
    const was = compileSources(company.sources, true).c;
    /** Whose stories don't all come out as told, one Space after another: other work gets a turn between. */
    const broken = Effect.fnUntraced(function* (c: C, space: string) {
      const out: Array<string> = [];
      for (const one of company.sources) {
        yield* Effect.yieldNow;
        if (one.space !== space && brokenStories(c, one.space).length > 0) out.push(one.space);
      }
      return out;
    });
    return {
      ours,
      tried: Effect.fnUntraced(function* (space: string) {
        const brokenNow = yield* broken(was, space);
        const look = Effect.fnUntraced(function* (body: string): Effect.fn.Return<Look> {
          const draft = { space, body };
          const beside = neededDrafts(company.sources, draft, ours);
          yield* Effect.yieldNow;
          const { def, c, problems } = readWhole(company.sources, draft, beside);
          if (def === undefined || c === undefined || problems.length > 0)
            return { troubles: problems, untrue: [] };
          const own = ({ at, say }: { readonly at: string; readonly say: string }): Trouble => ({
            place: placeIn(def, at),
            say,
          });
          const others = yield* broken(c, space);
          yield* Effect.yieldNow;
          return {
            troubles: [
              ...changesBetween(was, c).problems.map(own),
              ...unlockedMoney(c, was, [space]).map(own),
              ...deps.needsExample(def, c, was),
              ...others
                .filter((one) => !brokenNow.includes(one))
                .map((one) => ({ place: "", say: `${one}: its examples` })),
            ],
            untrue: brokenStories(c, space),
          };
        });
        return { untrueNow: brokenStories(was, space), look } satisfies Tried;
      }),
    };
  });

  /** What fits holds while the company stays as it is. Each owner sees their own dismissals. */
  const fits = new WeakMap<ReadonlyArray<Source>, Map<string, AvalonEngineNewer | undefined>>();
  const knownIn = ({ sources }: Company) => {
    const known = fits.get(sources) ?? new Map<string, AvalonEngineNewer | undefined>();
    fits.set(sources, known);
    return known;
  };
  /** Maps a compiled `kinds.<k>…` location onto `uses.<k>…` when the Space only uses that kind. */
  const placeIn = (def: { readonly kinds: Record<string, unknown> }, at: string) => {
    const [, kind = ""] = at.split(".");
    return def.kinds[kind] ? at : at.replace(/^kinds/, "uses");
  };

  /** Parts the records there are don't allow: a field that goes with something in it, a rule they break. */
  const refusedBy = Effect.fn("SpaceNewer.refusedBy")(function* (
    asker: Asker,
    company: Company,
    space: string,
    { body, taken }: Fitted,
    ours: ReadonlyArray<Source>,
  ) {
    const owner = { id: asker.personId, owner: true, roles: [] };
    const out = new Set<Part>();
    if (taken.length === 0) return { refused: out, blocked: false };
    for (const part of taken) {
      const [section, kind = "", group, name = ""] = part.path;
      if (section !== "kinds" && section !== "uses") continue;
      if (group !== "fields" || part.now !== undefined) continue;
      if (company.c.kinds[kind]?.fields[name] === undefined) continue;
      const all = yield* store.list(asker.orgId, owner, { kind, size: 1 });
      const empty = yield* store.list(asker.orgId, owner, {
        kind,
        size: 1,
        filters: [{ name, is: [null] }],
      });
      if ((all?.count ?? 0) > (empty?.count ?? 0)) out.add(part);
    }
    const draft = { space, body };
    const { def, sources } = readWhole(
      company.sources,
      draft,
      neededDrafts(company.sources, draft, ours),
    );
    const misfits = yield* store.misfits(asker.orgId, sources);
    const at = taken.filter((part) =>
      misfits.some(({ place }) => isAt(def ? placeIn(def, place) : place, part.path)),
    );
    for (const part of at) out.add(part);
    return { refused: out, blocked: misfits.length > 0 && out.size === 0 };
  });

  /** All of what is new that works with what they have, their records too. */
  const fitOf = Effect.fn("SpaceNewer.fitOf")(function* (
    asker: Asker,
    company: Company,
    space: string,
    joined: Joined,
  ) {
    const { ours, tried: triedIn } = yield* lookIn(asker.orgId, company);
    const tried = yield* triedIn(space);
    let fit = yield* fitted(joined, tried);
    const refused = new Set<Part>();
    let checked = yield* refusedBy(asker, company, space, fit, ours);
    while (checked.refused.size > 0) {
      for (const part of checked.refused) refused.add(part);
      fit = yield* fitted(joined, tried, refused);
      checked = yield* refusedBy(asker, company, space, fit, ours);
    }
    if (checked.blocked) fit = { ...fit, taken: [], left: [...fit.left, ...fit.taken] };
    return { fit, refused, ours };
  });
  /** The same fit for Versions and the page, independent of which owner is looking. */
  const newerFor = Effect.fn("SpaceNewer.newerFor")(function* (
    asker: Asker,
    company: Company,
    space: string,
  ) {
    const live = awakeSources(company).find((one) => one.space === space);
    if (live === undefined || !isStarter(space)) return undefined;
    const known = knownIn(company);
    if (!known.has(space)) {
      const versions = yield* store.versions(asker.orgId, space);
      const current = versions.find((one) => one.version === live.version);
      const found = yield* joinedOf(versions, live);
      let result: AvalonEngineNewer | undefined;
      if (
        found?.joined &&
        (yield* fitOf(asker, company, space, found.joined)).fit.taken.length > 0
      ) {
        const lines = newsOf(space, found.goesBy);
        const revision = latestRevision(space);
        result = {
          name: defsOf([found.ready]).get(space)?.name,
          ...(revision && lines.length ? { offer: { space, revision, lines } } : {}),
        };
      }
      if (!result && current?.ready?.automatic && current.stood) {
        result = {
          applied: {
            space,
            name: defsOf([live]).get(space)?.name ?? space,
            revision: `automatic:${live.version}`,
            version: live.version,
            previous: current.stood.version,
          },
        };
      }
      known.set(space, result);
    }
    return known.get(space);
  });

  const newer = Effect.fn("SpaceNewer.newer")(function* (
    asker: Asker,
    space: string,
    onPage = false,
  ): Effect.fn.Return<AvalonEngineNewer, SqlError.SqlError> {
    const company = yield* store.company(asker.orgId);
    if (!onPage) {
      const result = yield* newerFor(asker, company, space);
      return result?.applied ? {} : (result ?? {});
    }
    const outlines = outlinesFor(company);
    const holders = holdersOf(outlines, company.paused);
    if (holders.has(space)) return {};
    const parts = outlines.find((one) => one.space === space)?.holds ?? [];
    const here = [space, ...parts.filter((part) => holders.get(part)?.space === space)];
    for (const id of here) {
      if (!isStarter(id)) continue;
      const found = yield* newerFor(asker, company, id);
      const notice = found?.offer ?? found?.applied;
      if (!notice || !found) continue;
      const closed = yield* (
        deps.offers?.closed(asker.orgId, asker.personId, id, notice.revision) ??
        Effect.succeed(false)
      );
      if (!closed) return found;
    }
    return {};
  });

  const dismiss = Effect.fn("SpaceNewer.dismiss")(function* (
    asker: Asker,
    {
      space,
      revision,
      retire,
    }: {
      readonly space: string;
      readonly revision: string;
      readonly retire?: { readonly rev: number; readonly savedAt: number } | undefined;
    },
  ) {
    if (!deps.offers) return yield* invalid("This update is no longer available.");
    if (retire) {
      yield* deps.retire(asker, { space, revision, ...retire });
      if (revision === UNVERSIONED) return;
    } else {
      const found = yield* newerFor(asker, yield* store.company(asker.orgId), space);
      if ((found?.offer ?? found?.applied)?.revision !== revision)
        return yield* invalid("This update is no longer available.");
    }
    yield* deps.offers.close(asker.orgId, asker.personId, space, revision);
  });

  /**
   * A draft of the live Space with what is new in the ready-made one, over everything they changed
   * themselves. It goes live only as any draft does: checked, then tapped.
   */
  const take = Effect.fn("SpaceNewer.take")(function* (
    asker: Asker,
    { space, overDraft }: { readonly space: string; readonly overDraft?: boolean | undefined },
  ) {
    const { orgId } = asker;
    const company = yield* store.company(orgId);
    const live = awakeSources(company).find((one) => one.space === space);
    if (live === undefined) return yield* invalid("There is no Space like that here any more.");
    const versions = yield* store.versions(orgId, space);
    const found = yield* joinedOf(versions, live);
    const def = defsOf([live]).get(space);
    if (found === undefined || def === undefined)
      return yield* invalid(
        `Nobody can tell what ${def?.name ?? space} began from, so what is new can't be put beside what was changed here. Ask for the parts you want instead.`,
      );
    const { joined, ready, goesBy } = found;
    if (joined === undefined) {
      const took = undoneSince(versions, live.version, ready.body);
      if (took === undefined)
        return yield* invalid(
          `Nothing is new for ${def.name}: it has it all, or it was changed here.`,
        );
      const before = versions.find((one) => one.version === took.version - 1);
      const since =
        before && (yield* joinReady({ base: before.body, mine: took.body, ready: live.body }));
      const drops = namesOf(
        [def, ...defsOf([{ ...live, body: took.body }]).values()],
        since?.parts.map((one) => one.path) ?? [],
      );
      return yield* invalid(
        `Version ${took.version} has what is new for ${def.name}, and was undone. Going back to it in Versions takes it again${drops.length > 0 ? `, and drops what was changed since: ${some(drops)}` : ""}.`,
      );
    }
    const { fit, refused, ours } = yield* fitOf(asker, company, space, joined);
    const news = defsOf([ready]).get(space)!;
    const old = defsOf([{ ...live, body: goesBy.text }]).get(space);
    const defs = [def, news, ...(old === undefined ? [] : [old])];
    // What would have gone and can't is still there, like what both changed.
    const left = (goes: boolean) =>
      fit.left.flatMap(({ path, now }) => ((now === undefined) === goes ? [path] : []));
    const stays = namesOf(defs, [...joined.stays, ...left(true)]);
    const leaves = namesOf(defs, left(false)).filter((one) => !stays.includes(one));
    if (fit.taken.length === 0) {
      knownIn(company).set(space, undefined);
      return yield* new AvalonChatError({
        reason: "invalid_state",
        updateConflict: true,
        conflicts: { stays, leaves },
        message: `What is new doesn't fit with what was changed in ${def.name}, so nothing was drafted.`,
      });
    }

    const { body } = fit;
    const was = yield* drafts.get(orgId, space);
    if (was?.body === body && was.ready?.joined)
      return { _tag: "draft" as const, state: yield* deps.state(was) };
    const isOther = was !== undefined && !was.brought && ![live.body, body].includes(was.body);
    if (isOther && overDraft !== true) return WAITS;
    // What records don't allow is settled, while what doesn't fit yet is offered again.
    const later = fit.left.filter((part) => !refused.has(part));
    const otherwise = goesBy.isGuess ? mayHaveBegunAs(space, goesBy.text, live.body) : [];
    const unsure = fit.taken.flatMap(({ path }) =>
      joined.isLeft(path) && otherwise.some((one) => same(one, path)) ? [path] : [],
    );
    const all = yield* drafts.all(orgId);
    for (const one of neededDrafts(company.sources, { space, body }, ours))
      if (!all.some((had) => had.space === one.space))
        yield* deps.save(asker, { space: one.space, body: one.body, brought: true });
    const state = yield* deps.save(asker, {
      space,
      body,
      rev: was?.rev ?? 0,
      // One they made themselves may look like one that is new here. The card says there will be both.
      keepBoth: Object.keys(news.kinds).filter((kind) => def.kinds[kind] === undefined),
      ready: {
        text: joined.without(later),
        ...(later.length > 0 ? { part: true } : {}),
        ...(stays.length > 0 ? { stays } : {}),
        ...(leaves.length > 0 ? { leaves } : {}),
        ...(unsure.length > 0 ? { unsure: namesOf(defs, unsure) } : {}),
        joined: true,
        revision: latestRevision(space) ?? UNVERSIONED,
      },
    });
    return { _tag: "draft" as const, state };
  });

  return {
    newer,
    dismiss,
    /** For the agent's `ready` on a Space that is live. */
    takeFor: Effect.fn("SpaceNewer.takeFor")(function* (asker: Asker, space: string) {
      const taken = yield* take(asker, { space });
      return taken._tag === "draft"
        ? taken.state
        : yield* invalid(
            `There is a draft of ${space} that isn't live yet, and this would replace it. Ask them which they want; space_draft({"space": "${space}", "version": 0}) discards the draft.`,
          );
    }),
    /** `avalon.engine.takeNewer` */
    takeView: Effect.fn("SpaceNewer.takeView")(function* (...args: Parameters<typeof take>) {
      const taken = yield* take(...args);
      return taken._tag === "draft"
        ? { _tag: "draft" as const, draft: deps.view(taken.state) }
        : taken;
    }),
  };
};
