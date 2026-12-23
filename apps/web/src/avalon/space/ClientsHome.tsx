import { useAtomValue } from "@effect/atom-react";
import { avalonIsDealKey } from "@t3tools/client-runtime/avalon/avalonDeals";
import { AVALON_IMPORT } from "@t3tools/client-runtime/avalon/avalonImport";
import { avalonInMoney, type AvalonListOpen } from "@t3tools/client-runtime/avalon/avalonMoney";
import { avalonPlaceInPlace } from "@t3tools/client-runtime/avalon/avalonNavigation";
import {
  avalonSectionNamed,
  avalonSectionNamedWords,
  avalonSectionOffLine,
  avalonSectionOffNotice,
} from "@t3tools/client-runtime/avalon/avalonShell";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonTasksNarrowedTo } from "@t3tools/client-runtime/avalon/avalonTasksList";
import {
  AVALON_WORK_LOAD_FAILED,
  avalonWorkEntryKind,
  avalonWorkHostClients,
  avalonWorkHostEdits,
  avalonWorkOffline,
  avalonWorkOnlyOwner,
  type AvalonWorkDraft,
  type AvalonWorkRef,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_CLIENTS,
  AVALON_CLIENTS_OLDER_HOST,
  AVALON_PROJECTS,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  AVALON_WORK_FORM_COPY,
  type AvalonClientDraftKind,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AVALON_WORK_HOME } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import type { AvalonRecordKey } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon, PlusIcon, UploadIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { avalonClient, retryAvalonAccess } from "../avalonClient";
import { openAvalonDoc } from "../AvalonFilePreview";
import { AvalonLazy } from "../AvalonLazy";
import { AvalonLoadingLine } from "../AvalonPageLine";
import {
  AvalonClientDialog,
  AvalonDealNewDialog,
  AvalonImportView,
  AvalonProjectDialog,
  AvalonSearchDialog,
  AvalonWorkClientPage,
  AvalonWorkClientsList,
  AvalonWorkNewDialog,
} from "../avalonPlacePanels";
import {
  AVALON_PLACE_PATH,
  AVALON_PROSPECTS_SPACE,
  AVALON_SPACE_DEAL_PAGE,
  AVALON_SPACE_PATH,
  avalonRecordPlace,
} from "../avalonPlaces";
import { openAvalonMemoryInstead } from "../avalonSettingsAddress";
import { AvalonLoadFailed, AvalonWorkNotice, AvalonWorkRowSkeletons } from "../AvalonWorkParts";
import { useAvalonOwnerLevel, useAvalonSeesClients } from "../useAvalonOwnerLevel";
import { useAvalonDestinations } from "../useAvalonPlaces";
import { useAvalonSectionOn, useAvalonShell } from "../useAvalonShell";
import { useAvalonProspectsShown } from "../useAvalonSpace";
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
import { WORK_HOME_PAGE } from "./WorkHome";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Where the Projects Space starts when a client's page opened it narrowed. */
    avalonProjectsParty?: AvalonWorkRef;
  }
}

type Adding =
  | { readonly type: "task"; readonly draft: AvalonWorkDraft }
  | { readonly type: "client"; readonly start: AvalonClientDraftKind }
  | { readonly type: "project" }
  | { readonly type: "deal"; readonly party: AvalonWorkRef | null }
  | null;

const AVALON_PROJECTS_SPACE = "projects";
const AVALON_TASKS_SPACE = "tasks";

export function clientsHomeInlineKey(kit: Kit): AvalonRecordKey | null {
  const key = kit.openKey;
  if (key === null || avalonIsDealKey(key)) return null;
  const opened = kit.view.opened?.find((one) => one.row.key === key);
  if (opened !== undefined) return opened.list === "clients" ? key : null;
  const { noun } = avalonWorkEntryKind(key);
  return noun === "client" || noun === "entry" ? key : null;
}

/**
 * The Clients Space home: mounts directly below SpaceHeader as a flex-1 pane, reusing the
 * canonical CRM list, filters, forms, export, Search, Import and inline client detail while
 * routing Projects and Tasks to their Spaces. With `hideList` the Space draws its own list in
 * `children`, and everything but the CRM list stays.
 */
