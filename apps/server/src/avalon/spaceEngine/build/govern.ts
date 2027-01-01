import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineArchived,
  AvalonEngineCard,
  AvalonEngineDraftView,
  AvalonEngineNote,
  AvalonEnginePeople,
  AvalonEngineRole,
  AvalonEngineRoleChange,
  AvalonEngineRoleNeed,
  AvalonEngineVersion,
} from "@t3tools/contracts/avalonEngine";
import * as Effect from "effect/Effect";
import type * as SqlError from "effect/sql/SqlError";

import { awakeSources, awakeWith } from "../asleep.ts";
import { compileSources } from "../company.ts";
import type { Def } from "../lang.ts";
import { iconPart } from "../service/icons.ts";
import { kindWords } from "../service/words.ts";
import { cantAdd, leastFirst, needsOf } from "../roleNeeds.ts";
import { heldIn, offeredIn, withAlso } from "../roles.ts";
import type { Company, HeldRole, RolesGiven, Source, SpaceNote, SpaceStore } from "../types.ts";
import { readBody, type ProblemLine } from "./body.ts";
import type { Asker, DraftState } from "./build.ts";
import { goingBackIn, type DraftStore } from "./drafts.ts";
import { grantsMark, leastOf, usualRole, withoutTwins } from "./grants.ts";
import { roleGlances } from "./roleGlance.ts";
import { roleSays, roleText } from "./roleWords.ts";
import { namedHolders, openedBy, peopleSay } from "./peopleWords.ts";
import { heldNames, partsStay, placed } from "./place.ts";
import { hasPromises, PROMISES, PROMISES_STAYS } from "../promises/builtIn.ts";
import { quietSays, type GoingQuiet, type Quiet } from "../waits/goingQuiet.ts";
import { defsOf, withoutSpace } from "./whole.ts";
import { capital, either, listed, manyOf, roleWord } from "./words.ts";

/** Someone who is or was in the company. */
export type CompanyPerson = {
  readonly id: string;
  readonly name: string;
  readonly owner: boolean;
  /** Still here. Those who left are only named in what they did. */
  readonly here: boolean;
  /** When they came to the company. */
  readonly joined?: number;
};
type GivenBeside = { readonly space: string; readonly version: number; readonly role: string };
export type ManageChange =
  | {
      readonly do: "give_role" | "take_role";
      readonly role: string;
      /** Null for everyone on the team. */
      readonly person: string | null;
      /** Roles of other Spaces given in the same tap, so that this one has something to show. */
      readonly beside?: ReadonlyArray<GivenBeside> | undefined;
    }
  | { readonly do: "move_into"; readonly into: string }
  | { readonly do: "take_out" | "pause" | "resume" | "archive" | "bring_back" };

/** A card that asks an owner for one of these. */
export type Proposed = {
  readonly version: number;
  readonly question: string;
  readonly detail: string;
  readonly yes: string;
  /** What not doing it says, when that is more than "Not now". */
  readonly no?: string;
  /** Roles of other Spaces that were asked for on the same card. */
  readonly also?: ReadonlyArray<GivenBeside>;
  /** Roles of other Spaces it can give in the same tap, or leave out. */
  readonly beside?: {
    readonly yes: string;
    readonly only: string;
    readonly roles: ReadonlyArray<GivenBeside>;
  };
};

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const KEEP_ON = "Keep it running";
/** Whether these reminders stop: they were let go, or there is no list for them to go on from. */
export const isSilenced = (quiet: GoingQuiet | undefined, letGo?: boolean): quiet is GoingQuiet =>
  quiet !== undefined && (letGo === true || quiet.goesOn !== true);
const NO_SPACE = "There is no Space like that here any more.";

/** Tells someone which Spaces they can open now, and whose tap it was. */
export type TellOpened = (input: {
  readonly orgId: string;
  readonly person: string;
  readonly by: string;
  readonly spaces: ReadonlyArray<{ readonly space: string; readonly name: string }>;
}) => Effect.Effect<void>;

type Governing = {
  readonly store: SpaceStore;
  readonly opened?: TellOpened | undefined;
  readonly quiet?: Quiet | undefined;
  readonly drafts: DraftStore;
  readonly engine: string;
  readonly people: (
    orgId: string,
  ) => Effect.Effect<ReadonlyArray<CompanyPerson>, SqlError.SqlError>;
  readonly owners: (asker: Asker) => Effect.Effect<void, AvalonChatError>;
  readonly card: (
    asker: Asker,
    space: string,
  ) => Effect.Effect<AvalonEngineCard | undefined, SqlError.SqlError>;
  readonly saveBack: (
    asker: Asker,
    input: {
      readonly space: string;
      readonly body: string;
      readonly rev: number;
      readonly back: number;
    },
  ) => Effect.Effect<DraftState, AvalonChatError | SqlError.SqlError>;
  readonly view: (state: DraftState) => AvalonEngineDraftView;
};

