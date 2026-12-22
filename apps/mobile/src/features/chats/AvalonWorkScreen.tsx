import { avalonTasksNarrowedTo } from "@t3tools/client-runtime/avalon/avalonTasksList";
import { AVALON_DEALS } from "@t3tools/client-runtime/avalon/avalonDeals";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { AVALON_MONEY } from "@t3tools/client-runtime/avalon/avalonMoney";
import { useMessages } from "gt-react-native";
import type { StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_WORK_DEFAULT_FILTER,
  AVALON_WORK_LOAD_FAILED,
  AVALON_WORK_TITLE,
  avalonWorkEntrySummary,
  avalonWorkHostClients,
  avalonWorkOffline,
  avalonWorkOnlyOwner,
  type AvalonWorkRef,
  type AvalonWorkViewId,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_CLIENTS_OLDER_HOST } from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  AVALON_WORK_HOME,
  avalonClientsLine,
  avalonMoneyLine,
  avalonWorkPlaceParam,
  type AvalonWorkPlace,
} from "@t3tools/client-runtime/avalon/avalonWorkHome";
import type { AvalonWorkLive } from "@t3tools/client-runtime/avalon/avalonWorkStream";
import { EnvironmentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { View } from "react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { EmptyState } from "../../components/ui/EmptyState";
import { appAtomRegistry } from "../../state/atom-registry";
import { AvalonFilesPage } from "./AvalonFilesScreen";
import { AvalonListsPage } from "./AvalonListsScreen";
import { AvalonTasksList } from "./AvalonTasksList";
import { AvalonClientsList } from "./AvalonWorkLists";
import { AvalonMoneyArea } from "./AvalonWorkMoney";
import { AVALON_DEALS_TAB } from "./components/avalonDockTitles";
import { AvalonListBanner } from "./components/AvalonListBanner";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonMoneyHeroSkeleton, AvalonWorkRowSkeletons } from "./components/AvalonSkeletons";
import { AvalonPushedSpace, AvalonSpaceTab } from "./AvalonSpacesScreen";
import { avalonHomeOpensSpace } from "./avalonHomeTabs";
import { useAvalonBarSpaceTitle } from "./state/useAvalonBar";
import { useAvalonSpaceDirectory } from "./state/useAvalonSpaces";
import { AvalonMissingLink, AvalonWorkMessage } from "./components/AvalonWorkPieces";
import {
  useAvalonIsOwnerLevel,
  useAvalonOpensClients,
  useAvalonSeesClients,
  useAvalonViewerScope,
} from "./state/avalonChatOnly";
import { retryAvalonAccess } from "./state/avalonClient";
import { useAvalonOpenPlace } from "./state/avalonHomeTab";
import { useAvalonMoneySummary } from "./state/useAvalonMoney";
import {
  avalonWorkLiveAtom,
  useAvalonWork,
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { useAvalonClientCounts } from "./state/useAvalonWorkHome";
import {
  avalonWorkRefParam,
  avalonWorkViewParam,
  type AvalonWorkParams,
} from "./state/avalonWorkParams";
import { useAvalonSectionNamed, useAvalonSectionOn, useAvalonShell } from "./state/useAvalonShell";
import {
  avalonSectionNamed,
  avalonSectionOffNotice,
  avalonSectionOn,
} from "@t3tools/client-runtime/avalon/avalonShell";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodePerson = Schema.decodeUnknownOption(AvalonPersonId);

/**
 * The ways in from the chat list over coding threads, where there is no dock: one row per place,
 * each saying what is in it. A place the host keeps from this viewer has no row.
 */
export function AvalonWorkEntry(target: AvalonWorkTarget) {
  const state = useAvalonWork(target);
  // A teammate, or a host that couldn't be read: no way in rather than a dead one.
  if (state._tag === "refused" || state._tag === "failed") return null;
  return <AvalonPlaceEntries {...target} live={state._tag === "ready" ? state.live : null} />;
}

function AvalonPlaceEntries(props: AvalonWorkTarget & { readonly live: AvalonWorkLive | null }) {
  const open = useAvalonOpenPlace(props);
  const summary = props.live?.summary ?? null;
  // A place whose section the company turned off has no row.
  const moneyOn = useAvalonSectionOn(props.environmentId, "money");
  const clientsOn = useAvalonSectionOn(props.environmentId, "clients");
  const seesClients = useAvalonSeesClients(props.environmentId);
  const opensClients = useAvalonOpensClients(props.environmentId);
  const canOpenClients = seesClients === null || opensClients;
  return (
    <>
      <AvalonWorkEntryRow summary={avalonWorkEntrySummary(summary)} onPress={() => open("tasks")} />
      {moneyOn ? <AvalonMoneyEntry {...props} /> : null}
      {avalonWorkHostClients(summary) && clientsOn && canOpenClients ? (
        <AvalonClientsEntry {...props} />
      ) : null}
      <AvalonFilesEntry {...props} />
    </>
  );
}

function AvalonMoneyEntry(props: AvalonWorkTarget) {
  const open = useAvalonOpenPlace(props);
  const money = useAvalonMoneySummary(props, { enabled: true }).state;
  const scope = useAvalonViewerScope(props.environmentId);
  if (money._tag === "refused" || money._tag === "failed") return null;
  return (
    <AvalonPlaceEntryRow
      environmentId={props.environmentId}
      place="money"
      summary={money._tag === "ready" ? avalonMoneyLine(money.value, scope) : null}
      onPress={() => open("money")}
    />
  );
}

function AvalonClientsEntry(props: AvalonWorkTarget) {
  const open = useAvalonOpenPlace(props);
  const named = useAvalonSectionNamed(props.environmentId);
  const counts = useAvalonClientCounts(props, true);
  return (
    <AvalonPlaceEntryRow
      environmentId={props.environmentId}
      place="clients"
      summary={counts === null ? null : named(avalonClientsLine(counts.clients, counts.projects))}
      onPress={() => open("clients")}
    />
  );
}

function AvalonFilesEntry(props: AvalonWorkTarget) {
  const open = useAvalonOpenPlace(props);
  const m = useMessages();
  return (
    <AvalonPlaceEntryRow
      environmentId={props.environmentId}
      place="files"
      summary={m(AVALON_FILES.entryLine)}
      onPress={() => open("files")}
    />
  );
}

export const AVALON_PLACE_SYMBOL = {
  tasks: "checkmark.circle",
  money: "banknote",
  clients: "person.2",
  files: "folder",
} as const satisfies Record<AvalonWorkPlace, AppSymbolName>;

function AvalonPlaceEntryRow(props: {
  readonly environmentId: AvalonWorkTarget["environmentId"];
  readonly place: AvalonWorkPlace;
  readonly summary: string | null;
  readonly onPress: () => void;
}) {
  const title = useAvalonSectionNamed(props.environmentId)(AVALON_WORK_HOME.places[props.place]);
  const summary = props.summary ?? "…";
  return (
    <>
      <AvalonListBanner
        title={title}
        summary={summary}
        symbol={AVALON_PLACE_SYMBOL[props.place]}
        accessibilityLabel={`${title}. ${summary}`}
        accessibilityHint={`Opens ${title}`}
        onPress={props.onPress}
      />
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}

/** Also drawn from fixtures in the component catalog. */
export function AvalonWorkEntryRow(props: {
  readonly summary: string;
  readonly onPress: () => void;
}) {
  return (
    <>
      <AvalonListBanner
        title={AVALON_WORK_HOME.places.tasks}
        summary={props.summary}
        symbol={AVALON_PLACE_SYMBOL.tasks}
        accessibilityLabel={`${AVALON_WORK_HOME.places.tasks}. ${props.summary}`}
        accessibilityHint="Opens what is open and who has it"
        onPress={props.onPress}
      />
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}

/** A place of Work as a page, from a link or over coding threads. */
export function AvalonWorkScreen({ route }: StaticScreenProps<AvalonWorkParams>) {
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null) {
    const place = avalonWorkPlaceParam(route.params.show);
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
      <AvalonWorkMessage title={AVALON_WORK_TITLE}>
        <AvalonMissingLink
          title="This link doesn't open anything"
          kind={kind}
          environmentId={environmentId}
          orgId={orgId}
        />
      </AvalonWorkMessage>
    );
  }
  return <WorkLink target={{ environmentId, orgId }} params={route.params} />;
}

function WorkLink({ target, params }: { target: AvalonWorkTarget; params: AvalonWorkParams }) {
  const { environmentId, orgId } = target;
  const spaces = useAvalonSpaceDirectory(target);
  const crm = useAvalonSeesClients(environmentId);
  const place = avalonWorkPlaceParam(params.show);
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
    party: avalonWorkRefParam(params.party, params.partyName),
    project: avalonWorkRefParam(params.project, params.projectName),
    person: Option.getOrNull(decodePerson(params.person)),
    view: avalonWorkViewParam(params.view),
  };
  const waitingForCrm =
    needsCrm &&
    crm === null &&
    spaces !== null &&
    (deals
      ? avalonHomeOpensSpace("prospects", spaces)
      : avalonHomeOpensSpace("clients", spaces) || avalonHomeOpensSpace("projects", spaces));
  const linkTitle = useAvalonBarSpaceTitle(target, kind ?? "");
  if (kind && (spaces === null || waitingForCrm))
    return (
      <AvalonWorkMessage title={linkTitle ?? AVALON_WORK_TITLE}>
        <AvalonWorkRowSkeletons />
      </AvalonWorkMessage>
    );
  if (kind && spaces && avalonHomeOpensSpace(kind, spaces)) {
    return <AvalonPushedSpace target={target} space={kind} filter={filter} />;
  }
  return (
    <AvalonPlace
      environmentId={environmentId}
      orgId={orgId}
      place={place}
      {...filter}
      searchDeals={deals}
    />
  );
}

