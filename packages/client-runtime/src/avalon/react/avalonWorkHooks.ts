import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { msg, type M } from "gt-i18n";
import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  AvalonChatTaskRef,
  AvalonOrgId,
  AvalonOwnerTimeZone,
  AvalonPartyPage,
  AvalonPartyRow,
  AvalonPeopleListInvitesResult,
  AvalonPeopleListResult,
  AvalonPeopleProfilesResult,
  AvalonProjectPage,
  AvalonProjectRow,
  AvalonRecordDetail,
  AvalonRecordState,
  AvalonWorkHistoryItem,
  AvalonRecordKey,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useRef, useState } from "react";

import { avalonListSend } from "../avalonLists.ts";
import { runAvalonCommand } from "../avalonRunCommand.ts";
import { avalonAccessMeAtom } from "../avalonAccess.ts";
import type { AvalonClient } from "../avalonClient.ts";
import { avalonSectionNamed, avalonSectionOn } from "../avalonShell.ts";
import { avalonHostLink, type AvalonRouteHost } from "../avalonHost.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import { avalonInvitedPeople, avalonOpenCountsFollower } from "../avalonTeam.ts";
import {
  AVALON_WORK_MILESTONE,
  avalonWorkClosed,
  avalonWorkNames,
  avalonWorkScreenState,
  avalonWorkSettled,
  avalonWorkStatusText,
  avalonWorkAnswerKept,
  avalonWorkAnswerOf,
  type AvalonWorkAnswers,
  type AvalonWorkAnswersHeld,
  type AvalonWorkRef,
  type AvalonWorkScreenState,
} from "../avalonWork.ts";
import {
  AVALON_WORK_COPY,
  createAvalonWorkChanges,
  createAvalonWorkItemWatch,
  avalonWorkChangesStart,
  avalonWorkStatePatch,
} from "../avalonWorkChanges.ts";
import {
  AVALON_PROJECTS_DEFAULT_FILTER,
  avalonClientPageKeys,
  avalonClientsQuery,
  avalonClientsSameFilter,
  avalonProjectPageKeys,
  avalonProjectTasksQuery,
  avalonProjectsQuery,
  avalonProjectsSameFilter,
  avalonProjectClients,
  avalonWorkRefOf,
  type AvalonClientsElsewhere,
  type AvalonClientsFilter,
  type AvalonProjectsFilter,
} from "../avalonWorkClients.ts";
import {
  createAvalonWorkForm,
  createAvalonWorkPageWatch,
  avalonWorkReadState,
  type AvalonWorkFormState,
} from "../avalonWorkForms.ts";
import {
  AVALON_PICKER_SEARCH_IDLE,
  createAvalonListKeeper,
  createAvalonPagedList,
  createAvalonPickerSearch,
  createAvalonPickerSearchSlot,
  type AvalonPickerSearch,
  type AvalonPickerSearchState,
  avalonPagedListInitial,
  mapPage,
  type AvalonPagedListState,
} from "../avalonWorkList.ts";
import {
  createAvalonWorkEpochAtom,
  avalonNoWorkEpochAtom,
  avalonWorkChangeEpoch,
  avalonWorkChangeSeq,
  avalonWorkListsMark,
  type AvalonWorkChange,
  type AvalonWorkLive,
} from "../avalonWorkStream.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

/** The app's own host and environment reads Work's hooks go through. */
export interface AvalonWorkUses {
  readonly useAvalonHostAt: (environmentId: EnvironmentId) => AvalonRouteHost;
  readonly catalogValueAtom: Atom.Atom<{
    readonly isReady: boolean;
    readonly entries: { readonly has: (id: EnvironmentId) => boolean };
  }>;
  /** The phone keeps the host's answers to a task's changes for every screen of that task. */
  readonly keepAnswers?: boolean;
}

// Read only by a session that may read Work; others ask the host nothing.
const noLiveAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonWorkLive, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noPeopleAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPeopleListResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noZoneAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonOwnerTimeZone, unknown>> = Atom.make(
  AsyncResult.initial(),
);
const noProfilesAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPeopleProfilesResult, unknown>> =
  Atom.make(AsyncResult.initial());
const noInvitesAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPeopleListInvitesResult, unknown>> =
  Atom.make(AsyncResult.initial());

/** Who is signed in to this host, by person id; null until the host says. */
function useAvalonViewer<R, ER>(
  runtime: AvalonHookApp<R, ER>["runtime"],
  environmentId: EnvironmentId,
): string | null {
  return useAtomValue(avalonAccessMeAtom(runtime, environmentId))?.personId ?? null;
}

export const avalonSchedule = (run: () => void, ms: number) =>
  scheduleAvalonBounded({ delayMs: ms, maxRuns: 1 }, () => {
    run();
  });

type Paged<Filter extends { readonly text: string }, Row> = ReturnType<
  typeof createAvalonPagedList<Filter, Row>
>;

