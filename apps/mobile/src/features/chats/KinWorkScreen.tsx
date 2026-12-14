import { kinTasksNarrowedTo } from "@t3tools/client-runtime/kin/kinTasksList";
import { KIN_DEALS } from "@t3tools/client-runtime/kin/kinDeals";
import { KIN_FILES } from "@t3tools/client-runtime/kin/kinFiles";
import { KIN_MONEY } from "@t3tools/client-runtime/kin/kinMoney";
import { useMessages } from "gt-react-native";
import type { StaticScreenProps } from "@react-navigation/native";
import {
  KIN_WORK_DEFAULT_FILTER,
  KIN_WORK_LOAD_FAILED,
  KIN_WORK_TITLE,
  kinWorkEntrySummary,
  kinWorkHostClients,
  kinWorkOffline,
  kinWorkOnlyOwner,
  type KinWorkRef,
  type KinWorkViewId,
} from "@t3tools/client-runtime/kin/kinWork";
import { KIN_CLIENTS_OLDER_HOST } from "@t3tools/client-runtime/kin/kinWorkClients";
import {
  KIN_WORK_HOME,
  kinClientsLine,
  kinMoneyLine,
  kinWorkPlaceParam,
  type KinWorkPlace,
} from "@t3tools/client-runtime/kin/kinWorkHome";
import type { KinWorkLive } from "@t3tools/client-runtime/kin/kinWorkStream";
import { EnvironmentId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { View } from "react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { EmptyState } from "../../components/ui/EmptyState";
import { appAtomRegistry } from "../../state/atom-registry";
import { KinFilesPage } from "./KinFilesScreen";
import { KinListsPage } from "./KinListsScreen";
import { KinTasksList } from "./KinTasksList";
import { KinClientsList } from "./KinWorkLists";
import { KinMoneyArea } from "./KinWorkMoney";
import { KIN_DEALS_TAB } from "./components/kinDockTitles";
import { KinListBanner } from "./components/KinListBanner";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinLoading } from "./components/KinScreenState";
import { KinMoneyHeroSkeleton, KinWorkRowSkeletons } from "./components/KinSkeletons";
import { KinPushedSpace, KinSpaceTab } from "./KinSpacesScreen";
import { kinHomeOpensSpace } from "./kinHomeTabs";
import { useKinBarSpaceTitle } from "./state/useKinBar";
import { useKinSpaceDirectory } from "./state/useKinSpaces";
import { KinMissingLink, KinWorkMessage } from "./components/KinWorkPieces";
import {
  useKinIsOwnerLevel,
  useKinOpensClients,
  useKinSeesClients,
  useKinViewerScope,
} from "./state/kinChatOnly";
import { retryKinAccess } from "./state/kinClient";
import { useKinOpenPlace } from "./state/kinHomeTab";
import { useKinMoneySummary } from "./state/useKinMoney";
import {
  kinWorkLiveAtom,
  useKinWork,
  useKinWorkChoices,
  useKinWorkDirectory,
  type KinWorkTarget,
} from "./state/useKinWork";
import { useKinClientCounts } from "./state/useKinWorkHome";
import { kinWorkRefParam, kinWorkViewParam, type KinWorkParams } from "./state/kinWorkParams";
import { useKinSectionNamed, useKinSectionOn, useKinShell } from "./state/useKinShell";
import {
  kinSectionNamed,
  kinSectionOffNotice,
  kinSectionOn,
} from "@t3tools/client-runtime/kin/kinShell";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);
const decodePerson = Schema.decodeUnknownOption(KinPersonId);

/**
 * The ways in from the chat list over coding threads, where there is no dock: one row per place,
 * each saying what is in it. A place the host keeps from this viewer has no row.
 */
export function KinWorkEntry(target: KinWorkTarget) {
  const state = useKinWork(target);
  // A teammate, or a host that couldn't be read: no way in rather than a dead one.
  if (state._tag === "refused" || state._tag === "failed") return null;
  return <KinPlaceEntries {...target} live={state._tag === "ready" ? state.live : null} />;
}

function KinPlaceEntries(props: KinWorkTarget & { readonly live: KinWorkLive | null }) {
  const open = useKinOpenPlace(props);
  const summary = props.live?.summary ?? null;
  // A place whose section the company turned off has no row.
  const moneyOn = useKinSectionOn(props.environmentId, "money");
  const clientsOn = useKinSectionOn(props.environmentId, "clients");
  const seesClients = useKinSeesClients(props.environmentId);
  const opensClients = useKinOpensClients(props.environmentId);
  const canOpenClients = seesClients === null || opensClients;
  return (
    <>
      <KinWorkEntryRow summary={kinWorkEntrySummary(summary)} onPress={() => open("tasks")} />
      {moneyOn ? <KinMoneyEntry {...props} /> : null}
      {kinWorkHostClients(summary) && clientsOn && canOpenClients ? (
        <KinClientsEntry {...props} />
      ) : null}
      <KinFilesEntry {...props} />
    </>
  );
}

