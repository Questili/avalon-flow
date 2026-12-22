import {
  KIN_DEFAULT_HOME_CURRENCY,
  KinChatError,
  type KinEngineActResult,
  type KinEngineDraftPulse,
  type KinEngineDraftRole,
  type KinEngineDraftStudio,
  type KinEngineListInput,
  type KinEngineStarter,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { SqlError } from "effect/sql/SqlError";

import { compileSources } from "../company.ts";
import { iconOf } from "../service/compose.ts";
import type { C, Def } from "../lang.ts";
import { heldIn } from "../roles.ts";
import { makeMemoryStore } from "../service/memoryStore.ts";
import { drawList, drawPage, drawRows, type Drawing } from "../service/pageBuilder.ts";
import { starterSources } from "../starters/starters.ts";
import type { Cmd, Company, Source, SpaceStore, Who } from "../types.ts";
import { readBody, treeOf } from "./body.ts";
import type { Asker, SpaceBuild } from "./build.ts";
import { cardLines, type Naming, type Side } from "./card.ts";
import type { DraftStore, SpaceDraft } from "./drafts.ts";
import type { CompanyPerson } from "./govern.ts";
import type { makeJoinedChecks } from "./joinedChecks.ts";
import { playInto, stepsIn } from "./played.ts";
import { roleSays } from "./roleWords.ts";
import { defsOf, neededDrafts, readWhole } from "./whole.ts";
import { capital, fieldWord, listed, manyOf, roleWord } from "./words.ts";

const checkKeyOf = (
  orgId: string,
  definition: number,
  draft: SpaceDraft,
  beside: ReadonlyArray<SpaceDraft>,
) =>
  JSON.stringify([
    orgId,
    definition,
    `${draft.space}@${draft.rev}`,
    ...beside.map(({ space, rev }) => `${space}@${rev}`),
  ]);

const OWNER_ROLE = "__owner__";
const MAX_SANDBOXES = 48;
const MAX_PREV_BODIES = 128;
const WATCH_POLL = "1500 millis";

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const refuse = (message: string) => new KinChatError({ reason: "not_allowed", message });
const isChatError = (error: unknown): error is KinChatError =>
  typeof error === "object" && error !== null && "_tag" in error && error._tag === "KinChatError";

const kept = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Space studio operation failed", { error: String(error) }),
    ),
    Effect.mapError((error) =>
      isChatError(error)
        ? error
        : new KinChatError({ reason: "unavailable", message: "Spaces are unavailable right now." }),
    ),
  );

type SandboxEntry = {
  readonly store: SpaceStore;
  readonly today: string;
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
): ReadonlyArray<KinEngineDraftRole> => {
  const sampleId = pickSamplePerson(def, samplePeople, fallbackPersonId);
  const ownerRole: KinEngineDraftRole = {
    id: OWNER_ROLE,
    name: "Owner",
    says: ["Sees and can do everything in this Space."],
  };
  const defined = Object.keys(def.roles ?? {}).map((role): KinEngineDraftRole => ({
    id: role,
    name: roleWord(role),
    says: [...roleSays(c, def.space, role)],
    samplePersonId: sampleId,
  }));
  return [ownerRole, ...defined];
};

const starterSummary = (def: Def): string => {
  const kinds = Object.keys(def.kinds ?? {}).map((kind) => manyOf(def, kind).toLowerCase());
  const roleCount = Object.keys(def.roles ?? {}).length;
  const screenCount = Object.keys(def.screens ?? {}).length;
  const tracks = kinds.length > 0 ? `Tracks ${listed(kinds.slice(0, 4))}` : "Ready-made Space";
  const parts: string[] = [];
  if (screenCount > 1) parts.push(`${screenCount} screens`);
  if (roleCount > 0) parts.push(`${roleCount} ${roleCount === 1 ? "role" : "roles"}`);
  return parts.length > 0 ? `${tracks} · ${parts.join(", ")}.` : `${tracks}.`;
};

