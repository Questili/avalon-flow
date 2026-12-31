import { mSource } from "gt-i18n";
import { useAtomValue } from "@effect/atom-react";
import type {
  AvalonEngineArchived,
  AvalonEngineDraftView,
  AvalonEngineNewer,
  AvalonEnginePageView,
  AvalonEngineNote,
  AvalonEnginePeople,
  AvalonEngineRoleChange,
  AvalonEngineVersion,
} from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineFeed,
  AvalonEngineFeedItemInput,
  AvalonEngineOwnLinesAddInput,
  AvalonEngineFeedPlan,
  AvalonEngineOwnFollow,
  AvalonEngineFeedTurnInput,
} from "@t3tools/contracts/avalonEngineFeeds";
import type { AvalonEngineLooks } from "@t3tools/contracts/avalonEnginePrints";
import type { AvalonEngineTrigger } from "@t3tools/contracts/avalonEngineTriggers";
import * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isAvalonChatError } from "../avalonWork.ts";
import { squashAtomCommandFailure, type AtomCommandResult } from "../../state/runtime.ts";
import {
  makeAvalonLiveHooks,
  type AvalonHookApp,
  useAvalonReread,
} from "../react/avalonHookApp.ts";
import { avalonListSend } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonWorkReadState } from "../avalonWorkForms.ts";
import { avalonGoBack, type AvalonShownAsk } from "./goBack.ts";
import { avalonNotesJoined, makeAvalonEngineGovernClient } from "./governClient.ts";
import type { AvalonEngineShown } from "./hooks.ts";
import type { AvalonEngineHears } from "./live.ts";
import { AVALON_ENGINE_MAIL_COPY } from "./mailCopy.ts";
import type { AvalonOwnLinesHow } from "./ownStatement.ts";
import { avalonRolesRead } from "./rolePeople.ts";
import type { AvalonTaskAccessCalls } from "./taskAccess.ts";

export interface AvalonEngineReview {
  readonly space: string;
  readonly update: boolean;
  readonly made: "offer" | number;
}

type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
const noOffer = Atom.make(AsyncResult.initial<AvalonEngineNewer, unknown>());
interface SpaceVersions {
  readonly name: string;
  readonly versions: ReadonlyArray<AvalonEngineVersion>;
  /** The version it is going back to now. */
  readonly going?: number | undefined;
  /** Why the last try at going back changed nothing. */
  readonly refused?: { readonly version: number; readonly say: string } | undefined;
}
interface SpaceFeeds {
  readonly feeds: ReadonlyArray<AvalonEngineFeed>;
  readonly senders: ReadonlyArray<string>;
  readonly mailbox?: boolean | undefined;
  readonly refused?: string | undefined;
  /** Own mail: shops whose subscription receipts are added without asking. */
  readonly follows?: ReadonlyArray<AvalonEngineOwnFollow> | undefined;
  readonly statement?: AvalonEngineFeed | null | undefined;
}
interface NotesPage {
  readonly notes: ReadonlyArray<AvalonEngineNote>;
  readonly next?: number | undefined;
}
interface OlderNotes extends NotesPage {
  readonly key: string;
}

/**
 * Running a Space, for its owners: who holds which role, its versions, and putting it away. The
 * host refuses anyone else, which each read says as `refused`. Call once per app, with the client
 * of `makeAvalonEngineHooks`, so both hear one change stream.
 */
