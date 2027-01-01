import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineUnseen,
  AvalonEngineUnseenInput,
  AvalonEngineActInput,
  AvalonEngineActResult,
  AvalonEngineArchived,
  AvalonEngineCard,
  AvalonEngineCheckProgress,
  AvalonEngineDraftCard,
  AvalonEngineDraftView,
  AvalonEngineListBlock,
  AvalonEngineListInput,
  AvalonEngineNewer,
  AvalonEngineNote,
  AvalonEnginePageInput,
  AvalonEnginePageView,
  AvalonEnginePeople,
  AvalonEnginePublished,
  AvalonEngineRoleChange,
  AvalonEnginePlaced,
  AvalonEngineRestored,
  AvalonEngineVersion,
} from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineAdjustApplyResult,
  AvalonEngineAdjustPatch,
  AvalonEngineAdjustPreview,
  AvalonEngineAdjustView,
} from "@t3tools/contracts/avalonEngineAdjust";
import type {
  AvalonEngineDraftPulse,
  AvalonEngineDraftRole,
  AvalonEngineDraftStudio,
  AvalonEngineStarter,
  AvalonEngineStarterAdded,
} from "@t3tools/contracts/avalonEngineBuild";
import type {
  AvalonEngineHistoryInput,
  AvalonEngineHistoryPage,
  AvalonEngineUndoInput,
  AvalonEngineUndoResult,
} from "@t3tools/contracts/avalonEngineHistory";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { PersonIdentity } from "../../chat/AvalonIdentity.ts";
import { isOwnerLevelSql, ownerLevel } from "../../people/AvalonAccess.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import type { Cmd, Shown, SpaceStore } from "../types.ts";
import { withReadSession } from "../store/readSession.ts";
import { onScreen } from "../store/readTurns.ts";
import { addedTo, SOME_STAY, toldOf } from "./told.ts";
import { peopleNames } from "../store/titles.ts";
import { beaten } from "../history/beaten.ts";
import { overtaken } from "../history/overtaken.ts";
import { lastChange } from "../history/recent.ts";
import { makeSpaceHistory } from "../history/service.ts";
import { countryBeforeAmounts } from "./companyFacts.ts";
import { isPausedFor, type Drawing } from "./lists.ts";
import { drawList, drawPage, drawRows, drawSpaces } from "./pageBuilder.ts";
import { fieldWord } from "../build/words.ts";
import { alsoUnmatched, savedWithPayment, type SentCmd, takingMatches } from "./payment.ts";
import { withLinks } from "./sameName.ts";
import { SpaceRecords } from "./SpaceRecords.ts";
import { unseenBy } from "./unseen.ts";
import { settledAs } from "../settled.ts";
import { isSilenced } from "../build/govern.ts";
import { PROMISES, PROMISES_STAYS } from "../promises/builtIn.ts";
import { quietWith } from "../waits/goingQuiet.ts";
import { withUnasked } from "../waits/unasked.ts";
import { activePersonIn } from "./chatRefs.ts";

type People = ReadonlyArray<PersonIdentity>;
type Answer<A> = Effect.Effect<A, AvalonChatError>;

/** Someone in a company, as the engine sees them, with what drawing a page for them takes. */
export type SpaceAsker = Drawing & { readonly orgId: AvalonOrgId; readonly person: PersonIdentity };

type Draft = { readonly orgId: AvalonOrgId; readonly draftId: string };
type OneSpace = { readonly orgId: AvalonOrgId; readonly space: string };
/** Other Spaces asked about together with it. */
type Beside = { readonly beside?: ReadonlyArray<string> | undefined };
type OverDraft = { readonly overDraft?: boolean | undefined };

/**
 * Drafts, checks and publishing, which `spaceEngine/build` provides as a layer. Each gets a person
 * already known to be in the company and at owner level.
 */
