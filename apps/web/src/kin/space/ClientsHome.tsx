import { useAtomValue } from "@effect/atom-react";
import { kinIsDealKey } from "@t3tools/client-runtime/kin/kinDeals";
import { KIN_IMPORT } from "@t3tools/client-runtime/kin/kinImport";
import { KIN_MARKETING, kinContactListOfClients } from "@t3tools/client-runtime/kin/kinMarketing";
import { kinInMoney, type KinListOpen } from "@t3tools/client-runtime/kin/kinMoney";
import { kinPlaceInPlace } from "@t3tools/client-runtime/kin/kinNavigation";
import {
  kinSectionNamed,
  kinSectionNamedWords,
  kinSectionOffLine,
  kinSectionOffNotice,
} from "@t3tools/client-runtime/kin/kinShell";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { kinTasksNarrowedTo } from "@t3tools/client-runtime/kin/kinTasksList";
import {
  KIN_WORK_LOAD_FAILED,
  kinWorkEntryKind,
  kinWorkHostClients,
  kinWorkHostEdits,
  kinWorkOffline,
  kinWorkOnlyOwner,
  type KinWorkDraft,
  type KinWorkRef,
} from "@t3tools/client-runtime/kin/kinWork";
import {
  KIN_CLIENTS,
  KIN_CLIENTS_DEFAULT_FILTER,
  KIN_CLIENTS_OLDER_HOST,
  KIN_PROJECTS,
  kinClientsChosenAtom,
  kinClientsChosenKey,
  kinClientsQuery,
} from "@t3tools/client-runtime/kin/kinWorkClients";
import {
  KIN_WORK_FORM_COPY,
  type KinClientDraftKind,
} from "@t3tools/client-runtime/kin/kinWorkForms";
import { KIN_WORK_HOME } from "@t3tools/client-runtime/kin/kinWorkHome";
import type { KinRecordKey } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon, DownloadIcon, PlusIcon, SearchIcon, UploadIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { toastManager } from "../../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { cn } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { kinClient, retryKinAccess } from "../kinClient";
import { openKinDoc } from "../KinFilePreview";
import { KinLazy } from "../KinLazy";
import { useKinExportList } from "../KinMarketing";
import { KinLoadingLine } from "../KinPageLine";
import {
  KinClientDialog,
  KinDealNewDialog,
  KinImportView,
  KinProjectDialog,
  KinSearchDialog,
  KinWorkClientPage,
  KinWorkClientsList,
  KinWorkNewDialog,
} from "../kinPlacePanels";
import {
  KIN_PLACE_PATH,
  KIN_PROSPECTS_SPACE,
  KIN_SPACE_DEAL_PAGE,
  KIN_SPACE_PATH,
  kinRecordPlace,
} from "../kinPlaces";
import { openKinMemoryInstead } from "../kinSettingsAddress";
import { KinLoadFailed, KinWorkNotice, KinWorkRowSkeletons } from "../KinWorkParts";
import { useKinOwnerLevel, useKinSeesClients } from "../useKinOwnerLevel";
import { useKinDestinations } from "../useKinPlaces";
import { useKinSectionOn, useKinShell } from "../useKinShell";
import { useKinProspectsHome, useKinProspectsShown } from "../useKinSpace";
import {
  kinWorkLiveAtom,
  useKinWork,
  useKinWorkChanges,
  useKinWorkChoices,
  useKinWorkDirectory,
} from "../useKinWork";
import type { Kit } from "./kit";
import { SpaceHomeAdds, SpaceHomeTool, useSpaceAddsOn, type SpaceAdd } from "./SpaceAdds";
import { SpaceRowSkeletons } from "./surfaces";
import { WORK_HOME_PAGE } from "./WorkHome";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** Where the Projects Space starts when a client's page opened it narrowed. */
    kinProjectsParty?: KinWorkRef;
  }
}

type Adding =
  | { readonly type: "task"; readonly draft: KinWorkDraft }
  | { readonly type: "client"; readonly start: KinClientDraftKind }
  | { readonly type: "project" }
  | { readonly type: "deal"; readonly party: KinWorkRef | null }
  | null;

const KIN_PROJECTS_SPACE = "projects";
const KIN_TASKS_SPACE = "tasks";

