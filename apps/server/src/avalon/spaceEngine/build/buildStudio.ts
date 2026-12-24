import {
  AVALON_DEFAULT_HOME_CURRENCY,
  AVALON_NO_CURRENCY,
  AvalonChatError,
  type AvalonEngineActResult,
  type AvalonEngineDraftPulse,
  type AvalonEngineDraftRole,
  type AvalonEngineDraftStudio,
  type AvalonEngineListInput,
  type AvalonEngineStarter,
  regionOf,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { SqlError } from "effect/sql/SqlError";

import { awakeSources, awakeWith, asMet } from "../asleep.ts";
import { compileSources } from "../company.ts";
import type { CompanyDetails } from "../companyDetails.ts";
import type { C, Def } from "../lang.ts";
import { heldIn, offeredIn, withAlso } from "../roles.ts";
import { iconPart } from "../service/icons.ts";
import { makeMemoryStore, TRIED } from "../service/memoryStore.ts";
import type { Drawing } from "../service/lists.ts";
import { drawList, drawPage, drawRows } from "../service/pageBuilder.ts";
import { toldOf } from "../service/told.ts";
import { SAMPLE_OWNER, SAMPLE_PEOPLE, sampleStory } from "../starters/samples.ts";
import { readyMade, STARTER_WORDS, starterSources, type STARTERS } from "../starters/starters.ts";
import type { Cmd, Source, SpaceStore, Who } from "../types.ts";
import { readBody, treeOf } from "./body.ts";
import { noDraft, type Asker, type SpaceBuild } from "./build.ts";
import { cardLines, sideOf, type Naming, type Side } from "./card.ts";
import { namedHolders, type Holder } from "./peopleWords.ts";
import { markOf, type DraftStore, type SpaceDraft } from "./drafts.ts";
import type { CompanyPerson } from "./govern.ts";
import type { makeJoinedChecks } from "./joinedChecks.ts";
import { playInto, stepsIn } from "./played.ts";
import { roleSays } from "./roleWords.ts";
import { together } from "./together.ts";
import { defsOf, neededDrafts, readWhole } from "./whole.ts";
import { capital, manyOf, roleWord } from "./words.ts";
import { NO_SPACES, settledAs } from "../settled.ts";

const OWNER_ROLE = "__owner__";
const MAX_SANDBOXES = 48;
const MAX_PREV_BODIES = 128;
const WATCH_POLL = "1500 millis";

/** An amount needs a currency, and a new company has none before it says where it is. */
const sampleMoney = (home: string | undefined, country?: string) =>
  home !== undefined && home !== AVALON_NO_CURRENCY
    ? home
    : (regionOf(country)?.currency ?? AVALON_DEFAULT_HOME_CURRENCY);

/** What a page is drawn against, from a story's moment. */
const clockAt = (now: string) => ({ today: now.slice(0, 10), ...(now.length > 10 ? { now } : {}) });
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const refuse = (message: string) => new AvalonChatError({ reason: "not_allowed", message });

const kept = settledAs("Space studio operation failed", NO_SPACES);

/** A Space's own examples played into a store of their own, and the moment its story ends at. */
const played = Effect.fn("SpaceStudio.played")(function* (
  orgId: string,
  sources: ReadonlyArray<Source>,
  c: C,
  def: Def,
  home: string,
  asleep: ReadonlySet<string>,
  details: CompanyDetails | undefined,
) {
  // One that only shows other Spaces' records has none of its own to tell.
  const examples = def.examples?.length
    ? def.examples
    : [...defsOf(sources).values()].flatMap((one) =>
        Object.keys(def.uses ?? {}).some((kind) => one.kinds[kind] !== undefined)
          ? (one.examples?.slice(0, 1) ?? [])
          : [],
      );
  let now = examples[0]?.today ?? "2026-01-01";
  const store = makeMemoryStore({
    sources,
    today: () => now,
    home,
    ...(details === undefined ? {} : { company: () => details }),
    c,
    asleep,
    most: TRIED,
  });
  yield* playInto(store, orgId, { ...def, examples }, home, (next) => {
    now = next;
  });
  return { store, now };
});

type SandboxEntry = {
  readonly store: SpaceStore;
  readonly now: string;
  readonly home: string;
  readonly samplePeople: ReadonlyMap<string, string>;
  dirty: boolean;
};

type ViewerSlot = { readonly id: string; readonly name: string; count: number };

const extractSamplePeople = (
  def: Def,
  c: C,
): ReadonlyArray<{ readonly id: string; readonly name: string }> => {
  const seen = new Map<string, string>();
  const add = (raw: unknown) => {
    if (typeof raw !== "string") return;
    const id = raw.trim();
    if (!id || id.startsWith("$") || seen.has(id)) return;
    seen.set(id, capital(id.replaceAll("_", " ")));
  };
  for (const example of def.examples ?? []) {
    add(example.me);
    const kinds = new Map<string, string>();
    for (const whole of example.steps) {
      for (const step of stepsIn(whole)) {
        const named = String(step.edit ?? step.move ?? step.reverse ?? "");
        const kind = String(step.add ?? kinds.get(named) ?? "");
        if (step.add !== undefined && typeof step.as === "string") kinds.set(step.as, kind);
        const fields = c.kinds[kind]?.fields;
        if (!fields) continue;
        for (const [name, value] of Object.entries(treeOf(step.with))) {
          const ty = fields[name]?.ty;
          if (ty?.t === "person") add(value);
          else if (ty?.t === "people" && Array.isArray(value)) for (const one of value) add(one);
        }
      }
    }
  }
  return [...seen].map(([id, name]) => ({ id, name }));
};

const pickSamplePerson = (
  def: Def,
  samplePeople: ReadonlyArray<{ readonly id: string; readonly name: string }>,
  fallback: string,
): string => {
  const mes = new Set(
    (def.examples ?? []).flatMap((ex) => (typeof ex.me === "string" ? [ex.me] : [])),
  );
  const nonOwner = samplePeople.find((one) => one.id !== "owner" && !mes.has(one.id));
  return nonOwner?.id ?? samplePeople[0]?.id ?? fallback;
};

const rolesForDef = (
  c: C,
  def: Def,
  samplePeople: ReadonlyArray<{ readonly id: string; readonly name: string }>,
  fallbackPersonId: string,
): ReadonlyArray<AvalonEngineDraftRole> => {
  const sampleId = pickSamplePerson(def, samplePeople, fallbackPersonId);
  const ownerRole: AvalonEngineDraftRole = {
    id: OWNER_ROLE,
    name: "Owner",
    says: [],
  };
  const defined = offeredIn(def, c).map((role): AvalonEngineDraftRole => ({
    id: role,
    name: roleWord(role),
    says: [...roleSays(c, def.space, role)],
    samplePersonId: sampleId,
  }));
  return [ownerRole, ...defined];
};

const structuralDiff = (before: Def, after: Def): ReadonlyArray<string> =>
  before.name === after.name ? [] : [`Renamed from "${before.name}" to "${after.name}".`];

const plainChanges = (
  held: ReadonlyArray<Holder>,
  before: Side,
  after: Side,
  beforeDef: Def,
  afterDef: Def,
  naming: Naming,
  typed?: ReadonlyArray<string>,
): ReadonlyArray<string> => [
  ...new Set([
    ...cardLines({ before, after, look: [], held, naming, typed }).lines,
    ...(typed === undefined ? structuralDiff(beforeDef, afterDef) : []),
  ]),
];

export type BuildStudioDeps = {
  readonly build: SpaceBuild;
  readonly store: SpaceStore;
  readonly drafts: DraftStore;
  readonly people: (orgId: string) => Effect.Effect<ReadonlyArray<CompanyPerson>, SqlError>;
  readonly checks?: ReturnType<typeof makeJoinedChecks>;
};

export const makeBuildStudio = (deps: BuildStudioDeps) => {
  const { build, store, drafts } = deps;
  const sandboxes = new Map<string, SandboxEntry>();
  const revHistory = new Map<
    string,
    Pick<SpaceDraft, "rev" | "at" | "body"> & { readonly prevBody?: string }
  >();
  const viewers = new Map<string, Map<string, ViewerSlot>>();
  const bumps = new Map<string, SubscriptionRef.SubscriptionRef<number>>();

  const cachedStarters = (() => {
    const sources = starterSources();
    const defs = defsOf(sources);
    return { sources, defs };
  })();

  /** Somebody's own from here on, so it goes live from its draft page and never by one tap. */
  const isChanged = (draft: Pick<SpaceDraft, "space" | "body" | "brought">) =>
    !draft.brought &&
    !cachedStarters.sources.some((one) => one.space === draft.space && one.body === draft.body);

  const touchRev = ({ orgId, space, rev, at, body }: SpaceDraft) => {
    const key = `${orgId}\0${space}`;
    const had = revHistory.get(key);
    // Counting from 1 again, it is another draft, made after that one was discarded.
    if (had === undefined || (rev <= had.rev && at !== had.at)) {
      if (revHistory.size >= MAX_PREV_BODIES) {
        const oldest = revHistory.keys().next().value;
        if (oldest !== undefined) revHistory.delete(oldest);
      }
      revHistory.set(key, { rev, at, body });
      return undefined;
    }
    if (had.rev !== rev) {
      revHistory.set(key, { rev, at, body, prevBody: had.body });
      return had.body;
    }
    return had.prevBody;
  };

  const bumpOf = Effect.fn("SpaceStudio.bumpOf")(function* (key: string) {
    const existing = bumps.get(key);
    if (existing !== undefined) return existing;
    const ref = yield* SubscriptionRef.make(0);
    bumps.set(key, ref);
    return ref;
  });

  const notify = (orgId: string, draftId: string) =>
    Effect.flatMap(bumpOf(`${orgId}\0${draftId}`), (ref) =>
      SubscriptionRef.update(ref, (n) => n + 1),
    );

  const viewersFor = (key: string, exceptId: string) => {
    const slots = viewers.get(key);
    if (slots === undefined) return [];
    return [...slots.values()]
      .filter((slot) => slot.id !== exceptId && slot.count > 0)
      .map(({ id, name }) => ({ id, name }));
  };

  const owners = (asker: Asker) =>
    asker.owner
      ? Effect.void
      : Effect.fail(refuse("Only an owner or co-owner can build or change a Space."));

  const loadDraft = Effect.fn("SpaceStudio.loadDraft")(function* (asker: Asker, draftId: string) {
    yield* owners(asker);
    const draft = yield* drafts.get(asker.orgId, draftId);
    if (draft === undefined) return yield* noDraft;
    const company = yield* store.company(asker.orgId);
    const all = yield* drafts.all(asker.orgId);
    const { whole, asleep } = together(company, draft, all, yield* store.kept(asker.orgId));
    const prevBody = touchRev(draft);
    /** As people will meet it. */
    const c = whole.c && asMet(whole.c, asleep, company.details);
    return { draft, company, whole, c, asleep, prevBody };
  });

  const sandboxKey = (asker: Asker, draft: SpaceDraft) =>
    `${asker.orgId}\0${asker.personId}\0${markOf(draft)}`;

  const getOrCreateSandbox = Effect.fn("SpaceStudio.sandbox")(function* (
    asker: Asker,
    draft: SpaceDraft,
    sources: ReadonlyArray<Source>,
    def: Def,
    c: C,
    asleep: ReadonlySet<string>,
    details: CompanyDetails | undefined,
  ) {
    const key = sandboxKey(asker, draft);
    const existing = sandboxes.get(key);
    if (existing !== undefined) {
      sandboxes.delete(key);
      sandboxes.set(key, existing);
      return existing;
    }
    const home = sampleMoney(asker.home);
    const today = asker.today ?? DateTime.formatIsoDateUtc(yield* DateTime.now);
    const shown = cachedStarters.defs.has(draft.space)
      ? { ...def, examples: [sampleStory(today)] }
      : def;
    const { store: pretend, now } = yield* played(
      asker.orgId,
      sources,
      c,
      shown,
      home,
      asleep,
      details,
    );
    const sampleList = extractSamplePeople(shown, c);
    const entry: SandboxEntry = {
      store: pretend,
      now,
      home,
      samplePeople: new Map(
        sampleList.map((one) => [one.id, SAMPLE_PEOPLE.get(one.id) ?? one.name] as const),
      ),
      dirty: false,
    };
    if (sandboxes.size >= MAX_SANDBOXES) {
      const oldest = sandboxes.keys().next().value;
      if (oldest !== undefined) sandboxes.delete(oldest);
    }
    sandboxes.set(key, entry);
    return entry;
  });

  const whoForRole = (
    asker: Asker,
    space: string,
    def: Def,
    c: C,
    role: string | undefined,
  ): Who => {
    if (role === undefined || role === OWNER_ROLE) {
      return { id: asker.personId, owner: true, roles: [] };
    }
    const sample = extractSamplePeople(def, c);
    const personId = pickSamplePerson(def, sample, asker.personId);
    return { id: personId, owner: false, roles: withAlso(c, [heldIn(space, role), role]) };
  };

  const drawingFor = (
    asker: Asker,
    sandbox: SandboxEntry,
    who: Who,
    companyPeople: ReadonlyMap<string, string>,
  ): Drawing => ({
    store: sandbox.store,
    org: asker.orgId,
    who,
    ...clockAt(sandbox.now),
    home: sandbox.home,
    people: (ids) =>
      Effect.succeed(
        new Map(
          ids.map(
            (id) =>
              [id, companyPeople.get(id) ?? sandbox.samplePeople.get(id) ?? capital(id)] as const,
          ),
        ),
      ),
  });

  const companyPeopleMap = (orgId: string) =>
    Effect.map(deps.people(orgId), (all) => new Map(all.map((p) => [p.id, p.name] as const)));

  const starters = Effect.fn("SpaceStudio.starters")(function* (asker: Asker) {
    yield* owners(asker);
    const company = yield* store.company(asker.orgId);
    const keptAll = yield* store.kept(asker.orgId);
    const allDrafts = yield* drafts.all(asker.orgId);
    const liveSpaces = new Set(awakeSources(company).map((one) => one.space));
    const draftSpaces = new Set(
      allDrafts
        .filter(
          (d) =>
            isChanged(d) && !company.sources.some((s) => s.space === d.space && s.body === d.body),
        )
        .map((d) => d.space),
    );
    const archivedSpaces = new Set(keptAll.filter((k) => !k.live && !k.asleep).map((k) => k.space));

    const out: AvalonEngineStarter[] = [];
    for (const source of cachedStarters.sources) {
      const def = cachedStarters.defs.get(source.space);
      if (def === undefined) continue;
      // Only what comes with it that anyone will meet: the rest is nobody's business yet.
      const missing = [...awakeWith(cachedStarters.defs, [source.space])].filter(
        (space) => space !== source.space && !liveSpaces.has(space),
      );
      const status: AvalonEngineStarter["status"] = liveSpaces.has(source.space)
        ? "live"
        : draftSpaces.has(source.space)
          ? "draft"
          : archivedSpaces.has(source.space)
            ? "archived"
            : "available";
      out.push({
        space: source.space,
        name: def.name,
        ...iconPart(def),
        summary: STARTER_WORDS[source.space as (typeof STARTERS)[number]],
        kinds: Object.keys(def.kinds ?? {}).map((k) => manyOf(def, k)),
        roles: offeredIn(def).map(roleWord),
        needs: missing.map((space) => ({
          space,
          name: cachedStarters.defs.get(space)?.name ?? capital(space),
        })),
        status,
      });
    }
    return { starters: out };
  });

  const starterPage = Effect.fn("SpaceStudio.starterPage")(function* (
    asker: Asker,
    input: {
      readonly space: string;
      readonly screen?: string | undefined;
      readonly record?: string | undefined;
      readonly role?: string | undefined;
      readonly country?: string | undefined;
    },
  ) {
    yield* owners(asker);
    const source = cachedStarters.sources.find((s) => s.space === input.space);
    const def = cachedStarters.defs.get(input.space);
    if (source === undefined || def === undefined) {
      return yield* invalid("That ready-made Space isn't available.");
    }
    const depsNeeded = neededDrafts([], source, cachedStarters.sources);
    const previewSources: ReadonlyArray<Source> = [...depsNeeded, source];
    const { c } = compileSources(previewSources);
    const { details } = yield* store.company(asker.orgId);
    const home = sampleMoney(asker.home, input.country);
    const today = asker.today ?? DateTime.formatIsoDateUtc(yield* DateTime.now);
    const shown: Def = { ...def, examples: [sampleStory(today)] };
    const awake = awakeWith(cachedStarters.defs, [source.space]);
    const asleep = new Set(
      previewSources.flatMap((one) => (awake.has(one.space) ? [] : [one.space])),
    );
    const { store: pretend, now } = yield* played(
      asker.orgId,
      previewSources,
      c,
      shown,
      home,
      asleep,
      details,
    );
    const samplePeople = extractSamplePeople(shown, c);
    const roles = rolesForDef(asMet(c, asleep, details), shown, samplePeople, asker.personId);
    const looker = whoForRole(asker, source.space, shown, c, input.role);
    // Lists of what is the person's own would be empty for anybody the story doesn't know.
    const who = looker.owner ? { ...looker, id: SAMPLE_OWNER } : looker;
    const page = yield* drawPage(
      {
        store: pretend,
        org: asker.orgId,
        who,
        ...clockAt(now),
        home,
        people: (ids) =>
          Effect.succeed(
            new Map(ids.map((id) => [id, SAMPLE_PEOPLE.get(id) ?? capital(id)] as const)),
          ),
      },
      {
        space: source.space,
        ...(input.screen === undefined ? {} : { screen: input.screen }),
        ...(input.record === undefined ? {} : { record: input.record }),
      },
    );
    if (page === undefined) {
      const roleName = roles.find((r) => r.id === input.role)?.name ?? "This role";
      return yield* refuse(`${roleName} can't open this screen.`);
    }
    return { page, roles };
  });

  const starterUse = Effect.fn("SpaceStudio.starterUse")(function* (
    asker: Asker,
    input: { readonly space: string },
  ) {
    yield* owners(asker);
    if (!cachedStarters.defs.has(input.space))
      return yield* invalid("That ready-made Space isn't available.");
    const existing = yield* drafts.get(asker.orgId, input.space);
    const company = yield* store.company(asker.orgId);
    const isLeft =
      existing?.brought ||
      company.sources.some((one) => company.asleep.has(one.space) && one.body === existing?.body);
    if (existing !== undefined && !isLeft) return { draftId: input.space, created: [] };
    yield* build.startReady(asker, input.space);
    yield* notify(asker.orgId, input.space);
    return { draftId: input.space, created: [input.space] };
  });

  /** Another owner's tap can move the company or its draft under any step of this one. */
  const ADD_TRIES = 3;
  /**
   * An owner's one tap on a ready-made Space nobody has changed: what the draft page does, for them.
   * It is held to the same check and publishes only the draft that passed it. No tool reaches this.
   */
  const addReadyMade = Effect.fn("SpaceStudio.addReadyMade")(function* (
    asker: Asker,
    input: { readonly space: string },
  ) {
    const { orgId } = asker;
    const { space } = input;
    const name = cachedStarters.defs.get(space)?.name;
    if (name === undefined) return yield* invalid("That ready-made Space isn't available.");
    const company = yield* store.company(orgId);
    // Tapped twice, or its answer was lost.
    if (awakeSources(company).some((one) => one.space === space))
      return { _tag: "added", space } as const;
    const ready = readyMade(company).find((one) => one.space === space);
    if (ready === undefined)
      return yield* invalid(`${name} can't be added beside the Spaces you have.`);
    const was = yield* drafts.get(orgId, space);
    const isTheirs = was !== undefined && !was.brought && was.body !== ready.body;
    if (isTheirs)
      return yield* invalid(`Someone has changed ${name}. Open its draft to publish it.`);
    if (was === undefined || was.brought || company.asleep.has(space))
      yield* build.startReady(asker, space);
    const draft = yield* drafts.get(orgId, space);
    if (draft === undefined) return yield* noDraft;
    // What it can't do without goes live by the same tap, so that has to be unchanged too.
    const all = yield* drafts.all(orgId);
    const changed = together(company, draft, all, yield* store.kept(orgId)).beside.find(isChanged);
    if (changed !== undefined)
      return yield* invalid(
        `${name} needs ${cachedStarters.defs.get(changed.space)?.name ?? capital(changed.space)}, which someone is changing. Publish that draft first.`,
      );
    const last = yield* Stream.runLast(build.check(asker, space));
    const report =
      Option.isSome(last) && last.value._tag === "finished" ? last.value.report : undefined;
    if (report?.result !== "passed") {
      yield* notify(orgId, space);
      return { _tag: "failed", space, name, problems: report?.problems ?? [] } as const;
    }
    // Nobody gets a role by this tap, whoever an agent's card had asked for.
    const asked = yield* build.askToPublish(asker, space, []);
    if (asked.draft.body !== ready.body)
      return yield* invalid(`Someone has changed ${name}. Open its draft to publish it.`);
    yield* build.publish(asker, { draftId: space, checkId: asked.card.checkId });
    yield* notify(orgId, space);
    return { _tag: "added", space } as const;
  });
  // The next try finds what the other tap did, down to the Space being live already.
  const starterAdd = (asker: Asker, input: { readonly space: string }) =>
    owners(asker).pipe(
      Effect.andThen(addReadyMade(asker, input)),
      Effect.retry({
        times: ADD_TRIES - 1,
        while: (error) => error._tag === "AvalonChatError" && error.reason !== "not_allowed",
      }),
    );

  const studio = Effect.fn("SpaceStudio.studio")(function* (
    asker: Asker,
    input: { readonly draftId: string },
  ) {
    const { draft, company, whole, c, asleep, prevBody } = yield* loadDraft(asker, input.draftId);
    const peopleMap = yield* companyPeopleMap(asker.orgId);
    const savedByName = draft.by ? (peopleMap.get(draft.by) ?? capital(draft.by)) : null;
    const savedBy = draft.by && savedByName !== null ? { id: draft.by, name: savedByName } : null;

    let roles: ReadonlyArray<AvalonEngineDraftRole> = [{ id: OWNER_ROLE, name: "Owner", says: [] }];
    let people: ReadonlyArray<{ readonly id: string; readonly name: string }> = [
      ...peopleMap.entries(),
    ].map(([id, name]) => ({ id, name }));
    let sinceLive: ReadonlyArray<string> = [];
    let sinceLast: ReadonlyArray<string> = [];

    if (whole.def !== undefined && c !== undefined) {
      const sample = extractSamplePeople(whole.def, c);
      roles = rolesForDef(c, whole.def, sample, asker.personId);
      const mergedPeople = new Map<string, string>();
      for (const one of sample) mergedPeople.set(one.id, one.name);
      for (const [id, name] of peopleMap) mergedPeople.set(id, name);
      people = [...mergedPeople.entries()].map(([id, name]) => ({ id, name }));

      const held = namedHolders(yield* store.held(asker.orgId), yield* deps.people(asker.orgId));
      const naming = { home: asker.home ?? AVALON_DEFAULT_HOME_CURRENCY };
      const awake = (sources: ReadonlyArray<Source>) => awakeSources({ sources, asleep });
      const liveSource = awakeSources(company).find((s) => s.space === draft.space);
      const liveDef = liveSource ? readBody(draft.space, liveSource.body).def : undefined;
      const liveCompiled =
        liveSource !== undefined
          ? asMet(compileSources(company.sources).c, company.asleep, company.details)
          : undefined;
      if (liveCompiled !== undefined && liveDef !== undefined)
        sinceLive = plainChanges(
          held,
          sideOf(liveCompiled, awakeSources(company)),
          sideOf(c, awake(whole.sources)),
          liveDef,
          whole.def,
          naming,
          draft.typed,
        );

      if (prevBody !== undefined && prevBody !== draft.body) {
        const prevWhole = readWhole(company.sources, { space: draft.space, body: prevBody });
        if (prevWhole.c !== undefined && prevWhole.def !== undefined)
          sinceLast = plainChanges(
            held,
            sideOf(asMet(prevWhole.c, asleep, company.details), awake(prevWhole.sources)),
            sideOf(c, awake(whole.sources)),
            prevWhole.def,
            whole.def,
            naming,
          );
      }
    }

    const box = sandboxes.get(sandboxKey(asker, draft));
    const key = `${asker.orgId}\0${draft.space}`;
    const result: AvalonEngineDraftStudio = {
      draftId: draft.space,
      rev: draft.rev,
      savedBy,
      savedAt: draft.at,
      roles,
      people,
      sinceLive,
      sinceLast,
      sandboxDirty: box?.dirty ?? false,
      viewers: viewersFor(key, asker.personId),
    };
    return result;
  });

  const tryPage = Effect.fn("SpaceStudio.tryPage")(function* (
    asker: Asker,
    input: {
      readonly draftId: string;
      readonly role?: string | undefined;
      readonly screen?: string | undefined;
      readonly record?: string | undefined;
    },
  ) {
    const { draft, company, whole, c, asleep } = yield* loadDraft(asker, input.draftId);
    if (whole.problems.length > 0 || whole.def === undefined || !whole.c || !c) {
      return yield* invalid("Fix the draft's problems to try it.");
    }
    const sandbox = yield* getOrCreateSandbox(
      asker,
      draft,
      whole.sources,
      whole.def,
      whole.c,
      asleep,
      company.details,
    );
    const peopleMap = yield* companyPeopleMap(asker.orgId);
    const who = whoForRole(asker, draft.space, whole.def, c, input.role);
    const page = yield* drawPage(drawingFor(asker, sandbox, who, peopleMap), {
      space: draft.space,
      ...(input.screen === undefined ? {} : { screen: input.screen }),
      ...(input.record === undefined ? {} : { record: input.record }),
    });
    if (page === undefined) {
      const roleName =
        input.role === undefined || input.role === OWNER_ROLE ? "This role" : roleWord(input.role);
      return yield* refuse(`${roleName} can't open this screen.`);
    }
    return page;
  });

  const tryList = Effect.fn("SpaceStudio.tryList")(function* (
    asker: Asker,
    input: AvalonEngineListInput & {
      readonly draftId: string;
      readonly role?: string | undefined;
    },
  ) {
    const { draft, company, whole, c, asleep } = yield* loadDraft(asker, input.draftId);
    if (whole.problems.length > 0 || whole.def === undefined || !whole.c || !c) {
      return yield* invalid("Fix the draft's problems to try it.");
    }
    const sandbox = yield* getOrCreateSandbox(
      asker,
      draft,
      whole.sources,
      whole.def,
      whole.c,
      asleep,
      company.details,
    );
    const peopleMap = yield* companyPeopleMap(asker.orgId);
    const who = whoForRole(asker, draft.space, whole.def, c, input.role);
    const list = yield* drawList(drawingFor(asker, sandbox, who, peopleMap), input);
    if (list === undefined) return yield* refuse("This list isn't open for that role.");
    return list;
  });

  const tryAct = Effect.fn("SpaceStudio.tryAct")(function* (
    asker: Asker,
    input: {
      readonly draftId: string;
      readonly role?: string | undefined;
      readonly requestId: string;
      readonly commands: ReadonlyArray<unknown>;
    },
  ) {
    const { draft, company, whole, c, asleep } = yield* loadDraft(asker, input.draftId);
    if (whole.problems.length > 0 || whole.def === undefined || !whole.c || !c) {
      return yield* invalid("Fix the draft's problems before trying actions.");
    }
    const sandbox = yield* getOrCreateSandbox(
      asker,
      draft,
      whole.sources,
      whole.def,
      whole.c,
      asleep,
      company.details,
    );
    const peopleMap = yield* companyPeopleMap(asker.orgId);
    const who = whoForRole(asker, draft.space, whole.def, c, input.role);
    const outcome = yield* sandbox.store.act(asker.orgId, who, {
      requestId: input.requestId,
      via: "draft-try",
      commands: input.commands as ReadonlyArray<Cmd>,
    });
    const drawing = drawingFor(asker, sandbox, who, peopleMap);
    if ("ok" in outcome) {
      sandbox.dirty = true;
      const done: AvalonEngineActResult = {
        _tag: "done",
        seq: outcome.seq,
        wrote: toldOf(outcome.wrote),
      };
      return done;
    }
    if ("ask" in outcome) {
      const same: AvalonEngineActResult = {
        _tag: "same",
        step: outcome.step,
        like: yield* drawRows(drawing, outcome.ask),
      };
      return same;
    }
    const refused: AvalonEngineActResult = {
      _tag: "refused",
      say: outcome.no,
      step: outcome.step,
      ...(outcome.field === undefined ? {} : { field: outcome.field }),
      fix: yield* drawRows(drawing, outcome.fix ?? []),
    };
    return refused;
  });

  const tryReset = Effect.fn("SpaceStudio.tryReset")(function* (
    asker: Asker,
    input: { readonly draftId: string },
  ) {
    const { draft } = yield* loadDraft(asker, input.draftId);
    sandboxes.delete(sandboxKey(asker, draft));
    return { ok: true as const };
  });

  const pulseOf = Effect.fn("SpaceStudio.pulse")(function* (
    asker: Asker,
    draftId: string,
    key: string,
  ) {
    const draft = yield* drafts.get(asker.orgId, draftId);
    if (draft === undefined || draft.brought) return yield* noDraft;
    const { live, checking, hasCard } = yield* build.pulse(draft);
    const peopleMap = yield* companyPeopleMap(asker.orgId);
    const savedByName = draft.by ? (peopleMap.get(draft.by) ?? capital(draft.by)) : null;
    const pulse: AvalonEngineDraftPulse = {
      rev: draft.rev,
      checking,
      live,
      hasCard,
      savedBy: draft.by && savedByName !== null ? { id: draft.by, name: savedByName } : null,
      savedAt: draft.at,
      viewers: viewersFor(key, asker.personId),
    };
    return pulse;
  });

  const watch = (
    asker: Asker,
    input: { readonly draftId: string },
  ): Stream.Stream<AvalonEngineDraftPulse, AvalonChatError> =>
    Stream.unwrap(
      kept(
        Effect.gen(function* () {
          yield* owners(asker);
          const key = `${asker.orgId}\0${input.draftId}`;
          const peopleMap = yield* companyPeopleMap(asker.orgId);
          const myName = peopleMap.get(asker.personId) ?? capital(asker.personId);
          const ref = yield* bumpOf(key);
          const addViewer = Effect.sync(() => {
            let group = viewers.get(key);
            if (group === undefined) {
              group = new Map();
              viewers.set(key, group);
            }
            const slot = group.get(asker.personId);
            if (slot === undefined)
              group.set(asker.personId, { id: asker.personId, name: myName, count: 1 });
            else slot.count += 1;
          });
          const removeViewer = Effect.sync(() => {
            const group = viewers.get(key);
            const slot = group?.get(asker.personId);
            if (slot !== undefined) {
              slot.count -= 1;
              if (slot.count <= 0) group?.delete(asker.personId);
              if (group?.size === 0) viewers.delete(key);
            }
          });
          yield* addViewer;
          yield* SubscriptionRef.update(ref, (n) => n + 1);
          const ticks = Stream.merge(
            Stream.make(0),
            Stream.merge(
              SubscriptionRef.changes(ref),
              Stream.fromSchedule(Schedule.spaced(WATCH_POLL)),
            ),
          );
          return ticks.pipe(
            Stream.mapEffect(() => kept(pulseOf(asker, input.draftId, key))),
            Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
            Stream.ensuring(
              removeViewer.pipe(Effect.andThen(SubscriptionRef.update(ref, (n) => n + 1))),
            ),
          );
        }),
      ),
    );

  return {
    notify,
    starters: (asker: Asker) => kept(starters(asker)),
    starterPage: (asker: Asker, input: Parameters<typeof starterPage>[1]) =>
      kept(starterPage(asker, input)),
    starterUse: (asker: Asker, input: Parameters<typeof starterUse>[1]) =>
      kept(starterUse(asker, input)),
    starterAdd: (asker: Asker, input: Parameters<typeof starterUse>[1]) =>
      kept(starterAdd(asker, input)),
    studio: (asker: Asker, input: Parameters<typeof studio>[1]) => kept(studio(asker, input)),
    tryPage: (asker: Asker, input: Parameters<typeof tryPage>[1]) => kept(tryPage(asker, input)),
    tryList: (asker: Asker, input: Parameters<typeof tryList>[1]) => kept(tryList(asker, input)),
    tryAct: (asker: Asker, input: Parameters<typeof tryAct>[1]) => kept(tryAct(asker, input)),
    tryReset: (asker: Asker, input: Parameters<typeof tryReset>[1]) => kept(tryReset(asker, input)),
    watch,
  };
};
export type BuildStudio = ReturnType<typeof makeBuildStudio>;