export class SpaceBuilding extends Context.Service<
  SpaceBuilding,
  {
    readonly draftDiscard: (
      asker: SpaceAsker,
      input: Draft & { readonly rev: number },
    ) => Answer<void>;
    readonly drafts: (asker: SpaceAsker) => Answer<ReadonlyArray<AvalonEngineDraftCard>>;
    readonly draft: (asker: SpaceAsker, input: Draft) => Answer<AvalonEngineDraftView>;
    /** Speaks each time a draft of this company is saved or dropped, and as a going back starts or ends. */
    readonly waitingMoved: (orgId: AvalonOrgId) => Stream.Stream<string>;
    readonly check: (
      asker: SpaceAsker,
      input: Draft,
    ) => Stream.Stream<AvalonEngineCheckProgress, AvalonChatError>;
    readonly publish: (
      asker: SpaceAsker,
      input: Draft & {
        readonly checkId: string;
        readonly why?: string | undefined;
      },
    ) => Answer<AvalonEnginePublished>;
    readonly people: (asker: SpaceAsker, input: OneSpace & Beside) => Answer<AvalonEnginePeople>;
    readonly personSpaces: (
      asker: SpaceAsker,
      input: { readonly orgId: AvalonOrgId; readonly person: string },
    ) => Answer<{ readonly spaces: ReadonlyArray<AvalonEnginePeople> }>;
    readonly place: (
      asker: SpaceAsker,
      input: OneSpace & { readonly into: string | null; readonly at?: number | undefined },
    ) => Answer<AvalonEnginePlaced>;
    readonly setRoles: (
      asker: SpaceAsker,
      input: {
        readonly orgId: AvalonOrgId;
        readonly read: ReadonlyArray<{ readonly space: string; readonly version: number }>;
        readonly changes: ReadonlyArray<AvalonEngineRoleChange>;
      },
    ) => Answer<AvalonEnginePeople>;
    readonly versions: (
      asker: SpaceAsker,
      input: OneSpace,
    ) => Answer<{
      readonly name: string;
      readonly versions: ReadonlyArray<AvalonEngineVersion>;
      readonly going?: number;
      readonly refused?: { readonly version: number; readonly say: string };
    }>;
    readonly restore: (
      asker: SpaceAsker,
      input: OneSpace & {
        readonly version: number;
        readonly over: number;
        readonly shown?: ReadonlyArray<string> | undefined;
      },
    ) => Answer<AvalonEngineRestored>;
    readonly notes: (
      asker: SpaceAsker,
      input: OneSpace & { readonly before?: number | undefined },
    ) => Answer<{ readonly notes: ReadonlyArray<AvalonEngineNote>; readonly next?: number }>;
    readonly archived: (
      asker: SpaceAsker,
    ) => Answer<{ readonly spaces: ReadonlyArray<AvalonEngineArchived> }>;
    readonly archive: (
      asker: SpaceAsker,
      input: OneSpace & { readonly letGo?: boolean | undefined },
    ) => Answer<AvalonEngineArchived>;
    readonly newer: (
      asker: SpaceAsker,
      input: OneSpace & { readonly onPage?: boolean | undefined },
    ) => Answer<AvalonEngineNewer>;
    readonly dismissNewer: (
      asker: SpaceAsker,
      input: OneSpace & {
        readonly revision: string;
        readonly retire?: { readonly rev: number; readonly savedAt: number } | undefined;
      },
    ) => Answer<void>;
    readonly takeNewer: (
      asker: SpaceAsker,
      input: OneSpace & OverDraft,
    ) => Answer<
      { readonly _tag: "draft"; readonly draft: AvalonEngineDraftView } | { readonly _tag: "waits" }
    >;
    readonly bringBack: (
      asker: SpaceAsker,
      input: OneSpace & OverDraft,
    ) => Answer<
      | { readonly _tag: "live"; readonly space: AvalonEngineCard }
      | { readonly _tag: "draft"; readonly draft: AvalonEngineDraftView }
    >;
    readonly starters: (
      asker: SpaceAsker,
    ) => Answer<{ readonly starters: ReadonlyArray<AvalonEngineStarter> }>;
    readonly starterPage: (
      asker: SpaceAsker,
      input: OneSpace & {
        readonly revision?: string | undefined;
        readonly screen?: string | undefined;
        readonly record?: string | undefined;
        readonly role?: string | undefined;
        readonly country?: string | undefined;
      },
    ) => Answer<{
      readonly page: AvalonEnginePageView;
      readonly roles: ReadonlyArray<AvalonEngineDraftRole>;
    }>;
    readonly starterAdd: (
      asker: SpaceAsker,
      input: OneSpace & { readonly revision?: string | undefined },
    ) => Answer<AvalonEngineStarterAdded>;
    readonly studio: (asker: SpaceAsker, input: Draft) => Answer<AvalonEngineDraftStudio>;
    readonly tryPage: (
      asker: SpaceAsker,
      input: Draft & {
        readonly role?: string | undefined;
        readonly screen?: string | undefined;
        readonly record?: string | undefined;
      },
    ) => Answer<AvalonEnginePageView>;
    readonly tryList: (
      asker: SpaceAsker,
      input: AvalonEngineListInput & {
        readonly draftId: string;
        readonly role?: string | undefined;
      },
    ) => Answer<AvalonEngineListBlock>;
    readonly tryAct: (
      asker: SpaceAsker,
      input: Draft & {
        readonly role?: string | undefined;
        readonly requestId: string;
        readonly commands: ReadonlyArray<unknown>;
      },
    ) => Answer<AvalonEngineActResult>;
    readonly tryReset: (asker: SpaceAsker, input: Draft) => Answer<{ readonly ok: true }>;
    readonly watch: (
      asker: SpaceAsker,
      input: Draft,
    ) => Stream.Stream<AvalonEngineDraftPulse, AvalonChatError>;
    readonly adjustRead: (asker: SpaceAsker, input: OneSpace) => Answer<AvalonEngineAdjustView>;
    readonly adjustPreview: (
      asker: SpaceAsker,
      input: OneSpace & { readonly version: number; readonly patch: AvalonEngineAdjustPatch },
    ) => Answer<AvalonEngineAdjustPreview>;
    readonly adjustApply: (
      asker: SpaceAsker,
      input: OneSpace &
        OverDraft & {
          readonly version: number;
          readonly patch: AvalonEngineAdjustPatch;
          readonly renamed?: ReadonlyArray<string> | undefined;
        },
    ) => Answer<AvalonEngineAdjustApplyResult>;
  }
