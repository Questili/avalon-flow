import {
  KinChatError,
  type KinEngineActInput,
  type KinEngineActResult,
  type KinEngineAdjustApplyResult,
  type KinEngineAdjustPatch,
  type KinEngineAdjustPreview,
  type KinEngineAdjustUndoResult,
  type KinEngineAdjustView,
  type KinEngineArchived,
  type KinEngineCard,
  type KinEngineCheckProgress,
  type KinEngineDraftCard,
  type KinEngineDraftPulse,
  type KinEngineDraftRole,
  type KinEngineDraftStudio,
  type KinEngineDraftView,
  type KinEngineHistoryInput,
  type KinEngineHistoryPage,
  type KinEngineListBlock,
  type KinEngineListInput,
  type KinEngineNote,
  type KinEnginePageInput,
  type KinEnginePageView,
  type KinEnginePeople,
  type KinEngineStarter,
  type KinEngineUndoInput,
  type KinEngineUndoResult,
  type KinEngineVersion,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { PersonIdentity } from "../../chat/KinIdentity.ts";
import { ownerLevel } from "../../people/KinAccess.ts";
import { personIn } from "../../spaces/KinSpaces.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import type { Cmd } from "../types.ts";
import { withReadSession } from "../store/readSession.ts";
import { makeSpaceHistory } from "../history/service.ts";
import {
  drawList,
  drawPage,
  drawRows,
  drawSpaces,
  isPausedFor,
  openKinds,
  type Drawing,
} from "./pageBuilder.ts";
import { SpaceRecords } from "./SpaceRecords.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, KinChatError>;

/** Someone in a company, as the engine sees them, with what drawing a page for them takes. */
export type SpaceAsker = Drawing & { readonly orgId: KinOrgId; readonly person: PersonIdentity };

type Draft = { readonly orgId: KinOrgId; readonly draftId: string };
type OneSpace = { readonly orgId: KinOrgId; readonly space: string };
type OverDraft = { readonly overDraft?: boolean | undefined };

/**
 * Drafts, checks and publishing, which `spaceEngine/build` provides as a layer. Each gets a person
 * already known to be in the company and at owner level.
 */
export class SpaceBuilding extends Context.Service<
  SpaceBuilding,
  {
    readonly draftSave: (
      asker: SpaceAsker,
      input: { readonly space: string; readonly body: string; readonly rev?: number | undefined },
    ) => Answer<KinEngineDraftView>;
    readonly drafts: (asker: SpaceAsker) => Answer<ReadonlyArray<KinEngineDraftCard>>;
    readonly draft: (asker: SpaceAsker, input: Draft) => Answer<KinEngineDraftView>;
    readonly draftPage: (
      asker: SpaceAsker,
      input: Draft & { readonly screen?: string | undefined; readonly record?: string | undefined },
    ) => Answer<KinEnginePageView>;
    readonly check: (
      asker: SpaceAsker,
      input: Draft,
    ) => Stream.Stream<KinEngineCheckProgress, KinChatError>;
    readonly publish: (
      asker: SpaceAsker,
      input: Draft & {
        readonly checkId: string;
        readonly answer?: string | undefined;
        readonly why?: string | undefined;
      },
    ) => Answer<KinEngineCard>;
    readonly people: (asker: SpaceAsker, input: OneSpace) => Answer<KinEnginePeople>;
    readonly setRole: (
      asker: SpaceAsker,
      input: OneSpace & {
        readonly version: number;
        readonly role: string;
        readonly person: string;
        readonly has: boolean;
      },
    ) => Answer<KinEnginePeople>;
    readonly versions: (
      asker: SpaceAsker,
      input: OneSpace,
    ) => Answer<{ readonly name: string; readonly versions: ReadonlyArray<KinEngineVersion> }>;
    readonly goBack: (
      asker: SpaceAsker,
      input: OneSpace & OverDraft & { readonly version: number },
    ) => Answer<KinEngineDraftView>;
    readonly notes: (
      asker: SpaceAsker,
      input: OneSpace & { readonly before?: number | undefined },
    ) => Answer<{ readonly notes: ReadonlyArray<KinEngineNote>; readonly next?: number }>;
    readonly archived: (
      asker: SpaceAsker,
    ) => Answer<{ readonly spaces: ReadonlyArray<KinEngineArchived> }>;
    readonly archive: (asker: SpaceAsker, input: OneSpace) => Answer<KinEngineArchived>;
    readonly bringBack: (
      asker: SpaceAsker,
      input: OneSpace & OverDraft,
    ) => Answer<
      | { readonly _tag: "live"; readonly space: KinEngineCard }
      | { readonly _tag: "draft"; readonly draft: KinEngineDraftView }
    >;
    readonly starters: (
      asker: SpaceAsker,
    ) => Answer<{ readonly starters: ReadonlyArray<KinEngineStarter> }>;
    readonly starterPage: (
      asker: SpaceAsker,
      input: OneSpace & {
        readonly screen?: string | undefined;
        readonly record?: string | undefined;
        readonly role?: string | undefined;
      },
    ) => Answer<{
      readonly page: KinEnginePageView;
      readonly roles: ReadonlyArray<KinEngineDraftRole>;
    }>;
    readonly starterUse: (
      asker: SpaceAsker,
      input: OneSpace,
    ) => Answer<{ readonly draftId: string; readonly created: ReadonlyArray<string> }>;
    readonly studio: (asker: SpaceAsker, input: Draft) => Answer<KinEngineDraftStudio>;
    readonly tryPage: (
      asker: SpaceAsker,
      input: Draft & {
        readonly role?: string | undefined;
        readonly screen?: string | undefined;
        readonly record?: string | undefined;
      },
    ) => Answer<KinEnginePageView>;
    readonly tryList: (
      asker: SpaceAsker,
      input: KinEngineListInput & {
        readonly draftId: string;
        readonly role?: string | undefined;
      },
    ) => Answer<KinEngineListBlock>;
    readonly tryAct: (
      asker: SpaceAsker,
      input: Draft & {
        readonly role?: string | undefined;
        readonly requestId: string;
        readonly commands: ReadonlyArray<unknown>;
      },
    ) => Answer<KinEngineActResult>;
    readonly tryReset: (asker: SpaceAsker, input: Draft) => Answer<{ readonly ok: true }>;
    readonly watch: (
      asker: SpaceAsker,
      input: Draft,
    ) => Stream.Stream<KinEngineDraftPulse, KinChatError>;
    readonly adjustRead: (asker: SpaceAsker, input: OneSpace) => Answer<KinEngineAdjustView>;
    readonly adjustPreview: (
      asker: SpaceAsker,
      input: OneSpace & { readonly version: number; readonly patch: KinEngineAdjustPatch },
    ) => Answer<KinEngineAdjustPreview>;
    readonly adjustApply: (
      asker: SpaceAsker,
      input: OneSpace &
        OverDraft & { readonly version: number; readonly patch: KinEngineAdjustPatch },
    ) => Answer<KinEngineAdjustApplyResult>;
    readonly adjustUndo: (
      asker: SpaceAsker,
      input: OneSpace & { readonly version: number; readonly backTo: number },
    ) => Answer<KinEngineAdjustUndoResult>;
  }
>()("t3/kin/spaceEngine/service/SpaceEngine/SpaceBuilding") {}

type Changed = {
  readonly seq: number;
  readonly kinds: ReadonlyArray<string>;
  readonly definition: boolean;
};
export class SpaceEngine extends Context.Service<
  SpaceEngine,
  {
    readonly asker: (people: People, orgId: KinOrgId) => Answer<SpaceAsker>;
    readonly spaces: (
      people: People,
      orgId: KinOrgId,
    ) => Answer<{ readonly spaces: ReadonlyArray<KinEngineCard> }>;
    readonly page: (people: People, input: KinEnginePageInput) => Answer<KinEnginePageView>;
    readonly list: (people: People, input: KinEngineListInput) => Answer<KinEngineListBlock>;
    readonly act: (
      people: People,
      input: KinEngineActInput,
      via?: string,
    ) => Answer<KinEngineActResult>;
    readonly history: (
      people: People,
      input: KinEngineHistoryInput,
    ) => Answer<KinEngineHistoryPage>;
    readonly undo: (people: People, input: KinEngineUndoInput) => Answer<KinEngineUndoResult>;
    readonly changes: (
      people: People,
      input: { readonly orgId: KinOrgId; readonly after: number },
    ) => Stream.Stream<Changed, KinChatError>;
    readonly pause: (
      people: People,
      input: { readonly orgId: KinOrgId; readonly space: string; readonly paused: boolean },
    ) => Answer<KinEngineCard>;
  }
>()("t3/kin/spaceEngine/service/SpaceEngine") {}

const isChatError = Schema.is(KinChatError);
/** The same words whether it isn't there or isn't theirs, so a refusal says nothing about which. */
const notTheirs = new KinChatError({ reason: "not_found", message: "You can't open this." });
const ownersOnly = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner can pause a Space.",
});
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "This didn't load. Try again.",
});
const settled = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Space engine read or write failed", { error: String(error) }),
    ),
    Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
  );