function KinMoneyEntry(props: KinWorkTarget) {
  const open = useKinOpenPlace(props);
  const money = useKinMoneySummary(props, { enabled: true }).state;
  const scope = useKinViewerScope(props.environmentId);
  if (money._tag === "refused" || money._tag === "failed") return null;
  return (
    <KinPlaceEntryRow
      environmentId={props.environmentId}
      place="money"
      summary={money._tag === "ready" ? kinMoneyLine(money.value, scope) : null}
      onPress={() => open("money")}
    />
  );
}

function KinClientsEntry(props: KinWorkTarget) {
  const open = useKinOpenPlace(props);
  const named = useKinSectionNamed(props.environmentId);
  const counts = useKinClientCounts(props, true);
  return (
    <KinPlaceEntryRow
      environmentId={props.environmentId}
      place="clients"
      summary={counts === null ? null : named(kinClientsLine(counts.clients, counts.projects))}
      onPress={() => open("clients")}
    />
  );
}

function KinFilesEntry(props: KinWorkTarget) {
  const open = useKinOpenPlace(props);
  const m = useMessages();
  return (
    <KinPlaceEntryRow
      environmentId={props.environmentId}
      place="files"
      summary={m(KIN_FILES.entryLine)}
      onPress={() => open("files")}
    />
  );
}

export const KIN_PLACE_SYMBOL = {
  tasks: "checkmark.circle",
  money: "banknote",
  clients: "person.2",
  files: "folder",
} as const satisfies Record<KinWorkPlace, AppSymbolName>;

