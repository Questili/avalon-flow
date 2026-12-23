import {
  AvalonChatError,
  type AvalonEngineArchived,
  type AvalonEngineCard,
  type AvalonEngineDraftView,
  type AvalonEngineNote,
  type AvalonEnginePeople,
  type AvalonEngineVersion,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { compileSources } from "../company.ts";
import type { Def } from "../lang.ts";
import { iconPart } from "../service/icons.ts";
import type { SpaceNote, SpaceStore } from "../types.ts";
import { readBody, type ProblemLine } from "./body.ts";
import type { Asker, DraftState } from "./build.ts";
import type { DraftStore } from "./drafts.ts";
import { roleSays } from "./roleWords.ts";
import { heldNames, partsStay, placed } from "./place.ts";
import { defsOf } from "./whole.ts";
import { listed, manyOf, roleWord } from "./words.ts";

/** Someone who is or was in the company. */
export type CompanyPerson = {
  readonly id: string;
  readonly name: string;
  readonly owner: boolean;
  /** Still here. Those who left are only named in what they did. */
  readonly here: boolean;
};
export type ManageChange =
  | { readonly do: "give_role" | "take_role"; readonly role: string; readonly person: string }
  | { readonly do: "move_into"; readonly into: string }
  | { readonly do: "take_out" | "pause" | "resume" | "archive" | "bring_back" };

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const NO_SPACE = "There is no Space like that here any more.";

type Governing = {
  readonly store: SpaceStore;
  readonly drafts: DraftStore;
  readonly engine: string;
  readonly people: (orgId: string) => Effect.Effect<ReadonlyArray<CompanyPerson>, SqlError>;
  readonly owners: (asker: Asker) => Effect.Effect<void, AvalonChatError>;
  readonly card: (
    asker: Asker,
    space: string,
  ) => Effect.Effect<AvalonEngineCard | undefined, SqlError>;
  readonly saveBack: (
    asker: Asker,
    input: {
      readonly space: string;
      readonly body: string;
      readonly rev: number;
      readonly back: number;
    },
  ) => Effect.Effect<DraftState, AvalonChatError | SqlError>;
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
  const liveSpace = Effect.fn("SpaceGovern.live")(function* (orgId: string, space: string) {
    const company = yield* store.company(orgId);
    const source = company.sources.find((one) => one.space === space);
    const def = source && defsOf([source]).get(space);
    if (source === undefined || def === undefined) return yield* invalid(NO_SPACE);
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

  const people = Effect.fn("SpaceGovern.people")(function* (asker: Asker, space: string) {
    yield* owners(asker);
    const { company, source, def } = yield* liveSpace(asker.orgId, space);
    const { everyone, named } = yield* naming(asker.orgId);
    const team = everyone.filter((one) => one.here && !one.owner);
    const held = (yield* store.held(asker.orgId)).filter(
      (one) => one.space === space && team.some((person) => person.id === one.person),
    );
    const stays = whyKept(company.sources, space);
    return {
      space,
      name: def.name,
      version: source.version,
      ...(stays === undefined ? {} : { stays }),
      owners: everyone.filter((one) => one.here && one.owner).map((one) => named(one.id)),
      roles: Object.keys(def.roles ?? {}).map((role) => ({
        role,
        name: roleWord(role),
        says: roleSays(company.c, space, role),
        people: held
          .filter((one) => one.role === role)
          .map(({ person, by, at }) => ({ ...named(person), by: named(by), at })),
      })),
      team: team.map((one) => named(one.id)),
    } satisfies AvalonEnginePeople;
  });

  const setRole = Effect.fn("SpaceGovern.setRole")(function* (
    asker: Asker,
    input: {
      readonly space: string;
      /** The version whose words the owner read. */
      readonly version: number;
      readonly role: string;
      readonly person: string;
      readonly has: boolean;
    },
  ) {
    yield* owners(asker);
    const { space, role, person, has } = input;
    const { source, def } = yield* liveSpace(asker.orgId, space);
    if (has) {
      if (source.version !== input.version)
        return yield* invalid(
          `${def.name} changed since you read what this role may do. Read it again first.`,
        );
      if (def.roles?.[role] === undefined)
        return yield* invalid(`${def.name} has no role like that any more.`);
      const { everyone } = yield* naming(asker.orgId);
      const them = everyone.find((one) => one.id === person && one.here);
      if (them === undefined) return yield* invalid("They aren't in this company any more.");
      if (them.owner)
        return yield* invalid(`${them.name} is an owner here and already sees everything.`);
    }
    const done = yield* store.setRoles(asker.orgId, {
      space,
      person,
      ...(has ? { version: input.version } : {}),
      roles: (had) => (has ? [...had, role] : had.filter((one) => one !== role)),
      by: asker.personId,
    });
    if (!done)
      return yield* invalid(`${def.name} or who is in it changed just now. Read it again first.`);
    return yield* people(asker, space);
  });

  const versions = Effect.fn("SpaceGovern.versions")(function* (asker: Asker, space: string) {
    yield* owners(asker);
    const all = yield* store.versions(asker.orgId, space);
    if (all.length === 0) return yield* invalid(NO_SPACE);
    const { sources } = yield* store.company(asker.orgId);
    const live = sources.find((one) => one.space === space)?.version;
    const { named } = yield* naming(asker.orgId);
    return {
      name: readBody(space, all[0]!.body).def?.name ?? space,
      versions: all.map(({ version, by, at, why, said, backTo }): AvalonEngineVersion => ({
        version,
        at,
        by: named(by),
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
    const { sources } = yield* store.company(orgId);
    const live = sources.find((one) => one.space === space);
    if (live?.body === target.body)
      return yield* invalid("What is live now is the same as that version.");
    const draft = yield* drafts.get(orgId, space);
    if (
      draft !== undefined &&
      input.overDraft !== true &&
      !all.some((one) => one.body === draft.body)
    )
      return yield* invalid(
        "There is a draft of this Space that isn't live yet. Going back replaces it.",
      );
    const state = yield* deps.saveBack(asker, {
      space,
      body: target.body,
      // Whatever was read above is what this replaces, not a draft someone saved meanwhile.
      rev: draft?.rev ?? 0,
      back: version,
    });
    if (state.problems.length) return deps.view(state);
    const problems: ReadonlyArray<ProblemLine> = (yield* store.misfits(orgId, state.sources)).map(
      ({ place, say }) => ({ place, say, fits: [] }),
    );
    return deps.view({ ...state, problems });
  });

  const archivedOnes = Effect.fn("SpaceGovern.archivedOnes")(function* (orgId: string) {
    const away = (yield* store.kept(orgId)).filter((one) => !one.live);
    if (away.length === 0) return [];
    const held = yield* store.held(orgId);
    const { everyone, named } = yield* naming(orgId);
    const back = new Set(everyone.filter((one) => one.here && !one.owner).map((one) => one.id));
    return yield* Effect.forEach(away, ({ space, version, body }) =>
      Effect.gen(function* () {
        const { def } = readBody(space, body);
        const noted = (yield* store.notes(orgId, space)).find((one) => one.note.did === "archived");
        return {
          space,
          name: def?.name ?? space,
          ...iconPart(def ?? { space, name: space }),
          version,
          at: noted?.at ?? 0,
          by: named(noted?.by ?? ""),
          people: held
            .filter(
              (one) =>
                one.space === space && back.has(one.person) && def?.roles?.[one.role] !== undefined,
            )
            .map((one) => ({ ...named(one.person), role: roleWord(one.role) })),
        } satisfies AvalonEngineArchived;
      }),
    );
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
  const archive = Effect.fn("SpaceGovern.archive")(function* (asker: Asker, space: string) {
    yield* owners(asker);
    const { orgId } = asker;
    const { company, source, def } = yield* liveSpace(orgId, space);
    const why = whyKept(company.sources, space);
    if (why !== undefined) return yield* invalid(why);
    const left = company.sources.filter((one) => one.space !== space);
    const { problems } = compileSources(left);
    if (problems.length)
      return yield* invalid(
        `${def.name} can't be archived: something else needs it. ${problems[0]!.message}`,
      );
    const note: SpaceNote = {
      did: "archived",
      space,
      version: source.version,
      beside: Object.fromEntries(left.map((one) => [one.space, one.version])),
      engine: deps.engine,
      paused: company.paused.has(space),
    };
    const done = yield* store.publish(orgId, {
      sources: left,
      over: company.definition,
      checkId: "archive",
      by: asker.personId,
      notes: [note],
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
    const away = (yield* store.kept(orgId)).find((one) => one.space === space && !one.live);
    if (away === undefined) return yield* invalid("That Space isn't archived.");
    const company = yield* store.company(orgId);
    const was = (yield* store.notes(orgId, space)).find((one) => one.note.did === "archived")?.note;
    const same =
      was?.did === "archived" &&
      was.engine === deps.engine &&
      was.version === away.version &&
      Object.keys(was.beside).length === company.sources.length &&
      company.sources.every((one) => was.beside[one.space] === one.version);
    if (!same) {
      const { version } = away;
      return { _tag: "draft" as const, draft: yield* goBack(asker, { ...input, version }) };
    }
    const { version, body } = away;
    // Exactly what was checked and live before, so only today's records are looked at again.
    const done = yield* store.publish(orgId, {
      sources: [...company.sources, { space, version, body }],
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
    return {
      notes: found.map(({ seq, at, by, note }): AvalonEngineNote => ({
        seq,
        at,
        by: named(by),
        say: noteSays(note, (id) => named(id).name),
      })),
      ...(last === undefined || found.length < NOTES_PAGE ? {} : { next: last.seq }),
    };
  });

  /** What a card asks before any of these, in the host's own words. Refused here if it can't be done. */
  const propose = Effect.fn("SpaceGovern.propose")(function* (
    asker: Asker,
    space: string,
    change: ManageChange,
  ) {
    yield* owners(asker);
    const { orgId } = asker;
    if (change.do === "bring_back") {
      const away = (yield* archivedOnes(orgId)).find((one) => one.space === space);
      if (away === undefined) return yield* invalid("That Space isn't archived.");
      const back = away.people.map((one) => `${one.name} gets ${one.role} back.`);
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
      const seen = (yield* people(asker, space)).roles.find((one) => one.role === role);
      if (seen === undefined)
        return yield* invalid(
          `${def.name} has no role "${role}". It has ${Object.keys(def.roles ?? {}).join(", ") || "none"}.`,
        );
      const them = (yield* deps.people(orgId)).find((one) => one.id === change.person && one.here);
      if (them === undefined) return yield* invalid("They aren't in this company any more.");
      const has = seen.people.some((one) => one.id === them.id);
      if (change.do === "give_role") {
        if (them.owner)
          return yield* invalid(`${them.name} is an owner here and already sees everything.`);
        if (has) return yield* invalid(`${them.name} already has ${seen.name} in ${def.name}.`);
        return {
          version,
          question: `Give ${them.name} the role ${seen.name} in ${def.name}?`,
          detail: seen.says.join("\n"),
          yes: "Give it",
        };
      }
      if (!has) return yield* invalid(`${them.name} doesn't have ${seen.name} in ${def.name}.`);
      return {
        version,
        question: `Take ${seen.name} in ${def.name} away from ${them.name}?`,
        detail: "They stop seeing what it showed them at once. What they added stays.",
        yes: "Take away",
      };
    }
    if (change.do === "move_into" || change.do === "take_out") {
      const into = change.do === "move_into" ? change.into : null;
      const next = placed(company, space, into);
      if (!next.ok) return yield* invalid(next.say);
      const names = defsOf(company.sources);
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
      const why = whyKept(company.sources, space);
      if (why !== undefined) return yield* invalid(why);
      return {
        version,
        question: `Archive ${def.name}?`,
        detail: [
          "Nobody can open it until it is brought back. Its records and roles are kept.",
          ...(stay === undefined ? [] : [stay]),
        ].join("\n"),
        yes: "Archive",
      };
    }
    const pausing = change.do === "pause";
    if (company.paused.has(space) === pausing)
      return yield* invalid(`${def.name} is ${pausing ? "already" : "not"} paused.`);
    return {
      version,
      question: pausing ? `Pause ${def.name}?` : `Turn ${def.name} back on?`,
      detail: pausing
        ? [
            "People can still read it. Nothing in it changes until an owner turns it back on.",
            ...(stay === undefined ? [] : [stay]),
          ].join("\n")
        : "People can change its records again.",
      yes: pausing ? "Pause" : "Turn on",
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
            text: "Something beside it changed, so it is a draft again. Check it, then publish it.",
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
      if (company.paused.has(space) !== paused)
        yield* store.pause(asker.orgId, space, paused, asker.personId);
      return paused
        ? { title: `${def.name} is paused`, text: "Nothing in it changes until you turn it on." }
        : { title: `${def.name} is on again`, text: "People can change its records." };
    }
    const { role, person } = change;
    const has = change.do === "give_role";
    const now = yield* setRole(asker, { space, version, role, person, has });
    const name = [...now.team, ...now.owners].find((one) => one.id === person)?.name ?? "They";
    return has
      ? { title: "Role given", text: `${name} has ${roleWord(role)} in ${def.name} now.` }
      : {
          title: "Role taken away",
          text: `${name} no longer has ${roleWord(role)} in ${def.name}.`,
        };
  });

  return {
    people,
    place,
    setRole,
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
/** As many as the store gives at once. */
const NOTES_PAGE = 50;

const noteSays = (note: SpaceNote, name: (id: string) => string): string => {
  switch (note.did) {
    case "published":
      return note.backTo !== undefined
        ? `Went back to version ${note.backTo}, as version ${note.version}.`
        : note.version === 1
          ? "Published it for the first time."
          : `Published version ${note.version}.`;
    case "archived":
      return "Archived it.";
    case "returned":
      return "Brought it back.";
    case "paused":
      return "Paused it.";
    case "resumed":
      return "Turned it back on.";
    case "roles": {
      const who = name(note.person);
      const [gave, took] = [note.gave, note.took].map((roles) => listed(roles.map(roleWord)));
      if (note.left === true) return `${who} left the company and lost ${took}.`;
      return `${[
        ...(gave ? [`Gave ${who} ${gave}`] : []),
        ...(took ? [`Took ${took} from ${who}`] : []),
      ].join(". ")}.`;
    }
  }
};