export function ClientsHome({
  kit,
  children,
  main,
  connected,
  hideList = false,
  inline = false,
}: {
  readonly kit: Kit;
  readonly children?: ReactNode;
  readonly connected: boolean;
  readonly main: boolean;
  readonly hideList?: boolean;
  readonly inline?: boolean;
}) {
  const { target } = kit;
  const { environmentId, orgId } = target;
  const navigate = useNavigate();
  const router = useRouter();
  const gt = useGT();
  const wide = useMediaQuery("lg");
  // With no list to sit beside, an open client takes the whole pane.
  const beside = wide && !main && !hideList;

  const state = useAvalonWork(target);
  const { destinations, known } = useAvalonDestinations(target);
  const placeRefused =
    avalonPlaceInPlace({ held: "clients", tabs: destinations, known }) === "refused";
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const canAdd = useAtomValue(avalonClient.workCreate.permissionAtom(environmentId));
  const canAddClient = useAvalonSeesClients(environmentId);
  const canAddProject = useAtomValue(avalonClient.workProjectCreate.permissionAtom(environmentId));
  const canChangeTasks = useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId));
  const clientsOn = useAvalonSectionOn(environmentId, "clients");
  const dealsOn = useAvalonSectionOn(environmentId, "deals");
  const seesDeals = canAddClient && dealsOn;
  const shell = useAvalonShell(environmentId);
  const named = (text: string) => avalonSectionNamed(shell, text);
  const title = named(AVALON_WORK_HOME.places.clients);
  const prospects = useAvalonProspectsShown(target);

  const ready = state._tag === "ready";
  const summary = ready ? state.live.summary : null;
  const hostClients = avalonWorkHostClients(summary);
  const pickers = hostClients && clientsOn;
  const sectionOff = avalonSectionOffNotice(shell, "clients", ownerLevel);
  const offLine = avalonSectionOffLine(shell, "clients", ownerLevel);

  const [adding, setAdding] = useState<Adding>(null);
  const [dialog, setDialog] = useState<"search" | "import" | null>(null);
  const clientKey = clientsHomeInlineKey(kit);
  const opening = clientKey !== null;

  const directory = useAvalonWorkDirectory(target, ready);
  const choices = useAvalonWorkChoices(
    target,
    ready && hostClients && (opening || adding?.type === "project" || adding?.type === "deal"),
  );
  const taskChoices = useAvalonWorkChoices(
    target,
    ready && hostClients && adding?.type === "task",
    true,
  );
  const changes = useAvalonWorkChanges(target);
  const canImport = useAtomValue(avalonClient.importApply.permissionAtom(environmentId));

  const params = { environmentId, orgId };
  const openClient = (key: AvalonRecordKey) => kit.open("client", key);
  const openProjectsSpace = (party?: AvalonWorkRef) =>
    void navigate({
      to: AVALON_SPACE_PATH,
      params: { ...params, space: AVALON_PROJECTS_SPACE },
      ...(party === undefined ? {} : { state: { avalonProjectsParty: party } }),
    });
  const openProject = (key: AvalonRecordKey) =>
    void navigate({
      to: AVALON_SPACE_PATH,
      params: { ...params, space: AVALON_PROJECTS_SPACE },
      search: { page: WORK_HOME_PAGE.projects, open: key },
      state: { avalonDialogPushed: true },
    });
  const openTask = (key: AvalonRecordKey) => {
    if (avalonIsDealKey(key)) {
      void navigate({
        to: AVALON_SPACE_PATH,
        params: { ...params, space: AVALON_PROSPECTS_SPACE },
        search: { page: AVALON_SPACE_DEAL_PAGE, open: key },
        state: { avalonDialogPushed: true },
      });
      return;
    }
    if (avalonWorkEntryKind(key).place === "Money") {
      void navigate({
        ...avalonRecordPlace({ kind: "entry", key }),
        params,
        state: { avalonTasks: 1 },
      });
      return;
    }
    void navigate({
      to: AVALON_SPACE_PATH,
      params: { ...params, space: AVALON_TASKS_SPACE },
      search: { page: WORK_HOME_PAGE.tasks, open: key },
      state: { avalonDialogPushed: true },
    });
  };
  const openDoc = (doc: AvalonRecordKey, section?: string) => {
    const go = () =>
      void navigate({
        to: AVALON_PLACE_PATH.files,
        params,
        search: section === undefined ? { doc } : { doc, section },
        state: { avalonRecordPushed: true },
      });
    if (section === undefined) void openAvalonDoc(target, doc, go);
    else go();
  };
  const openList = (start: AvalonListOpen) =>
    void navigate({
      to: AVALON_PLACE_PATH[avalonInMoney({ list: start.list }) ? "money" : "tasks"],
      params,
      search: { list: start.list },
      state: { avalonMoneyList: start, avalonDepth: 1 },
    });
  const openTasksSpace = (party?: AvalonWorkRef) =>
    void navigate({
      to: AVALON_SPACE_PATH,
      params: { ...params, space: AVALON_TASKS_SPACE },
      ...(party === undefined
        ? {}
        : { state: { avalonTasksNarrow: avalonTasksNarrowedTo({ party, project: null }) } }),
    });

  const addTask =
    ready && canAdd ? (draft: AvalonWorkDraft) => setAdding({ type: "task", draft }) : null;
  const addClient =
    ready && pickers && canAddClient
      ? (start: AvalonClientDraftKind) => setAdding({ type: "client", start })
      : null;
  const addProject =
    ready && pickers && canAddProject ? () => setAdding({ type: "project" }) : null;
  const addDeal =
    ready && pickers && seesDeals
      ? (party: AvalonWorkRef | null) => setAdding({ type: "deal", party })
      : null;
  const addLabel = named(ownerLevel ? AVALON_CLIENTS.add : AVALON_CLIENTS.addProspect);

  const compactToolbar = inline || (opening && beside);
  // Import takes the pane over; the list stays mounted under it so its filters and words return.
  const importing =
    dialog === "import" &&
    ownerLevel &&
    canImport &&
    hostClients &&
    !placeRefused &&
    sectionOff === null;
  // In a Space the header carries Search, Export and the adds, while the list is on screen.
  const lifted = useSpaceAddsOn();
  const toolbar = !importing && (!opening || beside);
  const search = (
    <SpaceWorkSearch tools={kit.listTools} list="clients" onSearch={() => setDialog("search")} />
  );
  const headerAdds: ReadonlyArray<SpaceAdd> = [
    ...(addClient === null
      ? []
      : [
          {
            label: addLabel,
            run: () => addClient(ownerLevel ? "client" : "prospect"),
            same: ownerLevel ? "newClient" : "newProspect",
          },
          ...(ownerLevel && prospects
            ? [
                {
                  label: AVALON_WORK_FORM_COPY.party.prospectTitle,
                  run: () => addClient("prospect"),
                  same: "newProspect",
                },
              ]
            : []),
        ]),
    ...(addProject === null
      ? []
      : [{ label: AVALON_PROJECTS.add, run: addProject, same: "newProject" }]),
    ...(addClient !== null && ownerLevel && canImport
      ? [
          {
            label: AVALON_IMPORT.entry,
            icon: UploadIcon,
            run: () => setDialog("import"),
            same: "importClients",
          },
        ]
      : []),
  ].map((add) => ({ ...add, disabled: !connected }));

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {state._tag === "refused" ? (
        <AvalonWorkNotice {...avalonSectionNamedWords(shell, avalonWorkOnlyOwner("clients"))} />
      ) : sectionOff !== null && !opening ? (
        <AvalonWorkNotice {...sectionOff} />
      ) : (placeRefused || (known && !canAddClient)) && !opening ? (
        <AvalonWorkNotice {...avalonSectionNamedWords(shell, avalonWorkOnlyOwner("clients"))} />
      ) : state._tag === "offline" ? (
        <AvalonWorkNotice {...avalonSectionNamedWords(shell, avalonWorkOffline("clients"))} />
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
        <div className="flex min-h-0 min-w-0 flex-1">
          {opening && (placeRefused || sectionOff !== null) ? null : (
            <div
              className={
                importing
                  ? "hidden"
                  : !opening
                    ? "flex min-h-0 min-w-0 flex-1 flex-col"
                    : beside
                      ? "flex min-h-0 w-96 shrink-0 flex-col border-e border-border"
                      : "hidden"
              }
            >
              {!hostClients || placeRefused || sectionOff !== null ? null : lifted ? (
                toolbar ? (
                  <>
                    {search}
                    <SpaceHomeAdds adds={headerAdds} />
                  </>
                ) : null
              ) : (
                <div className="mx-auto flex w-full max-w-5xl shrink-0 items-center justify-end gap-1 px-4 pt-3 pb-1">
                  {search}
                  {addClient !== null && addProject !== null ? (
                    <Menu>
                      <MenuTrigger render={<Button size="sm" disabled={!connected} />}>
                        <PlusIcon />
                        {AVALON_WORK_HOME.add}
                      </MenuTrigger>
                      <MenuPopup align="end">
                        <MenuItem onClick={() => addClient(ownerLevel ? "client" : "prospect")}>
                          {addLabel}
                        </MenuItem>
                        {ownerLevel && prospects ? (
                          <MenuItem onClick={() => addClient("prospect")}>
                            {AVALON_WORK_FORM_COPY.party.prospectTitle}
                          </MenuItem>
                        ) : null}
                        <MenuItem onClick={addProject}>{AVALON_PROJECTS.add}</MenuItem>
                        {ownerLevel && canImport ? (
                          <MenuItem onClick={() => setDialog("import")}>
                            {AVALON_IMPORT.entry}
                          </MenuItem>
                        ) : null}
                      </MenuPopup>
                    </Menu>
                  ) : (addClient ?? addProject) !== null ? (
                    <Button
                      size="sm"
                      disabled={!connected}
                      aria-label={addClient === null ? AVALON_PROJECTS.add : addLabel}
                      onClick={
                        addClient === null
                          ? (addProject ?? undefined)
                          : () => addClient(ownerLevel ? "client" : "prospect")
                      }
                    >
                      <PlusIcon />
                      <span className={cn("max-sm:hidden", compactToolbar && "hidden")}>
                        {addClient === null ? AVALON_PROJECTS.add : addLabel}
                      </span>
                    </Button>
                  ) : null}
                </div>
              )}
              <AvalonLazy
                fallback={
                  <div className="mx-auto w-full max-w-5xl p-4">
                    <SpaceRowSkeletons />
                  </div>
                }
              >
                {!hostClients ? (
                  <AvalonWorkNotice
                    {...AVALON_CLIENTS_OLDER_HOST}
                    action={
                      <Button size="sm" variant="outline" onClick={() => openTasksSpace()}>
                        {gt`Open tasks`}
                      </Button>
                    }
                  />
                ) : hideList ? (
                  <div className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
                    <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 pt-2 pb-4">
                      {children}
                    </div>
                  </div>
                ) : (
                  <AvalonWorkClientsList
                    spaceTools={
                      kit.listTools?.work
                        ? importing
                          ? { ...kit.listTools, host: null }
                          : kit.listTools
                        : undefined
                    }
                    inline={inline}
                    {...target}
                    live={state.live}
                    stale={state.stale}
                    directory={directory}
                    onOpen={openClient}
                    onAdd={addClient}
                    selected={clientKey}
                    header={opening ? null : children}
                  />
                )}
              </AvalonLazy>
            </div>
          )}
          {importing ? (
            <section aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="flex shrink-0 items-center px-3 pt-2">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={gt`Back to ${{ place: title }}`}
                  onClick={() => setDialog(null)}
                >
                  <ArrowLeftIcon />
                  {title}
                </Button>
              </div>
              <AvalonLazy fallback={<AvalonWorkRowSkeletons />}>
                <AvalonImportView
                  {...target}
                  directory={directory.names}
                  onOpenDeals={
                    seesDeals
                      ? () =>
                          void navigate({
                            to: AVALON_SPACE_PATH,
                            params: { ...params, space: AVALON_PROSPECTS_SPACE },
                          })
                      : null
                  }
                />
              </AvalonLazy>
            </section>
          ) : null}
          {clientKey === null ? null : (
            <section
              aria-label={title}
              className={cn("flex min-h-0 min-w-0 flex-1 flex-col", importing && "hidden")}
            >
              {kit.close === undefined ? null : (
                <div
                  className={cn(
                    "flex shrink-0 items-center px-3 pt-2",
                    beside ? "justify-end" : "justify-start",
                  )}
                >
                  {beside ? (
                    <Button
                      size="icon-sm"
                      variant="ghost-muted"
                      aria-label={kit.m(AVALON_SPACE_COPY.close)}
                      onClick={kit.close}
                    >
                      <XIcon />
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={gt`Back to ${{ place: title }}`}
                      onClick={kit.close}
                    >
                      <ArrowLeftIcon />
                      {title}
                    </Button>
                  )}
                </div>
              )}
              {offLine === null ? null : (
                <p
                  role="note"
                  className="mx-auto w-full max-w-3xl px-4 pt-3 text-pretty text-sm text-muted-foreground"
                >
                  {offLine}
                </p>
              )}
              <AvalonLazy fallback={<AvalonWorkRowSkeletons />}>
                {!hostClients ? (
                  <AvalonWorkNotice {...AVALON_CLIENTS_OLDER_HOST} />
                ) : (
                  <AvalonWorkClientPage
                    key={clientKey}
                    {...target}
                    clientKey={clientKey}
                    directory={directory}
                    changes={changes}
                    choices={choices}
                    canChangeTasks={canChangeTasks && avalonWorkHostEdits(summary)}
                    onOpenTask={openTask}
                    onOpenClient={openClient}
                    onOpenProject={openProject}
                    onOpenDoc={openDoc}
                    onSeeAllProjects={openProjectsSpace}
                    onSeeAll={openTasksSpace}
                    onAddTask={addTask}
                    onOpenList={openList}
                    onNewDeal={addDeal}
                  />
                )}
              </AvalonLazy>
            </section>
          )}
        </div>
      )}
      <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={() => setDialog(null)}>
        {dialog !== "search" ? null : (
          <AvalonSearchDialog
            {...target}
            initialText={kit.listTools?.query ?? ""}
            onClose={() => setDialog(null)}
            onOpen={(hit) => {
              setDialog(null);
              if (hit.kind === "docs") openDoc(hit.key, hit.section?.id);
              else if (hit.kind === "clients") openClient(hit.key);
              else if (hit.kind === "projects") openProject(hit.key);
              else if (hit.kind === "memory")
                openAvalonMemoryInstead(router.history, hit.title, "open");
              // A contact has no page of its own: its client's opens.
              else if (hit.clientKey !== null) openClient(hit.clientKey);
              else openTask(hit.key);
            }}
          />
        )}
      </AvalonLazy>
      <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={() => setAdding(null)}>
        {adding?.type === "task" ? (
          <AvalonWorkNewDialog
            {...target}
            directory={directory}
            choices={pickers ? taskChoices : null}
            start={adding.draft}
            onAdded={(key) => {
              const fromDeal = adding.draft.deal != null;
              setAdding(null);
              if (clientKey === null && !fromDeal) openTask(key);
            }}
            onClose={() => setAdding(null)}
          />
        ) : adding?.type === "client" ? (
          <AvalonClientDialog
            {...target}
            editing={null}
            start={adding.start}
            onSaved={(key) => {
              setAdding(null);
              openClient(key);
            }}
            onOpenExisting={(key) => {
              setAdding(null);
              openClient(key);
            }}
            onClose={() => setAdding(null)}
          />
        ) : adding?.type === "deal" ? (
          <AvalonDealNewDialog
            {...target}
            party={adding.party}
            choices={choices}
            directory={directory}
            onAdded={(key) => {
              setAdding(null);
              openTask(key);
            }}
            onClose={() => setAdding(null)}
          />
        ) : adding?.type === "project" ? (
          <AvalonProjectDialog
            {...target}
            editing={null}
            party={null}
            choices={choices}
            directory={directory}
            onSaved={(key) => {
              setAdding(null);
              openProject(key);
            }}
            onOpenExisting={(key) => {
              setAdding(null);
              openProject(key);
            }}
            onClose={() => setAdding(null)}
          />
        ) : null}
      </AvalonLazy>
    </div>
  );
}