const make = Effect.gen(function* () {
  const store = yield* SpaceRecords;
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);
  const recordHistory = makeSpaceHistory();

  const namesIn = (orgId: KinOrgId): Drawing["people"] =>
    Effect.fn("SpaceEngine.names")(function* (ids) {
      if (ids.length === 0) return new Map();
      const rows = yield* sql<{ id: string; name: string }>`
        SELECT person_id AS id, display_name AS name FROM kin_people
          WHERE org_id = ${orgId} AND ${sql.in("person_id", ids)}
        UNION ALL
        SELECT agent_id AS id, display_name AS name FROM kin_agents
          WHERE org_id = ${orgId} AND ${sql.in("agent_id", ids)}`;
      return new Map(rows.map(({ id, name }) => [id, name]));
    });

  const asker = Effect.fn("SpaceEngine.asker")(
    function* (people: People, orgId: KinOrgId) {
      const person = yield* personIn(people, orgId);
      const owner = yield* ownerLevel(orgId, person.personId);
      const who = yield* store.who(orgId, { id: person.personId, owner });
      const now = timeIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId)).slice(0, 16);
      const today = now.slice(0, 10);
      const home = yield* homeCurrency(orgId);
      return { orgId, person, store, org: orgId, who, today, now, home, people: namesIn(orgId) };
    },
    settled,
    withSql,
  );
  const theirs = <A>(found: A | undefined) =>
    found === undefined ? Effect.fail(notTheirs) : Effect.succeed(found);

  const spaces = Effect.fn("SpaceEngine.spaces")(
    function* (people: People, orgId: KinOrgId) {
      return { spaces: yield* drawSpaces(yield* asker(people, orgId)) };
    },
    settled,
    withSql,
  );
  const page = Effect.fn("SpaceEngine.page")(
    function* (people: People, input: KinEnginePageInput) {
      const one = yield* asker(people, input.orgId);
      return yield* withReadSession(sql, drawPage(one, input)).pipe(Effect.flatMap(theirs));
    },
    settled,
    withSql,
  );
  const list = Effect.fn("SpaceEngine.list")(
    function* (people: People, input: KinEngineListInput) {
      return yield* theirs(yield* drawList(yield* asker(people, input.orgId), input));
    },
    settled,
    withSql,
  );

  /** The first command that touches a paused Space, with that Space's name. */
  const pausedStep = Effect.fnUntraced(function* (one: SpaceAsker, commands: ReadonlyArray<Cmd>) {
    const company = yield* store.company(one.org);
    if (company.paused.size === 0) return;
    for (const [step, command] of commands.entries()) {
      const kind =
        command.do === "add"
          ? command.kind
          : (yield* store.record(one.org, one.who, command.id))?.kind;
      const name = kind === undefined ? undefined : isPausedFor(company, kind);
      if (name !== undefined) return { name, step };
    }
    return;
  });
  const act = Effect.fn("SpaceEngine.act")(
    function* (
      people: People,
      input: KinEngineActInput,
      via = "rpc",
    ): Effect.fn.Return<KinEngineActResult, unknown, SqlClient.SqlClient> {
      const one = yield* asker(people, input.orgId);
      const commands = input.commands as ReadonlyArray<Cmd>;
      const outcome = yield* store.act(one.org, one.who, {
        requestId: input.requestId,
        via,
        commands,
      });
      if ("ok" in outcome) return { _tag: "done", seq: outcome.seq, wrote: outcome.wrote };
      if ("ask" in outcome)
        return { _tag: "same", step: outcome.step, like: yield* drawRows(one, outcome.ask) };
      if (outcome.rule === "paused") {
        const paused = yield* pausedStep(one, commands);
        return {
          _tag: "refused",
          say:
            paused === undefined
              ? "Not found."
              : `${paused.name} is paused, so nothing in it changes until an owner turns it back on.`,
          step: outcome.step,
          fix: [],
        };
      }
      return {
        _tag: "refused",
        say: outcome.no,
        step: outcome.step,
        ...(outcome.field === undefined ? {} : { field: outcome.field }),
        fix: yield* drawRows(one, outcome.fix ?? []),
      };
    },
    settled,
    withSql,
  );

  const changes = (people: People, input: { readonly orgId: KinOrgId; readonly after: number }) =>
    Stream.unwrap(
      Effect.map(asker(people, input.orgId), () =>
        store.changes(input.orgId, input.after).pipe(
          Stream.mapError(() => unavailable),
          // Asked again each time: someone removed, or given other roles, stops hearing at once.
          Stream.mapEffect((change) =>
            Effect.gen(function* () {
              const one = yield* asker(people, input.orgId);
              return { ...change, kinds: yield* openKinds(one, change.kinds) };
            }).pipe(settled),
          ),
          Stream.filter((change) => change.definition || change.kinds.length > 0),
        ),
      ),
    );

  const pause = Effect.fn("SpaceEngine.pause")(
    function* (
      people: People,
      input: { readonly orgId: KinOrgId; readonly space: string; readonly paused: boolean },
    ) {
      const one = yield* asker(people, input.orgId);
      if (!one.who.owner) return yield* ownersOnly;
      const has = (cards: ReadonlyArray<KinEngineCard>) =>
        cards.find((card) => card.space === input.space);
      yield* theirs(has(yield* drawSpaces(one)));
      yield* store.pause(one.org, input.space, input.paused, one.person.personId);
      return yield* theirs(has(yield* drawSpaces(one)));
    },
    settled,
    withSql,
  );

  const history = Effect.fn("SpaceEngine.history")(
    function* (people: People, input: KinEngineHistoryInput) {
      return yield* recordHistory.history(yield* asker(people, input.orgId), input);
    },
    settled,
    withSql,
  );
  const undo = Effect.fn("SpaceEngine.undo")(
    function* (people: People, input: KinEngineUndoInput) {
      return yield* recordHistory.undo(yield* asker(people, input.orgId), input);
    },
    settled,
    withSql,
  );

  return SpaceEngine.of({ asker, spaces, page, list, act, history, undo, changes, pause });
});

export const layer = Layer.effect(SpaceEngine, make);