>()("t3/avalon/spaceEngine/service/SpaceEngine/SpaceBuilding") {}

export class SpaceEngine extends Context.Service<
  SpaceEngine,
  {
    readonly asker: (people: People, orgId: AvalonOrgId) => Answer<SpaceAsker>;
    readonly spaces: (
      people: People,
      orgId: AvalonOrgId,
    ) => Answer<{ readonly spaces: ReadonlyArray<AvalonEngineCard> }>;
    readonly page: (people: People, input: AvalonEnginePageInput) => Answer<AvalonEnginePageView>;
    readonly list: (people: People, input: AvalonEngineListInput) => Answer<AvalonEngineListBlock>;
    readonly unseen: (
      people: People,
      input: AvalonEngineUnseenInput,
    ) => Answer<{ readonly people: ReadonlyArray<AvalonEngineUnseen> }>;
    readonly act: (
      people: People,
      input: AvalonEngineActInput,
      via?: string,
      /** Files made for this request, on their way onto its records (`files/SpaceFiles.ts`). */
      newFiles?: ReadonlySet<string>,
    ) => Answer<AvalonEngineActResult>;
    readonly history: (
      people: People,
      input: AvalonEngineHistoryInput,
    ) => Answer<AvalonEngineHistoryPage>;
    readonly undo: (people: People, input: AvalonEngineUndoInput) => Answer<AvalonEngineUndoResult>;
    readonly pause: (
      people: People,
      input: {
        readonly orgId: AvalonOrgId;
        readonly space: string;
        readonly paused: boolean;
        readonly letGo?: boolean | undefined;
      },
    ) => Answer<AvalonEngineCard>;
  }
>()("t3/avalon/spaceEngine/service/SpaceEngine") {}

/** The same words whether it isn't there or isn't theirs, so a refusal says nothing about which. */
const notTheirs = new AvalonChatError({ reason: "not_found", message: "You can't open this." });
const ownersOnly = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can pause a Space.",
});
const settled = settledAs("Space engine read or write failed");

/** Who asks and what they may do, read now: from a screen, a tap on a card or an agent's turn for them. */
export const askerIn = Effect.fn("SpaceEngine.askerIn")(function* (
  store: SpaceStore,
  people: People,
  orgId: AvalonOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  const person = yield* activePersonIn(people, orgId);
  const owner = yield* ownerLevel(orgId, person.personId);
  const now = timeIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId)).slice(0, 16);
  return {
    orgId,
    person,
    store,
    org: orgId,
    who: yield* store.who(orgId, { id: person.personId, owner }),
    today: now.slice(0, 10),
    now,
    home: yield* homeCurrency(orgId),
    people: (ids) => peopleNames(orgId, ids).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    staff: sql<{ id: string; name: string; owner: number }>`
      SELECT p.person_id AS id, p.display_name AS name,
        ${sql.literal(isOwnerLevelSql("p"))} AS owner
      FROM avalon_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
      ORDER BY p.display_name, p.person_id`.pipe(
      Effect.map((rows) => rows.map((row) => ({ ...row, owner: row.owner === 1 }))),
    ),
  } satisfies SpaceAsker;
});

