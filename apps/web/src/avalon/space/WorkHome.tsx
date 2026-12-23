import { useAtomValue } from "@effect/atom-react";
import { avalonIsDealKey } from "@t3tools/client-runtime/avalon/avalonDeals";
import type { AvalonListOpen } from "@t3tools/client-runtime/avalon/avalonMoney";
import {
  avalonSectionNamed,
  avalonSectionNamedWords,
  avalonSectionOffNotice,
} from "@t3tools/client-runtime/avalon/avalonShell";
import { avalonTasksNarrowedTo } from "@t3tools/client-runtime/avalon/avalonTasksList";
import {
  AVALON_WORK_DEFAULT_FILTER,
  AVALON_WORK_LOAD_FAILED,
  AVALON_WORK_NEW,
  AVALON_WORK_NO_DRAFT,
  avalonWorkEntryKind,
  avalonWorkHostClients,
  avalonWorkOffline,
  avalonWorkOnlyOwner,
  type AvalonWorkDraft,
  type AvalonWorkFilter,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_CLIENTS_OLDER_HOST,
  AVALON_PROJECTS,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import type { AvalonRecordKey } from "@t3tools/contracts";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { openAvalonDoc } from "../AvalonFilePreview";
import { AvalonLazy } from "../AvalonLazy";
import { AvalonLoadingLine } from "../AvalonPageLine";
import { AvalonTaskOpening } from "../AvalonTaskOpening";
import { AvalonLoadFailed, AvalonWorkNotice } from "../AvalonWorkParts";
import { AvalonWorkTaskList } from "../AvalonWorkTasks";
import { avalonClient, retryAvalonAccess } from "../avalonClient";
import { useAvalonNextTaskCode } from "../avalonNextCode";
import {
  AvalonProjectDialog,
  AvalonSearchDialog,
  AvalonWorkItemSheet,
  AvalonWorkNewDialog,
  AvalonWorkProjectPage,
  AvalonWorkProjectsTab,
} from "../avalonPlacePanels";
import {
  AVALON_PLACE_PATH,
  AVALON_PROSPECTS_SPACE,
  AVALON_SPACE_DEAL_PAGE,
  AVALON_SPACE_PATH,
  avalonPlaceOfRecord,
  avalonRecordPlace,
} from "../avalonPlaces";
import { openAvalonMemoryInstead } from "../avalonSettingsAddress";
import {
  useAvalonOpensClients,
  useAvalonOwnerLevel,
  useAvalonSeesClients,
} from "../useAvalonOwnerLevel";
import { useAvalonSectionOn, useAvalonShell } from "../useAvalonShell";
import {
  avalonWorkLiveAtom,
  useAvalonWork,
  useAvalonWorkChanges,
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
} from "../useAvalonWork";
import type { Kit } from "./kit";
import { SpaceHomeAdds, SpaceWorkSearch, useSpaceAddsOn, type SpaceAdd } from "./SpaceAdds";
import { SpaceRowSkeletons } from "./surfaces";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Where the Tasks Space's list starts when a project's page opened it narrowed. */
    avalonTasksNarrow?: AvalonWorkFilter;
  }
}

export type WorkHomeKind = "tasks" | "projects";
export type WorkHomeDialog = "new" | "search";

/** The page ids a work Space opens its records under; no layout page draws them. */
export const WORK_HOME_PAGE = { tasks: "task", projects: "project" } as const;

/**
 * Tasks or Projects as a Space's home: the canonical list with its filters, attention and search,
 * the record opened from it beside the list on a wide window or in its stead on a narrow one, and
 * the same new-task and new-project forms as everywhere else. The Space owns the address.
 */