export function clientsHomeInlineKey(kit: Kit): KinRecordKey | null {
  const key = kit.openKey;
  if (key === null || kinIsDealKey(key)) return null;
  const opened = kit.view.opened?.find((one) => one.row.key === key);
  if (opened !== undefined) return opened.list === "clients" ? key : null;
  const { noun } = kinWorkEntryKind(key);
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

  const state = useKinWork(target);
  const { destinations, known } = useKinDestinations(target);
  const placeRefused =
    kinPlaceInPlace({ held: "clients", tabs: destinations, known }) === "refused";
  const ownerLevel = useKinOwnerLevel(environmentId);
  const canAdd = useAtomValue(kinClient.workCreate.permissionAtom(environmentId));
  const canAddClient = useKinSeesClients(environmentId);
  const canAddProject = useAtomValue(kinClient.workProjectCreate.permissionAtom(environmentId));
  const canChangeTasks = useAtomValue(kinClient.workUpdate.permissionAtom(environmentId));
  const clientsOn = useKinSectionOn(environmentId, "clients");
  const dealsOn = useKinSectionOn(environmentId, "deals");
  const seesDeals = canAddClient && dealsOn;
  const shell = useKinShell(environmentId);
  const named = (text: string) => kinSectionNamed(shell, text);
  const title = named(KIN_WORK_HOME.places.clients);
  const prospects = useKinProspectsShown(target);
  const prospectsElsewhere = useKinProspectsHome(target);

  const ready = state._tag === "ready";
  const summary = ready ? state.live.summary : null;
  const hostClients = kinWorkHostClients(summary);
  const pickers = hostClients && clientsOn;
  const sectionOff = kinSectionOffNotice(shell, "clients", ownerLevel);
  const offLine = kinSectionOffLine(shell, "clients", ownerLevel);

  const [adding, setAdding] = useState<Adding>(null);
  const [dialog, setDialog] = useState<"search" | "import" | null>(null);
  const clientKey = clientsHomeInlineKey(kit);
  const opening = clientKey !== null;

  const directory = useKinWorkDirectory(target, ready);
  const choices = useKinWorkChoices(
    target,
    ready && hostClients && (opening || adding?.type === "project" || adding?.type === "deal"),
  );
  const taskChoices = useKinWorkChoices(
    target,
    ready && hostClients && adding?.type === "task",
    true,
  );
  const changes = useKinWorkChanges(target);
  const exporter = useKinExportList(target);

  const params = { environmentId, orgId };
  const openClient = (key: KinRecordKey) => kit.open("client", key);
  const openProjectsSpace = (party?: KinWorkRef) =>
    void navigate({
      to: KIN_SPACE_PATH,
      params: { ...params, space: KIN_PROJECTS_SPACE },
      ...(party === undefined ? {} : { state: { kinProjectsParty: party } }),
    });
  const openProject = (key: KinRecordKey) =>
    void navigate({
      to: KIN_SPACE_PATH,
      params: { ...params, space: KIN_PROJECTS_SPACE },
      search: { page: WORK_HOME_PAGE.projects, open: key },
      state: { kinDialogPushed: true },
    });
  const openTask = (key: KinRecordKey) => {
    if (kinIsDealKey(key)) {
      void navigate({
        to: KIN_SPACE_PATH,
        params: { ...params, space: KIN_PROSPECTS_SPACE },
        search: { page: KIN_SPACE_DEAL_PAGE, open: key },
        state: { kinDialogPushed: true },
      });
      return;
    }
    if (kinWorkEntryKind(key).place === "Money") {
      void navigate({
        ...kinRecordPlace({ kind: "entry", key }),
        params,
        state: { kinTasks: 1 },
      });
      return;
    }
    void navigate({
      to: KIN_SPACE_PATH,
      params: { ...params, space: KIN_TASKS_SPACE },
      search: { page: WORK_HOME_PAGE.tasks, open: key },
      state: { kinDialogPushed: true },
    });
  };
  const openDoc = (doc: KinRecordKey, section?: string) => {
    const go = () =>
      void navigate({
        to: KIN_PLACE_PATH.files,
        params,
        search: section === undefined ? { doc } : { doc, section },
        state: { kinRecordPushed: true },
      });
    if (section === undefined) void openKinDoc(target, doc, go);
    else go();
  };
  const openList = (start: KinListOpen) =>
    void navigate({
      to: KIN_PLACE_PATH[kinInMoney({ list: start.list }) ? "money" : "tasks"],
      params,
      search: { list: start.list },
      state: { kinMoneyList: start, kinDepth: 1 },
    });
  const openTasksSpace = (party?: KinWorkRef) =>
    void navigate({
      to: KIN_SPACE_PATH,
      params: { ...params, space: KIN_TASKS_SPACE },
      ...(party === undefined
        ? {}
        : { state: { kinTasksNarrow: kinTasksNarrowedTo({ party, project: null }) } }),
    });

  const addTask =
    ready && canAdd ? (draft: KinWorkDraft) => setAdding({ type: "task", draft }) : null;
  const addClient =
    ready && pickers && canAddClient
      ? (start: KinClientDraftKind) => setAdding({ type: "client", start })
      : null;
  const addProject =
    ready && pickers && canAddProject ? () => setAdding({ type: "project" }) : null;
  const addDeal =
    ready && pickers && seesDeals
      ? (party: KinWorkRef | null) => setAdding({ type: "deal", party })
      : null;
  const addLabel = named(ownerLevel ? KIN_CLIENTS.add : KIN_CLIENTS.addProspect);

  const exportClients = async () => {
    const chosen = appAtomRegistry.get(
      kinClientsChosenAtom(kinClientsChosenKey(environmentId, directory.names.me)),
    );
    const failed = await exporter.run(
      kinContactListOfClients(
        kinClientsQuery(
          orgId,
          { ...(chosen ?? KIN_CLIENTS_DEFAULT_FILTER), text: "" },
          { prospectsElsewhere: prospectsElsewhere === true },
        ),
      ),
    );
    if (failed !== null) toastManager.add({ type: "error", title: failed });
  };

  const compactToolbar = inline || (opening && beside);
  // Import takes the pane over; the list stays mounted under it so its filters and words return.
  const importing =
    dialog === "import" && ownerLevel && hostClients && !placeRefused && sectionOff === null;
  // In a Space the header carries Search, Export and the adds, while the list is on screen.
  const lifted = useSpaceAddsOn();
  const toolbar = !importing && (!opening || beside);
  const search = (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={KIN_WORK_HOME.search}
      onClick={() => setDialog("search")}
    >
      <SearchIcon />
    </Button>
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
                  label: KIN_WORK_FORM_COPY.party.prospectTitle,
                  run: () => addClient("prospect"),
                  same: "newProspect",
                },
              ]
            : []),
        ]),
    ...(addProject === null
      ? []
      : [{ label: KIN_PROJECTS.add, run: addProject, same: "newProject" }]),
    ...(addClient !== null && ownerLevel
      ? [
          {
            label: KIN_IMPORT.entry,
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
        <KinWorkNotice {...kinSectionNamedWords(shell, kinWorkOnlyOwner("clients"))} />
      ) : sectionOff !== null && !opening ? (
        <KinWorkNotice {...sectionOff} />
      ) : (placeRefused || (known && !canAddClient)) && !opening ? (
        <KinWorkNotice {...kinSectionNamedWords(shell, kinWorkOnlyOwner("clients"))} />
      ) : state._tag === "offline" ? (
        <KinWorkNotice {...kinSectionNamedWords(shell, kinWorkOffline("clients"))} />
      ) : state._tag === "failed" ? (
        <KinLoadFailed
          what={KIN_WORK_LOAD_FAILED}
          cause={null}
          onRetry={() => {
            retryKinAccess(environmentId);
            appAtomRegistry.refresh(kinWorkLiveAtom(target));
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
                    <SpaceHomeTool>
                      {search}
                      {ownerLevel ? (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={KIN_MARKETING.exportThisList}
                                disabled={exporter.state === "busy"}
                                onClick={() => void exportClients()}
                              />
                            }
                          >
                            <DownloadIcon />
                          </TooltipTrigger>
                          <TooltipPopup>{KIN_MARKETING.exportThisList}</TooltipPopup>
                        </Tooltip>
                      ) : null}
                    </SpaceHomeTool>
                    <SpaceHomeAdds adds={headerAdds} />
                  </>
                ) : null
              ) : (
                <div className="mx-auto flex w-full max-w-5xl shrink-0 items-center justify-end gap-1 px-4 pt-3 pb-1">
                  {search}
                  {ownerLevel ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={KIN_MARKETING.exportThisList}
                      disabled={exporter.state === "busy"}
                      onClick={() => void exportClients()}
                    >
                      <DownloadIcon />
                      <span className={cn("max-sm:hidden", compactToolbar && "hidden")}>
                        {KIN_MARKETING.exportThisList}
                      </span>
                    </Button>
                  ) : null}
                  {addClient !== null && addProject !== null ? (
                    <Menu>
                      <MenuTrigger render={<Button size="sm" disabled={!connected} />}>
                        <PlusIcon />
                        {KIN_WORK_HOME.add}
                      </MenuTrigger>
                      <MenuPopup align="end">
                        <MenuItem onClick={() => addClient(ownerLevel ? "client" : "prospect")}>
                          {addLabel}
                        </MenuItem>
                        {ownerLevel && prospects ? (
                          <MenuItem onClick={() => addClient("prospect")}>
                            {KIN_WORK_FORM_COPY.party.prospectTitle}
                          </MenuItem>
                        ) : null}
                        <MenuItem onClick={addProject}>{KIN_PROJECTS.add}</MenuItem>
                        {ownerLevel ? (
                          <MenuItem onClick={() => setDialog("import")}>
                            {KIN_IMPORT.entry}
                          </MenuItem>
                        ) : null}
                      </MenuPopup>
                    </Menu>
                  ) : (addClient ?? addProject) !== null ? (
                    <Button
                      size="sm"
                      disabled={!connected}
                      aria-label={addClient === null ? KIN_PROJECTS.add : addLabel}
                      onClick={
                        addClient === null
                          ? (addProject ?? undefined)
                          : () => addClient(ownerLevel ? "client" : "prospect")
                      }
                    >
                      <PlusIcon />
                      <span className={cn("max-sm:hidden", compactToolbar && "hidden")}>
                        {addClient === null ? KIN_PROJECTS.add : addLabel}
                      </span>
                    </Button>
                  ) : null}
                </div>
              )}
              <KinLazy
                fallback={
                  <div className="mx-auto w-full max-w-5xl p-4">
                    <SpaceRowSkeletons />
                  </div>
                }
              >
                {!hostClients ? (
                  <KinWorkNotice
                    {...KIN_CLIENTS_OLDER_HOST}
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
                  <KinWorkClientsList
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
              </KinLazy>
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
              <KinLazy fallback={<KinWorkRowSkeletons />}>
                <KinImportView
                  {...target}
                  directory={directory.names}
                  onOpenDeals={
                    seesDeals
                      ? () =>
                          void navigate({
                            to: KIN_SPACE_PATH,
                            params: { ...params, space: KIN_PROSPECTS_SPACE },
                          })
                      : null
                  }
                />
              </KinLazy>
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
                      aria-label={kit.m(KIN_SPACE_COPY.close)}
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
              <KinLazy fallback={<KinWorkRowSkeletons />}>
                {!hostClients ? (
                  <KinWorkNotice {...KIN_CLIENTS_OLDER_HOST} />
                ) : (
                  <KinWorkClientPage
                    key={clientKey}
                    {...target}
                    clientKey={clientKey}
                    directory={directory}
                    changes={changes}
                    choices={choices}
                    canChangeTasks={canChangeTasks && kinWorkHostEdits(summary)}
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
              </KinLazy>
            </section>
          )}
        </div>
      )}
      <KinLazy line fallback={<KinLoadingLine />} onDismiss={() => setDialog(null)}>
        {dialog !== "search" ? null : (
          <KinSearchDialog
            {...target}
            onClose={() => setDialog(null)}
            onOpen={(hit) => {
              setDialog(null);
              if (hit.kind === "docs") openDoc(hit.key, hit.section?.id);
              else if (hit.kind === "clients") openClient(hit.key);
              else if (hit.kind === "projects") openProject(hit.key);
              else if (hit.kind === "memory")
                openKinMemoryInstead(router.history, hit.title, "open");
              // A contact has no page of its own: its client's opens.
              else if (hit.clientKey !== null) openClient(hit.clientKey);
              else openTask(hit.key);
            }}
          />
        )}
      </KinLazy>
      <KinLazy line fallback={<KinLoadingLine />} onDismiss={() => setAdding(null)}>
        {adding?.type === "task" ? (
          <KinWorkNewDialog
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
          <KinClientDialog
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
          <KinDealNewDialog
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
          <KinProjectDialog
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
      </KinLazy>
    </div>
  );
}