/** Lists of one kind kept while their screen is away (`createAvalonListKeeper`). */
export type AvalonPagedKeeper<Filter extends { readonly text: string }, Row> = ReturnType<
  typeof createAvalonListKeeper<Paged<Filter, Row>, AvalonPagedListState<Filter, Row>>
>;

const avalonPagedKeeper = <Filter extends { readonly text: string }, Row>(): AvalonPagedKeeper<
  Filter,
  Row
> => createAvalonListKeeper<Paged<Filter, Row>, AvalonPagedListState<Filter, Row>>(Date.now);

const noTeamProfilesAtom = Atom.make(null);

const NO_WORDS = { text: "" };

const noChoicesAtom: Atom.Atom<
  AsyncResult.AsyncResult<
    {
      readonly clients: ReadonlyArray<AvalonPartyRow>;
      readonly projects: ReadonlyArray<AvalonProjectRow>;
      readonly doneProjects: ReadonlyArray<AvalonProjectRow>;
    },
    unknown
  >
> = Atom.make(AsyncResult.initial());

/** Work's live counts, people, lists, pages, pickers and forms, on one app's client. */
export function makeAvalonWorkHooks<R, ER>(app: AvalonHookApp<R, ER>, uses: AvalonWorkUses) {
  const { avalonClient, registry, avalonHostConnected } = app;
  const { useAvalonHostAt, catalogValueAtom } = uses;
  const clientLists = avalonPagedKeeper<AvalonClientsFilter, AvalonPartyRow>();
  const projectLists = avalonPagedKeeper<AvalonProjectsFilter, AvalonProjectRow>();
  const avalonWorkLiveAtom = ({ environmentId, orgId }: AvalonScreenTarget) =>
    avalonClient.workLive({ environmentId, input: { orgId } });
  const avalonWorkEpochAtom = createAvalonWorkEpochAtom(avalonWorkLiveAtom);

  // The host's answers to a person's changes, per host and org, read by every screen of a task.
  const avalonWorkAnswersAtom = Atom.family((_key: string) =>
    Atom.make<AvalonWorkAnswersHeld>({}).pipe(Atom.keepAlive),
  );
  const answersAtomOf = ({ environmentId, orgId }: AvalonScreenTarget) =>
    avalonWorkAnswersAtom(JSON.stringify([environmentId, orgId]));
  const viewerAtomOf = (environmentId: EnvironmentId) =>
    avalonAccessMeAtom(app.runtime, environmentId);

  function avalonWorkAnswersOf(target: AvalonScreenTarget): AvalonWorkAnswers {
    const atom = answersAtomOf(target);
    // Who is signed in when asked: another person on the same host never reads these.
    const viewer = () => registry.get(viewerAtomOf(target.environmentId))?.personId ?? null;
    return {
      get: (key) => avalonWorkAnswerOf(registry.get(atom), key, viewer()),
      put: (item) => registry.set(atom, avalonWorkAnswerKept(registry.get(atom), item, viewer())),
    };
  }

  /** The host's latest answer to this person's change to this task from any screen; null with none. */
  function useAvalonWorkAnswer(target: AvalonScreenTarget, key: AvalonRecordKey) {
    const viewer = useAtomValue(viewerAtomOf(target.environmentId))?.personId ?? null;
    return avalonWorkAnswerOf(useAtomValue(answersAtomOf(target)), key, viewer) ?? null;
  }

  /** The owner's changes to tasks on one host, for a list or a task on screen. */
  function useAvalonWorkChanges(
    { environmentId, orgId }: AvalonScreenTarget,
    /** A form that opens already typing over this task. */
    editing?: AvalonRecordDetail,
  ) {
    const update = app.useAtomCommand(avalonClient.workUpdate, { reportFailure: false });
    const assign = app.useAtomCommand(avalonClient.workAssign, { reportFailure: false });
    const confirm = app.useAtomCommand(avalonClient.workConfirm, { reportFailure: false });
    const decline = app.useAtomCommand(avalonClient.workDecline, { reportFailure: false });
    const tickStep = app.useAtomCommand(avalonClient.workTickStep, { reportFailure: false });
    const [state, setState] = useState(() => avalonWorkChangesStart(editing));
    const [changes] = useState(() =>
      createAvalonWorkChanges({
        orgId,
        update: (input) => update({ environmentId, input }),
        assign: (input) => assign({ environmentId, input }),
        confirm: (input) => confirm({ environmentId, input }),
        decline: (input) => decline({ environmentId, input }),
        tickStep: (input) => tickStep({ environmentId, input }),
        reread: (key) =>
          registry.refresh(avalonClient.workItem({ environmentId, input: { orgId, key } })),
        online: () => avalonHostConnected(environmentId),
        named: (text) =>
          avalonSectionNamed(
            registry.get(avalonAccessMeAtom(app.runtime, environmentId))?.shell,
            text,
          ),
        ...(uses.keepAnswers === true
          ? { answers: avalonWorkAnswersOf({ environmentId, orgId }) }
          : {}),
        ...(editing === undefined ? {} : { editing }),
        onChange: setState,
      }),
    );
    return { state, changes };
  }

  /** Work's counts and change number as one screen state, kept current by the host. */
  function useAvalonWork(target: AvalonScreenTarget): AvalonWorkScreenState {
    const allowed = useAtomValue(avalonClient.workRead.permissionStateAtom(target.environmentId));
    const live = useAtomValue(allowed === "granted" ? avalonWorkLiveAtom(target) : noLiveAtom);
    const host = useAvalonHostAt(target.environmentId);
    return avalonWorkScreenState({ allowed, link: avalonHostLink(host), live });
  }

  const followOpenCounts = avalonOpenCountsFollower();

  /** The open-task counts the profiles carry follow Work's task changes while Team is open. */
  function useAvalonOpenCounts({ environmentId, orgId }: AvalonScreenTarget) {
    const work = useAvalonWork({ environmentId, orgId });
    const mark =
      work._tag === "ready" && !work.stale ? avalonWorkListsMark(work.live, ["work"]) : null;
    const seq = mark?.seq ?? null;
    const epoch = mark?.epoch ?? null;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the profiles again when the host's Work stream says a task moved
    useEffect(() => {
      if (
        seq !== null &&
        epoch !== null &&
        followOpenCounts(`${environmentId}:${orgId}`, { seq, epoch })
      )
        registry.refresh(avalonClient.profiles({ environmentId, input: { orgId } }));
    }, [seq, epoch, environmentId, orgId]);
  }

  function useAvalonProfileResult(environmentId: EnvironmentId | null, orgId: AvalonOrgId | null) {
    return useAtomValue(
      environmentId === null || orgId === null
        ? noTeamProfilesAtom
        : avalonClient.profiles({ environmentId, input: { orgId } }),
    );
  }

  /**
   * Teammates re-invited who haven't opened the new link, for pickers to show as invited. Only a
   * session that hands out access can read invites; others get none.
   */
  function useAvalonReinvited({ environmentId, orgId }: AvalonScreenTarget, enabled = true) {
    const allowed =
      useAtomValue(avalonClient.inviteCreate.permissionAtom(environmentId)) && enabled;
    const result = useAtomValue(
      allowed ? avalonClient.invites({ environmentId, input: { orgId } }) : noInvitesAtom,
    );
    return avalonInvitedPeople(Option.getOrNull(AsyncResult.value(result))?.invites ?? null);
  }

  /** The company's time zone, where a picked day is a calendar day; `read` once the host answered. */
  function useAvalonWorkZone({ environmentId, orgId }: AvalonScreenTarget, enabled = true) {
    const result = useAtomValue(
      enabled ? avalonClient.workZone({ environmentId, input: { orgId } }) : noZoneAtom,
    );
    return {
      zone: Option.getOrNull(AsyncResult.value(result))?.timeZone ?? null,
      read: !AsyncResult.isInitial(result),
    };
  }

  /** Who Work can name and be given to. `enabled` is off for a viewer the host would refuse. */
  function useAvalonWorkDirectory({ environmentId, orgId }: AvalonScreenTarget, enabled: boolean) {
    const host = useAvalonHostAt(environmentId);
    const orgs = host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null;
    const result = useAtomValue(
      enabled ? avalonClient.people({ environmentId, input: { orgId } }) : noPeopleAtom,
    );
    const listed = Option.getOrNull(AsyncResult.value(result));
    const people = listed?.people ?? null;
    const invited = useAvalonReinvited({ environmentId, orgId }, enabled);
    const { zone } = useAvalonWorkZone({ environmentId, orgId }, enabled);
    const profiles = useAtomValue(
      enabled ? avalonClient.profiles({ environmentId, input: { orgId } }) : noProfilesAtom,
    );
    const me = orgs?.me.find((held) => held.orgId === orgId)?.personId;
    const readerZone =
      Option.getOrNull(AsyncResult.value(profiles))?.profiles.find(
        (profile) => profile.personId === me,
      )?.timeZone ?? null;
    return {
      orgs,
      people,
      joined: listed?.joined ?? null,
      invited,
      names: avalonWorkNames({
        orgs,
        orgId,
        people,
        apart: listed?.apart ?? null,
        zone,
        readerZone,
      }),
    };
  }

  /** Reads the open task again when Work says it changed, and not for anyone else's change. */
  function useAvalonWorkItemWatch(
    { environmentId, orgId }: AvalonScreenTarget,
    key: AvalonRecordKey,
    heldSeq: number | undefined | null,
    /** A milestone's tasks: a change to one reads the milestone again. */
    alsoKeys: ReadonlyArray<AvalonRecordKey> = [],
    enabled = true,
  ) {
    const live = Option.getOrNull(
      AsyncResult.value(
        useAtomValue(enabled ? avalonWorkLiveAtom({ environmentId, orgId }) : noLiveAtom),
      ),
    );
    const [watch] = useState(() =>
      createAvalonWorkItemWatch({
        key,
        reread: () =>
          registry.refresh(avalonClient.workItem({ environmentId, input: { orgId, key } })),
      }),
    );
    const named = Math.max(
      live?.changed[key] ?? 0,
      ...alsoKeys.map((also) => live?.changed[also] ?? 0),
    );
    const unnamed = live?.unnamed ?? 0;
    const epoch = live?.rows?.epoch;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the open task from the host again when the host announces a change to it
    useEffect(() => {
      watch.changed(
        { changed: { [key]: named }, unnamed, epoch },
        heldSeq === null ? null : heldSeq === undefined ? {} : { seq: heldSeq },
      );
    }, [watch, key, named, unnamed, epoch, heldSeq]);
  }

  /** Which environments this app can open a thread in, as a task card decides it. */
  function useAvalonWorkPlace(environmentId: EnvironmentId) {
    const catalog = useAtomValue(catalogValueAtom);
    return {
      environmentId,
      isKnownEnvironment: (id: EnvironmentId) => !catalog.isReady || catalog.entries.has(id),
    };
  }

  /**
   * One of Work's lists on screen: started when it shows, told each change number while current.
   * With `keep`, coming back shows what it held, kept by that keeper under that key.
   */
  function useAvalonPagedList<Filter extends { readonly text: string }, Row>(
    initial: Filter,
    make: (onChange: (state: AvalonPagedListState<Filter, Row>) => void) => Paged<Filter, Row>,
    /** The host's latest change number (and stream epoch when from Work); null while behind. */
    change: AvalonWorkChange | null,
    keep?: {
      readonly keeper: AvalonPagedKeeper<Filter, Row>;
      readonly key: string;
      /** The signed-in person (`useAvalonViewer`): another's kept list is never shown. */
      readonly viewer: string | null;
    },
    /** False until the viewer may read this list: nothing is asked of the host before then. */
    active = true,
  ) {
    const [kept] = useState(() =>
      keep === undefined ? null : keep.keeper.take(keep.key, make, keep.viewer),
    );
    const [resumed] = useState(
      () => kept !== null && keep !== undefined && keep.keeper.wasKept(kept),
    );
    const [state, setState] = useState(() =>
      resumed && kept !== null
        ? kept.list.getState()
        : avalonPagedListInitial<Filter, Row>(initial),
    );
    const [list] = useState(() => kept?.list ?? make(setState));
    const keeper = keep?.keeper ?? null;
    const seq = change === null ? null : avalonWorkChangeSeq(change);
    const epoch = change === null ? null : avalonWorkChangeEpoch(change);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the list's reads from the host when it shows (or catches a kept one up), and abandons what is in flight when it leaves
    useEffect(() => {
      if (!active) return;
      if (keeper === null || kept === null) {
        list.start();
        return list.dispose;
      }
      keeper.show(kept, setState);
      if (resumed) keeper.resume(kept);
      else list.start();
      return () => keeper.hide(kept);
    }, [active, keeper, kept, list, resumed]);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the list's reader the host's latest change number, so it reads again only when the rows are behind
    useEffect(() => {
      if (seq !== null) list.changed(epoch === null ? seq : { seq, epoch });
    }, [list, seq, epoch]);
    return { state, list };
  }

  /** The clients list: late first, then no next step, then by name, a page at a time. */
  function useAvalonClientsList(
    { environmentId, orgId }: AvalonScreenTarget,
    change: AvalonWorkChange | null,
    /** Where it starts; read once, as the list is made. */
    initial: AvalonClientsFilter,
    /** Read once too: a screen whose answer changes mounts the list again. */
    elsewhere: AvalonClientsElsewhere = {},
  ) {
    return useAvalonPagedList<AvalonClientsFilter, AvalonPartyRow>(
      initial,
      (onChange) =>
        createAvalonPagedList({
          initial,
          sameFilter: avalonClientsSameFilter,
          idOf: (row) => row.recordId,
          onChange,
          schedule: avalonSchedule,
          read: async (filter, page) =>
            mapPage(
              await runAvalonCommand(registry, avalonClient.workClients, {
                environmentId,
                input: { ...avalonClientsQuery(orgId, filter, elsewhere), ...page },
              }),
              (value) => ({ ...value, rows: value.parties }),
            ),
        }),
      change,
      {
        keeper: clientLists,
        key: JSON.stringify([environmentId, orgId, initial, elsewhere.prospectsElsewhere === true]),
        viewer: useAvalonViewer(app.runtime, environmentId),
      },
    );
  }

  /** The projects list: under way, done or dropped, soonest target first. */
  function useAvalonProjectsList(
    { environmentId, orgId }: AvalonScreenTarget,
    change: AvalonWorkChange | null,
    view: AvalonProjectsFilter["view"] = "open",
    active = true,
    /** Where it starts: one client's projects, when its page opened it. */
    party: AvalonWorkRef | null = null,
    /**
     * For a member without Clients: the projects they lead, are on or hold a task in, which the
     * host reads without the Clients place.
     */
    forTask = false,
  ) {
    const initial = {
      ...AVALON_PROJECTS_DEFAULT_FILTER,
      view,
      ...(party === null ? {} : { party }),
    };
    return useAvalonPagedList<AvalonProjectsFilter, AvalonProjectRow>(
      initial,
      (onChange) =>
        createAvalonPagedList({
          initial,
          sameFilter: avalonProjectsSameFilter,
          idOf: (row) => row.recordId,
          onChange,
          schedule: avalonSchedule,
          read: async (filter, page) =>
            mapPage(
              await runAvalonCommand(registry, avalonClient.workProjects, {
                environmentId,
                input: {
                  ...avalonProjectsQuery(orgId, filter),
                  ...(forTask ? { forTask: true as const } : {}),
                  ...page,
                },
              }),
              (value) => ({ ...value, rows: value.projects }),
            ),
        }),
      change,
      {
        keeper: projectLists,
        key: JSON.stringify([environmentId, orgId, view, party?.key ?? null, forTask]),
        viewer: useAvalonViewer(app.runtime, environmentId),
      },
      active,
    );
  }

  /** A client's history, newest first, read again only when its page was. */
  function useAvalonWorkHistory(
    { environmentId, orgId }: AvalonScreenTarget,
    key: AvalonRecordKey,
    change: AvalonWorkChange | null,
  ) {
    const epoch = useAtomValue(
      typeof change === "number"
        ? avalonWorkEpochAtom({ environmentId, orgId })
        : avalonNoWorkEpochAtom,
    );
    const mark =
      change === null ? null : typeof change === "number" ? { seq: change, epoch } : change;
    return useAvalonPagedList<typeof NO_WORDS, AvalonWorkHistoryItem>(
      NO_WORDS,
      (onChange) =>
        createAvalonPagedList({
          initial: NO_WORDS,
          sameFilter: () => true,
          idOf: (item) => String(item.seq),
          onChange,
          schedule: avalonSchedule,
          read: async (_filter, page) =>
            mapPage(
              await runAvalonCommand(registry, avalonClient.workHistory, {
                environmentId,
                input: { orgId, key, ...page },
              }),
              (value) => ({ ...value, rows: value.items, total: value.items.length }),
            ),
        }),
      mark,
    );
  }

  /** Reads an open client or project page again only when a change could be about it. */
  function useAvalonWorkPageWatch(
    { environmentId, orgId }: AvalonScreenTarget,
    own: AvalonRecordKey,
    page: { readonly of: object; readonly seq: number; readonly held: ReadonlySet<string> } | null,
    reread: () => void,
  ) {
    const live = Option.getOrNull(
      AsyncResult.value(useAtomValue(avalonWorkLiveAtom({ environmentId, orgId }))),
    );
    const [watch] = useState(() =>
      createAvalonWorkPageWatch({
        own,
        reread,
        newest: async () => {
          const result = await runAvalonCommand(registry, avalonClient.workHistory, {
            environmentId,
            input: { orgId, key: own, limit: 1 },
          });
          return AsyncResult.isSuccess(result) ? (result.value.items[0]?.seq ?? 0) : null;
        },
      }),
    );
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the open page from the host again when the host announces a change that could be about it
    useEffect(() => {
      if (live !== null) watch.changed(live, page);
    }, [watch, live, page]);
    const shellRev = useAtomValue(avalonAccessMeAtom(app.runtime, environmentId))?.shell?.rev;
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the open page from the host again when the company's sections change, which shape what the host sends
    useEffect(() => {
      watch.shell(shellRev, page?.of ?? null);
    }, [watch, shellRev, page]);
  }

  const noClientAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonPartyPage, unknown>> = Atom.make(
    AsyncResult.initial(),
  );

  /** Whether the chosen client accounts for the tax themselves; false until read or when none. */
  function useAvalonClientAccountsForTax(
    target: AvalonScreenTarget,
    key: AvalonRecordKey | null,
  ): boolean {
    const atom =
      key === null
        ? noClientAtom
        : avalonClient.workClient({
            environmentId: target.environmentId,
            input: { orgId: target.orgId, key },
          });
    const value = Option.getOrNull(AsyncResult.value(useAtomValue(atom)));
    return value?.party.accountsForTax === true;
  }

  /** A client's page, kept current without reading it for changes that are someone else's. */
  function useAvalonClientPage(target: AvalonScreenTarget, key: AvalonRecordKey) {
    const atom = avalonClient.workClient({
      environmentId: target.environmentId,
      input: { orgId: target.orgId, key },
    });
    const state = avalonWorkReadState(useAtomValue(atom));
    const value = state._tag === "ready" ? state.value : null;
    const [held, setHeld] = useState<{
      readonly of: AvalonPartyPage;
      readonly seq: number;
      readonly held: ReadonlySet<string>;
    } | null>(null);
    // The keys are worked out once per read, so the watch sees the same page until the next one.
    if (value !== null && held?.of !== value)
      setHeld({ of: value, seq: value.seq, held: avalonClientPageKeys(value) });
    const refresh = () => registry.refresh(atom);
    useAvalonWorkPageWatch(target, key, value === null ? null : held, refresh);
    return { state, refresh };
  }

  /** A project's page, kept current the same way. */
  function useAvalonProjectPage(target: AvalonScreenTarget, key: AvalonRecordKey) {
    const atom = avalonClient.workProject({
      environmentId: target.environmentId,
      input: { orgId: target.orgId, key },
    });
    const state = avalonWorkReadState(useAtomValue(atom));
    const value = state._tag === "ready" ? state.value : null;
    const [held, setHeld] = useState<{
      readonly of: AvalonProjectPage;
      readonly seq: number;
      readonly held: ReadonlySet<string>;
    } | null>(null);
    if (value !== null && held?.of !== value)
      setHeld({ of: value, seq: value.seq, held: avalonProjectPageKeys(value) });
    const refresh = () => registry.refresh(atom);
    useAvalonWorkPageWatch(target, key, value === null ? null : held, refresh);
    return { state, refresh };
  }

  /** A project page's first `cap` open tasks and how many are open, read again as tasks change. */
  function useAvalonProjectTasks(
    { environmentId, orgId }: AvalonScreenTarget,
    project: AvalonRecordKey,
    cap: number,
  ) {
    const atom = avalonClient.workProjectTasks({
      environmentId,
      input: avalonProjectTasksQuery(orgId, project, cap),
    });
    return Option.getOrNull(AsyncResult.value(useAtomValue(atom)));
  }

  const avalonWorkChoicesAtom = ({ environmentId, orgId }: AvalonScreenTarget, forTask = false) =>
    avalonClient.workChoices({
      environmentId,
      input: forTask ? { orgId, forTask: true } : { orgId },
    });

  /** The clients and projects a task can be put under. `enabled` is off on a host without them. */
  /** The client and project pickers' choices: none while the company has Clients off. */
  function useAvalonWorkChoices(target: AvalonScreenTarget, enabled: boolean, forTask = false) {
    const clientsOn = avalonSectionOn(
      useAtomValue(avalonAccessMeAtom(app.runtime, target.environmentId))?.shell,
      "clients",
    );
    const result = useAtomValue(
      enabled && clientsOn ? avalonWorkChoicesAtom(target, forTask) : noChoicesAtom,
    );
    const held = Option.getOrNull(AsyncResult.value(result));
    return {
      clients: (held?.clients ?? []).map(avalonWorkRefOf),
      projects: (held?.projects ?? []).map(avalonWorkRefOf),
      doneProjects: (held?.doneProjects ?? []).map(avalonWorkRefOf),
      projectClients: avalonProjectClients([
        ...(held?.projects ?? []),
        ...(held?.doneProjects ?? []),
      ]),
    };
  }

  /** A client or project picker's search over every one the person may see, read as they type. */
  function useAvalonPickerSearch(
    { environmentId, orgId }: AvalonScreenTarget,
    kind: "clients" | "projects",
    done: boolean,
    forTask = false,
  ) {
    const [shown, setShown] = useState<{
      readonly search: AvalonPickerSearch | null;
      readonly state: AvalonPickerSearchState;
    }>({ search: null, state: AVALON_PICKER_SEARCH_IDLE });
    const [slot] = useState(() =>
      createAvalonPickerSearchSlot((target) => {
        const search: AvalonPickerSearch = createAvalonPickerSearch({
          ...target,
          readClients: (input) =>
            runAvalonCommand(registry, avalonClient.workClients, {
              environmentId: target.environmentId,
              input,
            }),
          readProjects: (input) =>
            runAvalonCommand(registry, avalonClient.workProjects, {
              environmentId: target.environmentId,
              input: target.forTask ? { ...input, forTask: true } : input,
            }),
          onChange: (state) => setShown({ search, state }),
          schedule: avalonSchedule,
        });
        return search;
      }),
    );
    const search = slot({ environmentId, orgId, kind, done, forTask });
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abandons a pending or in-flight search when the picker leaves or its target changes
    useEffect(() => search.dispose, [search]);
    return {
      state: shown.search === search ? shown.state : search.getState(),
      type: search.type,
      retry: search.retry,
    };
  }

  /** A client, contact or project form: what is typed, and why a save didn't go through. */
  function useAvalonWorkForm<D extends object, A>(
    environmentId: EnvironmentId,
    options: Omit<Parameters<typeof createAvalonWorkForm<D, A>>[0], "online" | "onChange"> & {
      /** The record being edited as read now, so saving again goes against its newest revision. */
      readonly latest?: D | null;
    },
  ) {
    const [state, setState] = useState<AvalonWorkFormState<D>>(() => ({
      draft: options.start,
      from: options.start,
      latest: null,
      saving: false,
      problem: null,
    }));
    const [form] = useState(() =>
      createAvalonWorkForm<D, A>({
        ...options,
        online: () => avalonHostConnected(environmentId),
        onChange: setState,
      }),
    );
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps save reading the latest company country and section names if they arrive while the form is open
    useEffect(() => {
      form.configure({ check: options.check, send: options.send });
    });
    // The form ignores a revision it has seen, so this sets state only when a newer read lands.
    if (options.editing != null && options.latest != null)
      form.latest(options.latest, options.editing.rev);
    return { state, form };
  }

  function useAvalonMilestoneSetting({ environmentId, orgId }: AvalonScreenTarget) {
    const atom = avalonClient.companySettings({ environmentId, input: { orgId } });
    const result = useAtomValue(atom);
    const maySet = useAtomValue(avalonClient.companySettingsSet.permissionAtom(environmentId));
    const settings = Option.getOrNull(AsyncResult.value(result));
    const save = app.useAtomCommand(avalonClient.companySettingsSet, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const refresh = () => registry.refresh(atom);
    const change = async (value: (typeof AVALON_WORK_MILESTONE.options)[number]["value"]) => {
      if (!maySet || busy || settings === null) return;
      setBusy(true);
      setProblem(null);
      const outcome = await avalonListSend({
        online: () => avalonHostConnected(environmentId),
        send: () =>
          save({
            environmentId,
            input: { orgId, rev: settings.rev, key: "milestoneLinking", value },
          }),
      });
      setBusy(false);
      if (!outcome.ok) setProblem(outcome.problem);
      refresh();
    };
    return {
      value: settings?.values.milestoneLinking ?? "suggest",
      disabled: !maySet || busy || settings === null,
      failed: AsyncResult.isFailure(result),
      refresh,
      change,
      problem,
    };
  }

  function useAvalonMilestoneLinks(
    { environmentId, orgId }: AvalonScreenTarget,
    item: AvalonRecordDetail,
    m: M,
  ) {
    const update = app.useAtomCommand(avalonClient.workUpdate, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const [open, setOpen] = useState(false);
    const [move, setMove] = useState<string | null>(null);
    const choices = item.milestoneChoices ?? [];
    type Choice = (typeof choices)[number];
    const task = item.tasks === undefined;
    const current = item.milestone;
    const save = async (choice: Choice | null) => {
      if (busy) return;
      const target = task ? item : choice;
      if (target === null) return;
      setBusy(true);
      setProblem(null);
      const milestoneLink = {
        from: current?.key ?? null,
        to: task ? (choice?.key ?? null) : item.key,
      };
      const outcome = await avalonListSend({
        online: () => avalonHostConnected(environmentId),
        send: () =>
          update({
            environmentId,
            input: { orgId, key: target.key, rev: target.rev, milestoneLink },
          }),
      });
      setBusy(false);
      setOpen(false);
      setMove(null);
      if (!outcome.ok) setProblem(outcome.problem);
      for (const key of new Set([item.key, target.key]))
        registry.refresh(avalonClient.workItem({ environmentId, input: { orgId, key } }));
    };
    const actions: Array<{ key?: string; label: string; run: () => void }> = [];
    const moving = choices.find((choice) => choice.key === move);
    const cancel = () => {
      setMove(null);
      setOpen(false);
    };
    if (moving !== undefined && current !== undefined) {
      actions.push(
        { label: m(msg("Move task")), run: () => void save(moving) },
        { label: m(msg("Cancel")), run: cancel },
      );
      return {
        busy,
        problem,
        actions,
        note: m(
          msg`Move this task from “${{ current: current.title }}” to “${{ next: moving.title }}”?`,
        ),
      };
    }
    if (current !== undefined && item.milestoneChoices !== undefined) {
      actions.push({
        label: item.automaticMilestone ? m(msg("Undo")) : m(msg("Unlink")),
        run: () => void save(null),
      });
    }
    if (choices.length > 0) {
      actions.push({
        label: open
          ? m(msg("Cancel"))
          : !task
            ? m(msg("Link task"))
            : current
              ? m(msg("Change milestone"))
              : m(msg("Link milestone")),
        run: () => setOpen(!open),
      });
      for (const choice of open ? choices : choices.filter((c) => c.suggested).slice(0, 2)) {
        actions.push({
          key: choice.key,
          label: current
            ? m(msg`Move to ${{ title: choice.title }}`)
            : choice.suggested
              ? m(msg`Suggested: Link ${{ title: choice.title }}`)
              : m(msg`Link ${{ title: choice.title }}`),
          run: () => (current ? setMove(choice.key) : void save(choice)),
        });
      }
    }
    return {
      busy,
      problem,
      actions,
      note: item.automaticMilestone ? m(msg("Linked automatically")) : null,
    };
  }

  const noItemAtom: ReturnType<AvalonClient["workItem"]> = Atom.make(AsyncResult.initial());

  /**
   * Inline done/reopen tick for a task chat's pinned task strip: reads the task's `can.states` and
   * `rev` from `workItem`, keeps it fresh via `useAvalonWorkItemWatch`, toggles `state: "done" | "open"`,
   * and exposes an Undo toast notice.
   */
  function useAvalonTaskPinToggle(
    { environmentId, orgId }: AvalonScreenTarget,
    task: Pick<AvalonChatTaskRef, "key" | "title" | "state">,
  ) {
    const taskKey = task.key as AvalonRecordKey;
    const mayUpdate = useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId));
    const itemResult = useAtomValue(
      mayUpdate
        ? avalonClient.workItem({ environmentId, input: { orgId, key: taskKey } })
        : noItemAtom,
    );
    const item = AsyncResult.isSuccess(itemResult) ? itemResult.value : null;
    // Keep rev, state and permissions in step when an agent or teammate edits the task mid-chat.
    useAvalonWorkItemWatch(
      { environmentId, orgId },
      taskKey,
      item === null ? null : item.seq,
      [],
      mayUpdate,
    );
    const update = app.useAtomCommand(avalonClient.workUpdate, { reportFailure: false });
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const seqRef = useRef(0);
    // Bridge the brief window between our own save settling and the refreshed workItem arriving.
    const [latest, setLatest] = useState<{
      readonly key: string;
      readonly rev: number;
      readonly state: AvalonRecordState;
    } | null>(null);
    const [notice, setNotice] = useState<{
      readonly id: number;
      readonly kind: "saved" | "failed";
      readonly text: string;
      readonly undo: (() => void) | null;
    } | null>(null);
    const fresh =
      latest !== null && latest.key === task.key && item !== null && latest.rev > item.rev
        ? latest
        : null;
    const effectiveState = fresh?.state ?? item?.state;
    // Derive nextState from the same workItem/save that supplies rev, matching avalonWorkStatusOffer
    // (closed tasks — both done and dropped — offer Reopen, never Mark done).
    const closed = effectiveState !== undefined && avalonWorkClosed(effectiveState);
    const nextState: "done" | "open" = closed ? "open" : "done";
    const allowed =
      mayUpdate && item !== null && item.can !== undefined && item.can.states.includes(nextState);
    const label = nextState === "done" ? AVALON_WORK_COPY.done : AVALON_WORK_COPY.reopen;
    type StatePatch = ReturnType<typeof avalonWorkStatePatch>;
    const run = async (rev: number, patch: StatePatch, undoTo: StatePatch | null) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      const settled = avalonWorkSettled(
        await update({
          environmentId,
          input: { orgId, key: taskKey, rev, ...patch },
        }),
      );
      busyRef.current = false;
      setBusy(false);
      registry.refresh(avalonClient.workItem({ environmentId, input: { orgId, key: taskKey } }));
      if (!settled.ok) {
        setNotice({
          id: ++seqRef.current,
          kind: "failed",
          text: settled.problem,
          undo: null,
        });
        return;
      }
      const nextRev = settled.item.rev;
      setLatest({ key: task.key, rev: nextRev, state: settled.item.state });
      setNotice({
        id: ++seqRef.current,
        kind: "saved",
        text: `${avalonWorkStatusText(settled.item, null)}: ${task.title}`,
        undo: undoTo === null ? null : () => void run(nextRev, undoTo, null),
      });
    };
    return {
      // Keep the tick control mounted and disabled while waiting on the post-save refetch, so
      // swapping state doesn't blink the button out or drop keyboard focus.
      allowed: allowed || fresh !== null,
      busy: busy || fresh !== null,
      label,
      notice: notice === null ? null : { ...notice, undo: busy ? null : notice.undo },
      toggle: () => {
        if (!allowed || busyRef.current || fresh !== null || item === null) return;
        void run(item.rev, { state: nextState }, avalonWorkStatePatch(item));
      },
      dismiss: () => setNotice(null),
    };
  }

  return {
    avalonWorkLiveAtom,
    useAvalonWork,
    useAvalonOpenCounts,
    useAvalonProfileResult,
    useAvalonReinvited,
    useAvalonWorkZone,
    useAvalonWorkDirectory,
    useAvalonWorkItemWatch,
    useAvalonWorkPlace,
    useAvalonPagedList,
    useAvalonClientsList,
    useAvalonProjectsList,
    useAvalonWorkHistory,
    useAvalonClientAccountsForTax,
    useAvalonClientPage,
    useAvalonProjectPage,
    useAvalonProjectTasks,
    avalonWorkChoicesAtom,
    useAvalonWorkChoices,
    useAvalonPickerSearch,
    useAvalonWorkForm,
    avalonWorkAnswersOf,
    useAvalonWorkAnswer,
    useAvalonWorkChanges,
    useAvalonTaskPinToggle,
    useAvalonMilestoneSetting,
    useAvalonMilestoneLinks,
  };
}

export type AvalonWorkHooks = ReturnType<typeof makeAvalonWorkHooks>;
export type AvalonWorkChangesHandle = ReturnType<AvalonWorkHooks["useAvalonWorkChanges"]>;
export type AvalonWorkDirectory = ReturnType<AvalonWorkHooks["useAvalonWorkDirectory"]>;
export type AvalonWorkChoices = ReturnType<AvalonWorkHooks["useAvalonWorkChoices"]>;