const structuralDiff = (before: Def | undefined, after: Def): ReadonlyArray<string> => {
  const lines: string[] = [];
  if (before === undefined) {
    const kinds = Object.keys(after.kinds ?? {}).map((k) => manyOf(after, k));
    if (kinds.length > 0) lines.push(`Adds ${listed(kinds)}.`);
    const roles = Object.keys(after.roles ?? {}).map(roleWord);
    if (roles.length > 0) lines.push(`Includes ${listed(roles)} access rules.`);
    const figures = Object.keys(after.figures ?? {}).map((f) => capital(f.replaceAll("_", " ")));
    if (figures.length > 0) lines.push(`Calculates ${listed(figures.slice(0, 4))}.`);
    const screens = Object.keys(after.screens ?? {}).length;
    if (screens > 1) lines.push(`Organised into ${screens} screens.`);
    const itself = Object.keys(after.automations ?? {}).length;
    if (itself > 0) lines.push(`Does ${itself} ${itself === 1 ? "thing" : "things"} by itself.`);
    return lines;
  }
  if (before.name !== after.name) lines.push(`Renamed from "${before.name}" to "${after.name}".`);
  const beforeKinds = before.kinds ?? {};
  const afterKinds = after.kinds ?? {};
  for (const kind of Object.keys(afterKinds)) {
    const label = manyOf(after, kind);
    const prev = beforeKinds[kind];
    if (prev === undefined) {
      lines.push(`Added ${label}.`);
      continue;
    }
    const now = afterKinds[kind]!;
    const addedFields = Object.keys(now.fields ?? {}).filter((f) => !(f in (prev.fields ?? {})));
    const removedFields = Object.keys(prev.fields ?? {}).filter((f) => !(f in (now.fields ?? {})));
    if (addedFields.length > 0)
      lines.push(
        `Added ${listed(addedFields.slice(0, 3).map((f) => fieldWord(after, kind, f)))} to ${label}.`,
      );
    if (removedFields.length > 0)
      lines.push(
        `Removed ${listed(removedFields.slice(0, 3).map((f) => fieldWord(before, kind, f)))} from ${label}.`,
      );
    const addedStages = Object.keys(now.stages ?? {}).filter((s) => !(s in (prev.stages ?? {})));
    const removedStages = Object.keys(prev.stages ?? {}).filter((s) => !(s in (now.stages ?? {})));
    if (addedStages.length > 0)
      lines.push(
        `Added ${listed(addedStages.slice(0, 3).map((s) => s.replaceAll("_", " ")))} step to ${label}.`,
      );
    if (removedStages.length > 0)
      lines.push(
        `Removed ${listed(removedStages.slice(0, 3).map((s) => s.replaceAll("_", " ")))} step from ${label}.`,
      );
    const addedRules = Object.keys(now.rules ?? {}).filter((r) => !(r in (prev.rules ?? {})));
    const removedRules = Object.keys(prev.rules ?? {}).filter((r) => !(r in (now.rules ?? {})));
    if (addedRules.length > 0)
      lines.push(
        `Added ${addedRules.length} ${addedRules.length === 1 ? "rule" : "rules"} on ${label}.`,
      );
    if (removedRules.length > 0)
      lines.push(
        `Removed ${removedRules.length} ${removedRules.length === 1 ? "rule" : "rules"} on ${label}.`,
      );
  }
  for (const kind of Object.keys(beforeKinds)) {
    if (!(kind in afterKinds)) lines.push(`Removed ${manyOf(before, kind)}.`);
  }
  const addedRoles = Object.keys(after.roles ?? {}).filter((r) => !(r in (before.roles ?? {})));
  const removedRoles = Object.keys(before.roles ?? {}).filter((r) => !(r in (after.roles ?? {})));
  if (addedRoles.length > 0) lines.push(`Added ${listed(addedRoles.map(roleWord))} role.`);
  if (removedRoles.length > 0) lines.push(`Removed ${listed(removedRoles.map(roleWord))} role.`);
  const addedFigures = Object.keys(after.figures ?? {}).filter(
    (f) => !(f in (before.figures ?? {})),
  );
  if (addedFigures.length > 0)
    lines.push(
      `Added ${listed(addedFigures.slice(0, 3).map((f) => capital(f.replaceAll("_", " "))))} figure.`,
    );
  const addedScreens = Object.keys(after.screens ?? {}).filter(
    (s) => !(s in (before.screens ?? {})),
  );
  if (addedScreens.length > 0)
    lines.push(
      `Added ${listed(addedScreens.slice(0, 3).map((s) => capital(s.replaceAll("_", " "))))} screen.`,
    );
  return lines;
};