export function WorkHome(props: {
  readonly kit: Kit;
  readonly kind: WorkHomeKind;
  readonly connected: boolean;
  readonly main: boolean;
  /** The Space's own blocks, drawn above the list in its scroll. */
  readonly children?: React.ReactNode;
  /** The Space draws its own list in `children`: keep the actions, dialogs and records, not the list. */
  readonly hideList?: boolean;
  readonly inline?: boolean;
  /** New or Search, when the address holds it; otherwise WorkHome keeps it. */
  readonly dialog?: WorkHomeDialog | null;
  readonly onDialog?: (dialog: WorkHomeDialog | null) => void;
}) {
  const { kit, kind } = props;
  const { target } = kit;
  const { environmentId } = target;
  const gt = useGT();
  const navigate = useNavigate();
  const router = useRouter();
  const wide = useMediaQuery("lg");
  const hideList = props.hideList === true;
  // With no list to sit beside, an open record takes the whole pane.
  const beside = wide && !props.main && !hideList;
  const state = useAvalonWork(target);
  const ready = state._tag === "ready";
  const stale = ready && state.stale;
  useAvalonNextTaskCode(ready && !stale && kind === "tasks");
  const hostClients = avalonWorkHostClients(ready ? state.live.summary : null);
  const clientsOn = useAvalonSectionOn(environmentId, "clients");
  const pickers = hostClients && clientsOn;
  const shell = useAvalonShell(environmentId);
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const seesClients = useAvalonSeesClients(environmentId);
  const directory = useAvalonWorkDirectory(target, ready);
  const changes = useAvalonWorkChanges(target);
  const canAdd = useAtomValue(avalonClient.workCreate.permissionAtom(environmentId)) && ready;
  const opensClients = useAvalonOpensClients(environmentId);
  const canAddProject =
    useAtomValue(avalonClient.workProjectCreate.permissionAtom(environmentId)) &&
    ready &&
    pickers &&
    opensClients;

  const [ownDialog, setOwnDialog] = useState<WorkHomeDialog | null>(null);
  const dialog = props.dialog === undefined ? ownDialog : props.dialog;
  const choices = useAvalonWorkChoices(
    target,
    ready && hostClients && (!hideList || kit.openKey !== null || dialog === "new"),
  );
  const setDialog = props.onDialog ?? setOwnDialog;
  const [draft, setDraft] = useState<AvalonWorkDraft>(AVALON_WORK_NO_DRAFT);
  const [searchFrom, setSearchFrom] = useState("");
  const taskChoices = useAvalonWorkChoices(
    target,
    ready && hostClients && dialog === "new" && (kind === "tasks" || draft.project != null),
    true,
  );

  const party = useLocation({ select: (location) => location.state.avalonProjectsParty ?? null });
  const narrow = useLocation({
    select: (location) => location.state.avalonTasksNarrow ?? AVALON_WORK_DEFAULT_FILTER,
  });

  const params = { environmentId, orgId: target.orgId };
  const close = kit.close ?? (() => {});
  /** Opens a work Space, pushed so its close (or Back) comes back here. */
  const pushSpace = (
    space: string,
    open: { readonly page: string; readonly key: AvalonRecordKey } | null,
    narrowTo?: AvalonWorkFilter,
  ) =>
    void navigate({
      to: AVALON_SPACE_PATH,
      params: { ...params, space },
      search: open === null ? {} : { page: open.page, open: open.key },
      state: {
        avalonDialogPushed: open !== null,
        ...(narrowTo === undefined ? {} : { avalonTasksNarrow: narrowTo }),
      },
    });
  // From the list a record takes the open one's spot; from inside a record it stacks, so Back retraces.
  const openTask = (key: AvalonRecordKey, stack: boolean) => {
    if (avalonIsDealKey(key))
      pushSpace(AVALON_PROSPECTS_SPACE, { page: AVALON_SPACE_DEAL_PAGE, key });
    else if (avalonWorkEntryKind(key).place === "Money")
      void navigate({
        ...avalonRecordPlace({ kind: "entry", key }),
        params,
        state: { avalonTasks: 1 },
      });
    else if (kind !== "tasks") pushSpace("tasks", { page: WORK_HOME_PAGE.tasks, key });
    else if (stack) pushSpace(kit.view.space, { page: WORK_HOME_PAGE.tasks, key });
    else kit.open(WORK_HOME_PAGE.tasks, key);
  };
  const openProject = (key: AvalonRecordKey, stack: boolean) => {
    if (kind !== "projects") pushSpace("projects", { page: WORK_HOME_PAGE.projects, key });
    else if (stack) pushSpace(kit.view.space, { page: WORK_HOME_PAGE.projects, key });
    else kit.open(WORK_HOME_PAGE.projects, key);
  };
  const openClient = (key: AvalonRecordKey) =>
    seesClients
      ? pushSpace("clients", { page: "client", key })
      : void navigate({
          ...avalonRecordPlace({ kind: "client", key }),
          params,
          state: { avalonRecordPushed: true },
        });
  const openDoc = (key: AvalonRecordKey, section?: string) => {
    const elsewhere = () => {
      const place = avalonRecordPlace({ kind: "doc", key });
      void navigate({
        ...place,
        search: section === undefined ? place.search : { ...place.search, section },
        params,
        state: { avalonRecordPushed: true },
      });
    };
    // A doc made into a file (an invoice's PDF) opens over the page; a doc of words opens in Files.
    if (section === undefined) void openAvalonDoc(target, key, elsewhere);
    else elsewhere();
  };
  const openList = (open: AvalonListOpen) =>
    void navigate({
      to: AVALON_PLACE_PATH[avalonPlaceOfRecord({ list: open.list })],
      params,
      search: { list: open.list },
      state: { avalonDepth: 1, avalonMoneyList: open },
    });
  const addTask = canAdd
    ? (start: AvalonWorkDraft) => {
        setDraft(start);
        setDialog("new");
      }
    : null;
  const addProject = canAddProject ? () => setDialog("new") : null;

  const openKey = kit.openKey;
  const opening = openKey !== null && ready;
  const shown = useRef<AvalonRecordKey | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focus lives in the DOM: a closed record hands it back to its row
  useEffect(() => {
    const was = shown.current;
    shown.current = opening ? openKey : null;
    if (was !== null && openKey === null)
      document.querySelector<HTMLElement>(`[data-avalon-row="${was}"]`)?.focus();
  }, [opening, openKey]);

  const title = kit.view.body.name;
  const place = kind === "tasks" ? "tasks" : "clients";
  const sectionOff =
    kind === "projects" ? avalonSectionOffNotice(shell, "clients", ownerLevel) : null;
  const list =
    state._tag !== "ready" ? null : kind === "projects" && !hostClients ? (
      <AvalonWorkNotice {...AVALON_CLIENTS_OLDER_HOST} />
    ) : hideList ? (
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 pt-2 pb-4">
          {props.children}
        </div>
      </div>
    ) : kind === "tasks" ? (
      <AvalonWorkTaskList
        spaceTools={kit.listTools?.work ? kit.listTools : undefined}
        inline={props.inline === true}
        key={JSON.stringify([narrow.party?.key, narrow.project?.key, narrow.owner, narrow.view])}
        {...target}
        live={state.live}
        stale={state.stale}
        directory={directory}
        changes={changes}
        openKey={openKey}
        onOpen={(key) => openTask(key, false)}
        onOpenProject={(key) => openProject(key, false)}
        onAdd={addTask === null ? null : () => addTask(AVALON_WORK_NO_DRAFT)}
        initial={narrow}
        choices={pickers ? choices : null}
        header={opening ? null : props.children}
        onSearchAll={(text) => {
          setSearchFrom(text);
          setDialog("search");
        }}
      />
    ) : (
      <AvalonWorkProjectsTab
        spaceTools={kit.listTools?.work ? kit.listTools : undefined}
        inline={props.inline === true}
        key={party?.key ?? "all"}
        projectOnly={!seesClients}
        party={seesClients ? party : null}
        {...target}
        live={state.live}
        stale={state.stale}
        directory={directory}
        onOpenClient={openClient}
        onOpenProject={(key) => openProject(key, false)}
        onOpenTask={(key) => openTask(key, false)}
        onAdd={addProject}
        selected={openKey}
        header={opening ? null : props.children}
      />
    );

  const record =
    !opening || openKey === null ? null : kind === "tasks" ? (
      <AvalonLazy
        fallback={
          <AvalonTaskOpening
            itemKey={openKey}
            noun={avalonSectionNamed(shell, avalonWorkEntryKind(openKey).noun)}
          />
        }
      >
        <AvalonWorkItemSheet
          // A fresh panel per task, so one task's hand-over never shows on another.
          key={openKey}
          {...target}
          itemKey={openKey}
          frame={beside ? "pane" : "page"}
          directory={directory}
          changes={changes}
          choices={pickers ? choices : null}
          onOpenKey={(key) => openTask(key, true)}
          onOpenClient={openClient}
          onOpenProject={(key) => openProject(key, true)}
          onOpenDoc={(key) => openDoc(key)}
          onClose={close}
        />
      </AvalonLazy>
    ) : !hostClients ? (
      <AvalonWorkNotice {...AVALON_CLIENTS_OLDER_HOST} />
    ) : state._tag !== "ready" ? null : (
      <AvalonLazy fallback={<SpaceRowSkeletons />}>
        <AvalonWorkProjectPage
          key={openKey}
          {...target}
          projectKey={openKey}
          live={state.live}
          stale={state.stale}
          directory={directory}
          changes={changes}
          choices={choices}
          openKey={null}
          onOpenTask={(key) => openTask(key, true)}
          onOpenClient={openClient}
          onOpenProject={(key) => openProject(key, true)}
          onOpenDoc={(key) => openDoc(key)}
          onSeeWaiting={(project) =>
            pushSpace("tasks", null, avalonTasksNarrowedTo({ party: null, project }, "waiting"))
          }
          onSeeTasks={(project, view) =>
            pushSpace("tasks", null, avalonTasksNarrowedTo({ party: null, project }, view))
          }
          onAddTask={addTask}
          onOpenList={openList}
        />
      </AvalonLazy>
    );

  const add = kind === "tasks" ? addTask && (() => addTask(AVALON_WORK_NO_DRAFT)) : addProject;
  const addLabel = kind === "tasks" ? AVALON_WORK_NEW : AVALON_PROJECTS.add;
  // In a Space the header carries Search and New, while the list they belong to is on screen.
  const lifted = useSpaceAddsOn();
  const toolbar = !opening || beside;
  const headerAdd = (run: () => void): SpaceAdd => ({
    label: addLabel,
    disabled: !props.connected,
    run,
    same: kind === "tasks" ? "newTask" : "newProject",
  });
  const search = (
    <SpaceWorkSearch
      tools={kit.listTools}
      list={kind === "tasks" ? "work" : "projects"}
      onSearch={() => setDialog("search")}
    />
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {state._tag === "refused" ? (
        <AvalonWorkNotice {...avalonSectionNamedWords(shell, avalonWorkOnlyOwner(place))} />
      ) : sectionOff !== null && !opening ? (
        <AvalonWorkNotice {...sectionOff} />
      ) : state._tag === "offline" ? (
        <AvalonWorkNotice {...avalonSectionNamedWords(shell, avalonWorkOffline(place))} />
      ) : state._tag === "failed" ? (
        <AvalonLoadFailed
          what={AVALON_WORK_LOAD_FAILED}
          cause={null}
          onRetry={() => {
            retryAvalonAccess(environmentId);
            appAtomRegistry.refresh(avalonWorkLiveAtom(target));
          }}
          className="mx-auto w-full max-w-5xl p-4"
        />
      ) : state._tag === "loading" ? (
        <div
          className="mx-auto w-full max-w-5xl p-4"
          role="status"
          aria-label={gt`Loading ${{ place: title }}`}
        >
          <SpaceRowSkeletons />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div
            className={cn(
              "flex min-h-0 flex-col",
              !opening
                ? "min-w-0 flex-1"
                : beside
                  ? "w-96 shrink-0 border-e border-border"
                  : "hidden",
            )}
          >
            {lifted ? (
              <>
                <SpaceHomeAdds adds={add === null || !toolbar ? [] : [headerAdd(add)]} />
                {toolbar ? search : null}
              </>
            ) : (
              <div className="mx-auto flex w-full max-w-5xl shrink-0 items-center justify-end gap-1 px-4 pt-3">
                {search}
                {add === null ? null : (
                  // Nothing can be saved without the host, so it waits greyed.
                  <Button size="sm" disabled={!props.connected} onClick={add}>
                    <PlusIcon />
                    {addLabel}
                  </Button>
                )}
              </div>
            )}
            <AvalonLazy
              fallback={
                <div className="mx-auto w-full max-w-5xl p-4">
                  <SpaceRowSkeletons />
                </div>
              }
            >
              {list}
            </AvalonLazy>
          </div>
          {record === null ? null : (
            <section aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col">
              {beside && kind === "tasks" ? null : (
                <div className={cn("flex shrink-0 px-3 py-2", beside && "justify-end")}>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    onClick={close}
                    aria-label={beside ? gt`Close` : gt`Back to ${{ place: title }}`}
                  >
                    {beside ? <XIcon /> : <ArrowLeftIcon />}
                  </Button>
                </div>
              )}
              {record}
            </section>
          )}
        </div>
      )}
      <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={() => setDialog(null)}>
        {dialog !== "search" ? null : (
          <AvalonSearchDialog
            {...target}
            initialText={kit.listTools?.query || searchFrom}
            onClose={() => {
              setSearchFrom("");
              setDialog(null);
            }}
            onOpen={(hit) => {
              setSearchFrom("");
              setDialog(null);
              if (hit.kind === "docs") openDoc(hit.key, hit.section?.id);
              else if (hit.kind === "clients") openClient(hit.key);
              else if (hit.kind === "projects") openProject(hit.key, false);
              else if (hit.kind === "memory")
                openAvalonMemoryInstead(router.history, hit.title, "open");
              // A contact has no page of its own: its client's opens.
              else if (hit.clientKey !== null) openClient(hit.clientKey);
              else openTask(hit.key, false);
            }}
          />
        )}
      </AvalonLazy>
      <AvalonLazy
        line
        fallback={<AvalonLoadingLine />}
        onDismiss={() => {
          setDraft(AVALON_WORK_NO_DRAFT);
          setDialog(null);
        }}
      >
        {dialog !== "new" || !ready ? null : (kind === "tasks" || draft !== AVALON_WORK_NO_DRAFT) &&
          canAdd &&
          props.connected ? (
          <AvalonWorkNewDialog
            {...target}
            directory={directory}
            choices={pickers ? taskChoices : null}
            start={draft}
            onAdded={(key) => {
              // Added from a project's page, it shows up there: the page stays put.
              const within = draft.project != null || draft.deal != null;
              setDraft(AVALON_WORK_NO_DRAFT);
              if (props.dialog === undefined || within) setDialog(null);
              if (!within) openTask(key, false);
            }}
            onClose={() => {
              setDraft(AVALON_WORK_NO_DRAFT);
              setDialog(null);
            }}
          />
        ) : kind === "projects" && canAddProject ? (
          <AvalonProjectDialog
            {...target}
            editing={null}
            party={null}
            choices={choices}
            directory={directory}
            onSaved={(key) => {
              setDialog(null);
              openProject(key, false);
            }}
            onOpenExisting={(key) => {
              setDialog(null);
              openProject(key, false);
            }}
            onClose={() => setDialog(null)}
          />
        ) : null}
      </AvalonLazy>
    </div>
  );
}
