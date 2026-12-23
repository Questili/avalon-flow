import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type {
  KinEngineArchived,
  KinEngineFeed,
  KinEngineFeedItemInput,
  KinEngineFeedPlan,
  KinEngineFeedTurnInput,
  KinEngineNote,
  KinEnginePeople,
  KinEngineRoleChange,
  KinEngineTrigger,
  KinEngineVersion,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";

import type { AtomCommandResult } from "../../state/runtime.ts";
import { makeKinLiveHooks, type KinHookApp } from "../react/kinHookApp.ts";
import { kinListSend } from "../kinLists.ts";
import { runKinCommand } from "../kinRunCommand.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import { kinWorkReadState } from "../kinWorkForms.ts";
import { kinNotesJoined, makeKinEngineGovernClient } from "./governClient.ts";
import type { KinEngineHears } from "./live.ts";
import { kinRolesRead } from "./rolePeople.ts";

type Read<A> = Atom.Atom<AsyncResult.AsyncResult<A, unknown>>;
interface SpaceVersions {
  readonly name: string;
  readonly versions: ReadonlyArray<KinEngineVersion>;
}
interface SpaceFeeds {
  readonly feeds: ReadonlyArray<KinEngineFeed>;
  readonly senders: ReadonlyArray<string>;
}
interface NotesPage {
  readonly notes: ReadonlyArray<KinEngineNote>;
  readonly next?: number | undefined;
}
interface OlderNotes extends NotesPage {
  readonly key: string;
}

/**
 * Running a Space, for its owners: who holds which role, its versions, and putting it away. The
 * host refuses anyone else, which each read says as `refused`. Call once per app, with the client
 * of `makeKinEngineHooks`, so both hear one change stream.
 */
export function makeKinEngineGovernHooks<R, ER>(app: KinHookApp<R, ER>, engine: KinEngineHears) {
  const client = makeKinEngineGovernClient(app.runtime, engine);
  const { useKinLiveScope } = makeKinLiveHooks(app);

  /** Sends one change at a time; `problem` is what the host said when it refused. */
  function useSending(environmentId: KinScreenTarget["environmentId"]) {
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const run = async <A>(
      send: () => Promise<AtomCommandResult<A, unknown>>,
    ): Promise<A | null> => {
      setBusy(true);
      setProblem(null);
      try {
        const result = await kinListSend({
          online: () => app.kinHostConnected(environmentId),
          send,
        });
        if (result.ok) return result.value;
        setProblem(result.problem);
        return null;
      } finally {
        setBusy(false);
      }
    };
    return { busy, problem, clear: () => setProblem(null), run };
  }

  /** Gives and takes roles, all or none. The host refuses if a role has changed since `read`. */
  function useSettingRoles(target: KinScreenTarget, refresh: () => void) {
    const { environmentId, orgId } = target;
    const { run, ...sending } = useSending(environmentId);
    const may = useAtomValue(client.engineSetRoles.permissionAtom(environmentId));
    return {
      may,
      ...sending,
      setRoles: async (
        read: KinEnginePeople,
        changes: ReadonlyArray<KinEngineRoleChange>,
        beside?: ReadonlyArray<string>,
      ) => {
        const done = await run(() =>
          runKinCommand(app.registry, client.engineSetRoles, {
            environmentId,
            input: {
              orgId,
              space: read.space,
              ...(beside === undefined ? {} : { beside }),
              read: kinRolesRead(read),
              changes,
            },
          }),
        );
        refresh();
        return done !== null;
      },
    };
  }

  /** Who can open a Space, in the host's own words for each role, and giving or taking one. */
  function useKinEnginePeople(
    target: KinScreenTarget,
    space: string,
    beside?: ReadonlyArray<string>,
  ) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useKinLiveScope(target);
    const atom: Read<KinEnginePeople> =
      viewer === null
        ? waiting
        : client.enginePeople({
            environmentId,
            input: { orgId, space, viewer, ...(beside === undefined ? {} : { beside }) },
          });
    const people = kinWorkReadState(useAtomValue(atom));
    const refresh = useAtomRefresh(atom);
    return { people, refresh, ...useSettingRoles(target, refresh) };
  }

  /** The Spaces one teammate can open, by role, and giving or taking one from their own page. */
  function useKinEnginePersonSpaces(target: KinScreenTarget, person: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useKinLiveScope(target);
    const atom: Read<{ readonly spaces: ReadonlyArray<KinEnginePeople> }> =
      viewer === null
        ? waiting
        : client.enginePersonSpaces({ environmentId, input: { orgId, person, viewer } });
    const spaces = kinWorkReadState(useAtomValue(atom));
    const refresh = useAtomRefresh(atom);
    return { spaces, refresh, ...useSettingRoles(target, refresh) };
  }

  /**
   * Every version, newest first. `goBack` only makes a draft, which `useKinEngineDraft` then checks
   * and publishes; its `problems` name the records that version couldn't hold.
   */
  function useKinEngineVersions(target: KinScreenTarget, space: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useKinLiveScope(target);
    const atom: Read<SpaceVersions> =
      viewer === null
        ? waiting
        : client.engineVersions({ environmentId, input: { orgId, space, viewer } });
    const versions = kinWorkReadState(useAtomValue(atom));
    const { run, ...sending } = useSending(environmentId);
    const may = useAtomValue(client.engineGoBack.permissionAtom(environmentId));
    return {
      versions,
      refresh: useAtomRefresh(atom),
      may,
      ...sending,
      /** `overDraft` only once the owner agreed to lose the draft that is there. */
      goBack: (version: number, overDraft = false) =>
        run(() =>
          runKinCommand(app.registry, client.engineGoBack, {
            environmentId,
            input: { orgId, space, version, ...(overDraft ? { overDraft } : {}) },
          }),
        ),
    };
  }

  /** What was done to a Space itself, newest first. */
  function useKinEngineNotes(target: KinScreenTarget, space: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useKinLiveScope(target);
    const atom: Read<NotesPage> =
      viewer === null
        ? waiting
        : client.engineNotes({ environmentId, input: { orgId, space, viewer } });
    const read = kinWorkReadState(useAtomValue(atom));
    const [older, setOlder] = useState<OlderNotes | null>(null);
    const { run, ...sending } = useSending(environmentId);
    const key = JSON.stringify([environmentId, orgId, viewer, space]);
    const more = older?.key === key ? older : null;
    const held = read._tag === "ready" ? read.value : null;
    const next = more === null ? held?.next : more.next;
    return {
      read,
      refresh: useAtomRefresh(atom),
      notes: held === null ? [] : kinNotesJoined(held.notes, more?.notes ?? []),
      ...sending,
      more:
        next === undefined
          ? null
          : async () => {
              const page = await run(() =>
                runKinCommand(app.registry, client.engineOlderNotes, {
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
  function useKinEnginePlace(target: KinScreenTarget) {
    const { environmentId, orgId } = target;
    const may = useAtomValue(client.enginePlace.permissionAtom(environmentId));
    return {
      may,
      place: (space: string, into: string | null, at?: number) =>
        kinListSend({
          online: () => app.kinHostConnected(environmentId),
          send: () =>
            runKinCommand(app.registry, client.enginePlace, {
              environmentId,
              input: { orgId, space, into, ...(at === undefined ? {} : { at }) },
            }),
        }),
    };
  }

  /** What a Space does by itself, switching one on or off, and what each has done. */
  function useKinEngineAutomations(target: KinScreenTarget, space: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useKinLiveScope(target);
    const atom: Read<{ readonly triggers: ReadonlyArray<KinEngineTrigger> }> =
      viewer === null
        ? waiting
        : client.engineAutomations({ environmentId, input: { orgId, space, viewer } });
    const automations = kinWorkReadState(useAtomValue(atom));
    const refresh = useAtomRefresh(atom);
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
          runKinCommand(app.registry, client.engineAutomationPause, {
            environmentId,
            input: { orgId, triggerId, paused: !on },
          }),
        );
        refresh();
        return done !== null;
      },
      remove: async (triggerId: string) => {
        const done = await run(() =>
          runKinCommand(app.registry, client.engineAutomationRemove, {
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
          runKinCommand(app.registry, client.engineAutomationRuns, {
            environmentId,
            input: { orgId, triggerId, ...(before === undefined ? {} : { before }) },
          }),
        ),
    };
  }

  /** The Spaces put away, putting one away, pausing one, and bringing one back. */
  function useKinEngineArchive(target: KinScreenTarget) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useKinLiveScope(target);
    const atom: Read<{ readonly spaces: ReadonlyArray<KinEngineArchived> }> =
      viewer === null
        ? waiting
        : client.engineArchived({ environmentId, input: { orgId, viewer } });
    const archived = kinWorkReadState(useAtomValue(atom));
    const refresh = useAtomRefresh(atom);
    const { run, ...sending } = useSending(environmentId);
    const may = useAtomValue(client.engineArchive.permissionAtom(environmentId));
    return {
      archived,
      refresh,
      may,
      ...sending,
      archive: async (space: string) => {
        const done = await run(() =>
          runKinCommand(app.registry, client.engineArchive, {
            environmentId,
            input: { orgId, space },
          }),
        );
        refresh();
        return done;
      },
      pause: (space: string, paused: boolean) =>
        run(() =>
          runKinCommand(app.registry, client.enginePause, {
            environmentId,
            input: { orgId, space, paused },
          }),
        ),
      /** `live` when it is open again; `draft` when it has to be checked and published first. */
      bringBack: async (space: string, overDraft = false) => {
        const done = await run(() =>
          runKinCommand(app.registry, client.engineBringBack, {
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
  function useKinEngineFeeds(target: KinScreenTarget, space: string) {
    const { environmentId, orgId } = target;
    const { viewer, atom: waiting } = useKinLiveScope(target);
    const atom: Read<SpaceFeeds> =
      viewer === null
        ? waiting
        : client.engineFeeds({ environmentId, input: { orgId, space, viewer } });
    const feeds = kinWorkReadState(useAtomValue(atom));
    const refresh = useAtomRefresh(atom);
    const { run, ...sending } = useSending(environmentId);
    const may = useAtomValue(client.engineFeedTurn.permissionAtom(environmentId));
    const send = { environmentId };
    return {
      feeds,
      refresh,
      may,
      ...sending,
      tryOut: (plan: KinEngineFeedPlan) =>
        run(() =>
          runKinCommand(app.registry, client.engineFeedTry, { ...send, input: { orgId, plan } }),
        ),
      save: async (plan: KinEngineFeedPlan, feedId?: string) => {
        const saved = await run(() =>
          runKinCommand(app.registry, client.engineFeedSave, {
            ...send,
            input: { orgId, plan, ...(feedId === undefined ? {} : { feedId }) },
          }),
        );
        refresh();
        return saved;
      },
      /** `mark` names the plan the owner was looking at: the host refuses if it has changed. */
      turn: async (change: Omit<KinEngineFeedTurnInput, "orgId">) => {
        const turned = await run(() =>
          runKinCommand(app.registry, client.engineFeedTurn, {
            ...send,
            input: { orgId, ...change },
          }),
        );
        refresh();
        return turned;
      },
      items: (feedId: string, before?: string) =>
        run(() =>
          runKinCommand(app.registry, client.engineFeedItems, {
            ...send,
            input: { orgId, feedId, ...(before === undefined ? {} : { before }) },
          }),
        ),
      item: async (change: Omit<KinEngineFeedItemInput, "orgId">) => {
        const done = await run(() =>
          runKinCommand(app.registry, client.engineFeedItem, {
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
    useKinEnginePeople,
    useKinEnginePersonSpaces,
    useKinEngineVersions,
    useKinEngineNotes,
    useKinEngineArchive,
    useKinEngineFeeds,
    useKinEnginePlace,
    useKinEngineAutomations,
  };
}