const plainChanges = (
  beforeSide: Side | undefined,
  afterSide: Side,
  beforeDef: Def | undefined,
  afterDef: Def,
  naming: Naming,
): ReadonlyArray<string> => {
  const fromCard =
    beforeSide !== undefined
      ? cardLines({ before: beforeSide, after: afterSide, look: [], naming }).flat()
      : [];
  const fromStructure = structuralDiff(beforeDef, afterDef);
  const merged = [...new Set([...fromCard, ...fromStructure])];
  return merged.slice(0, 8);
};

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
    { readonly rev: number; readonly body: string; readonly prevBody?: string }
  >();
  const viewers = new Map<string, Map<string, ViewerSlot>>();
  const bumps = new Map<string, SubscriptionRef.SubscriptionRef<number>>();

  const cachedStarters = (() => {
    const sources = starterSources();
    const defs = defsOf(sources);
    return { sources, defs };
  })();

  const touchRev = (orgId: string, space: string, rev: number, body: string) => {
    const key = `${orgId}\0${space}`;
    const had = revHistory.get(key);
    if (had === undefined) {
      if (revHistory.size >= MAX_PREV_BODIES) {
        const oldest = revHistory.keys().next().value;
        if (oldest !== undefined) revHistory.delete(oldest);
      }
      revHistory.set(key, { rev, body });
      return undefined;
    }
    if (had.rev !== rev) {
      revHistory.set(key, { rev, body, prevBody: had.body });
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
    if (draft === undefined) return yield* invalid("There is no draft of that Space.");
    const company = yield* store.company(asker.orgId);
    const beside = neededDrafts(company.sources, draft, yield* drafts.all(asker.orgId));
    const keptVersions = yield* store.kept(asker.orgId);
    const last = new Map(keptVersions.map((one) => [one.space, one.version]));
    const whole = readWhole(company.sources, draft, beside, last);
    const prevBody = touchRev(asker.orgId, draft.space, draft.rev, draft.body);
    return { draft, company, beside, whole, prevBody };
  });

  const sandboxKey = (asker: Asker, draft: SpaceDraft) =>
    `${asker.orgId}\0${asker.personId}\0${draft.space}\0${draft.rev}`;

  const getOrCreateSandbox = Effect.fn("SpaceStudio.sandbox")(function* (
    asker: Asker,
    draft: SpaceDraft,
    sources: ReadonlyArray<Source>,
    def: Def,
    c: C,
  ) {
    const key = sandboxKey(asker, draft);
    const existing = sandboxes.get(key);
    if (existing !== undefined) {
      sandboxes.delete(key);
      sandboxes.set(key, existing);
      return existing;
    }
    const today = (def.examples?.at(-1)?.today ?? "2026-01-01").slice(0, 10);
    const home = asker.home ?? KIN_DEFAULT_HOME_CURRENCY;
    const pretend = makeMemoryStore({ sources, today: () => today, home });
    yield* playInto(pretend, asker.orgId, def, home);
    const sampleList = extractSamplePeople(def, c);
    const entry: SandboxEntry = {
      store: pretend,
      today,
      home,
      samplePeople: new Map(sampleList.map((one) => [one.id, one.name] as const)),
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
    return { id: personId, owner: false, roles: [heldIn(space, role), role] };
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
    today: sandbox.today,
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
    const liveSpaces = new Set(company.sources.map((one) => one.space));
    const draftSpaces = new Set(
      allDrafts
        .filter((d) => !company.sources.some((s) => s.space === d.space && s.body === d.body))
        .map((d) => d.space),
    );
    const archivedSpaces = new Set(keptAll.filter((k) => !k.live).map((k) => k.space));

    const out: KinEngineStarter[] = [];
    for (const source of cachedStarters.sources) {
      const def = cachedStarters.defs.get(source.space);
      if (def === undefined) continue;
      const missing = neededDrafts(company.sources, source, cachedStarters.sources).filter(
        (dep) => !liveSpaces.has(dep.space),
      );
      const status: KinEngineStarter["status"] = liveSpaces.has(source.space)
        ? "live"
        : draftSpaces.has(source.space)
          ? "draft"
          : archivedSpaces.has(source.space)
            ? "archived"
            : "available";
      out.push({
        space: source.space,
        name: def.name,
        ...(iconOf(def) === undefined ? {} : { icon: iconOf(def) }),
        summary: starterSummary(def),
        kinds: Object.keys(def.kinds ?? {}).map((k) => manyOf(def, k)),
        roles: Object.keys(def.roles ?? {}).map(roleWord),
        needs: missing.map((dep) => ({
          space: dep.space,
          name: cachedStarters.defs.get(dep.space)?.name ?? capital(dep.space),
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
    const today = (def.examples?.at(-1)?.today ?? "2026-01-01").slice(0, 10);
    const home = asker.home ?? KIN_DEFAULT_HOME_CURRENCY;
    const pretend = makeMemoryStore({ sources: previewSources, today: () => today, home });
    yield* playInto(pretend, asker.orgId, def, home);
    const samplePeople = extractSamplePeople(def, c);
    const roles = rolesForDef(c, def, samplePeople, asker.personId);
    const who = whoForRole(asker, source.space, def, c, input.role);
    const peopleNames = new Map(samplePeople.map((one) => [one.id, one.name] as const));
    const page = yield* drawPage(
      {
        store: pretend,
        org: asker.orgId,
        who,
        today,
        home,
        people: (ids) =>
          Effect.succeed(
            new Map(ids.map((id) => [id, peopleNames.get(id) ?? capital(id)] as const)),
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
    const source = cachedStarters.sources.find((s) => s.space === input.space);
    if (source === undefined) return yield* invalid("That ready-made Space isn't available.");
    const company = yield* store.company(asker.orgId);
    const liveSpaces = new Set(company.sources.map((one) => one.space));
    const depsNeeded = neededDrafts(company.sources, source, cachedStarters.sources);
    const created: string[] = [];
    for (const one of [...depsNeeded, source]) {
      if (liveSpaces.has(one.space) && one.space !== source.space) continue;
      const existing = yield* drafts.get(asker.orgId, one.space);
      if (existing !== undefined && one.space !== source.space) continue;
      if (existing === undefined) {
        yield* build.draftSave(asker, { space: one.space, body: one.body });
        created.push(one.space);
        yield* notify(asker.orgId, one.space);
      }
    }
    return { draftId: source.space, created };
  });

  const studio = Effect.fn("SpaceStudio.studio")(function* (
    asker: Asker,
    input: { readonly draftId: string },
  ) {
    const { draft, company, whole, prevBody } = yield* loadDraft(asker, input.draftId);
    const peopleMap = yield* companyPeopleMap(asker.orgId);
    const savedByName = draft.by ? (peopleMap.get(draft.by) ?? capital(draft.by)) : null;
    const savedBy = draft.by && savedByName !== null ? { id: draft.by, name: savedByName } : null;

    let roles: ReadonlyArray<KinEngineDraftRole> = [
      { id: OWNER_ROLE, name: "Owner", says: ["Sees and can do everything in this Space."] },
    ];
    let people: ReadonlyArray<{ readonly id: string; readonly name: string }> = [
      ...peopleMap.entries(),
    ].map(([id, name]) => ({ id, name }));
    let sinceLive: ReadonlyArray<string> = [];
    let sinceLast: ReadonlyArray<string> = [];

    if (whole.def !== undefined && whole.c !== undefined) {
      const sample = extractSamplePeople(whole.def, whole.c);
      roles = rolesForDef(whole.c, whole.def, sample, asker.personId);
      const mergedPeople = new Map<string, string>();
      for (const one of sample) mergedPeople.set(one.id, one.name);
      for (const [id, name] of peopleMap) mergedPeople.set(id, name);
      people = [...mergedPeople.entries()].map(([id, name]) => ({ id, name }));

      const naming = { home: asker.home ?? KIN_DEFAULT_HOME_CURRENCY };
      const liveSource = company.sources.find((s) => s.space === draft.space);
      const liveDef = liveSource ? readBody(draft.space, liveSource.body).def : undefined;
      const liveCompiled = liveSource !== undefined ? compileSources(company.sources).c : undefined;
      sinceLive = plainChanges(
        liveCompiled !== undefined ? { c: liveCompiled, def: liveCompiled.def } : undefined,
        { c: whole.c, def: whole.c.def },
        liveDef,
        whole.def,
        naming,
      );

      if (prevBody !== undefined && prevBody !== draft.body) {
        const prevWhole = readWhole(company.sources, { space: draft.space, body: prevBody });
        sinceLast = plainChanges(
          prevWhole.c !== undefined ? { c: prevWhole.c, def: prevWhole.c.def } : undefined,
          { c: whole.c, def: whole.c.def },
          prevWhole.def,
          whole.def,
          naming,
        );
      }
    }

    const box = sandboxes.get(sandboxKey(asker, draft));
    const key = `${asker.orgId}\0${draft.space}`;
    const result: KinEngineDraftStudio = {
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
    const { draft, whole } = yield* loadDraft(asker, input.draftId);
    if (whole.problems.length > 0 || whole.def === undefined || whole.c === undefined) {
      return yield* invalid("Fix the draft's problems to try it.");
    }
    const sandbox = yield* getOrCreateSandbox(asker, draft, whole.sources, whole.def, whole.c);
    const peopleMap = yield* companyPeopleMap(asker.orgId);
    const who = whoForRole(asker, draft.space, whole.def, whole.c, input.role);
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
    input: KinEngineListInput & {
      readonly draftId: string;
      readonly role?: string | undefined;
    },
  ) {
    const { draft, whole } = yield* loadDraft(asker, input.draftId);
    if (whole.problems.length > 0 || whole.def === undefined || whole.c === undefined) {
      return yield* invalid("Fix the draft's problems to try it.");
    }
    const sandbox = yield* getOrCreateSandbox(asker, draft, whole.sources, whole.def, whole.c);
    const peopleMap = yield* companyPeopleMap(asker.orgId);
    const who = whoForRole(asker, draft.space, whole.def, whole.c, input.role);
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
    const { draft, whole } = yield* loadDraft(asker, input.draftId);
    if (whole.problems.length > 0 || whole.def === undefined || whole.c === undefined) {
      return yield* invalid("Fix the draft's problems before trying actions.");
    }
    const sandbox = yield* getOrCreateSandbox(asker, draft, whole.sources, whole.def, whole.c);
    const peopleMap = yield* companyPeopleMap(asker.orgId);
    const who = whoForRole(asker, draft.space, whole.def, whole.c, input.role);
    const outcome = yield* sandbox.store.act(asker.orgId, who, {
      requestId: input.requestId,
      via: "draft-try",
      commands: input.commands as ReadonlyArray<Cmd>,
    });
    const drawing = drawingFor(asker, sandbox, who, peopleMap);
    if ("ok" in outcome) {
      sandbox.dirty = true;
      const done: KinEngineActResult = { _tag: "done", seq: outcome.seq, wrote: outcome.wrote };
      return done;
    }
    if ("ask" in outcome) {
      const same: KinEngineActResult = {
        _tag: "same",
        step: outcome.step,
        like: yield* drawRows(drawing, outcome.ask),
      };
      return same;
    }
    const refused: KinEngineActResult = {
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
    if (draft === undefined) return yield* invalid("There is no draft of that Space.");
    const company: Company = yield* store.company(asker.orgId);
    const beside = neededDrafts(company.sources, draft, yield* drafts.all(asker.orgId));
    const live = company.sources.some(
      (one) => one.space === draft.space && one.body === draft.body,
    );
    const checkKey = checkKeyOf(draft.orgId, company.definition, draft, beside);
    const checking = deps.checks?.isRunning(checkKey) ?? false;
    const asked = draft.asked;
    const hasCard =
      asked !== undefined &&
      draft.check !== undefined &&
      draft.check.rev === draft.rev &&
      draft.check.definition === company.definition &&
      asked.checkId === draft.check.checkId &&
      asked.cards.some((card) => !asked.tapped.includes(card.checkId));
    const peopleMap = yield* companyPeopleMap(asker.orgId);
    const savedByName = draft.by ? (peopleMap.get(draft.by) ?? capital(draft.by)) : null;
    const pulse: KinEngineDraftPulse = {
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
  ): Stream.Stream<KinEngineDraftPulse, KinChatError> =>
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
    studio: (asker: Asker, input: Parameters<typeof studio>[1]) => kept(studio(asker, input)),
    tryPage: (asker: Asker, input: Parameters<typeof tryPage>[1]) => kept(tryPage(asker, input)),
    tryList: (asker: Asker, input: Parameters<typeof tryList>[1]) => kept(tryList(asker, input)),
    tryAct: (asker: Asker, input: Parameters<typeof tryAct>[1]) => kept(tryAct(asker, input)),
    tryReset: (asker: Asker, input: Parameters<typeof tryReset>[1]) => kept(tryReset(asker, input)),
    watch,
  };
};
export type BuildStudio = ReturnType<typeof makeBuildStudio>;