/** One place of Work: a tab of the Avalon home inside an `AvalonTabContext`, or a pushed page. */
export function AvalonPlace(
  props: AvalonWorkTarget & {
    readonly place: ReturnType<typeof avalonWorkPlaceParam>;
    readonly party: AvalonWorkRef | null;
    readonly project: AvalonWorkRef | null;
    /** Narrows Tasks to what this person holds. */
    readonly person?: AvalonPersonId | null;
    /** Tasks' view to start on. */
    readonly view?: AvalonWorkViewId | undefined;
    readonly searchDeals?: boolean;
  },
) {
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  // Files and Lists read their own answers, so neither waits on Work's.
  if (props.place.lists) return <AvalonListsPage {...target} />;
  if (props.place.place === "files")
    return <AvalonFilesPage {...target} folderId={null} trash={false} />;
  // A ready-to-ready host switch never unmounts the tab. Its list and edit handles bind on mount.
  return <AvalonWorkPlace key={JSON.stringify([target.environmentId, target.orgId])} {...props} />;
}

function AvalonWorkPlace(props: Parameters<typeof AvalonPlace>[0]) {
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const state = useAvalonWork(target);
  const ready = state._tag === "ready";
  const hostClients = avalonWorkHostClients(ready ? state.live.summary : null);
  const directory = useAvalonWorkDirectory(target, ready);
  const { place } = props;
  const choices = useAvalonWorkChoices(target, ready && hostClients && place.place === "tasks");
  const shell = useAvalonShell(props.environmentId);
  const ownerLevel = useAvalonIsOwnerLevel(props.environmentId);
  const clientsOn = avalonSectionOn(shell, "clients");
  const m = useMessages();
  const deals = place.place === "clients" && props.searchDeals === true;
  const seesClients = useAvalonSeesClients(deals ? target.environmentId : null);
  const title = deals
    ? m(AVALON_DEALS_TAB)
    : avalonSectionNamed(shell, AVALON_WORK_HOME.places[place.place]);
  const retry = () => {
    retryAvalonAccess(target.environmentId);
    appAtomRegistry.refresh(avalonWorkLiveAtom(target));
  };
  // The company turned this place's section off: it says so, for everyone.
  const sectionOff =
    place.place === "clients" || place.place === "money"
      ? avalonSectionOffNotice(shell, deals ? "deals" : place.place, ownerLevel)
      : null;
  if (sectionOff !== null)
    return (
      <AvalonWorkMessage title={title}>
        <EmptyState variant="plain" {...sectionOff} />
      </AvalonWorkMessage>
    );
  // An older server has tasks only, and a link to anything else says why.
  if (ready && place.place !== "tasks" && !hostClients) {
    return (
      <AvalonWorkMessage title={title}>
        <EmptyState
          variant="plain"
          {...(deals ? AVALON_DEALS.olderHost : AVALON_CLIENTS_OLDER_HOST)}
        />
      </AvalonWorkMessage>
    );
  }
  if (state._tag === "ready" && (!deals || seesClients !== null)) {
    const shared = { ...target, live: state.live, stale: state.stale, directory };
    if (deals && !seesClients)
      return (
        <AvalonWorkMessage title={title}>
          <EmptyState variant="plain" {...AVALON_DEALS.refused} />
        </AvalonWorkMessage>
      );
    if (place.place === "clients")
      return (
        <AvalonClientsList
          {...shared}
          searchDeals={deals}
          projects={place.projects}
          party={props.party}
          renderProspects={({ space, title: spaceTitle, header }) => (
            <AvalonSpaceTab space={space} target={target} title={spaceTitle} header={header} />
          )}
        />
      );
    if (place.place === "money") return <AvalonMoneyArea {...shared} />;
    return (
      <AvalonTasksList
        {...shared}
        title={title}
        choices={hostClients && clientsOn ? choices : null}
        initial={
          props.party !== null || props.project !== null
            ? avalonTasksNarrowedTo(props, props.view)
            : {
                ...AVALON_WORK_DEFAULT_FILTER,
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
    <AvalonWorkMessage title={title}>
      {state._tag === "refused" ? (
        <EmptyState
          variant="plain"
          {...(place.place === "money" ? AVALON_MONEY.onlyOwner : avalonWorkOnlyOwner(place.place))}
        />
      ) : state._tag === "offline" ? (
        <EmptyState variant="plain" {...avalonWorkOffline(place.place)} />
      ) : state._tag === "failed" ? (
        <AvalonLoadFailed title={AVALON_WORK_LOAD_FAILED} cause={null} onRetry={retry} />
      ) : (
        <AvalonLoading
          label={`Loading ${title}`}
          onRetry={retry}
          skeleton={
            place.place === "money" ? <AvalonMoneyHeroSkeleton /> : <AvalonWorkRowSkeletons />
          }
        />
      )}
    </AvalonWorkMessage>
  );
}