/** Running a Space once it is published: who may open it, its earlier versions, and putting it away. */
export const makeSpaceGovern = (deps: Governing) => {
  const { store, drafts, owners } = deps;

  const naming = Effect.fn("SpaceGovern.names")(function* (orgId: string) {
    const everyone = yield* deps.people(orgId);
    const names = new Map(everyone.map((one) => [one.id, one.name]));
    const named = (id: string) => ({ id, name: names.get(id) ?? "Someone" });
    return { everyone, named };
  });
  const quietIn = (orgId: string, space: string) =>
    deps.quiet?.with(orgId, space) ?? Effect.undefined;
  const liveSpace = Effect.fn("SpaceGovern.live")(function* (orgId: string, space: string) {
    const company = yield* store.company(orgId);
    const source = awakeSources(company).find((one) => one.space === space);
    const def = source && defsOf([source]).get(space);
    if (source === undefined || def === undefined) return yield* invalid(NO_SPACE);
    if (space === PROMISES && hasPromises(company)) return yield* invalid(PROMISES_STAYS);
    return { company, source, def };
  });

  /** Moves a Space's place, at once. It changes no rule, role or record, so nothing needs checking. */
  const place = Effect.fn("SpaceGovern.place")(function* (
    asker: Asker,
    input: {
      readonly space: string;
      readonly into: string | null;
      readonly at?: number | undefined;
    },
  ) {
    yield* owners(asker);
    const company = yield* store.company(asker.orgId);
    const next = placed(company, input.space, input.into, input.at);
    if (!next.ok) return yield* invalid(next.say);
    const done = yield* store.publish(asker.orgId, {
      sources: next.sources,
      over: company.definition,
      checkId: "place",
      by: asker.personId,
      notes: next.notes,
    });
    if (!done.ok) return yield* invalid(done.say);
    return { into: input.into, was: next.was };
  });

  /** Who can open these Spaces, the first of them named. Roles of one name are given together. */
  const peopleIn = Effect.fn("SpaceGovern.peopleIn")(function* (
    asker: Asker,
    spaces: ReadonlyArray<string>,
  ) {
    const [space] = spaces as [string];
    const { company, source, def } = yield* liveSpace(asker.orgId, space);
    const { everyone, named } = yield* naming(asker.orgId);
    const team = everyone.filter((one) => one.here && !one.owner);
    const here = new Set([null, ...team.map((one) => one.id)]);
    const defs = defsOf(awakeSources(company));
    const asked = awakeSources(company).filter((one) => spaces.includes(one.space));
    const allHeld = (yield* store.held(asker.orgId)).filter((one) => here.has(one.person));
    const held = allHeld.filter((one) => spaces.includes(one.space));
    const { c } = company;
    /** The roles someone has anywhere, or everyone does. */
    const rolesOf = (person: string | null) =>
      allHeld.flatMap((one) =>
        one.person === null || one.person === person ? [heldIn(one.space, one.role)] : [],
      );
    const needsIn = (space: string, role: string) => {
      const needs = needsOf(c, space, role);
      // What shows none of itself is said once: that it can't be added goes without saying.
      const hidden = new Set(needs.flatMap((one) => one.none));
      const adds = Map.groupBy(
        cantAdd(c, space, role).filter((one) => !hidden.has(one.kind)),
        (one) => one.on,
      );
      const all = [
        ...needs,
        ...[...adds.keys()]
          .filter((on) => !needs.some((one) => one.on === on))
          .map((on) => ({ on, none: [], some: [] })),
      ].map((one) => ({ ...one, add: adds.get(one.on)?.map(({ kind }) => kind) ?? [] }));
      return all.flatMap(({ on, none, some, add }): Array<AvalonEngineRoleNeed> => {
        const kinds = [...none, ...some];
        const lacking = (besides: ReadonlyArray<string>) =>
          needsOf(c, space, role, besides).some((one) =>
            [...one.none, ...one.some].some((kind) => kinds.includes(kind)),
          ) ||
          cantAdd(c, space, role, besides).some((one) => one.on === on && add.includes(one.kind));
        const many = (of: ReadonlyArray<string>) => of.map((kind) => manyOf(c.def, kind));
        const keeper = c.kinds[on]!.space;
        const kept = company.sources.find((one) => one.space === keeper)!;
        const people = team.filter((one) => lacking(rolesOf(one.id))).map((one) => one.id);
        const keeps = defs.get(keeper)!;
        const fits = withoutTwins(
          c,
          defs,
          company.asleep,
          offeredIn(keeps, c)
            .filter((one) => !lacking([heldIn(keeper, one)]))
            .map((role) => ({ role, spaces: [keeper] })),
        ).map((one) => one.role);
        const usual = leastOf(
          c,
          fits.map((role) => ({ role, spaces: [keeper] })),
        );
        const choice = leastFirst(c, keeper, on, fits);
        const glances = roleGlances(
          c,
          choice.map((role) => ({ role, parts: [{ space: keeper, role }] })),
        );
        return [
          {
            follow: manyOf(c.def, on),
            ...(none.length ? { none: either(many(none)) } : {}),
            ...(some.length ? { some: listed(many(some)) } : {}),
            ...(add.length ? { add: either(many(add)) } : {}),
            space: keeper,
            name: keeps.name,
            version: kept.version,
            ...(usual === undefined ? {} : { usual }),
            roles: choice.map((one, at) => ({
              role: one,
              name: roleWord(one),
              says: [...roleSays(c, keeper, one)],
              glance: glances[at]!,
            })),
            people,
            everyone: lacking(rolesOf(null)),
          },
        ];
      });
    };
    const partOf = ({ space, version }: { readonly space: string; readonly version: number }) => {
      const own = defs.get(space)!;
      // One that another brings is only shown by itself while somebody was given it by itself.
      const given = Object.keys(own.roles ?? {}).filter((role) =>
        held.some((one) => one.space === space && one.role === role),
      );
      return [...new Set([...offeredIn(own, c), ...given])].map((role) => {
        const needs = needsIn(space, role);
        const says = [...roleSays(c, space, role)];
        const part = { space, name: own.name, version, says, ...(needs.length ? { needs } : {}) };
        return { role, part };
      });
    };
    const every = [
      ...Map.groupBy(
        spaces.flatMap((one) => asked.filter((source) => source.space === one).flatMap(partOf)),
        (one) => one.role,
      ),
    ].map(([role, some]) => ({
      role,
      all: some.map((one) => one.part),
      spaces: some.map((one) => one.part.space),
    }));
    const apart = withoutTwins(c, defs, company.asleep, every);
    const shown = every.filter(
      (one) => apart.includes(one) || held.some((given) => given.role === one.role),
    );
    const glances = roleGlances(
      c,
      shown.map(({ role, spaces: on }) => ({ role, parts: on.map((space) => ({ space, role })) })),
    );
    const roles = shown.map(({ role, all }, at): AvalonEngineRole => {
      const mine = held.filter(
        (one) => one.role === role && all.some((part) => part.space === one.space),
      );
      const givenOf = (found: ReadonlyArray<HeldRole>) => ({
        by: named(found[0]!.by),
        at: found[0]!.at,
        ...(found.length === all.length ? {} : { only: found.map((one) => one.space) }),
      });
      const byPerson = Map.groupBy(mine, (one) => one.person);
      const toAll = byPerson.get(null);
      return {
        role,
        name: roleWord(role),
        in: all,
        glance: glances[at]!,
        ...(toAll === undefined ? {} : { everyone: givenOf(toAll) }),
        people: [...byPerson].flatMap(([person, found]) =>
          person === null ? [] : [{ ...named(person), ...givenOf(found) }],
        ),
      };
    });
    const usual = usualRole(
      c,
      // One that another brings is nobody's to be let in as, though someone may hold it by itself.
      roles.flatMap(({ role, in: all }) => {
        const spaces = all.flatMap((part) =>
          offeredIn(defs.get(part.space)!, c).includes(role) ? [part.space] : [],
        );
        return spaces.length === 0 ? [] : [{ role, spaces }];
      }),
    );
    const stays = (yield* maySleep(asker.orgId, company, space))
      ? undefined
      : whyKept(awakeSources(company), space);
    return {
      space,
      name: def.name,
      version: source.version,
      ...(stays === undefined ? {} : { stays }),
      owners: everyone.filter((one) => one.here && one.owner).map((one) => named(one.id)),
      roles,
      ...(usual === undefined ? {} : { usual }),
      team: team.map((one) => named(one.id)),
    } satisfies AvalonEnginePeople;
  });
  /** A Space, those kept inside it, and any others asked about with it. */
  const together = Effect.fn("SpaceGovern.together")(function* (
    orgId: string,
    {
      space,
      beside,
    }: { readonly space: string; readonly beside?: ReadonlyArray<string> | undefined },
  ) {
    const { company } = yield* liveSpace(orgId, space);
    const defs = defsOf(company.sources);
    const asked = [space, ...(beside ?? [])];
    return [...new Set(asked.flatMap((one) => [one, ...(defs.get(one)?.holds ?? [])]))];
  });
  const people = Effect.fn("SpaceGovern.people")(function* (
    asker: Asker,
    input: { readonly space: string; readonly beside?: ReadonlyArray<string> | undefined },
  ) {
    yield* owners(asker);
    const read = yield* peopleIn(asker, yield* together(asker.orgId, input));
    const quiet = yield* quietIn(asker.orgId, input.space);
    return { ...read, ...(quiet === undefined ? {} : { quiet }) } satisfies AvalonEnginePeople;
  });

  /**
   * What would let one teammate into a Space, each way whole: the exact roles, with whatever they are
   * no use without, and what those give. One way where it is clear what a teammate ordinarily gets,
   * else one for each role, for an owner to choose from. Undefined when there is no such Space, or no
   * such teammate.
   */
  const waysIn = Effect.fn("SpaceGovern.waysIn")(function* (
    orgId: string,
    space: string,
    person: string,
  ) {
    const company = yield* store.company(orgId);
    const { c } = company;
    if (!awakeSources(company).some((one) => one.space === space)) return undefined;
    const read = yield* peopleIn(
      { orgId, personId: person, owner: false },
      yield* together(orgId, { space }),
    );
    const them = read.team.find((one) => one.id === person);
    if (them === undefined) return undefined;
    const holds = (role: AvalonEngineRole, part: string) =>
      [role.everyone, role.people.find((one) => one.id === person)].some(
        (given) => given !== undefined && (given.only === undefined || given.only.includes(part)),
      );
    const offered = read.usual === undefined ? read.roles : [];
    const usual = read.roles.filter((role) => role.role === read.usual);
    const ways = [...usual, ...offered].flatMap((role) => {
      const parts = role.in.filter((part) => !holds(role, part.space));
      // Only what it shows nothing without: one that just shows less is let in all the same.
      const needs = role.in
        .flatMap((part) => part.needs ?? [])
        .filter((need) => need.none !== undefined && need.people.includes(person))
        .map((need) => ({ need, fit: need.roles.find((one) => one.role === need.usual) }));
      // With no clear role to open the rest, nobody could say in one tap what they would get.
      if (needs.some((one) => one.fit === undefined)) return [];
      const gives = [
        ...parts.map((part) => ({ space: part.space, version: part.version, role: role.role })),
        ...needs.map(({ need, fit }) => ({
          space: need.space,
          version: need.version,
          role: fit!.role,
        })),
      ];
      if (gives.length === 0) return [];
      return [
        {
          name: role.name,
          gives,
          says: [
            role.glance,
            ...needs.map(({ need, fit }) => `Opens ${need.name} too: ${fit!.glance}`),
          ].join("\n"),
          mark: grantsMark(c, gives),
        },
      ];
    });
    const isOpen = [...usual, ...offered].some((role) =>
      role.in.every((part) => holds(role, part.space)),
    );
    return {
      spaceName: read.name,
      personName: them.name,
      /** Whether it is clear which: then there is one way at most. */
      isUsual: usual.length > 0,
      hasRoles: read.roles.length > 0,
      isOpen,
      ways: isOpen && offered.length > 0 ? [] : ways,
    };
  });

  /** What one teammate holds in every Space, each with those it keeps. Empty for an owner. */
  const personSpaces = Effect.fn("SpaceGovern.personSpaces")(function* (
    asker: Asker,
    person: string,
  ) {
    yield* owners(asker);
    const them = (yield* deps.people(asker.orgId)).find((one) => one.id === person && one.here);
    if (them === undefined) return yield* invalid("They aren't in this company any more.");
    if (them.owner) return { spaces: [] };
    const awake = awakeSources(yield* store.company(asker.orgId));
    const defs = defsOf(awake.filter((one) => one.space !== PROMISES));
    const kept = new Set([...defs.values()].flatMap((def) => def.holds ?? []));
    const all = yield* Effect.forEach(
      [...defs.keys()].filter((space) => !kept.has(space)),
      (space) =>
        Effect.map(peopleIn(asker, [space, ...(defs.get(space)?.holds ?? [])]), (seen) => ({
          ...seen,
          owners: [],
          team: seen.team.filter((one) => one.id === person),
          roles: seen.roles.map((role) => ({
            ...role,
            people: role.people.filter((one) => one.id === person),
          })),
        })),
    );
    return { spaces: all.filter((one) => one.roles.length > 0) };
  });

  /** Gives and takes roles, all or none, and says who holds what in those Spaces after it. */
  const give = Effect.fn("SpaceGovern.give")(function* (
    asker: Asker,
    /** The versions whose words the owner read. */
    read: ReadonlyArray<{ readonly space: string; readonly version: number }>,
    changes: ReadonlyArray<AvalonEngineRoleChange>,
  ) {
    const spaces = [...new Set(changes.map((one) => one.space))];
    const now = yield* peopleIn(asker, spaces);
    const { everyone, named } = yield* naming(asker.orgId);
    const wanted = new Map<
      string,
      { space: string; person: string | null; gave: Set<string>; took: Set<string> }
    >();
    for (const { space, role, person, has } of changes) {
      const part = now.roles
        .find((one) => one.role === role)
        ?.in.find((one) => one.space === space);
      if (part === undefined) {
        if (has) return yield* invalid("There is no role like that any more. Read it again first.");
        continue;
      }
      if (has && person !== null) {
        const them = everyone.find((one) => one.id === person && one.here);
        if (them === undefined) return yield* invalid("They aren't in this company any more.");
        if (them.owner)
          return yield* invalid(`${them.name} is an owner here and already sees everything.`);
      }
      const known = read.find((one) => one.space === space);
      if (has && known?.version !== part.version)
        return yield* invalid(
          `${part.name} changed since you read what this role may do. Read it again first.`,
        );
      const key = `${space}/${person ?? ""}`;
      const one = wanted.get(key) ?? { space, person, gave: new Set(), took: new Set() };
      (has ? one.gave : one.took).add(role);
      (has ? one.took : one.gave).delete(role);
      wanted.set(key, one);
    }
    const done = yield* store.setRoles(
      asker.orgId,
      [...wanted.values()].map(({ space, person, gave, took }): RolesGiven => {
        const version = read.find((one) => one.space === space)?.version;
        return {
          space,
          person,
          ...(gave.size > 0 && version !== undefined ? { version } : {}),
          roles: (had) => [...had.filter((role) => !took.has(role)), ...gave],
          by: asker.personId,
          asOwner: true,
        };
      }),
    );
    if (!done)
      return yield* invalid(`${now.name} or who is in it changed just now. Read it again first.`);
    const parts = now.roles.flatMap((role) => role.in.map((part) => ({ role, part })));
    const newTo = Map.groupBy(
      [...wanted.values()].filter(
        ({ space, person, gave }) =>
          person !== null &&
          gave.size > 0 &&
          !parts.some(
            ({ role, part }) =>
              part.space === space &&
              (role.everyone !== undefined || role.people.some((one) => one.id === person)),
          ),
      ),
      (one) => one.person!,
    );
    for (const [person, some] of deps.opened === undefined ? [] : newTo)
      yield* deps.opened!({
        orgId: asker.orgId,
        person,
        by: named(asker.personId).name,
        spaces: some.map(({ space }) => ({
          space,
          name: parts.find((one) => one.part.space === space)!.part.name,
        })),
      });
    return yield* peopleIn(asker, spaces);
  });
  const setRoles = Effect.fn("SpaceGovern.setRoles")(function* (
    asker: Asker,
    input: {
      readonly read: ReadonlyArray<{ readonly space: string; readonly version: number }>;
      readonly changes: ReadonlyArray<AvalonEngineRoleChange>;
    },
  ) {
    yield* owners(asker);
    return yield* give(asker, input.read, input.changes);
  });

  const versions = Effect.fn("SpaceGovern.versions")(function* (asker: Asker, space: string) {
    yield* owners(asker);
    const all = yield* store.versions(asker.orgId, space);
    if (all.length === 0) return yield* invalid(NO_SPACE);
    const live = awakeSources(yield* store.company(asker.orgId)).find(
      (one) => one.space === space,
    )?.version;
    const { named } = yield* naming(asker.orgId);
    return {
      name: readBody(space, all[0]!.body).def?.name ?? space,
      versions: all.map(({ version, by, at, why, said, backTo, ready }): AvalonEngineVersion => ({
        version,
        at,
        by: ready?.automatic ? { id: "avalon", name: "Avalon Flow" } : named(by),
        ...(why === null ? {} : { why }),
        says: [...said],
        live: version === live,
        ...(backTo === undefined ? {} : { backTo }),
      })),
    };
  });

  /** An earlier version as a draft. It goes live only as any draft does: checked, then tapped. */
  const goBack = Effect.fn("SpaceGovern.goBack")(function* (
    asker: Asker,
    input: {
      readonly space: string;
      readonly version: number;
      readonly overDraft?: boolean | undefined;
    },
  ) {
    yield* owners(asker);
    const { space, version } = input;
    const { orgId } = asker;
    const all = yield* store.versions(orgId, space);
    const target = all.find((one) => one.version === version);
    if (target === undefined) return yield* invalid("There is no version like that to go back to.");
    const live = awakeSources(yield* store.company(orgId)).find((one) => one.space === space);
    if (live?.body === target.body)
      return yield* invalid("What is live now is the same as that version.");
    const draft = yield* drafts.get(orgId, space);
    if (
      draft !== undefined &&
      input.overDraft !== true &&
      // Once live, or just what is asked for, it is no change that waits.
      ![live ?? all[0], target].some((one) => one?.body === draft.body)
    )
      return yield* invalid(
        "There is a change to this Space that isn't live yet. Going back replaces it.",
      );
    const state = yield* deps.saveBack(asker, {
      space,
      body: target.body,
      // Whatever was read above is what this replaces, not a draft someone saved meanwhile.
      rev: draft?.rev ?? 0,
      back: version,
    });
    if (state.problems.length) return deps.view(state);
    const problems: ReadonlyArray<ProblemLine> = (yield* store.misfits(
      orgId,
      state.sources,
      undefined,
      goingBackIn(state),
    )).map(({ place, say }) => ({ place, say, fits: [] }));
    return deps.view({ ...state, problems });
  });

  const archivedOnes = Effect.fn("SpaceGovern.archivedOnes")(function* (orgId: string) {
    const away = (yield* store.kept(orgId)).filter((one) => one.asleep || !one.live);
    if (away.length === 0) return [];
    const held = yield* store.held(orgId);
    const { everyone, named } = yield* naming(orgId);
    const back = new Set(everyone.filter((one) => one.here && !one.owner).map((one) => one.id));
    const found = yield* Effect.forEach(away, ({ space, version, body, asleep }) =>
      Effect.gen(function* () {
        const { def } = readBody(space, body);
        const has = (role: string) => def?.roles?.[role] !== undefined;
        const noted = (yield* store.notes(orgId, space)).find(({ note }) =>
          asleep ? note.did === "asleep" : note.did === "archived",
        );
        if (asleep && !(noted?.note.did === "asleep" && noted.note.put)) return undefined;
        return {
          space,
          name: def?.name ?? space,
          ...iconPart(def ?? { space, name: space }),
          version,
          at: noted?.at ?? 0,
          by: named(noted?.by ?? ""),
          ...(noted?.note.did === "archived" && noted.note.quiet !== undefined
            ? { quiet: noted.note.quiet }
            : {}),
          everyone: held
            .filter((one) => one.space === space && one.person === null && has(one.role))
            .map((one) => roleWord(one.role)),
          people: held.flatMap(({ person, role, ...one }) =>
            one.space === space && person !== null && back.has(person) && has(role)
              ? [{ ...named(person), role: roleWord(role) }]
              : [],
          ),
        } satisfies AvalonEngineArchived;
      }),
    );
    return found.filter((one) => one !== undefined);
  });
  /**
   * Whether it can go to sleep: it keeps nothing, and no Space people use needs it. Others may still
   * name it, which is what stops an archive.
   */
  const maySleep = Effect.fn("SpaceGovern.maySleep")(function* (
    orgId: string,
    company: Company,
    space: string,
  ) {
    const awake = awakeSources(company);
    const others = awake.flatMap((one) => (one.space === space ? [] : [one.space]));
    if (whyKept(awake, space) === undefined) return false;
    const defs = defsOf(company.sources);
    if (awakeWith(defs, others).has(space)) return false;
    const owner = { id: "", owner: true, roles: [] };
    for (const kind of Object.keys(defs.get(space)?.kinds ?? {}))
      if ((yield* store.list(orgId, owner, { kind, size: 1 }))?.count !== 0) return false;
    return true;
  });
  const archived = Effect.fn("SpaceGovern.archived")(function* (asker: Asker) {
    yield* owners(asker);
    return { spaces: yield* archivedOnes(asker.orgId) };
  });

  /** Why this Space can't be put away while others stand on its kinds; undefined when none do. */
  const whyKept = (sources: Parameters<typeof defsOf>[0], space: string): string | undefined => {
    const defs = defsOf(sources);
    const usedBy = (base: string, def: Def) =>
      def.space === base
        ? []
        : Object.keys(def.uses ?? {}).filter((kind) => defs.get(base)?.kinds[kind] !== undefined);
    const own = defs.get(space);
    const on = [...defs.values()].filter((def) => usedBy(space, def).length > 0);
    if (own === undefined || on.length === 0) return undefined;
    const above = new Set(on.map((def) => def.space));
    for (const base of above)
      for (const def of defs.values()) if (usedBy(base, def).length > 0) above.add(def.space);
    const says = on.map(
      (def) =>
        `${def.name} uses its ${listed(usedBy(space, def).map((kind) => manyOf(own, kind)))}`,
    );
    // When it stands on them in turn, none of them can go first.
    const next = above.has(space)
      ? "They use each other, so pause this one instead."
      : `Archive ${on.length === 1 ? "that one" : "those"} first, or pause this one.`;
    return `${own.name} can't be archived: ${listed(says)}. ${next}`;
  };
  const archive = Effect.fn("SpaceGovern.archive")(function* (
    asker: Asker,
    space: string,
    letGo?: boolean,
  ) {
    yield* owners(asker);
    const { orgId } = asker;
    const { company, source, def } = yield* liveSpace(orgId, space);
    const sleeps = yield* maySleep(orgId, company, space);
    const why = sleeps ? undefined : whyKept(awakeSources(company), space);
    if (why !== undefined) return yield* invalid(why);
    const left = sleeps ? company.sources : withoutSpace(company.sources, space);
    const along = company.sources.filter((one) => one.space !== space && !left.includes(one));
    const { problems } = compileSources(left, false, company.sources);
    if (problems.length)
      return yield* invalid(
        `${def.name} can't be archived: something else needs it. ${problems[0]!.message}`,
      );
    const versions = (some: ReadonlyArray<Source>) =>
      Object.fromEntries(some.map((one) => [one.space, one.version]));
    // One that may sleep keeps no records, so nothing in it is open.
    const quiet = sleeps ? undefined : yield* quietIn(orgId, space);
    const note: SpaceNote = sleeps
      ? { did: "asleep", space, put: true }
      : {
          did: "archived",
          space,
          version: source.version,
          beside: versions(left),
          engine: deps.engine,
          paused: company.paused.has(space),
          ...(along.length ? { asleep: versions(along) } : {}),
          ...(isSilenced(quiet, letGo) ? { quiet: quiet.count } : {}),
        };
    const done = yield* store.publish(orgId, {
      sources: left,
      over: company.definition,
      checkId: "archive",
      by: asker.personId,
      notes: [note],
      letGo,
    });
    if (!done.ok) return yield* invalid(done.say);
    const put = (yield* archivedOnes(orgId)).find((one) => one.space === space);
    return put ?? (yield* invalid(NO_SPACE));
  });

  const bringBack = Effect.fn("SpaceGovern.bringBack")(function* (
    asker: Asker,
    input: { readonly space: string; readonly overDraft?: boolean | undefined },
  ) {
    yield* owners(asker);
    const { orgId } = asker;
    const { space } = input;
    const kept = yield* store.kept(orgId);
    const away = kept.find((one) => one.space === space && (one.asleep || !one.live));
    if (away === undefined) return yield* invalid("That Space isn't archived.");
    const company = yield* store.company(orgId);
    if (away.live) {
      // As it was checked and live all along, with whatever it can't do without.
      const awake = awakeSources(company).map((one) => one.space);
      const woken = [...awakeWith(defsOf(company.sources), [...awake, space])].filter((one) =>
        company.asleep.has(one),
      );
      const done = yield* store.publish(orgId, {
        sources: company.sources,
        over: company.definition,
        checkId: "bring-back",
        by: asker.personId,
        notes: woken.map((one) => ({ did: "woken", space: one, said: [] })),
      });
      if (!done.ok) return yield* invalid(done.say);
      const card = yield* deps.card(asker, space);
      return card === undefined ? yield* invalid(NO_SPACE) : { _tag: "live" as const, space: card };
    }
    const was = (yield* store.notes(orgId, space)).find((one) => one.note.did === "archived")?.note;
    const isTheirs = (one: string) => one !== PROMISES;
    const beside = company.sources.filter((one) => isTheirs(one.space));
    const same =
      was?.did === "archived" &&
      was.engine === deps.engine &&
      was.version === away.version &&
      // One archived before every company had the list still comes back as it was.
      Object.keys(was.beside).filter(isTheirs).length === beside.length &&
      beside.every((one) => was.beside[one.space] === one.version);
    const along = Object.entries(was?.did === "archived" ? (was.asleep ?? {}) : {}).flatMap(
      ([one, version]) =>
        kept.flatMap(({ space, body, ...it }) =>
          space === one && it.version === version && !it.live ? [{ space, version, body }] : [],
        ),
    );
    if (!same) {
      const { version } = away;
      return { _tag: "draft" as const, draft: yield* goBack(asker, { ...input, version }) };
    }
    const { version, body } = away;
    // Exactly what was checked and live before, so only today's records are looked at again.
    const done = yield* store.publish(orgId, {
      sources: [...company.sources, { space, version, body }, ...along],
      over: company.definition,
      checkId: "bring-back",
      by: asker.personId,
      notes: [{ did: "returned", space, version }],
      holds: true,
      ...(was.paused ? { paused: [space] } : {}),
    });
    if (!done.ok) return yield* invalid(done.say);
    const card = yield* deps.card(asker, space);
    return card === undefined ? yield* invalid(NO_SPACE) : { _tag: "live" as const, space: card };
  });

  const notes = Effect.fn("SpaceGovern.notes")(function* (
    asker: Asker,
    input: { readonly space: string; readonly before?: number | undefined },
  ) {
    yield* owners(asker);
    const found = yield* store.notes(asker.orgId, input.space, input.before);
    const { named } = yield* naming(asker.orgId);
    const last = found.at(-1);
    const own = found.some(({ note }) => note.did === "service")
      ? (yield* store.company(asker.orgId)).sources.filter((one) => one.space === input.space)
      : [];
    const kinds = defsOf(own).get(input.space)?.kinds;
    const many = (kind: string) => kindWords(kind, kinds?.[kind]).many;
    return {
      notes: found.map(({ seq, at, by, note }): AvalonEngineNote => ({
        seq,
        at,
        by:
          note.did === "published" && note.ready?.automatic
            ? { id: "avalon", name: "Avalon Flow" }
            : named(by),
        say: noteSays(note, (id) => named(id).name, many),
      })),
      ...(last === undefined || found.length < NOTES_PAGE ? {} : { next: last.seq }),
    };
  });

  /** What giving or taking these roles changes for each person, given all else they and everyone have. */
  const changesFor = Effect.fn("SpaceGovern.changesFor")(function* (
    orgId: string,
    company: Company,
    roles: ReadonlyArray<{ readonly space: string; readonly role: string }>,
    them: CompanyPerson | null,
    has: boolean,
  ) {
    const { c } = company;
    const held = namedHolders(yield* store.held(orgId), yield* deps.people(orgId));
    const person = them?.id ?? null;
    const isAsked = (one: { readonly space: string; readonly role: string }) =>
      roles.some(({ space, role }) => one.space === space && one.role === role);
    const side = { c, def: c.def, spaces: new Set<string>() };
    const { gains, losses, isMore } = peopleSay({
      before: side,
      after: side,
      held,
      now: has
        ? [...held, ...roles.map((one) => ({ ...one, person, name: them?.name ?? "everyone" }))]
        : held.filter((one) => one.person !== person || !isAsked(one)),
    });
    const kinds = openedBy(
      c,
      roles.map(({ space, role }) => heldIn(space, role)),
    );
    const asks = (some: ReadonlyArray<{ readonly space: string; readonly role: string }>) =>
      new Set(
        some.flatMap(({ space, role }) => {
          const all = withAlso(c, [heldIn(space, role)]).map((one) => one.slice(space.length + 1));
          return Object.values(c.kinds)
            .filter(
              (kind) =>
                kind.space === space &&
                kind.waits.some((one) => one.who === undefined && all.includes(one.on)),
            )
            .map((kind) => manyOf(c.def, kind.name));
        }),
      );
    const rest = asks(
      held.filter(
        (one) =>
          (one.person === null || one.person === person) &&
          (has || one.person !== person || !isAsked(one)),
      ),
    );
    const asked = [...asks(roles)].filter((many) => !rest.has(many));
    const besides = held
      .filter((one) => person === null || one.person === null || one.person === person)
      .map(({ space, role }) => heldIn(space, role));
    const who = them?.name ?? "Everyone";
    const stay = person === null && held.some((one) => one.person !== null && isAsked(one));
    return {
      says: [
        ...(has ? (isMore ? gains.map((one) => one.full) : []) : losses.map((one) => one.say)),
        ...(asked.length
          ? [
              has
                ? `${who} will be asked about ${listed(asked)} until someone answers.`
                : stay
                  ? `Only those who still have it will be asked about ${listed(asked)}.`
                  : `${who} will no longer be asked about ${listed(asked)}.`,
            ]
          : []),
      ],
      isBeside: openedBy(c, besides).some((kind) => kinds.includes(kind)),
    };
  });

  /** What a card asks before any of these, in the host's own words. Refused here if it can't be done. */
  const propose = Effect.fn("SpaceGovern.propose")(function* (
    asker: Asker,
    space: string,
    change: ManageChange,
    /** Roles in other Spaces to give the same person on the same card. */
    also: ReadonlyArray<Omit<GivenBeside, "version">> = [],
  ): Effect.fn.Return<Proposed, AvalonChatError | SqlError.SqlError> {
    yield* owners(asker);
    const { orgId } = asker;
    if (change.do === "bring_back") {
      const away = (yield* archivedOnes(orgId)).find((one) => one.space === space);
      if (away === undefined) return yield* invalid("That Space isn't archived.");
      const back = [
        ...away.everyone.map((role) => `Everyone on the team gets ${role} back.`),
        ...away.people.map((one) => `${one.name} gets ${one.role} back.`),
      ];
      return {
        version: away.version,
        question: `Bring ${away.name} back?`,
        detail: ["Its records come back with it.", ...back].join("\n"),
        yes: "Bring back",
      };
    }
    const { company, source, def } = yield* liveSpace(orgId, space);
    const { version } = source;
    if (change.do === "give_role" || change.do === "take_role") {
      const { role } = change;
      const { roles } = yield* peopleIn(asker, [space]);
      const seen = roles.find((one) => one.role === role);
      if (seen === undefined)
        return yield* invalid(
          `${def.name} has no role "${role}". It has ${roles.map((one) => one.role).join(", ") || "none"}.${
            def.holds?.length ? ` Each Space inside it has its own: ${def.holds.join(", ")}.` : ""
          }`,
        );
      const them =
        change.person === null
          ? null
          : (yield* deps.people(orgId)).find((one) => one.id === change.person && one.here);
      if (them === undefined) return yield* invalid("They aren't in this company any more.");
      const who = them === null ? "everyone" : them.name;
      const has =
        them === null ? seen.everyone !== undefined : seen.people.some((one) => one.id === them.id);
      if (change.do === "give_role") {
        if (them?.owner === true)
          return yield* invalid(`${who} is an owner here and already sees everything.`);
        if (has) return yield* invalid(`${capital(who)} already has ${seen.name} in ${def.name}.`);
        const others = yield* Effect.forEach(also, (one) =>
          Effect.gen(function* () {
            const roles = (yield* peopleIn(asker, [one.space])).roles;
            const found = roles.find(({ role }) => role === one.role);
            const [part] = found?.in ?? [];
            if (found === undefined || part === undefined)
              return yield* invalid(
                `${one.space} has no role "${one.role}". It has ${roles.map(({ role }) => role).join(", ") || "none"}.`,
              );
            if (them === null ? found.everyone : found.people.some(({ id }) => id === them.id))
              return yield* invalid(
                `${capital(who)} already has ${found.name} in ${part.name}. Leave it out.`,
              );
            return { found, part };
          }),
        );
        const needs = [seen, ...others.map((one) => one.found)]
          .flatMap((one) => one.in.flatMap((part) => part.needs ?? []))
          .filter((one) => (them === null ? one.everyone : one.people.includes(them.id)))
          // What the same card gives already opens it.
          .filter(
            (one) =>
              !others.some(
                ({ found, part }) =>
                  part.space === one.space && one.roles.some(({ role }) => role === found.role),
              ),
          );
        // Only what the role is no use without: where it just shows less, the card says so.
        const first = [
          ...new Map(
            needs
              .filter((one) => one.none !== undefined || one.add !== undefined)
              .flatMap((one) =>
                one.roles
                  .slice(0, 1)
                  .map((role) => [`${one.space}/${role.role}`, { ...role, in: one }] as const),
              ),
          ).values(),
        ];
        const given = [...seen.in, ...others.map((one) => one.part)];
        const { isBeside, says: moved } = yield* changesFor(
          orgId,
          company,
          [
            { space, role },
            ...others.map((one) => ({ space: one.part.space, role: one.found.role })),
          ],
          them,
          true,
        );
        return {
          version,
          question:
            others.length === 0
              ? `Give ${who} the role ${seen.name} in ${def.name}?`
              : `Give ${who} ${listed([
                  `${seen.name} in ${def.name}`,
                  ...others.map(({ found, part }) => `${found.name} in ${part.name}`),
                ])}?`,
          also: others.map(({ found, part }): GivenBeside => ({
            space: part.space,
            version: part.version,
            role: found.role,
          })),
          ...(first.length === 0
            ? {}
            : {
                beside: {
                  yes: first.length + others.length === 1 ? "Give both" : "Give all",
                  only: others.length === 0 ? `Only ${seen.name}` : "Only what was asked",
                  roles: first.map((one): GivenBeside => ({
                    space: one.in.space,
                    version: one.in.version,
                    role: one.role,
                  })),
                },
              }),
          detail: [
            ...(them === null
              ? [
                  "Everyone on the team now, and anyone who joins later. Agents and guests don't get it.",
                ]
              : []),
            ...needs.map((one) =>
              [
                needSays(one, them === null ? null : them.name),
                ...one.roles
                  .slice(0, 1)
                  .map(
                    (role) =>
                      `With ${role.name} in ${one.name} they see those of the ${one.follow} it opens.`,
                  ),
              ].join(" "),
            ),
            // Beside what they have already, a role's own words would deny what another gives them.
            ...(isBeside
              ? moved.length
                ? moved
                : ["It adds nothing to what they can see and do already."]
              : given.flatMap((part) => roleText(part.says))),
            ...first.flatMap((one) => [
              `${one.name} in ${one.in.name} gives this:`,
              ...roleText(one.says),
            ]),
          ].join("\n"),
          yes: "Give it",
        };
      }
      if (!has)
        return yield* invalid(
          them !== null && seen.everyone !== undefined
            ? `${who} has ${seen.name} because everyone does. Take it from everyone, then give it to some.`
            : `${capital(who)} ${them === null ? "wasn't given" : "doesn't have"} ${seen.name} in ${def.name}.`,
        );
      const { says: lost } = yield* changesFor(orgId, company, [{ space, role }], them, false);
      const keep = [
        ...(them === null && seen.people.length > 0
          ? [
              `${listed(seen.people.map((one) => one.name))} still ${seen.people.length === 1 ? "has" : "have"} it by name.`,
            ]
          : []),
        ...(them !== null && seen.everyone !== undefined
          ? ["They still have it, because everyone does."]
          : [
              ...(lost.length
                ? lost
                : ["Nothing changes in what they see and do: another role gives them the same."]),
              "What they added stays.",
            ]),
      ];
      return {
        version,
        question: `Take ${seen.name} in ${def.name} away from ${who}?`,
        detail: keep.join("\n"),
        yes: "Take away",
      };
    }
    if (change.do === "move_into" || change.do === "take_out") {
      const into = change.do === "move_into" ? change.into : null;
      const next = placed(company, space, into);
      if (!next.ok) return yield* invalid(next.say);
      const names = defsOf(awakeSources(company));
      const same = "Who can open it stays the same, and so do its records.";
      return into === null
        ? {
            version,
            question: `Take ${def.name} out of ${names.get(next.was?.space ?? "")?.name ?? "there"}?`,
            detail: `It gets a row of its own. ${same}`,
            yes: "Take out",
          }
        : {
            version,
            question: `Move ${def.name} into ${names.get(into)?.name ?? into}?`,
            detail: `It becomes a tab there. ${same}`,
            yes: "Move",
          };
    }
    const stay = partsStay(heldNames(company, space));
    if (change.do === "archive") {
      const why = (yield* maySleep(orgId, company, space))
        ? undefined
        : whyKept(awakeSources(company), space);
      if (why !== undefined) return yield* invalid(why);
      const quiet = yield* quietIn(orgId, space);
      return {
        version,
        question: `Archive ${def.name}?`,
        detail: [
          "Nobody can open it until it is brought back. Its records and roles are kept.",
          ...(quiet === undefined ? [] : [quietSays(quiet)]),
          ...(stay === undefined ? [] : [stay]),
        ].join("\n"),
        yes: "Archive",
        ...(quiet === undefined ? {} : { no: KEEP_ON }),
      };
    }
    const pausing = change.do === "pause";
    if (company.paused.has(space) === pausing)
      return yield* invalid(`${def.name} is ${pausing ? "already" : "not"} paused.`);
    const quiet = pausing ? yield* quietIn(orgId, space) : undefined;
    return {
      version,
      question: pausing ? `Pause ${def.name}?` : `Turn ${def.name} back on?`,
      detail: pausing
        ? [
            "People can still read it. Nothing in it changes until an owner turns it back on.",
            ...(quiet === undefined ? [] : [quietSays(quiet)]),
            ...(stay === undefined ? [] : [stay]),
          ].join("\n")
        : "People can change its records again.",
      yes: pausing ? "Pause" : "Turn on",
      ...(quiet === undefined ? {} : { no: KEEP_ON }),
    };
  });

  /** The owner's tap on that card. `version` is the one it was written from. */
  const manage = Effect.fn("SpaceGovern.manage")(function* (
    asker: Asker,
    space: string,
    version: number,
    change: ManageChange,
  ) {
    yield* owners(asker);
    if (change.do === "bring_back") {
      const away = (yield* store.kept(asker.orgId)).find((one) => one.space === space);
      if (away !== undefined && away.version !== version)
        return yield* invalid("That Space changed since this was asked. Ask again.");
      const done = yield* bringBack(asker, { space });
      return done._tag === "live"
        ? { title: `${done.space.name} is back`, text: "Open it from Spaces." }
        : {
            title: "One more step",
            text: "Something beside it changed, so it is checked first. Publish it once it passes.",
          };
    }
    const { company, source, def } = yield* liveSpace(asker.orgId, space);
    if (source.version !== version)
      return yield* invalid(`${def.name} changed since this was asked. Ask again.`);
    if (change.do === "archive") {
      yield* archive(asker, space);
      return { title: `${def.name} is archived`, text: "An owner can bring it back from Spaces." };
    }
    if (change.do === "move_into" || change.do === "take_out") {
      const into = change.do === "move_into" ? change.into : null;
      yield* place(asker, { space, into });
      const host = into === null ? undefined : defsOf(company.sources).get(into)?.name;
      return host === undefined
        ? { title: `${def.name} has its own row`, text: "Open it from Spaces." }
        : { title: `${def.name} is in ${host}`, text: `Open ${host} to find it.` };
    }
    if (!("role" in change)) {
      const paused = change.do === "pause";
      const quiet = paused ? yield* quietIn(asker.orgId, space) : undefined;
      if (
        company.paused.has(space) !== paused &&
        !(yield* store.pause(
          asker.orgId,
          space,
          paused,
          asker.personId,
          isSilenced(quiet) ? quiet.count : undefined,
        ))
      )
        return yield* invalid("Only an owner can change Spaces, so nothing changed.");
      return paused
        ? { title: `${def.name} is paused`, text: "Nothing in it changes until you turn it on." }
        : { title: `${def.name} is on again`, text: "People can change its records." };
    }
    const { role, person } = change;
    const has = change.do === "give_role";
    const beside = change.beside ?? [];
    const now = yield* give(
      asker,
      [{ space, version }, ...beside],
      [{ space, role }, ...beside].map((one) => ({
        space: one.space,
        role: one.role,
        person,
        has,
      })),
    );
    const besides = beside.map(
      (one) => `${roleWord(one.role)} in ${defsOf(company.sources).get(one.space)?.name}`,
    );
    const name =
      person === null
        ? "Everyone"
        : ([...now.team, ...now.owners].find((one) => one.id === person)?.name ?? "They");
    return has
      ? {
          title: "Role given",
          text: `${name} has ${listed([`${roleWord(role)} in ${def.name}`, ...besides])} now.`,
        }
      : {
          title: "Role taken away",
          text:
            person === null
              ? `Only those given ${roleWord(role)} in ${def.name} by name have it now.`
              : `${roleWord(role)} in ${def.name} was taken from ${name}.`,
        };
  });

  return {
    people,
    waysIn,
    personSpaces,
    place,
    setRoles,
    versions,
    goBack,
    archived,
    archive,
    bringBack,
    notes,
    propose,
    manage,
  };
};
/** What a role would leave someone without, or everyone when `name` is null. */
const needSays = (
  { follow, none, some, add, name: keeper, roles }: AvalonEngineRoleNeed,
  name: string | null,
) => {
  const sees = [
    ...(none === undefined ? [] : [`no ${none}`]),
    ...(some === undefined ? [] : [`only the ${some} that aren't linked to one`]),
  ].join(", and ");
  return [
    name === null
      ? `Not everyone can open ${follow} yet, and whoever can't `
      : `${name} can't open ${follow} yet, so they `,
    sees === "" ? `can't add ${add ?? ""}` : `would see ${sees}`,
    ".",
    ...(roles.length === 0 ? [` No role in ${keeper} opens them by itself.`] : []),
  ].join("");
};
/** As many as the store gives at once. */
const NOTES_PAGE = 50;