/** A Space's page with numbers on it says how fresh they are. A record's page has its own history. */
const withLastChange = Effect.fnUntraced(function* (one: SpaceAsker, view: AvalonEnginePageView) {
  if (
    view.about !== undefined ||
    !view.blocks.some((block) => block._tag === "figures" || block._tag === "bars")
  )
    return view;
  const kinds = [
    ...view.space.kinds.map((kind) => kind.kind),
    ...view.blocks.flatMap((block) => (block._tag === "list" ? [block.kind] : [])),
  ];
  const changed = yield* lastChange({
    orgId: one.orgId,
    who: one.who,
    kinds: [...new Set(kinds)],
    seq: view.seq,
  });
  return changed === undefined ? view : { ...view, changed };
});

const make = Effect.gen(function* () {
  const store = yield* SpaceRecords;
  const sql = yield* SqlClient.SqlClient;
  const withSql = Effect.provideService(SqlClient.SqlClient, sql);
  const recordHistory = makeSpaceHistory();

  const asker = Effect.fn("SpaceEngine.asker")(
    (people: People, orgId: AvalonOrgId) => askerIn(store, people, orgId),
    settled,
    withSql,
  );
  const theirs = <A>(found: A | undefined) =>
    found === undefined ? Effect.fail(notTheirs) : Effect.succeed(found);

  const spaces = Effect.fn("SpaceEngine.spaces")(
    function* (people: People, orgId: AvalonOrgId) {
      return { spaces: yield* drawSpaces(yield* asker(people, orgId)) };
    },
    settled,
    withSql,
  );
  const page = Effect.fn("SpaceEngine.page")(
    function* (people: People, input: AvalonEnginePageInput) {
      const one = yield* asker(people, input.orgId);
      const drawn = drawPage(one, input).pipe(
        Effect.flatMap(theirs),
        Effect.flatMap((view) => withUnasked(one, view)),
        Effect.flatMap((view) => withLastChange(one, view)),
      );
      return yield* withReadSession(sql, one.org, drawn).pipe(onScreen(input));
    },
    settled,
    withSql,
  );
  const list = Effect.fn("SpaceEngine.list")(
    function* (people: People, input: AvalonEngineListInput) {
      return yield* theirs(
        yield* drawList(yield* asker(people, input.orgId), input).pipe(onScreen(input)),
      );
    },
    settled,
    withSql,
  );

  const unseen = Effect.fn("SpaceEngine.unseen")(
    function* (people: People, input: AvalonEngineUnseenInput) {
      const one = yield* asker(people, input.orgId);
      const staff = yield* one.staff;
      const found = yield* unseenBy(store, one.org, one.who, staff, input);
      const { c } = yield* store.company(one.org);
      return {
        people: found.map(({ person, link }): AvalonEngineUnseen => ({
          person,
          name: staff.find((them) => them.id === person)?.name ?? person,
          ...(link === undefined || !one.who.owner
            ? {}
            : { link: fieldWord(c.def, input.kind, link) }),
        })),
      };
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
      const name = kind === undefined ? undefined : isPausedFor(company, one.who, kind);
      if (name !== undefined) return { name, step };
    }
    return;
  });
  const act = Effect.fn("SpaceEngine.act")(
    function* (
      people: People,
      input: AvalonEngineActInput,
      via = "rpc",
      newFiles?: ReadonlySet<string>,
    ): Effect.fn.Return<AvalonEngineActResult, unknown, SqlClient.SqlClient> {
      const one = yield* asker(people, input.orgId);
      const commands = input.commands as ReadonlyArray<SentCmd>;
      yield* countryBeforeAmounts(one.orgId, (yield* store.company(one.org)).c, commands);
      const attempt = (now: ReadonlyArray<Cmd>, shown?: Shown) =>
        store.act(one.org, one.who, {
          requestId: input.requestId,
          via,
          commands: now,
          ...(now === commands ? {} : { sent: commands }),
          ...(newFiles === undefined ? {} : { newFiles }),
          ...(shown === undefined ? {} : { dry: true, shown }),
        });
      // Asked before, as the records still say what the save they take back added.
      const stays =
        input.undoes !== undefined &&
        (yield* recordHistory.leavesUnseen(
          one,
          input.undoes,
          commands.flatMap((command) => (command.do === "add" ? [] : [command.id])),
        ));
      let outcome = yield* takingMatches(one, yield* withLinks(one, commands), (now) =>
        savedWithPayment(one, now, attempt),
      );
      // Two people who changed different fields of one record both keep what they saved.
      const [edit] = commands;
      let over: Effect.Success<ReturnType<typeof overtaken>>;
      if (via === "rpc" && commands.length === 1 && edit?.do === "edit" && edit.rev !== undefined)
        for (let tries = 0; tries < 3; tries += 1) {
          if (!("rule" in outcome) || outcome.rule !== "rev") break;
          over = yield* overtaken({
            orgId: one.orgId,
            store,
            who: one.who,
            edit,
            rev: edit.rev,
          });
          if (over === undefined || over.fields.length > 0) break;
          outcome = yield* attempt([{ ...edit, rev: over.rev }]);
        }
      if ("ok" in outcome) {
        const also = alsoUnmatched(commands, outcome.wrote);
        return {
          _tag: "done",
          seq: outcome.seq,
          wrote:
            commands.length === 1 && commands[0]?.do === "add"
              ? yield* addedTo(one, outcome.wrote)
              : toldOf(outcome.wrote),
          ...(stays ? { stayed: SOME_STAY } : {}),
          ...(also === undefined ? {} : { also }),
        };
      }
      if ("ask" in outcome && outcome.earlierStep !== undefined)
        return {
          _tag: "refused",
          step: outcome.step,
          fix: [],
          say: `This looks like item ${outcome.earlierStep + 1} in the same request. Remove the duplicate or add them separately.`,
        };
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
      const { c } = yield* store.company(one.org);
      return {
        _tag: "refused",
        say: yield* beaten({ orgId: one.orgId, store, who: one.who, c, commands, outcome }),
        step: outcome.step,
        ...(outcome.field === undefined ? {} : { field: outcome.field }),
        fix: yield* drawRows(one, outcome.fix ?? []),
        ...(over === undefined || over.fields.length === 0 || edit?.do !== "edit"
          ? {}
          : {
              over: {
                rev: over.rev,
                by: over.by,
                cells: (yield* drawRows(one, [edit.id], over.fields))[0]?.cells ?? {},
              },
            }),
      };
    },
    settled,
    withSql,
  );

  const pause = Effect.fn("SpaceEngine.pause")(
    function* (
      people: People,
      input: {
        readonly orgId: AvalonOrgId;
        readonly space: string;
        readonly paused: boolean;
        readonly letGo?: boolean | undefined;
      },
    ) {
      const one = yield* asker(people, input.orgId);
      if (!one.who.owner) return yield* ownersOnly;
      if (input.space === PROMISES)
        return yield* new AvalonChatError({ reason: "invalid_state", message: PROMISES_STAYS });
      const has = (cards: ReadonlyArray<AvalonEngineCard>) =>
        cards.find((card) => card.space === input.space);
      yield* theirs(has(yield* drawSpaces(one)));
      const quiet = input.paused ? yield* quietWith(one.org, input.space) : undefined;
      const { personId } = one.person;
      const stops = isSilenced(quiet, input.letGo) ? quiet.count : undefined;
      if (!(yield* store.pause(one.org, input.space, input.paused, personId, stops)))
        return yield* ownersOnly;
      return yield* theirs(has(yield* drawSpaces(one)));
    },
    settled,
    withSql,
  );

  const history = Effect.fn("SpaceEngine.history")(
    function* (people: People, input: AvalonEngineHistoryInput) {
      return yield* recordHistory.history(yield* asker(people, input.orgId), input);
    },
    settled,
    withSql,
  );
  const undo = Effect.fn("SpaceEngine.undo")(
    function* (people: People, input: AvalonEngineUndoInput) {
      return yield* recordHistory.undo(yield* asker(people, input.orgId), input);
    },
    settled,
    withSql,
  );

  return SpaceEngine.of({ asker, spaces, page, list, unseen, act, history, undo, pause });
});

export const layer = Layer.effect(SpaceEngine, make);