export function makeAvalonEngineGovernHooks<R, ER>(
  app: AvalonHookApp<R, ER>,
  engine: AvalonEngineHears & {
    readonly mayShow: AvalonShownAsk;
    readonly avalonEngineShownAtom: (target: AvalonScreenTarget) => Atom.Atom<AvalonEngineShown>;
  },
) {
  const client = makeAvalonEngineGovernClient(app.runtime, engine);
  const { useAvalonLiveScope } = makeAvalonLiveHooks(app);

  /** Sends one change at a time; `problem` is what the host said when it refused. */
  function useSending(environmentId: AvalonScreenTarget["environmentId"]) {
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const run = async <A>(
      send: () => Promise<AtomCommandResult<A, unknown>>,
    ): Promise<A | null> => {
      setBusy(true);
      setProblem(null);
      try {
        const result = await avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send,
        });
        if (result.ok) return result.value;
        setProblem(result.problem);
        return null;
      } finally {
        setBusy(false);
      }
    };
    return { busy, problem, clear: () => setProblem(null), fail: setProblem, run };
  }

  /** Gives and takes roles, all or none. The host refuses if a role has changed since `read`. */
  function useSettingRoles(target: AvalonScreenTarget, refresh: () => void) {
    const { environmentId, orgId } = target;
    const { run, ...sending } = useSending(environmentId);
    const may = useAtomValue(client.engineSetRoles.permissionAtom(environmentId));
    return {
      may,
      ...sending,
      setRoles: async (
        read: AvalonEnginePeople,
        [first, ...rest]: ReadonlyArray<AvalonEngineRoleChange>,
      ) => {
        if (first === undefined) return true;
        const done = await run(() =>
          runAvalonCommand(app.registry, client.engineSetRoles, {
            environmentId,
            input: {
              orgId,
              read: avalonRolesRead(read),
              changes: [first, ...rest],
            },
          }),
        );
        refresh();
        return done !== null;
      },
    };
  }

  /** Who can open a Space, in the host's own words for each role, and giving or taking one. */
  function useAvalonEnginePeople(
    target: AvalonScreenTarget,
    space: string,
    beside?: ReadonlyArray<string>,
  ) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useAvalonLiveScope(target);
    const atom: Read<AvalonEnginePeople> =
      viewer === null
        ? waiting
        : client.enginePeople({
            environmentId,
            input: { orgId, space, viewer, ...(beside === undefined ? {} : { beside }) },
          });
    const people = avalonWorkReadState(useAtomValue(atom));
    const refresh = useAvalonReread(atom);
    return { people, refresh, ...useSettingRoles(target, refresh) };
  }

  /** What letting someone into Tasks reads and sends, for an owner who just gave them a task. */
  function useAvalonTaskAccessCalls(
    { environmentId, orgId }: AvalonScreenTarget,
    owner: boolean,
  ): AvalonTaskAccessCalls {
    const may = useAtomValue(client.engineSetRoles.permissionAtom(environmentId));
    const online = () => app.avalonHostConnected(environmentId);
    return {
      may: owner && may,
      people: () =>
        avalonListSend({
          online,
          send: () =>
            runAvalonCommand(app.registry, client.enginePeopleNow, {
              environmentId,
              input: { orgId, space: "tasks" },
            }),
        }),
      setRoles: async (read, [first, ...rest]) =>
        first === undefined
          ? { ok: true, value: null }
          : avalonListSend({
              online,
              send: () =>
                runAvalonCommand(app.registry, client.engineSetRoles, {
                  environmentId,
                  input: { orgId, read, changes: [first, ...rest] },
                }),
            }),
    };
  }

  /**
   * Asking the owners to open a Space that is closed to this person. Whether there is such a Space is
   * never said, so what the screen says afterwards holds either way.
   */
  function useAvalonAskToOpen({ environmentId, orgId }: AvalonScreenTarget, space: string) {
    const { run, busy, problem } = useSending(environmentId);
    const may = useAtomValue(client.engineAskToOpen.permissionAtom(environmentId));
    const [asked, setAsked] = useState<string | null>(null);
    return {
      may,
      busy,
      problem,
      asked: asked === space,
      ask: async () => {
        const done = await run(() =>
          runAvalonCommand(app.registry, client.engineAskToOpen, {
            environmentId,
            input: { orgId, space },
          }),
        );
        if (done !== null) setAsked(space);
      },
    };
  }

  /** The Spaces one teammate can open, by role, and giving or taking one from their own page. */
  function useAvalonEnginePersonSpaces(target: AvalonScreenTarget, person: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useAvalonLiveScope(target);
    const atom: Read<{ readonly spaces: ReadonlyArray<AvalonEnginePeople> }> =
      viewer === null
        ? waiting
        : client.enginePersonSpaces({ environmentId, input: { orgId, person, viewer } });
    const spaces = avalonWorkReadState(useAtomValue(atom));
    const refresh = useAvalonReread(atom);
    return { spaces, refresh, ...useSettingRoles(target, refresh) };
  }

  /** Puts an earlier version live again in place of `over`: the one way back from any change to a Space. */
  const restore = (
    { environmentId, orgId }: AvalonScreenTarget,
    space: string,
    version: number,
    over: number,
  ) =>
    avalonGoBack(
      (shown) =>
        runAvalonCommand(app.registry, client.engineRestore, {
          environmentId,
          input: { orgId, space, version, over, ...shown },
        }),
      engine.mayShow,
    );
  function useAvalonEngineRestore(target: AvalonScreenTarget) {
    const { environmentId } = target;
    return (space: string, version: number, over: number) =>
      avalonListSend({
        online: () => app.avalonHostConnected(environmentId),
        send: () => restore(target, space, version, over),
      });
  }

  /** Every version, newest first. */
  function useAvalonEngineVersions(target: AvalonScreenTarget, space: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useAvalonLiveScope(target);
    const atom: Read<SpaceVersions> =
      viewer === null
        ? waiting
        : client.engineVersions({ environmentId, input: { orgId, space, viewer } });
    const versions = avalonWorkReadState(useAtomValue(atom));
    const { run, ...sending } = useSending(environmentId);
    const may = useAtomValue(client.engineRestore.permissionAtom(environmentId));
    return {
      versions,
      refresh: useAvalonReread(atom),
      may,
      ...sending,
      /** Live at once in place of `over`. Resolves to null when it can't, and `problem` says why. */
      goBack: (version: number, over: number) => run(() => restore(target, space, version, over)),
    };
  }

  /** Page notices belong to a whole place. Versions and Settings read just their own Space. */
  function useAvalonEngineNewer(
    target: AvalonScreenTarget,
    where: string | { readonly space: string; readonly page: AvalonEnginePageView | null } | null,
    onApplied?: (update: NonNullable<AvalonEngineNewer["applied"]>) => (() => void) | void,
  ) {
    const { environmentId, orgId } = target;
    const { viewer, active } = useAvalonLiveScope(target);
    const shown = useAtomValue(engine.avalonEngineShownAtom(target));
    const onPage = typeof where !== "string";
    const here = onPage ? where?.space : where;
    const card = onPage ? where?.page?.space : undefined;
    const space = onPage ? (card?.inside?.space ?? card?.space) : where;
    const atom: Read<AvalonEngineNewer> =
      viewer === null || space === undefined || (onPage && (!active || shown.waiting))
        ? noOffer
        : client.engineNewer({ environmentId, input: { orgId, space, viewer, onPage } });
    const read = avalonWorkReadState(useAtomValue(atom));
    const refresh = useAvalonReread(atom);
    const { run, ...sending } = useSending(environmentId);
    const may = useAtomValue(client.engineTakeNewer.permissionAtom(environmentId));
    const mayDismiss = useAtomValue(client.engineDismissNewer.permissionAtom(environmentId));
    const mayRestore = useAtomValue(client.engineRestore.permissionAtom(environmentId));
    const answer = read._tag === "ready" ? read.value : undefined;
    const applied = answer?.applied;
    const offer = answer?.offer;
    const change = offer?.space ?? space;
    const drafts = shown.drafts.filter((one) => one.changes);
    const [conflict, setConflict] = useState<AvalonEngineDraftView["conflicts"]>();
    const current = drafts.find((one) => one.draftId === here);
    const inside =
      onPage && space !== undefined
        ? drafts.filter(
            (one) =>
              one.draftId === space ||
              shown.spaces.some(
                (part) => part.inside?.space === space && part.space === one.draftId,
              ),
          )
        : [];
    const starter = current?.starterUpdate ? current : inside.find((one) => one.starterUpdate);
    const custom =
      current && !current.starterUpdate ? current : inside.find((one) => !one.starterUpdate);
    const update = starter?.draftId ?? (offer || (!onPage && answer?.name) ? change : undefined);
    const dismiss = (id: string, revision: string, retire?: { rev: number; savedAt: number }) =>
      run(() =>
        runAvalonCommand(app.registry, client.engineDismissNewer, {
          environmentId,
          input: { orgId, space: id, revision, retire },
        }),
      );
    const announced = useRef<string | null>(null);
    const close = useRef<(() => void) | undefined>(undefined);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retire only this page's toast when the user leaves the Space
    useEffect(
      () => () => {
        close.current?.();
        close.current = undefined;
      },
      [environmentId, orgId, viewer, here],
    );
    const show = useEffectEvent((one: NonNullable<AvalonEngineNewer["applied"]>) => {
      close.current = onApplied?.(one) ?? undefined;
      void dismiss(one.space, one.revision).then(() => refresh());
    });
    const key =
      applied && onApplied && mayRestore && mayDismiss
        ? JSON.stringify([environmentId, orgId, viewer, applied.space, applied.revision])
        : null;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- acknowledge the host notice only after the visible page has offered Undo
    useEffect(() => {
      if (!key || !applied || announced.current === key) return;
      announced.current = key;
      show(applied);
    }, [key, applied]);
    return {
      conflict,
      reviews: [
        ...(update
          ? [{ space: update, update: true, made: starter ? 0 : ("offer" as const) }]
          : []),
        ...(custom ? [{ space: custom.draftId, update: false, made: 0 }] : []),
      ] satisfies AvalonEngineReview[],
      starter: starter !== undefined,
      lines: offer?.lines ?? [],
      read,
      refresh,
      may,
      mayDismiss,
      ...sending,
      keep: async (draft: AvalonEngineDraftView) => {
        if (
          !draft.starterUpdate ||
          !draft.starterRevision ||
          draft.savedAt === undefined ||
          !mayDismiss
        )
          return false;
        const done = await dismiss(draft.space, draft.starterRevision, {
          rev: draft.rev,
          savedAt: draft.savedAt,
        });
        return done !== null;
      },
      take: async (overDraft = false) => {
        if (change === undefined) return null;
        setConflict(undefined);
        const done = await run(async () => {
          const result = await runAvalonCommand(app.registry, client.engineTakeNewer, {
            environmentId,
            input: { orgId, space: change, ...(overDraft ? { overDraft } : {}) },
          });
          if (AsyncResult.isFailure(result)) {
            const error = squashAtomCommandFailure(result);
            if (isAvalonChatError(error) && error.updateConflict === true)
              setConflict(error.conflicts ?? { stays: [], leaves: [] });
          }
          return result;
        });
        return done?._tag === "draft" ? (done.draft.savedAt ?? 0) : (done?._tag ?? null);
      },
    };
  }

  /** The Space's printed pages with a look of their own: whether each prints in it, and the switch. */
  function useAvalonSpaceLooks(target: AvalonScreenTarget, space: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useAvalonLiveScope(target);
    const atom: Read<AvalonEngineLooks> =
      viewer === null
        ? waiting
        : client.engineLooks({ environmentId, input: { orgId, space, viewer } });
    const read = avalonWorkReadState(useAtomValue(atom));
    const refresh = useAvalonReread(atom);
    const { run, ...sending } = useSending(environmentId);
    return {
      pages: read._tag === "ready" ? read.value.pages : [],
      /** Why nothing is known of them: never the same as there being none. */
      failed: read._tag === "failed" ? read : null,
      refresh,
      may: useAtomValue(client.engineSetLook.permissionAtom(environmentId)),
      ...sending,
      setLook: async (kind: string, on: boolean) => {
        await run(() =>
          runAvalonCommand(app.registry, client.engineSetLook, {
            environmentId,
            input: { orgId, space, kind, on },
          }),
        );
        refresh();
      },
    };
  }

  /** What was done to a Space itself, newest first. */
  function useAvalonEngineNotes(target: AvalonScreenTarget, space: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useAvalonLiveScope(target);
    const atom: Read<NotesPage> =
      viewer === null
        ? waiting
        : client.engineNotes({ environmentId, input: { orgId, space, viewer } });
    const read = avalonWorkReadState(useAtomValue(atom));
    const [older, setOlder] = useState<OlderNotes | null>(null);
    const { run, ...sending } = useSending(environmentId);
    const key = JSON.stringify([environmentId, orgId, viewer, space]);
    const more = older?.key === key ? older : null;
    const held = read._tag === "ready" ? read.value : null;
    const next = more === null ? held?.next : more.next;
    return {
      read,
      refresh: useAvalonReread(atom),
      notes: held === null ? [] : avalonNotesJoined(held.notes, more?.notes ?? []),
      ...sending,
      more:
        next === undefined
          ? null
          : async () => {
              const page = await run(() =>
                runAvalonCommand(app.registry, client.engineOlderNotes, {
                  environmentId,
                  input: { orgId, space, before: next },
                }),
              );
              if (page === null) return;
              // The newest page moves on as things happen, so what it showed is kept too.
              const notes = [...(more?.notes ?? held?.notes ?? []), ...page.notes];
              setOlder({ key, notes, ...(page.next === undefined ? {} : { next: page.next }) });
            },
    };
  }

  /** Keeps a Space inside another, or takes it out. The answer says where it was, to undo it. */
  function useAvalonEnginePlace(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const may = useAtomValue(client.enginePlace.permissionAtom(environmentId));
    return {
      may,
      place: (space: string, into: string | null, at?: number) =>
        avalonListSend({
          online: () => app.avalonHostConnected(environmentId),
          send: () =>
            runAvalonCommand(app.registry, client.enginePlace, {
              environmentId,
              input: { orgId, space, into, ...(at === undefined ? {} : { at }) },
            }),
        }),
    };
  }

  /** What a Space does by itself, switching one on or off, and what each has done. */
  function useAvalonEngineAutomations(target: AvalonScreenTarget, space: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useAvalonLiveScope(target);
    const atom: Read<{ readonly triggers: ReadonlyArray<AvalonEngineTrigger> }> =
      viewer === null
        ? waiting
        : client.engineAutomations({ environmentId, input: { orgId, space, viewer } });
    const automations = avalonWorkReadState(useAtomValue(atom));
    const refresh = useAvalonReread(atom);
    const { run, ...sending } = useSending(environmentId);
    const may = useAtomValue(client.engineAutomationPause.permissionAtom(environmentId));
    return {
      automations,
      refresh,
      may,
      ...sending,
      /** On, it acts as whoever switched it on. */
      switchTo: async (triggerId: string, on: boolean) => {
        const done = await run(() =>
          runAvalonCommand(app.registry, client.engineAutomationPause, {
            environmentId,
            input: { orgId, triggerId, paused: !on },
          }),
        );
        refresh();
        return done !== null;
      },
      remove: async (triggerId: string) => {
        const done = await run(() =>
          runAvalonCommand(app.registry, client.engineAutomationRemove, {
            environmentId,
            input: { orgId, triggerId },
          }),
        );
        refresh();
        return done !== null;
      },
      /** Newest first; `before` is the last page's `next`. */
      runs: (triggerId: string, before?: number) =>
        run(() =>
          runAvalonCommand(app.registry, client.engineAutomationRuns, {
            environmentId,
            input: { orgId, triggerId, ...(before === undefined ? {} : { before }) },
          }),
        ),
    };
  }

  /** The Spaces put away, putting one away, pausing one, and bringing one back. */
  function useAvalonEngineArchive(target: AvalonScreenTarget) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useAvalonLiveScope(target);
    const atom: Read<{ readonly spaces: ReadonlyArray<AvalonEngineArchived> }> =
      viewer === null
        ? waiting
        : client.engineArchived({ environmentId, input: { orgId, viewer } });
    const archived = avalonWorkReadState(useAtomValue(atom));
    const refresh = useAvalonReread(atom);
    const { run, ...sending } = useSending(environmentId);
    const may = useAtomValue(client.engineArchive.permissionAtom(environmentId));
    return {
      archived,
      refresh,
      may,
      ...sending,
      /** `letGo`: its reminders stop with it, instead of going on from Promises and dates. */
      archive: async (space: string, letGo = false) => {
        const done = await run(() =>
          runAvalonCommand(app.registry, client.engineArchive, {
            environmentId,
            input: { orgId, space, ...(letGo ? { letGo } : {}) },
          }),
        );
        refresh();
        return done;
      },
      pause: (space: string, paused: boolean, letGo = false) =>
        run(() =>
          runAvalonCommand(app.registry, client.enginePause, {
            environmentId,
            input: { orgId, space, paused, ...(letGo ? { letGo } : {}) },
          }),
        ),
      /** `live` when it is open again; `draft` when it has to be checked and published first. */
      bringBack: async (space: string, overDraft = false) => {
        const done = await run(() =>
          runAvalonCommand(app.registry, client.engineBringBack, {
            environmentId,
            input: { orgId, space, ...(overDraft ? { overDraft } : {}) },
          }),
        );
        refresh();
        return done;
      },
    };
  }

  /** Mail that becomes records of a Space: what is set up, trying a plan, and the mail it took. */
  /** `own`: what this person paid themselves, from their own mailbox. Anyone may who can add it. */
  function useAvalonEngineFeeds(target: AvalonScreenTarget, space: string, own = false) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useAvalonLiveScope(target);
    const atom: Read<SpaceFeeds> =
      viewer === null
        ? waiting
        : client.engineFeeds({ environmentId, input: { orgId, space, viewer, own } });
    const feeds = avalonWorkReadState(useAtomValue(atom));
    const refresh = useAvalonReread(atom);
    const { run, fail, ...sending } = useSending(environmentId);
    const may = useAtomValue(client.engineFeedTurn.permissionAtom(environmentId));
    const send = { environmentId };
    const whose = own ? { own } : {};
    return {
      feeds,
      own,
      refresh,
      may,
      ...sending,
      tryOut: (plan: AvalonEngineFeedPlan) =>
        run(() =>
          runAvalonCommand(app.registry, client.engineFeedTry, {
            ...send,
            input: { orgId, plan, ...whose },
          }),
        ),
      save: async (plan: AvalonEngineFeedPlan, feedId?: string) => {
        const saved = await run(() =>
          runAvalonCommand(app.registry, client.engineFeedSave, {
            ...send,
            input: { orgId, plan, ...whose, ...(feedId === undefined ? {} : { feedId }) },
          }),
        );
        refresh();
        // A host from before people's own mail drops `own` and takes this for the company's.
        if (own && saved !== null && saved.own !== true) {
          fail(mSource(AVALON_ENGINE_MAIL_COPY.hostIsOlder));
          return null;
        }
        return saved;
      },
      /** `mark` names the plan the owner was looking at: the host refuses if it has changed. */
      turn: async (change: Omit<AvalonEngineFeedTurnInput, "orgId">) => {
        const turned = await run(() =>
          runAvalonCommand(app.registry, client.engineFeedTurn, {
            ...send,
            input: { orgId, ...change },
          }),
        );
        refresh();
        return turned;
      },
      /** A person's own statement as lines to pick from. The host keeps nothing of it. */
      ownLines: (data: string, { password, ...said }: AvalonOwnLinesHow) =>
        run(() =>
          runAvalonCommand(app.registry, client.engineOwnLines, {
            ...send,
            input: {
              orgId,
              space,
              data,
              ...(password === undefined ? {} : { password: Redacted.make(password) }),
              ...said,
            },
          }),
        ),
      ownLinesAdd: async (picked: Omit<AvalonEngineOwnLinesAddInput, "orgId" | "space">) => {
        const added = await run(() =>
          runAvalonCommand(app.registry, client.engineOwnLinesAdd, {
            ...send,
            input: { orgId, space, ...picked },
          }),
        );
        refresh();
        return added;
      },
      /** From then on that shop's receipts ask again. */
      stopShop: async (shop: string) => {
        const stopped = await run(() =>
          runAvalonCommand(app.registry, client.engineOwnFollowStop, {
            ...send,
            input: { orgId, shop },
          }),
        );
        refresh();
        return stopped;
      },
      items: (feedId: string, before?: string) =>
        run(() =>
          runAvalonCommand(app.registry, client.engineFeedItems, {
            ...send,
            input: { orgId, feedId, ...(before === undefined ? {} : { before }) },
          }),
        ),
      item: async (change: Omit<AvalonEngineFeedItemInput, "orgId">) => {
        const done = await run(() =>
          runAvalonCommand(app.registry, client.engineFeedItem, {
            ...send,
            input: { orgId, ...change },
          }),
        );
        refresh();
        return done;
      },
    };
  }

  return {
    useAvalonAskToOpen,
    useAvalonTaskAccessCalls,
    useAvalonEnginePeople,
    useAvalonEnginePersonSpaces,
    useAvalonEngineRestore,
    useAvalonEngineVersions,
    useAvalonEngineNewer,
    useAvalonSpaceLooks,
    useAvalonEngineNotes,
    useAvalonEngineArchive,
    useAvalonEngineFeeds,
    useAvalonEnginePlace,
    useAvalonEngineAutomations,
  };
}