function KinPlaceEntryRow(props: {
  readonly environmentId: KinWorkTarget["environmentId"];
  readonly place: KinWorkPlace;
  readonly summary: string | null;
  readonly onPress: () => void;
}) {
  const title = useKinSectionNamed(props.environmentId)(KIN_WORK_HOME.places[props.place]);
  const summary = props.summary ?? "…";
  return (
    <>
      <KinListBanner
        title={title}
        summary={summary}
        symbol={KIN_PLACE_SYMBOL[props.place]}
        accessibilityLabel={`${title}. ${summary}`}
        accessibilityHint={`Opens ${title}`}
        onPress={props.onPress}
      />
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}

/** Also drawn from fixtures in the component catalog. */
export function KinWorkEntryRow(props: { readonly summary: string; readonly onPress: () => void }) {
  return (
    <>
      <KinListBanner
        title={KIN_WORK_HOME.places.tasks}
        summary={props.summary}
        symbol={KIN_PLACE_SYMBOL.tasks}
        accessibilityLabel={`${KIN_WORK_HOME.places.tasks}. ${props.summary}`}
        accessibilityHint="Opens what is open and who has it"
        onPress={props.onPress}
      />
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}

/** A place of Work as a page, from a link or over coding threads. */
export function KinWorkScreen({ route }: StaticScreenProps<KinWorkParams>) {
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null) {
    const place = kinWorkPlaceParam(route.params.show);
    const kind =
      place.place === "money"
        ? "date"
        : place.place === "files"
          ? "doc"
          : place.place === "clients"
            ? place.projects
              ? "project"
              : "client"
            : "task";
    return (
      <KinWorkMessage title={KIN_WORK_TITLE}>
        <KinMissingLink
          title="This link doesn't open anything"
          kind={kind}
          environmentId={environmentId}
          orgId={orgId}
        />
      </KinWorkMessage>
    );
  }
  return <WorkLink target={{ environmentId, orgId }} params={route.params} />;
}

function WorkLink({ target, params }: { target: KinWorkTarget; params: KinWorkParams }) {
  const { environmentId, orgId } = target;
  const spaces = useKinSpaceDirectory(target);
  const crm = useKinSeesClients(environmentId);
  const place = kinWorkPlaceParam(params.show);
  const deals = place.place === "clients" && params.view === "deals";
  const needsCrm = place.place === "clients" && !place.projects;
  const kind =
    place.lists || place.place === "files"
      ? null
      : place.place !== "clients"
        ? place.place
        : deals
          ? crm === false
            ? null
            : "prospects"
          : place.projects || crm === false
            ? "projects"
            : "clients";
  const filter = {
    party: kinWorkRefParam(params.party, params.partyName),
    project: kinWorkRefParam(params.project, params.projectName),
    person: Option.getOrNull(decodePerson(params.person)),
    view: kinWorkViewParam(params.view),
  };
  const waitingForCrm =
    needsCrm &&
    crm === null &&
    spaces !== null &&
    (deals
      ? kinHomeOpensSpace("prospects", spaces)
      : kinHomeOpensSpace("clients", spaces) || kinHomeOpensSpace("projects", spaces));
  const linkTitle = useKinBarSpaceTitle(target, kind ?? "");
  if (kind && (spaces === null || waitingForCrm))
    return (
      <KinWorkMessage title={linkTitle ?? KIN_WORK_TITLE}>
        <KinWorkRowSkeletons />
      </KinWorkMessage>
    );
  if (kind && spaces && kinHomeOpensSpace(kind, spaces)) {
    return <KinPushedSpace target={target} space={kind} filter={filter} />;
  }
  return (
    <KinPlace
      environmentId={environmentId}
      orgId={orgId}
      place={place}
      {...filter}
      searchDeals={deals}
    />
  );
}

/** One place of Work: a tab of the Kin home inside a `KinTabContext`, or a pushed page. */
export function KinPlace(
  props: KinWorkTarget & {
    readonly place: ReturnType<typeof kinWorkPlaceParam>;
    readonly party: KinWorkRef | null;
    readonly project: KinWorkRef | null;
    /** Narrows Tasks to what this person holds. */
    readonly person?: KinPersonId | null;
    /** Tasks' view to start on. */
    readonly view?: KinWorkViewId | undefined;
    readonly searchDeals?: boolean;
  },
) {
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  // Files and Lists read their own answers, so neither waits on Work's.
  if (props.place.lists) return <KinListsPage {...target} />;
  if (props.place.place === "files")
    return <KinFilesPage {...target} folderId={null} trash={false} />;
  // A ready-to-ready host switch never unmounts the tab. Its list and edit handles bind on mount.
  return <KinWorkPlace key={JSON.stringify([target.environmentId, target.orgId])} {...props} />;
}

function KinWorkPlace(props: Parameters<typeof KinPlace>[0]) {
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const state = useKinWork(target);
  const ready = state._tag === "ready";
  const hostClients = kinWorkHostClients(ready ? state.live.summary : null);
  const directory = useKinWorkDirectory(target, ready);
  const { place } = props;
  const choices = useKinWorkChoices(target, ready && hostClients && place.place === "tasks");
  const shell = useKinShell(props.environmentId);
  const ownerLevel = useKinIsOwnerLevel(props.environmentId);
  const clientsOn = kinSectionOn(shell, "clients");
  const m = useMessages();
  const deals = place.place === "clients" && props.searchDeals === true;
  const seesClients = useKinSeesClients(deals ? target.environmentId : null);
  const title = deals
    ? m(KIN_DEALS_TAB)
    : kinSectionNamed(shell, KIN_WORK_HOME.places[place.place]);
  const retry = () => {
    retryKinAccess(target.environmentId);
    appAtomRegistry.refresh(kinWorkLiveAtom(target));
  };
  // The company turned this place's section off: it says so, for everyone.
  const sectionOff =
    place.place === "clients" || place.place === "money"
      ? kinSectionOffNotice(shell, deals ? "deals" : place.place, ownerLevel)
      : null;
  if (sectionOff !== null)
    return (
      <KinWorkMessage title={title}>
        <EmptyState variant="plain" {...sectionOff} />
      </KinWorkMessage>
    );
  // An older server has tasks only, and a link to anything else says why.
  if (ready && place.place !== "tasks" && !hostClients) {
    return (
      <KinWorkMessage title={title}>
        <EmptyState variant="plain" {...(deals ? KIN_DEALS.olderHost : KIN_CLIENTS_OLDER_HOST)} />
      </KinWorkMessage>
    );
  }
  if (state._tag === "ready" && (!deals || seesClients !== null)) {
    const shared = { ...target, live: state.live, stale: state.stale, directory };
    if (deals && !seesClients)
      return (
        <KinWorkMessage title={title}>
          <EmptyState variant="plain" {...KIN_DEALS.refused} />
        </KinWorkMessage>
      );
    if (place.place === "clients")
      return (
        <KinClientsList
          {...shared}
          searchDeals={deals}
          projects={place.projects}
          party={props.party}
          renderProspects={({ space, title: spaceTitle, header }) => (
            <KinSpaceTab space={space} target={target} title={spaceTitle} header={header} />
          )}
        />
      );
    if (place.place === "money") return <KinMoneyArea {...shared} />;
    return (
      <KinTasksList
        {...shared}
        title={title}
        choices={hostClients && clientsOn ? choices : null}
        initial={
          props.party !== null || props.project !== null
            ? kinTasksNarrowedTo(props, props.view)
            : {
                ...KIN_WORK_DEFAULT_FILTER,
                ...(props.person == null
                  ? {}
                  : { owner: { _tag: "person", personId: props.person } }),
                ...(props.view === undefined ? {} : { view: props.view }),
                groupBy: "me",
              }
        }
      />
    );
  }
  return (
    <KinWorkMessage title={title}>
      {state._tag === "refused" ? (
        <EmptyState
          variant="plain"
          {...(place.place === "money" ? KIN_MONEY.onlyOwner : kinWorkOnlyOwner(place.place))}
        />
      ) : state._tag === "offline" ? (
        <EmptyState variant="plain" {...kinWorkOffline(place.place)} />
      ) : state._tag === "failed" ? (
        <KinLoadFailed title={KIN_WORK_LOAD_FAILED} cause={null} onRetry={retry} />
      ) : (
        <KinLoading
          label={`Loading ${title}`}
          onRetry={retry}
          skeleton={place.place === "money" ? <KinMoneyHeroSkeleton /> : <KinWorkRowSkeletons />}
        />
      )}
    </KinWorkMessage>
  );
}