/** How many it left with no reminders, as its history says it. */
const quieted = ({ quiet }: { readonly quiet?: number }) =>
  quiet === undefined
    ? ""
    : ` Reminders stopped for ${quiet === 1 ? "1 open thing" : `${quiet} open things`}.`;
const noteSays = (
  note: SpaceNote,
  name: (id: string) => string,
  many: (kind: string) => string,
): string => {
  switch (note.did) {
    case "published":
      if (note.ready?.automatic) return `Updated automatically to version ${note.version}.`;
      return note.backTo !== undefined
        ? `Went back to version ${note.backTo}, as version ${note.version}.`
        : note.version === 1
          ? "Published it for the first time."
          : `Published version ${note.version}.`;
    case "archived":
      return `Archived it.${quieted(note)}`;
    case "asleep":
      return note.put ? "Archived it." : "Kept it ready, for when it is wanted.";
    case "woken":
      return "Put it to use.";
    case "returned":
      return "Brought it back.";
    case "paused":
      return `Paused it.${quieted(note)}`;
    case "resumed":
      return "Turned it back on.";
    case "roles": {
      const who = note.person === null ? "everyone" : name(note.person);
      const [gave, took] = [note.gave, note.took].map((roles) => listed(roles.map(roleWord)));
      if (note.left === true) return `${who} left the company and lost ${took}.`;
      return `${[
        ...(gave ? [`Gave ${who} ${gave}`] : []),
        ...(took ? [`Took ${took} from ${who}`] : []),
      ].join(". ")}.`;
    }
    case "service": {
      const list = many(note.kind);
      switch (note.act) {
        case "began":
          return `Began keeping ${list} up to date from ${note.label}.`;
        case "changed":
          return `Changed how ${list} are read from ${note.label}.`;
        case "paused":
          return `Stopped reading ${list} from ${note.label} for now.`;
        case "resumed":
          return `Began reading ${list} from ${note.label} again.`;
        case "ended":
          return `Disconnected ${list} from ${note.label}. What was read stays.`;
        case "removed":
          return `Took out what ${note.label} brought into ${list}.`;
      }
    }
  }
};
