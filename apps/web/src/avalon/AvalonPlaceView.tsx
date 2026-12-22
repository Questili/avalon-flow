import { useAvalonChatOpensIn } from "./useAvalonChatOpensIn";
import { useAtomValue } from "@effect/atom-react";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { useAvalonHostAt } from "./useAvalonHost";
import { AVALON_DATES } from "@t3tools/client-runtime/avalon/avalonDates";
import { avalonDocState } from "@t3tools/client-runtime/avalon/avalonDocs";
import { AVALON_SUBSCRIPTIONS } from "@t3tools/client-runtime/avalon/avalonSubscriptions";
import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { AVALON_LIST_DEFAULT_FILTER } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_MONEY, type AvalonListOpen } from "@t3tools/client-runtime/avalon/avalonMoney";
import {
  avalonPlaceInPlace,
  avalonPrimarySpace,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { avalonTasksNarrowedTo } from "@t3tools/client-runtime/avalon/avalonTasksList";
import {
  AVALON_UNAVAILABLE_LINK,
  AVALON_WORK_DEFAULT_FILTER,
  AVALON_WORK_LOAD_FAILED,
  AVALON_WORK_NEW,
  AVALON_WORK_NO_DRAFT,
  avalonUnavailableEntryLine,
  avalonWorkEntryKind,
  avalonWorkItemState,
  avalonWorkOffline,
  avalonWorkOnlyOwner,
  avalonWorkHostClients,
  avalonWorkHostEdits,
  type AvalonWorkDraft,
  type AvalonWorkFilter,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AvalonLiveActive } from "@t3tools/client-runtime/avalon/react/avalonHookApp";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  AVALON_CLIENTS,
  AVALON_CLIENTS_OLDER_HOST,
  AVALON_PROJECTS,
  avalonClientsTabs,
  avalonClientsTabShown,
  type AvalonClientsTab,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { AVALON_WORK_HOME } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import {
  AvalonOrgId,
  type EnvironmentId,
  type AvalonFileId,
  type AvalonPersonId,
  type AvalonRecordKey,
} from "@t3tools/contracts";
import {
  Navigate,
  useChildMatches,
  useLocation,
  useNavigate,
  useParams,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import { ArrowLeftIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { toastManager } from "../components/ui/toast";
import { useAvalonSectionOn, useAvalonShell } from "./useAvalonShell";
import {
  avalonSectionNamed,
  avalonSectionNamedWords,
  avalonListSectionOf,
  avalonSectionOffLine,
  avalonSectionOffNotice,
  type AvalonSectionId,
} from "@t3tools/client-runtime/avalon/avalonShell";
import { AVALON_IMPORT } from "@t3tools/client-runtime/avalon/avalonImport";
import { avalonIsDealKey } from "@t3tools/client-runtime/avalon/avalonDeals";
import type { AvalonWorkRef } from "@t3tools/client-runtime/avalon/avalonWork";
import {
  AVALON_WORK_FORM_COPY,
  type AvalonClientDraftKind,
} from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { useAvalonOwnerLevel, useAvalonSeesClientsKnown } from "./useAvalonOwnerLevel";
import { AvalonWorkNotice, AvalonWorkRowSkeletons, AvalonLoadFailed } from "./AvalonWorkParts";
import { AvalonWorkTaskList } from "./AvalonWorkTasks";
import { avalonClient, retryAvalonAccess } from "./avalonClient";
import { openAvalonDoc } from "./AvalonFilePreview";
import {
  AVALON_PLACE_PATH,
  avalonFilesKept,
  avalonPlaceNamed,
  avalonPlaceHome,
  AVALON_PROSPECTS_SPACE,
  AVALON_SPACE_DEAL_PAGE,
  AVALON_SPACE_PATH,
  avalonRecordOf,
  avalonSearchOf,
  avalonSpaceRecordAddress,
  avalonSpaceOwnerParam,
  avalonTaskAddress,
  type AvalonInvalidLink,
  type AvalonPlace,
  type AvalonPlaceDialog,
  type AvalonRecordWhere,
} from "./avalonPlaces";
import { openAvalonMemoryInstead } from "./avalonSettingsAddress";
import { avalonListsOf, useAvalonLists } from "./useAvalonMoney";
import { useGT } from "gt-react";
import { useAvalonDestinations } from "./useAvalonPlaces";
import { useAvalonMoneyPageTitle } from "./useAvalonMoneyPageTitle";
import { AvalonLoadingLine } from "./AvalonPageLine";
import { useAvalonNextTaskCode } from "./avalonNextCode";
import { cn } from "../lib/utils";
import { AvalonLazy } from "./AvalonLazy";
import { SPACE_CANVAS, SPACE_VARS, SpaceRowSkeletons } from "./space/surfaces";
import { AvalonTaskOpening } from "./AvalonTaskOpening";
import {
  AvalonDocPage,
  AvalonFilesPage,
  AvalonFileViewer,
  AvalonSubscriptionsPage,
  AvalonBillsPage,
  AvalonSearchDialog,
  AvalonWorkClientPage,
  AvalonWorkClientsList,
  AvalonWorkProjectsTab,
  AvalonDealNewDialog,
  AvalonImportView,
  AvalonWorkDates,
  AvalonClientDialog,
  AvalonProjectDialog,
  AvalonWorkItemSheet,
  AvalonWorkListPage,
  AvalonMoneyPage,
  AvalonSendStatementButton,
  AvalonMoneyActions,
  AvalonWorkMoney,
  AvalonWorkNewDialog,
  AvalonWorkProjectPage,
  AvalonSpacePage,
} from "./avalonPlacePanels";
import {
  avalonWorkLiveAtom,
  useAvalonWork,
  useAvalonWorkChanges,
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";
import { useAvalonProspectsShown, useAvalonSpaceDirectory } from "./useAvalonSpace";

const PLACES_ROUTE = "/_chat/avalon/$environmentId/$orgId/_places";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** How many entries this place pushed over its list, so the way back to it is that many back. */
    avalonDepth?: number;
    /** How many of those opened a task, so closing the task goes back to what it was over. */
    avalonTasks?: number;
    avalonDialogPushed?: boolean;
    avalonHistoryPushed?: boolean;
    /** A Space or a related record sits immediately below this page. */
    avalonRecordPushed?: boolean;
    /** Full view opens only the detail pane, rather than redirecting to its originating Space. */
    avalonFullRecord?: boolean;
    avalonMoneyList?: AvalonListOpen;
    avalonInvalidLink?: AvalonInvalidLink;
  }
}

const docOf = (record: AvalonRecordWhere | null) =>
  record !== null && "doc" in record ? record : null;

const NO_DOC: ReturnType<typeof avalonClient.doc> = Atom.make(AsyncResult.initial());
const NO_CLIENT: ReturnType<typeof avalonClient.workClient> = Atom.make(AsyncResult.initial());
const NO_ITEM: ReturnType<typeof avalonClient.workItem> = Atom.make(AsyncResult.initial());

type UnavailableLink = {
  readonly kind: AvalonInvalidLink;
  readonly key?: AvalonRecordKey;
  readonly hides: "none" | "record" | "task";
};

/**
 * Checks whether a linked doc, client, or task is malformed, missing, or not shared with this
 * reader, using the same cached atoms the detail panes read so no extra request is sent.
 */
function useAvalonUnavailableLink(
  target: AvalonWorkTarget,
  input: {
    readonly record: AvalonRecordWhere | null;
    readonly openKey: AvalonRecordKey | null;
    readonly ready: boolean;
    readonly hostClients: boolean;
    readonly invalidLink: AvalonInvalidLink | null;
  },
): UnavailableLink | null {
  const { environmentId, orgId } = target;
  const doc = input.ready && input.record !== null && "doc" in input.record ? input.record : null;
  const docVersion = doc === null ? null : (doc.changes?.to ?? doc.version ?? null);
  const docCard = doc === null || doc.changes !== undefined ? null : (doc.card ?? null);
  const docResult = useAtomValue(
    doc === null
      ? NO_DOC
      : avalonClient.doc({
          environmentId,
          input: {
            orgId,
            key: doc.doc,
            ...(docVersion === null ? {} : { version: docVersion }),
            ...(docCard === null ? {} : { card: docCard }),
          },
        }),
  );
  const clientKey =
    input.ready && input.hostClients && input.record !== null && "party" in input.record
      ? input.record.party
      : null;
  const clientResult = useAtomValue(
    clientKey === null
      ? NO_CLIENT
      : avalonClient.workClient({ environmentId, input: { orgId, key: clientKey } }),
  );
  const taskKey = input.ready && input.openKey !== null ? input.openKey : null;
  const taskResult = useAtomValue(
    taskKey === null
      ? NO_ITEM
      : avalonClient.workItem({ environmentId, input: { orgId, key: taskKey } }),
  );

  if (doc !== null) {
    const state = avalonDocState(docResult);
    if (state._tag === "gone" || state._tag === "refused") return { kind: "doc", hides: "record" };
  }
  if (clientKey !== null) {
    const state = avalonWorkReadState(clientResult);
    if (state._tag === "gone" || state._tag === "refused")
      return { kind: "client", hides: "record" };
  }
  if (taskKey !== null && avalonWorkItemState(taskResult, null)._tag === "gone")
    return { kind: "task", key: taskKey, hides: "task" };
  return input.invalidLink === null ? null : { kind: input.invalidLink, hides: "none" };
}

/** The layout over Tasks, Money, Clients and Files: one view, so moving between them keeps it. */
export function AvalonPlacesRoute() {
  const { environmentId, orgId } = useParams({ from: PLACES_ROUTE });
  const search = useSearch({ from: PLACES_ROUTE });
  const place = avalonPlaceNamed(useChildMatches()[0]?.routeId.split("/").at(-1));
  const navigate = useNavigate();
  const router = useRouter();
  const location = useLocation();
  const record = avalonRecordOf(search);
  const params = { environmentId, orgId };
  // The Clients place's tab stays in the address while records and dialogs open over it.
  const tab: AvalonClientsTab = (place === "clients" ? search.tab : undefined) ?? "clients";
  // Files keeps its folder under what opens over it, as Clients keeps its tab.
  const kept =
    place === "files" ? avalonFilesKept(place, search) : tab === "clients" ? {} : { tab };
  // Pushes count only over the list, and task pushes only over what has no task open, so going
  // back that many always lands there; an address reached any other way closes by navigating.
  const depth = location.state.avalonDepth ?? 0;
  const pushedDepth = depth > 0 || (record === null && search.task === undefined) ? depth + 1 : 0;
  const target = { environmentId: environmentId as EnvironmentId, orgId: AvalonOrgId.make(orgId) };
  const spaces = useAvalonSpaceDirectory(target);
  const crm = useAvalonSeesClientsKnown(target.environmentId);
  const hasSpace = (id: string) => spaces?.some((space) => space.id === id && !space.archived);
  const shell = useAvalonShell(target.environmentId);
  const ownerLevel = useAvalonOwnerLevel(target.environmentId);
  // A record whose section is off keeps its place, which says so above it.
  const clientsOff = avalonSectionOffLine(shell, "clients", ownerLevel) !== null;
  // During Back the outgoing route still has its old search, but location already belongs to
  // the destination. Redirecting that stale record would replace the page we just went back to.
  if (!location.pathname.endsWith("/" + place)) return null;
  // Files keeps its own page; every other place is drawn by its Space wherever it has one.
  const space = place === "files" ? null : avalonPlaceHome(spaces, place, tab, crm);
  const recordSpace =
    place === "files" || location.state.avalonFullRecord
      ? null
      : avalonSpaceRecordAddress(search, spaces, crm, clientsOff);
  if (recordSpace === undefined) return <SpaceRowSkeletons />;
  if (recordSpace !== null) {
    const state = location.state;
    // Opened over another page, closing it there is Back; reached from a link, it closes to the Space.
    const pushed =
      state.avalonDialogPushed === true ||
      state.avalonRecordPushed === true ||
      (state.avalonTasks ?? 0) > 0 ||
      (state.avalonDepth ?? 0) > 0;
    return (
      <Navigate
        to={AVALON_SPACE_PATH}
        params={{ ...params, space: recordSpace.space }}
        search={{ page: recordSpace.page, open: recordSpace.open }}
        state={{ avalonDialogPushed: pushed }}
        replace
      />
    );
  }
  const form =
    place === "tasks" && search.open === "new"
      ? search.open
      : place === "money" && (search.open === "invoice" || search.open === "expense")
        ? search.open
        : undefined;
  const home =
    place !== "files" &&
    record === null &&
    !search.task &&
    (!search.open || form !== undefined) &&
    !search.invalidLink &&
    !location.state.avalonInvalidLink;
  if (home) {
    if (space === undefined) return <SpaceRowSkeletons />;
    if (space) {
      const person = search.person;
      return (
        <Navigate
          to={AVALON_SPACE_PATH}
          params={{ ...params, space }}
          search={form ? { form } : {}}
          state={
            person
              ? {
                  avalonTasksNarrow: {
                    ...AVALON_WORK_DEFAULT_FILTER,
                    owner: { _tag: "person", personId: person },
                  },
                }
              : { avalonDialogPushed: location.state.avalonDialogPushed === true }
          }
          replace
        />
      );
    }
  }
  const tasks = location.state.avalonTasks ?? 0;
  const pushedTasks = tasks > 0 || search.task === undefined ? tasks + 1 : 0;
  return (
    <AvalonPlaceView
      // One mounted view per organization, so a list being read never lands under another.
      key={`${environmentId}:${orgId}`}
      environmentId={environmentId as EnvironmentId}
      orgId={AvalonOrgId.make(orgId)}
      place={place}
      space={space}
      record={record}
      recordPushed={location.state.avalonRecordPushed === true}
      initialList={location.state.avalonMoneyList ?? null}
      onSeeTasks={
        hasSpace("tasks")
          ? (filter) =>
              void navigate({
                to: AVALON_SPACE_PATH,
                params: { ...params, space: "tasks" },
                state: { avalonTasksNarrow: filter },
              })
          : undefined
      }
      onSeeProjects={
        hasSpace("projects")
          ? (party) =>
              void navigate({
                to: AVALON_SPACE_PATH,
                params: { ...params, space: "projects" },
                state: { avalonProjectsParty: party },
              })
          : undefined
      }
      onGo={(to, next, stack) => {
        const overDialog = search.open !== undefined;
        // A doc's History opened here is one step on from the doc, so Back lands on the doc.
        const historyPushed = location.state.avalonHistoryPushed === true && !overDialog;
        const docFrom = docOf(record);
        const docTo = docOf(next);
        const sameDoc = docFrom !== null && docTo !== null && docFrom.doc === docTo.doc;
        const opensHistory = sameDoc && docTo.history === true && docFrom.history !== true;
        const closesHistory =
          sameDoc &&
          docFrom.history === true &&
          docTo.history !== true &&
          docTo.version === docFrom.version &&
          docTo.changes?.to === docFrom.changes?.to &&
          docTo.changes?.from === docFrom.changes?.from;
        if (closesHistory && historyPushed) {
          router.history.back();
          return;
        }
        // Back to the list from what was opened over it is the browser's own Back, so the two agree.
        if (to === place && next === null && depth > 0 && !overDialog) {
          router.history.go(-depth);
          return;
        }
        const within = to === place && record !== null;
        // A row picked beside an open record, or a hit from a dialog, takes its spot; a record
        // opened from a record stacks, so Back retraces them. A doc's own versions never stack.
        const replace = overDialog || (within && !opensHistory && (!stack || sameDoc));
        void navigate({
          to: AVALON_PLACE_PATH[to],
          params,
          search: { ...avalonSearchOf(next), ...(to === place ? kept : {}) },
          replace,
          state: {
            avalonDepth: next === null || to !== place ? 0 : replace ? depth : pushedDepth,
            avalonHistoryPushed: opensHistory || (historyPushed && sameDoc),
            avalonRecordPushed:
              within &&
              next !== null &&
              (replace
                ? location.state.avalonRecordPushed === true
                : stack && ("party" in record || "party" in next)),
          },
        });
      }}
      docLink={(key, section) =>
        new URL(
          router.history.createHref(
            router.buildLocation({
              to: AVALON_PLACE_PATH.files,
              params,
              search: { doc: key, ...(section === null ? {} : { section }) },
            }).href,
          ),
          window.location.href,
        ).toString()
      }
      folder={search.folder ?? null}
      trash={search.view === "trash"}
      onFolder={(folder) =>
        void navigate({
          to: AVALON_PLACE_PATH.files,
          params,
          search: folder === "trash" ? { view: "trash" } : folder === null ? {} : { folder },
          state: { avalonDepth: 0 },
        })
      }
      dialog={search.open ?? null}
      person={search.person ?? null}
      invalidLink={search.invalidLink ?? location.state.avalonInvalidLink ?? null}
      onDialog={(next) => {
        const pushed = location.state.avalonDialogPushed === true;
        // Closing a dialog this page opened is the browser's Back, so Back never reopens it.
        if (next === null && search.open !== undefined && pushed) {
          router.history.back();
          return;
        }
        const under = {
          ...avalonSearchOf(record),
          ...kept,
          ...(search.task === undefined ? {} : { task: search.task }),
        };
        const replace = next === null || search.open !== undefined;
        void navigate({
          to: AVALON_PLACE_PATH[place],
          params,
          search: next === null ? under : { ...under, open: next },
          replace,
          state: {
            avalonDepth: replace ? depth : pushedDepth,
            avalonTasks: tasks,
            avalonDialogPushed: next !== null && (search.open === undefined || pushed),
          },
        });
      }}
      tab={tab}
      onTab={(next, closing = false) => {
        const { avalonInvalidLink: _cleared, ...keptState } = location.state;
        void navigate({
          to: AVALON_PLACE_PATH.clients,
          params,
          search: {
            ...(closing ? {} : avalonSearchOf(record)),
            ...(next === "clients" ? {} : { tab: next }),
          },
          // Leaving the record open for the tab is a step on, so Back returns to the record.
          replace: !closing,
          state: closing ? { avalonDepth: 0 } : keptState,
        });
      }}
      openKey={search.task ?? null}
      onOpenKey={(key, stack) => {
        const overDialog = search.open !== undefined;
        // A deal opens on its page in Prospects; closing it there is Back, to here.
        if (key !== null && avalonIsDealKey(key)) {
          void navigate({
            to: AVALON_SPACE_PATH,
            params: { ...params, space: AVALON_PROSPECTS_SPACE },
            search: { page: AVALON_SPACE_DEAL_PAGE, open: key },
            replace: overDialog,
            state: { avalonDialogPushed: !overDialog },
          });
          return;
        }
        const open = search.task !== undefined;
        // Closing a task this page opened is the browser's Back, so Back never lands on it again.
        if (key === null && open && tasks > 0 && !overDialog) {
          router.history.go(-tasks);
          return;
        }
        // A row picked beside an open task, or a hit from a dialog, takes its spot; a task opened
        // from inside a task stacks, so Back retraces them.
        const replace = key === null || overDialog || (open && !stack);
        void navigate({
          ...avalonTaskAddress(place, search, key),
          params,
          replace,
          state: {
            avalonDepth: replace ? depth : pushedDepth,
            avalonTasks:
              key === null
                ? 0
                : overDialog
                  ? location.state.avalonDialogPushed === true
                    ? pushedTasks
                    : tasks
                  : replace
                    ? tasks
                    : pushedTasks,
          },
        });
      }}
    />
  );
}

const BLANK_TASK = { type: "task", draft: AVALON_WORK_NO_DRAFT } as const;

type Adding =
  | { readonly type: "task"; readonly draft: AvalonWorkDraft }
  | { readonly type: "client"; readonly start: AvalonClientDraftKind }
  | { readonly type: "project"; readonly party?: AvalonWorkRef }
  | { readonly type: "deal"; readonly party: AvalonWorkRef | null }
  | null;

/**
 * One place: its list, and the record opened from it beside the list on a wide window or in its
 * stead on a narrow one. A record opened from a record takes its spot; nothing stacks.
 */
export function AvalonPlaceView({
  place,
  space = null,
  record: askedRecord,
  onGo,
  openKey: askedOpenKey,
  onOpenKey,
  dialog,
  recordPushed = false,
  initialList = null,
  onSeeTasks,
  onSeeProjects,
  onDialog,
  docLink,
  tab: askedTab,
  onTab,
  person = null,
  invalidLink = null,
  folder = null,
  trash = false,
  onFolder = () => {},
  ...props
}: AvalonWorkTarget & {
  readonly place: AvalonPlace;
  /**
   * The Space that is this place's home, drawn where the place's own list was; undefined while
   * access is unknown, null for Files and for a host without one, which keep the place's list.
   */
  readonly space?: string | null | undefined;
  /** Files' open folder, or Trash, under whatever doc or file is open over it. */
  readonly folder?: AvalonFileId | null;
  readonly trash?: boolean;
  readonly onFolder?: (folder: AvalonFileId | "trash" | null) => void;
  /** A person's page opened Tasks for what they hold. */
  readonly person?: AvalonPersonId | null;
  /** A link param whose value wasn't a valid key (`validateAvalonPlaceSearch`). */
  readonly invalidLink?: AvalonInvalidLink | null;
  /** Which of Clients and Projects the Clients place lists. */
  readonly tab: AvalonClientsTab;
  /** `closing`: the open record closes as the tab opens. */
  readonly onTab: (tab: AvalonClientsTab, closing?: boolean) => void;
  readonly record: AvalonRecordWhere | null;
  readonly recordPushed?: boolean;
  readonly initialList?: AvalonListOpen | null;
  readonly onSeeTasks?: ((filter: AvalonWorkFilter) => void) | undefined;
  readonly onSeeProjects?: ((party: AvalonWorkRef) => void) | undefined;
  /** `stack`: opened from inside a record, so it is one more step back rather than a swap. */
  readonly onGo: (place: AvalonPlace, record: AvalonRecordWhere | null, stack: boolean) => void;
  readonly openKey: AvalonRecordKey | null;
  readonly onOpenKey: (key: AvalonRecordKey | null, stack: boolean) => void;
  /** New task or Search, open over the place; it lives in the address so Back closes it. */
  readonly dialog: AvalonPlaceDialog | null;
  readonly onDialog: (dialog: AvalonPlaceDialog | null) => void;
  /** The address of a doc, or one section of it, for Copy link. */
  readonly docLink: (doc: AvalonRecordKey, section: string | null) => string;
}) {
  const { environmentId } = props;
  const router = useRouter();
  const wide = useMediaQuery("lg");
  const opensIn = useAvalonChatOpensIn(props);
  const beside = wide && opensIn === "side";
  // A place drawn by its Space keeps no list of its own beside what opens over it.
  const listBeside = beside && space === null;
  const state = useAvalonWork(props);
  const { destinations, known } = useAvalonDestinations(props);
  // The web stays on its address: a place the host took away says so here and comes back by itself.
  const placeRefused = avalonPlaceInPlace({ held: place, tabs: destinations, known }) === "refused";
  const canAdd = useAtomValue(avalonClient.workCreate.permissionAtom(environmentId));
  const hostLinked = avalonHostLink(useAvalonHostAt(environmentId)) === "connected";
  // The host takes a new client from the owner level, and a prospect from a teammate with Clients on.
  const seesClients = useAvalonSeesClientsKnown(environmentId);
  const canAddClient = seesClients === true;
  // Deals are for someone with Clients on, while the company runs deals; a deals address
  // without them shows Clients.
  const dealsOn = useAvalonSectionOn(environmentId, "deals");
  const shell = useAvalonShell(environmentId);
  const named = (text: string) => avalonSectionNamed(shell, text);
  const seesDeals = canAddClient && dealsOn;
  // Deals have no tab here: they live in Prospects, where their old address forwards.
  const tab = avalonClientsTabShown(askedTab, false);
  const ownerLevel = useAvalonOwnerLevel(environmentId);
  const spaced = avalonPrimarySpace(place) !== null;
  const prospects = useAvalonProspectsShown(props);
  const canAddProject = useAtomValue(avalonClient.workProjectCreate.permissionAtom(environmentId));
  const canChangeTasks = useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId));
  const ready = state._tag === "ready";
  useAvalonNextTaskCode(ready && !state.stale && place === "tasks");
  const summary = ready ? state.live.summary : null;
  const hostClients = avalonWorkHostClients(summary);
  // With Clients off, its pickers and ways in leave every form; its records still open by link.
  const clientsOn = useAvalonSectionOn(environmentId, "clients");
  const pickers = hostClients && clientsOn;
  const directory = useAvalonWorkDirectory(props, ready);
  const choices = useAvalonWorkChoices(props, ready && hostClients);
  const changes = useAvalonWorkChanges(props);
  const gt = useGT();
  // A linked list's own page reads the same lists; its section notice goes by the definition.
  const lists = useAvalonLists(props, {
    enabled: ready && askedRecord !== null && "list" in askedRecord,
    archived: true,
  });
  const [adding, setAdding] = useState<Adding>(null);
  // Tasks' address alone asks for a blank new task, as ⌘N and the palette's New task do.
  const newTask =
    adding?.type === "task"
      ? adding
      : dialog === "new" && place === "tasks" && ready && canAdd && hostLinked
        ? BLANK_TASK
        : null;
  const taskChoices = useAvalonWorkChoices(props, ready && hostClients && newTask !== null, true);
  const searching = dialog === "search";
  // Tasks' "Search all Spaces" opens the box with its words; the list keeps its own filters.
  const [searchFrom, setSearchFrom] = useState("");
  const [wasSearching, setWasSearching] = useState(searching);
  if (wasSearching !== searching) {
    setWasSearching(searching);
    if (!searching) setSearchFrom("");
  }
  // Where the task list starts when it is opened from a client: narrowed to that client.
  const [narrowed, setNarrowed] = useState<AvalonWorkFilter>(() =>
    person === null
      ? AVALON_WORK_DEFAULT_FILTER
      : { ...AVALON_WORK_DEFAULT_FILTER, owner: { _tag: "person", personId: person } },
  );
  // Where Projects starts when a client's page opened it: narrowed to that client.
  const [projectsStart, setProjectsStart] = useState<AvalonWorkRef | null>(null);
  // Where a list starts when a figure or a client opened it: narrowed to what is behind it.
  const [listStart, setListStart] = useState<AvalonListOpen | null>(initialList);

  // From a list, what opens takes the open record's spot; from inside a record, it stacks.
  const seeTasks = (filter: AvalonWorkFilter) => {
    if (onSeeTasks) return onSeeTasks(filter);
    setNarrowed(filter);
    onGo("tasks", null, false);
  };
  const opens = (stack: boolean) => ({
    open: (next: AvalonRecordWhere | null) => onGo(place, next, stack),
    list: (start: AvalonListOpen) => {
      setListStart(start);
      onGo(place, { list: start.list }, stack);
    },
    party: (key: AvalonRecordKey) => onGo(place, { party: key }, stack),
    project: (key: AvalonRecordKey) => onGo(place, { project: key }, stack),
    // A doc made into a file (an invoice's PDF) opens over the page; a doc of words opens as one.
    // In Files every doc opens beside the folder, its file shown in place.
    doc: (doc: AvalonRecordKey, section?: string) =>
      section === undefined && place !== "files"
        ? void openAvalonDoc(props, doc, () => onGo(place, { doc }, stack))
        : onGo(place, section === undefined ? { doc } : { doc, section }, stack),
    task: (key: AvalonRecordKey | null) => onOpenKey(key, stack),
  });
  const fromList = opens(false);
  const fromRecord = opens(true);
  const open = fromList.open;
  const openList = fromList.list;
  const openClient = fromList.party;
  const openProject = fromList.project;
  const openDoc = fromList.doc;
  const setOpenKey = fromList.task;
  const unavailable = useAvalonUnavailableLink(props, {
    record: askedRecord,
    openKey: askedOpenKey,
    ready,
    hostClients,
    invalidLink,
  });
  const record = unavailable?.hides === "record" ? null : askedRecord;
  const openKey = unavailable?.hides === "task" ? null : askedOpenKey;
  const taskPage = openKey !== null && ready;
  const shownTask = useRef<{ readonly key: AvalonRecordKey; readonly under: string } | null>(null);
  const under = JSON.stringify(record);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focus lives in the DOM: a closed task hands it back to its row
  useEffect(() => {
    const was = shownTask.current;
    shownTask.current = taskPage && openKey !== null ? { key: openKey, under } : null;
    if (was === null || openKey !== null || was.under !== under) return;
    document.querySelector<HTMLElement>(`[data-avalon-row="${was.key}"]`)?.focus();
  }, [taskPage, openKey, under]);
  const addTask =
    ready && canAdd
      ? (draft: AvalonWorkDraft) => {
          setAdding({ type: "task", draft });
          onDialog("new");
        }
      : null;
  const addClient =
    ready && pickers && canAddClient
      ? (start: AvalonClientDraftKind) => setAdding({ type: "client", start })
      : null;
  const addLabel = named(ownerLevel ? AVALON_CLIENTS.add : AVALON_CLIENTS.addProspect);
  const addProject =
    ready && pickers && canAddProject ? () => setAdding({ type: "project" }) : null;
  // A project opens under Clients' address, even for someone kept from Clients.
  const title = named(
    seesClients === false && record !== null && "project" in record
      ? AVALON_PROJECTS.title
      : AVALON_WORK_HOME.places[place],
  );
  // The company turned this place's section off: it says so, for everyone, and records still open.
  const sectionOff =
    place === "clients" || place === "money"
      ? avalonSectionOffNotice(shell, place, ownerLevel)
      : null;
  const offLine = (section: AvalonSectionId | null) =>
    section === null ? null : avalonSectionOffLine(shell, section, ownerLevel);
  const recordSection = (shown: AvalonRecordWhere): AvalonSectionId | null =>
    "list" in shown
      ? avalonListSectionOf(shown.list, avalonListsOf(lists))
      : "party" in shown || "project" in shown
        ? "clients"
        : place === "money" || place === "clients"
          ? place
          : null;
  // The host takes a deal from the owner level and a teammate with Clients on, as a prospect.
  const addDeal =
    ready && pickers && seesDeals
      ? (party: AvalonWorkRef | null) => setAdding({ type: "deal", party })
      : null;
  const opening = record !== null || taskPage;
  // Money's lists and places open as their own full-width page, never squeezed beside Money.
  const moneyPage = place === "money" && record !== null;
  const moneyWhere = moneyPage && record !== null && "money" in record ? record : null;
  const moneyLists = useAvalonLists(props, {
    enabled:
      ready &&
      place === "money" &&
      (!opening || (!moneyPage && listBeside) || (moneyWhere !== null && (!taskPage || beside))),
    money: true,
  });
  const moneyPageTitle = useAvalonMoneyPageTitle(props, moneyWhere);
  const moneyHomeScroll = useRef<number | null>(null);

  const canImport = useAtomValue(avalonClient.importApply.permissionAtom(environmentId));
  const importing =
    dialog === "import" && place === "clients" && ownerLevel && hostClients && canImport;
  const clientsSwitch =
    !importing &&
    place === "clients" &&
    ready &&
    hostClients &&
    !placeRefused &&
    sectionOff === null &&
    ((record === null && !taskPage) || listBeside);
  const header = (
    <WorkspacePageHeader
      electron={hasDesktopWindowChrome}
      className={spaced ? "border-b border-border/70" : undefined}
    >
      {!importing &&
      !recordPushed &&
      ((record === null && !taskPage) || (listBeside && !moneyPage)) ? null : (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={
            recordPushed || (taskPage && record !== null)
              ? gt`Back`
              : gt`Back to ${{ place: title }}`
          }
          onClick={() =>
            importing
              ? onDialog(null)
              : taskPage
                ? setOpenKey(null)
                : recordPushed
                  ? router.history.back()
                  : open(null)
          }
        >
          <ArrowLeftIcon />
        </Button>
      )}
      <WorkspaceBreadcrumb ariaLabel={title}>
        {/* A Money page the host hasn't answered (or refused) is plain "Money", nothing more. */}
        {!moneyPage || !wide || (moneyWhere !== null && moneyPageTitle === null) ? null : (
          <>
            <WorkspaceBreadcrumbItem>
              <Button size="xs" variant="ghost" onClick={() => open(null)}>
                {title}
              </Button>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator />
          </>
        )}
        <WorkspaceBreadcrumbItem current>
          {/* Clients' own switch already says where you are, so the title is for readers only. */}
          <h1 className={clientsSwitch ? "sr-only" : "truncate"}>
            {importing
              ? AVALON_IMPORT.entry
              : record !== null && (!wide || moneyPage) && !taskPage && "dates" in record
                ? AVALON_DATES.title
                : record !== null && (!wide || moneyPage) && !taskPage && "subscriptions" in record
                  ? AVALON_SUBSCRIPTIONS.title
                  : record !== null && (!wide || moneyPage) && !taskPage && "bills" in record
                    ? AVALON_BILLS.scanned
                    : moneyPage && record !== null && "list" in record
                      ? (avalonListsOf(lists).find((one) => one.list === record.list)?.name ??
                        title)
                      : (moneyPageTitle ?? title)}
          </h1>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      {!clientsSwitch ? null : (
        <ToggleGroup
          aria-label={title}
          value={[tab]}
          onValueChange={(value) => {
            const next = avalonClientsTabs(false).find((held) => held.id === value[0]);
            if (next !== undefined) onTab(next.id);
          }}
        >
          {avalonClientsTabs(false).map((held) => (
            <Toggle key={held.id} value={held.id}>
              {named(held.label)}
            </Toggle>
          ))}
        </ToggleGroup>
      )}
      {!ready || importing ? null : (
        <div className="ms-auto flex items-center gap-1">
          {place === "tasks" && (!opening || listBeside) ? null : (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={AVALON_WORK_HOME.search}
              onClick={() => onDialog("search")}
            >
              <SearchIcon />
            </Button>
          )}
          {place === "money" && !opening && state._tag === "ready" ? (
            <AvalonLazy compact fallback={null}>
              <AvalonMoneyActions
                {...props}
                live={state.live}
                stale={state.stale}
                lists={moneyLists}
                onOpenKey={setOpenKey}
                dialog={dialog}
                onDialog={onDialog}
              />
            </AvalonLazy>
          ) : moneyWhere?.money === "bank" ? (
            <AvalonLazy compact fallback={null}>
              <AvalonSendStatementButton {...props} />
            </AvalonLazy>
          ) : place === "tasks" && addTask !== null ? (
            // Nothing can be saved without the host, so it waits greyed.
            <Button size="sm" disabled={!hostLinked} onClick={() => addTask(AVALON_WORK_NO_DRAFT)}>
              <PlusIcon />
              {AVALON_WORK_NEW}
            </Button>
          ) : place === "clients" && addClient !== null && addProject !== null ? (
            <>
              <Menu>
                <MenuTrigger render={<Button size="sm" />}>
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
                    <MenuItem onClick={() => onDialog("import")}>{AVALON_IMPORT.entry}</MenuItem>
                  ) : null}
                </MenuPopup>
              </Menu>
            </>
          ) : place === "clients" && (addClient ?? addProject) !== null ? (
            <Button
              size="sm"
              aria-label={addClient === null ? AVALON_PROJECTS.add : addLabel}
              onClick={
                addClient === null
                  ? (addProject ?? undefined)
                  : () => addClient(ownerLevel ? "client" : "prospect")
              }
            >
              <PlusIcon />
              {/* At phone width the tabs fill the bar, so the button keeps only its plus. */}
              <span className="max-sm:hidden">
                {addClient === null ? AVALON_PROJECTS.add : addLabel}
              </span>
            </Button>
          ) : null}
        </div>
      )}
    </WorkspacePageHeader>
  );

  const placeList = () => {
    if (state._tag !== "ready") return null;
    if (place === "money")
      return (
        <AvalonWorkMoney
          {...props}
          live={state.live}
          stale={state.stale}
          directory={directory}
          lists={moneyLists}
          onOpenList={openList}
          onOpenKey={setOpenKey}
          onOpenPage={(money, figure) => open(figure === undefined ? { money } : { money, figure })}
          onDates={() => open({ dates: true })}
          scroll={{
            remember: (top) => {
              moneyHomeScroll.current = top;
            },
            take: () => {
              const top = moneyHomeScroll.current;
              moneyHomeScroll.current = null;
              return top;
            },
          }}
        />
      );
    if (place === "files")
      return (
        <AvalonFilesPage
          {...props}
          folderId={folder}
          trash={trash}
          onOpenFolder={(id) => onFolder(id)}
          onOpenTrash={() => onFolder("trash")}
          onOpenDoc={(doc) => onGo("files", { doc }, false)}
          onOpenFile={(file) => onGo("files", { file }, false)}
          selected={
            record === null
              ? null
              : "doc" in record
                ? record.doc
                : "file" in record
                  ? record.file
                  : null
          }
          hidden={opening && !beside}
        />
      );
    if (place === "clients")
      return !hostClients ? (
        <AvalonWorkNotice
          {...AVALON_CLIENTS_OLDER_HOST}
          action={
            <Button size="sm" variant="outline" onClick={() => onGo("tasks", null, false)}>
              Open tasks
            </Button>
          }
        />
      ) : tab === "projects" ? (
        <AvalonWorkProjectsTab
          projectOnly={!canAddClient}
          // Opened from a client, the list starts over narrowed to it.
          key={projectsStart?.key ?? "all"}
          {...props}
          party={projectsStart}
          live={state.live}
          stale={state.stale}
          directory={directory}
          onOpenClient={openClient}
          onOpenProject={openProject}
          onOpenTask={setOpenKey}
          onAdd={addProject}
          selected={record !== null && "project" in record ? record.project : null}
        />
      ) : (
        <AvalonWorkClientsList
          {...props}
          live={state.live}
          stale={state.stale}
          directory={directory}
          onOpen={openClient}
          onAdd={addClient}
          selected={record !== null && "party" in record ? record.party : null}
        />
      );
    return (
      <AvalonWorkTaskList
        // Opened from a client, a project or a person, the list starts over narrowed to them.
        key={JSON.stringify([
          narrowed.party?.key ?? null,
          narrowed.project?.key ?? null,
          narrowed.owner,
          narrowed.view,
        ])}
        {...props}
        live={state.live}
        stale={state.stale}
        directory={directory}
        changes={changes}
        openKey={openKey}
        onOpen={setOpenKey}
        onOpenProject={openProject}
        onAdd={addTask === null ? null : () => addTask(AVALON_WORK_NO_DRAFT)}
        initial={narrowed}
        choices={pickers ? choices : null}
        onSearchAll={(text) => {
          setSearchFrom(text);
          onDialog("search");
        }}
      />
    );
  };

  const recordView = (shown: AvalonRecordWhere) => {
    if (state._tag !== "ready") return null;
    if ("file" in shown)
      return (
        <AvalonFileViewer
          key={shown.file}
          {...props}
          fileId={shown.file}
          directory={directory}
          // The place's own header has the one Back, wide or narrow.
          onBack={null}
          backLabel={gt`Back to ${{ place: title }}`}
          {...(listBeside ? { onClose: () => fromRecord.open(null) } : {})}
        />
      );
    if ("doc" in shown)
      return (
        <AvalonDocPage
          key={shown.doc}
          {...props}
          where={shown}
          directory={directory}
          placeTitle={title}
          inPane={listBeside}
          onGo={fromRecord.open}
          linkTo={(section) => docLink(shown.doc, section)}
          onOpenKey={setOpenKey}
          onOpenClient={openClient}
          onOpenProject={openProject}
        />
      );
    if ("subscriptions" in shown)
      return (
        <AvalonSubscriptionsPage
          {...props}
          live={state.live}
          stale={state.stale}
          directory={directory}
          onOpenKey={setOpenKey}
        />
      );
    if ("bills" in shown)
      return (
        <AvalonBillsPage
          {...props}
          batchId={shown.bills}
          onOpenKey={setOpenKey}
          onOpenBatch={(batchId) => fromRecord.open({ bills: batchId })}
        />
      );
    if ("money" in shown)
      return (
        <AvalonMoneyPage
          key={JSON.stringify(shown)}
          {...props}
          where={shown}
          live={state.live}
          stale={state.stale}
          directory={directory}
          lists={moneyLists}
          onOpenList={fromRecord.list}
          onOpenKey={setOpenKey}
          onOpenDoc={(doc) => fromRecord.doc(doc)}
          onDates={() => fromRecord.open({ dates: true })}
          onSubscriptions={() => fromRecord.open({ subscriptions: true })}
        />
      );
    if ("dates" in shown)
      return (
        <AvalonWorkDates
          {...props}
          live={state.live}
          stale={state.stale}
          directory={directory}
          onOpenKey={setOpenKey}
        />
      );
    if ("list" in shown)
      return (
        <AvalonWorkListPage
          // A fresh page per list and per way in, so one figure's narrowing never shows on another.
          key={`${shown.list}:${listStart?.list === shown.list ? JSON.stringify(listStart.filter) : ""}`}
          {...props}
          list={shown.list}
          live={state.live}
          stale={state.stale}
          directory={directory}
          initial={listStart?.list === shown.list ? listStart.filter : AVALON_LIST_DEFAULT_FILTER}
          openKey={openKey}
          onOpenKey={setOpenKey}
          onBills={(batchId) => fromRecord.open({ bills: batchId })}
          onGone={() =>
            void router.navigate({
              to: "/avalon/$environmentId/$orgId/lists",
              params: { environmentId: props.environmentId, orgId: props.orgId },
            })
          }
        />
      );
    if (!hostClients) return <AvalonWorkNotice {...AVALON_CLIENTS_OLDER_HOST} />;
    if ("party" in shown)
      return (
        <AvalonWorkClientPage
          // A fresh page per client, so one client's dialogs never show on another.
          key={shown.party}
          {...props}
          clientKey={shown.party}
          directory={directory}
          changes={changes}
          choices={choices}
          canChangeTasks={canChangeTasks && avalonWorkHostEdits(summary)}
          onOpenTask={fromRecord.task}
          onOpenClient={fromRecord.party}
          onOpenProject={fromRecord.project}
          onOpenDoc={fromRecord.doc}
          onSeeAllProjects={(party) => {
            if (onSeeProjects) return onSeeProjects(party);
            setProjectsStart(party);
            onTab("projects", true);
          }}
          onSeeAll={(party) => {
            seeTasks(avalonTasksNarrowedTo({ party, project: null }));
          }}
          onAddTask={addTask}
          onOpenList={fromRecord.list}
          onNewDeal={addDeal}
        />
      );
    return (
      <AvalonWorkProjectPage
        key={shown.project}
        {...props}
        projectKey={shown.project}
        live={state.live}
        stale={state.stale}
        directory={directory}
        changes={changes}
        choices={choices}
        openKey={openKey}
        onOpenTask={fromRecord.task}
        onOpenClient={fromRecord.party}
        onOpenProject={fromRecord.project}
        onOpenDoc={fromRecord.doc}
        onSeeWaiting={(project) => {
          seeTasks(avalonTasksNarrowedTo({ party: null, project }, "waiting"));
        }}
        onSeeTasks={(project, view) => {
          seeTasks(avalonTasksNarrowedTo({ party: null, project }, view));
        }}
        onAddTask={addTask}
        onOpenList={fromRecord.list}
      />
    );
  };

  const task = (
    key: AvalonRecordKey,
    frame: "pane" | "page",
    go: ReturnType<typeof opens>,
    onClose: () => void,
  ) => (
    <AvalonWorkItemSheet
      // A fresh panel per task, so one task's hand-over never shows on another.
      key={key}
      {...props}
      itemKey={key}
      frame={frame}
      directory={directory}
      changes={changes}
      choices={pickers ? choices : null}
      onOpenKey={go.task}
      onOpenClient={go.party}
      onOpenProject={go.project}
      onOpenDoc={(doc) => go.doc(doc)}
      onClose={onClose}
    />
  );
  // Import a file takes the Clients place over while it is open; the host decides who may.

  // A doc on a narrow window is the whole page, under its own header with its own way back.
  const docAlone = record !== null && "doc" in record && !listBeside && !taskPage;
  // With nothing open over it, the place is its Space, under its own header; a host without one keeps the list.
  const spaceDrawn = space !== null && !opening && !importing;
  const spaceHome =
    spaceDrawn && ready && sectionOff === null && !placeRefused && typeof space === "string"
      ? space
      : null;
  const unavailableLine =
    unavailable === null
      ? null
      : named(
          unavailable.key !== undefined
            ? avalonUnavailableEntryLine(unavailable.key)
            : AVALON_UNAVAILABLE_LINK[
                unavailable.kind === "task" && place !== "tasks" ? "entry" : unavailable.kind
              ],
        );
  const toastedLine = useRef<string | null>(null);
  const spaceNotice = spaceHome === null ? null : unavailableLine;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a toast lives outside React; the Space's own header leaves the place's note no room
  useEffect(() => {
    if (spaceNotice === null || toastedLine.current === spaceNotice) return;
    toastedLine.current = spaceNotice;
    toastManager.add({ type: "info", title: spaceNotice });
  }, [spaceNotice]);
  // What a reader does in the Space moves to the Space's own address; this one was only the way in.
  const inSpace = (search: {
    readonly page?: string;
    readonly open?: AvalonRecordKey;
    readonly who?: string;
  }) =>
    spaceHome === null
      ? undefined
      : void router.navigate({
          to: AVALON_SPACE_PATH,
          params: { environmentId, orgId: props.orgId, space: spaceHome },
          search,
          replace: true,
          state: { avalonDialogPushed: false },
        });
  return (
    <>
      {docAlone || spaceHome !== null ? null : header}
      {unavailableLine === null || spaceHome !== null ? null : (
        <AvalonUnavailableLinkNote line={unavailableLine} />
      )}
      {/* The places drawn in the space kit's look sit on its canvas, every state alike. */}
      <div
        className={cn("flex min-h-0 flex-1 flex-col", SPACE_CANVAS)}
        style={spaced ? SPACE_VARS : undefined}
      >
        {state._tag === "refused" ? (
          <AvalonWorkNotice
            {...(place === "money"
              ? AVALON_MONEY.onlyOwner
              : avalonSectionNamedWords(shell, avalonWorkOnlyOwner(place)))}
          />
        ) : sectionOff !== null && !opening ? (
          <AvalonWorkNotice {...sectionOff} />
        ) : placeRefused && !opening ? (
          <AvalonWorkNotice
            {...(place === "money"
              ? AVALON_MONEY.onlyOwner
              : avalonSectionNamedWords(shell, avalonWorkOnlyOwner(place)))}
          />
        ) : state._tag === "offline" ? (
          <AvalonWorkNotice {...avalonSectionNamedWords(shell, avalonWorkOffline(place))} />
        ) : state._tag === "failed" ? (
          <AvalonLoadFailed
            what={AVALON_WORK_LOAD_FAILED}
            cause={null}
            onRetry={() => {
              retryAvalonAccess(props.environmentId);
              appAtomRegistry.refresh(avalonWorkLiveAtom(props));
            }}
            className="mx-auto w-full max-w-5xl p-4"
          />
        ) : state._tag === "loading" ? (
          <div
            className="mx-auto w-full max-w-5xl p-4"
            role="status"
            aria-label={gt`Loading ${{ place: title }}`}
          >
            {spaced ? <SpaceRowSkeletons /> : <AvalonWorkRowSkeletons />}
          </div>
        ) : spaceDrawn ? (
          spaceHome === null ? (
            <div className="mx-auto w-full max-w-5xl p-4">
              <SpaceRowSkeletons />
            </div>
          ) : (
            <AvalonLazy fallback={<SpaceRowSkeletons />}>
              <AvalonSpacePage
                key={spaceHome}
                {...props}
                space={spaceHome}
                opensIn={opensIn}
                openPage={null}
                openKey={null}
                owner={null}
                onOpen={(to) =>
                  to === null ? undefined : inSpace({ page: to.page, open: to.key })
                }
                onOwner={(owner) =>
                  owner === null ? undefined : inSpace({ who: avalonSpaceOwnerParam(owner) })
                }
              />
            </AvalonLazy>
          )
        ) : importing ? (
          <AvalonLazy fallback={<AvalonWorkRowSkeletons />}>
            <AvalonImportView
              {...props}
              directory={directory.names}
              onOpenDeals={
                seesDeals
                  ? () =>
                      void router.navigate({
                        to: AVALON_SPACE_PATH,
                        params: {
                          environmentId,
                          orgId: props.orgId,
                          space: AVALON_PROSPECTS_SPACE,
                        },
                      })
                  : null
              }
            />
          </AvalonLazy>
        ) : (
          <div className="flex min-h-0 flex-1">
            {/* A record under a place taken away says for itself that it isn't theirs; no list beside it. */}
            {/* Keep the folder and Money home mounted under an entry so Back restores scroll. */}
            {opening &&
            (placeRefused ||
              sectionOff !== null ||
              moneyPage ||
              space !== null ||
              (!wide && place !== "files" && place !== "money")) ? null : (
              <div
                className={
                  !opening
                    ? "flex min-h-0 min-w-0 flex-1 flex-col"
                    : beside
                      ? "flex min-h-0 w-96 shrink-0 flex-col border-e border-border"
                      : "hidden"
                }
              >
                <AvalonLiveActive active={!opening || beside}>
                  <AvalonLazy
                    fallback={
                      spaced ? (
                        <div className="mx-auto w-full max-w-5xl p-4">
                          <SpaceRowSkeletons />
                        </div>
                      ) : (
                        <AvalonWorkRowSkeletons />
                      )
                    }
                  >
                    {placeList()}
                  </AvalonLazy>
                </AvalonLiveActive>
              </div>
            )}
            {!opening ? null : (
              <section
                aria-label={
                  record !== null && !taskPage && place === "money" && "list" in record
                    ? AVALON_MONEY.title
                    : title
                }
                className={
                  moneyPage && taskPage && beside
                    ? "flex min-h-0 min-w-0 flex-1"
                    : "flex min-h-0 min-w-0 flex-1 flex-col"
                }
              >
                {/* The record stays mounted under a task opened from it, so closing the task costs no read. */}
                {record === null ? null : (
                  <div
                    className={
                      taskPage
                        ? moneyPage && beside
                          ? "flex min-h-0 w-96 shrink-0 flex-col border-e border-border"
                          : "hidden"
                        : "flex min-h-0 min-w-0 flex-1 flex-col"
                    }
                  >
                    <AvalonSectionOffNote line={offLine(recordSection(record))} />
                    <AvalonLiveActive active={!taskPage || (moneyPage && beside)}>
                      <AvalonLazy fallback={<AvalonWorkRowSkeletons />}>
                        {recordView(record)}
                      </AvalonLazy>
                    </AvalonLiveActive>
                  </div>
                )}
                {taskPage && openKey !== null ? (
                  <>
                    <AvalonLazy
                      fallback={
                        <AvalonTaskOpening
                          itemKey={openKey}
                          noun={named(avalonWorkEntryKind(openKey).noun)}
                        />
                      }
                    >
                      {task(
                        openKey,
                        listBeside || (moneyPage && beside) ? "pane" : "page",
                        fromRecord,
                        () => setOpenKey(null),
                      )}
                    </AvalonLazy>
                  </>
                ) : null}
              </section>
            )}
          </div>
        )}
        <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={() => onDialog(null)}>
          {!searching ? null : (
            <AvalonSearchDialog
              {...props}
              initialText={searchFrom}
              onClose={() => onDialog(null)}
              // Whatever a hit opens takes the dialog's place in the address.
              onOpen={(hit) => {
                if (hit.kind === "docs") openDoc(hit.key, hit.section?.id);
                else if (hit.kind === "clients") openClient(hit.key);
                else if (hit.kind === "projects") openProject(hit.key);
                else if (hit.kind === "memory")
                  openAvalonMemoryInstead(router.history, hit.title, "open");
                // A contact has no page of its own: its client's opens.
                else if (hit.clientKey !== null) openClient(hit.clientKey);
                else setOpenKey(hit.key);
              }}
            />
          )}
        </AvalonLazy>
        <AvalonLazy
          line
          fallback={<AvalonLoadingLine />}
          onDismiss={() => {
            setAdding(null);
            if (dialog === "new") onDialog(null);
          }}
        >
          {newTask !== null && dialog === "new" ? (
            <AvalonWorkNewDialog
              {...props}
              directory={directory}
              choices={pickers ? taskChoices : null}
              start={newTask.draft}
              onAdded={(key) => {
                const fromDeal = newTask.draft.deal != null;
                setAdding(null);
                // Added from a client, project or deal, it shows up there: the record stays put.
                if (record === null && !fromDeal) setOpenKey(key);
                else onDialog(null);
              }}
              onClose={() => {
                setAdding(null);
                onDialog(null);
              }}
            />
          ) : adding?.type === "client" ? (
            <AvalonClientDialog
              {...props}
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
              {...props}
              party={adding.party}
              choices={choices}
              directory={directory}
              onAdded={(key) => {
                setAdding(null);
                setOpenKey(key);
              }}
              onClose={() => setAdding(null)}
            />
          ) : adding?.type === "project" ? (
            <AvalonProjectDialog
              {...props}
              editing={null}
              party={adding.party ?? null}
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
    </>
  );
}

/** The one line on a record whose section the company turned off; it still opens. */
function AvalonSectionOffNote(props: { readonly line: string | null }) {
  return props.line === null ? null : (
    <p
      role="note"
      className="mx-auto w-full max-w-3xl px-4 pt-3 text-pretty text-sm text-muted-foreground"
    >
      {props.line}
    </p>
  );
}

/** One plain line above a place when a link named something missing, malformed, or not shared. */
function AvalonUnavailableLinkNote(props: { readonly line: string }) {
  return (
    <div className="border-b border-border/60 px-4 py-2">
      <p
        role="status"
        className="mx-auto w-full max-w-3xl text-pretty text-sm text-muted-foreground"
      >
        {props.line}
      </p>
    </div>
  );
}
