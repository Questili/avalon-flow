import { AvalonLiveActive } from "@t3tools/client-runtime/avalon/react/avalonHookApp";
import { useAvalonComputerAttention } from "@t3tools/client-runtime/avalon/react/useAvalonComputerAttention";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { CommonActions, useNavigation, useRoute } from "@react-navigation/native";
import { AVALON_APP_COPY } from "@t3tools/client-runtime/avalon/avalonAppCopy";
import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import { AVALON_TEAMMATE_WELCOME } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import { AVALON_RECOVERY_COPY } from "@t3tools/client-runtime/avalon/avalonRecovery";
import {
  avalonDockBack,
  avalonDockSelection,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { Activity, use, useEffect, useLayoutEffect, useState } from "react";
import { Platform, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { AvalonBarAct } from "./components/avalonMenus";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { environmentCatalog } from "../../connection/catalog";
import { useHardwareBack } from "../../lib/backHandler";
import { AVALON_ONLY } from "../../lib/avalonOnly";
import { deriveLayout } from "../../lib/layout";
import { getMobileUniwindThemeName } from "../../lib/mobileThemeRuntime";
import { NativeScrollEdgeEffectsContext } from "../../native/NativeScrollViewMarker";
import { nativeHeaderScrollEdgeEffects } from "../../native/scrollEdgeEffects";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { ANDROID_WORKSPACE_RAIL_WIDTH } from "../layout/workspace/AndroidWorkspaceNavigation";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  AppBar,
  AvalonComputerAttention,
  AvalonRootBar,
  type AvalonBarAction,
} from "./components/AvalonAppBar";
import { AvalonBrandMark } from "./components/AvalonBrandMark";
import { AvalonDock, avalonDockClearance } from "./components/AvalonDock";
import { AvalonScreenBoundary } from "./components/AvalonScreenBoundary";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "./components/AvalonSkeletons";
import { AvalonTabContext, avalonTabFoot } from "./components/AvalonTab";
import { AvalonWorkFrame } from "./components/AvalonWorkPieces";
import { AvalonChatsList } from "./AvalonChatsScreen";
import { AvalonFilesPage } from "./AvalonFilesScreen";
import { AvalonHomeSpaceTab } from "./AvalonHomeSpaceTab";
import { AvalonSpacesTab } from "./AvalonSpacesTab";
import {
  avalonDockBadgeCacheKey,
  avalonHomeEnded,
  avalonMountedTabs,
  avalonPhoneTabBody,
  avalonTabThemes,
  type AvalonHomeEnded,
  type AvalonTabThemes,
} from "./avalonHomeTabs";
import type { AvalonSpacePlace } from "@t3tools/client-runtime/avalon/engine/places";
import { selectAvalonOverlaidCounts, useAvalonOpen } from "./state/useAvalonAttention";
import { AVALON_JOIN_TEAM, AVALON_START_COMPANY } from "./avalonOnlyCopy";
import { avalonSignedOutView } from "./components/avalonSignedOutState";
import {
  avalonPhoneCachedDockKey,
  avalonPhoneColdOpenDock,
  avalonPhoneSpaceId,
  avalonPhoneTabNow,
  type AvalonPhoneCachedDock,
  type AvalonPhoneDockIcons,
  type AvalonPhoneDockTab,
} from "./avalonPhoneDock";
import { useAvalonAccessEnded, useAvalonAppShell, useAvalonRevoked } from "./state/avalonChatOnly";
import { avalonClient } from "./state/avalonClient";
import { readAvalonHomeScope } from "./state/avalonHome";
import {
  avalonHomeScope,
  avalonHomeTabAtom,
  avalonHomeTabEffect,
  chooseAvalonHomeTab,
  requestAvalonHomeTab,
  selectAvalonHomeTab,
  setAvalonHomeTab,
  type AvalonHomeTabScope,
} from "./state/avalonHomeTab";
import { useAvalonBellBarAction } from "./state/useAvalonBellBarAction";
import { useAvalonHost } from "./state/useAvalonHost";
import { filterAvalonInboxState, useAvalonInbox } from "./state/useAvalonInbox";
import {
  avalonPhoneCachedDockAtom,
  saveAvalonPhoneCachedDockAtom,
  useAvalonPhoneDock,
} from "./state/useAvalonPhoneDock";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

const noCachedDockAtom = Atom.make<AsyncResult.AsyncResult<AvalonPhoneCachedDock | null, unknown>>(
  AsyncResult.success(null),
);

/**
 * Avalon as the whole app: Chats, Files, and the person's chosen Spaces on the dock, with
 * every other Space one tap away in the Spaces sheet.
 */
export function AvalonHomeScreen(props: {
  /** The host predates the phone app requirement: one line says so, and nothing is held. */
  readonly hostOlder?: boolean;
}) {
  const { params } = useRoute();
  const navigation = useNavigation();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only consume a chat link after navigation's discard guards have accepted it
  useLayoutEffect(() => {
    if (params && "avalonOpenChats" in params && params.avalonOpenChats === true) {
      const scope = readAvalonHomeScope();
      if (scope !== null) setAvalonHomeTab(appAtomRegistry, scope, "chats");
      else requestAvalonHomeTab(appAtomRegistry, "chats");
      navigation.dispatch(CommonActions.setParams({ avalonOpenChats: undefined }));
    }
  }, [navigation, params]);
  const hostOlder = props.hostOlder === true;
  const host = useAvalonHost();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const cachedDockResult = useAtomValue(
    host._tag === "host" ? avalonPhoneCachedDockAtom(host.environmentId) : noCachedDockAtom,
  );
  const cachedDock = AsyncResult.getOrElse(cachedDockResult, () => null);
  const homeScope = avalonHomeScope(host);
  const workTarget =
    homeScope !== null ? { environmentId: homeScope.environmentId, orgId: homeScope.orgId } : null;
  // Only the company on screen: another paired company's ended access leaves this one alone.
  const revoked = useAvalonRevoked();
  const teammateEnded = useAvalonAccessEnded();
  const ended = avalonHomeEnded(host, revoked, teammateEnded);

  if (AVALON_ONLY && !catalog.isReady) return <View className="flex-1 bg-screen" />;
  if (AVALON_ONLY && catalog.entries.size === 0) return <AvalonWelcome />;
  // An ended session shows its message alone: no dock, nothing the phone held of the company.
  if (ended !== null) {
    return (
      <AvalonHomeTabs
        tabs={["chats"]}
        known
        workTarget={null}
        homeScope={null}
        hostEnvironmentId={host._tag === "host" ? host.environmentId : null}
        hostOlder={hostOlder}
        ended={ended}
      />
    );
  }
  // The saved bar says which tab comes first, so nothing is drawn before it is read.
  if (cachedDockResult._tag === "Initial") return <View className="flex-1 bg-screen" />;
  if (workTarget === null || homeScope === null) {
    const cold = avalonPhoneColdOpenDock({
      live: null,
      cached: host._tag === "host" ? cachedDock : null,
    });
    return (
      <AvalonHomeTabs
        tabs={cold.tabs}
        titles={cold.titles}
        icons={cold.icons}
        known={false}
        finding={
          host._tag === "searching" || (host._tag === "host" && host.probe._tag === "pending")
        }
        workTarget={null}
        homeScope={null}
        hostEnvironmentId={host._tag === "host" ? host.environmentId : null}
        hostOlder={hostOlder}
      />
    );
  }
  return (
    <AvalonHomeWithSpaces
      // The same company signed in as someone else starts afresh; a reconnect keeps every tab.
      key={`${homeScope.environmentId}:${homeScope.orgId}:${homeScope.personId}`}
      workTarget={workTarget}
      homeScope={homeScope}
      hostOlder={hostOlder}
      cachedDock={cachedDock}
      cachedReady={cachedDockResult._tag === "Success"}
    />
  );
}

/**
 * The dock for a signed-in company: Chats, Files, and the person's chosen Spaces.
 * Until the host answers on a cold start, the last live dock cached on this phone stands in.
 */
function AvalonHomeWithSpaces(props: {
  readonly workTarget: AvalonWorkTarget;
  readonly homeScope: AvalonHomeTabScope;
  readonly hostOlder: boolean;
  readonly cachedDock: AvalonPhoneCachedDock | null;
  readonly cachedReady: boolean;
}) {
  const { environmentId } = props.workTarget;
  const phoneDock = useAvalonPhoneDock(props.workTarget);
  const drawn = { tabs: phoneDock.tabs, titles: phoneDock.titles, icons: phoneDock.icons };
  const live = phoneDock.answered ? drawn : null;
  const dock = avalonPhoneColdOpenDock({ live, cached: props.cachedDock });
  const save = useAtomSet(saveAvalonPhoneCachedDockAtom);
  const liveSnapshot: AvalonPhoneCachedDock | null = phoneDock.known ? drawn : null;
  const liveKey = avalonPhoneCachedDockKey(liveSnapshot);
  const cachedKey = avalonPhoneCachedDockKey(props.cachedDock);
  const shouldSave = liveSnapshot !== null && props.cachedReady && liveKey !== cachedKey;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves the live dock snapshot to device storage so cold open renders the person's chosen Spaces on frame 0
  useEffect(() => {
    if (shouldSave && liveSnapshot !== null) {
      save({ environmentId, snapshot: liveSnapshot });
    }
  }, [shouldSave, liveSnapshot, environmentId, save]);

  return (
    <AvalonHomeTabs
      tabs={dock.tabs}
      titles={dock.titles}
      icons={dock.icons}
      places={phoneDock.places}
      known={dock.known && phoneDock.known}
      workTarget={props.workTarget}
      homeScope={props.homeScope}
      hostEnvironmentId={props.workTarget.environmentId}
      hostOlder={props.hostOlder}
    />
  );
}

function AvalonHomeTabs(props: {
  readonly tabs: ReadonlyArray<AvalonPhoneDockTab>;
  readonly titles?: Readonly<Record<string, string>>;
  readonly icons?: AvalonPhoneDockIcons;
  readonly places?: ReadonlyArray<AvalonSpacePlace>;
  /** The host has said which Spaces this person may open; a cached dock moves nobody. */
  readonly known: boolean;
  /** The company isn't found yet, so a tab of its own waits for it. */
  readonly finding?: boolean;
  readonly workTarget: AvalonWorkTarget | null;
  readonly homeScope: AvalonHomeTabScope | null;
  readonly hostEnvironmentId: EnvironmentId | null;
  readonly hostOlder: boolean;
  /** This company ended the phone's session: a teammate's access, or an owner's sign-in. */
  readonly ended?: AvalonHomeEnded;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const gt = useGT();
  const { workTarget, homeScope, hostEnvironmentId } = props;
  const teammate = useAvalonAppShell() === "chatOnly";
  const ended = props.ended ?? null;
  const endedView = avalonSignedOutView(
    ended === "owner" ? { kind: "ownerSignedOut" } : { kind: "teammateEnded" },
    m,
  );
  const insets = useSafeAreaInsets();
  const held = useAtomValue(avalonHomeTabAtom);
  const [, holdDraft] = useState(false);
  const heldTab = selectAvalonHomeTab(held, homeScope, hostEnvironmentId);
  const pendingMatch =
    homeScope !== null &&
    held.pending !== null &&
    (held.pending.environmentId === null || held.pending.environmentId === homeScope.environmentId);
  const places = props.places ?? [];
  const heldNow = heldTab === null ? null : avalonPhoneTabNow(heldTab, places);
  const { shown: tab, leave } = avalonDockSelection<AvalonPhoneDockTab>({
    held: heldNow,
    tabs: props.tabs,
    known: props.known,
  });
  // A tab stays mounted once visited, paused while hidden, so it comes back where it was left.
  const [mounted, setMounted] = useState<ReadonlyArray<AvalonPhoneDockTab>>(() => [tab]);
  const nextMounted = avalonMountedTabs(mounted, tab, props.tabs);
  if (nextMounted !== mounted) setMounted(nextMounted);
  const { themeId, themeAppearance } = useAppearancePreferences();
  const [themes, setThemes] = useState<AvalonTabThemes<AvalonPhoneDockTab> | null>(null);
  const nextThemes = avalonTabThemes(
    themes,
    tab,
    getMobileUniwindThemeName(themeId, themeAppearance),
  );
  if (nextThemes !== themes) setThemes(nextThemes);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles pending link requests and clears off-dock selections once the dock is known; only a pending link to off-dock Chats or Files navigates
  useEffect(() => {
    if (homeScope === null) return;
    const action = avalonHomeTabEffect({
      known: props.known,
      leave,
      pendingMatch,
      pendingTab: held.pending?.tab ?? null,
      heldNow,
    });
    if (action.kind === "promote") {
      setAvalonHomeTab(appAtomRegistry, homeScope, action.tab);
    } else if (action.kind === "clear") {
      setAvalonHomeTab(appAtomRegistry, homeScope, null);
      if (action.open !== null) {
        const { environmentId, orgId } = homeScope;
        navigation.navigate(action.open, { environmentId, orgId });
      }
    }
  }, [leave, props.known, pendingMatch, homeScope, held.pending, heldNow, navigation]);
  const docked = ended === null;
  const edges = use(NativeScrollEdgeEffectsContext);
  // The coding app's Android shell already stands a rail beside every page, and an Avalon-only
  // build has no shell to ask, so the window itself says whether there is room for one.
  const window = useWindowDimensions();
  const rail =
    docked && AVALON_ONLY && Platform.OS === "android" && deriveLayout(window).usesSplitView;
  const [railOverlay, setRailOverlay] = useState(false);
  const bottomClearance = !docked ? 0 : rail ? insets.bottom : avalonDockClearance(insets.bottom);
  const [hostOlderDismissed, setHostOlderDismissed] = useState(false);
  const { badges, needs } = useAvalonDockBadges(workTarget);
  const attention = useAvalonComputerAttention(avalonClient, ended === null ? workTarget : null);
  const select = (next: AvalonPhoneDockTab) => {
    chooseAvalonHomeTab(appAtomRegistry, { homeScope, hostEnvironmentId, tab: next });
  };
  const back = avalonDockBack(tab, props.tabs);
  useHardwareBack(docked && back !== null, () => {
    if (back !== null) select(back);
    return true;
  });
  const bell = useAvalonBellBarAction(workTarget, needs);
  const settings: AvalonBarAction = {
    accessibilityLabel: gt({ context: "button: opens app settings" })`Settings`,
    icon: "gearshape",
    primary: true,
    onPress: () => navigation.navigate("SettingsAvalon"),
  };
  const offDock: AvalonBarAct[] = [];
  if (workTarget !== null) {
    if (!props.tabs.includes("chats"))
      offDock.push({
        id: "chats",
        title: gt`Chats`,
        icon: "text.bubble",
        onPress: () => navigation.navigate("AvalonCompanyChats", workTarget),
      });
    if (!props.tabs.includes("files"))
      offDock.push({
        id: "files",
        title: gt`Files`,
        icon: "folder",
        onPress: () => navigation.navigate("AvalonFiles", workTarget),
      });
    offDock.push({
      id: "spaces",
      title: m(AVALON_GUIDE_COPY.allSpaces),
      icon: "square.grid.2x2",
      onPress: () => navigation.navigate("AvalonAllSpaces", workTarget),
    });
  }

  const tabTitle = (id: AvalonPhoneDockTab) =>
    props.titles?.[id] ?? (id === "chats" ? gt`Chats` : id === "spaces" ? gt`Spaces` : gt`Files`);
  const renderTab = (id: AvalonPhoneDockTab) => {
    const body = avalonPhoneTabBody({
      tab: id,
      accessEnded: ended !== null,
      company: workTarget !== null,
      finding: props.finding === true,
    });
    if (body._tag === "accessEnded") {
      return (
        <AvalonHomeMessage title="Avalon Flow" bottomClearance={bottomClearance}>
          <EmptyState
            variant="plain"
            title={endedView.title}
            detail={endedView.detail}
            action={
              <View className="items-center gap-3">
                <Button
                  tone="primary"
                  label={endedView.primaryLabel}
                  onPress={() => navigation.navigate(endedView.primaryRoute)}
                />
                {endedView.recoveryLabel !== null && endedView.recoveryRoute !== null ? (
                  <Button
                    tone="text"
                    label={endedView.recoveryLabel}
                    onPress={() => navigation.navigate(endedView.recoveryRoute!)}
                  />
                ) : null}
              </View>
            }
          />
        </AvalonHomeMessage>
      );
    }
    if (body._tag === "finding") {
      return (
        <AvalonWorkFrame title={tabTitle(id)}>
          <AvalonSkeletonStatus label={gt`Loading`}>
            <AvalonWorkRowSkeletons />
          </AvalonSkeletonStatus>
        </AvalonWorkFrame>
      );
    }
    if (body._tag === "files" && workTarget !== null) {
      return (
        <AvalonFilesPage
          key={`${workTarget.environmentId}:${workTarget.orgId}:files`}
          environmentId={workTarget.environmentId}
          orgId={workTarget.orgId}
          folderId={null}
          trash={false}
        />
      );
    }
    if (body._tag === "spaces" && workTarget !== null)
      return <AvalonSpacesTab target={workTarget} />;
    if (body._tag === "engine" && workTarget !== null) {
      return (
        <AvalonHomeSpaceTab
          key={`${workTarget.environmentId}:${workTarget.orgId}:${body.space}`}
          target={workTarget}
          space={body.space}
          opens={
            (heldTab !== null && id === heldNow ? avalonPhoneSpaceId(heldTab) : null) ?? body.space
          }
          title={props.titles?.[id] ?? body.space}
        />
      );
    }
    return (
      <AvalonChatsList
        bottomClearance={bottomClearance}
        {...(teammate ? { empty: AVALON_TEAMMATE_WELCOME } : {})}
      />
    );
  };

  const bodies = nextMounted.map((id) => (
    <AvalonLiveActive key={`${id}:${nextThemes.fresh[id] ?? 0}`} active={id === tab}>
      <Activity mode={id === tab ? "visible" : "hidden"}>
        <View className="flex-1">
          <AvalonScreenBoundary title={tabTitle(id)} place="tab">
            {renderTab(id)}
          </AvalonScreenBoundary>
        </View>
      </Activity>
    </AvalonLiveActive>
  ));
  const dock = (
    <AvalonDock<AvalonPhoneDockTab>
      {...(props.titles === undefined ? {} : { titles: props.titles })}
      {...(props.icons === undefined ? {} : { icons: props.icons })}
      tabs={props.tabs}
      selectedTab={tab}
      onSelect={select}
      onHold={
        workTarget === null ? undefined : () => navigation.navigate("AvalonAllSpaces", workTarget)
      }
      badges={badges}
      rail={rail}
      onOverlayChange={setRailOverlay}
    />
  );

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      {/* Home's route carries the coding workspace's brand title, and a tab's bar keeps what the
          last tab set (a tab's search), so each tab starts from a clean bar. */}
      <NativeStackScreenOptions
        key={tab}
        options={{
          headerTitle: undefined,
          headerSearchBarOptions: undefined,
          unstable_headerToolbarItems: undefined,
        }}
      />
      <AvalonComputerAttention value={attention}>
        <AvalonRootBar
          value={{ actions: bell === null ? [settings] : [bell, settings], places: offDock }}
        >
          <AvalonTabContext value={docked ? { bottomClearance, holdDraft } : null}>
            <NativeScrollEdgeEffectsContext value={docked ? DOCKED_EDGES : edges}>
              {Platform.OS === "android" ? (
                <View className="flex-1 flex-row">
                  <View style={{ width: rail ? ANDROID_WORKSPACE_RAIL_WIDTH : 0 }} />
                  <View className="min-w-0 flex-1">{bodies}</View>
                </View>
              ) : (
                bodies
              )}
            </NativeScrollEdgeEffectsContext>
          </AvalonTabContext>
        </AvalonRootBar>
      </AvalonComputerAttention>
      {props.hostOlder && !hostOlderDismissed ? (
        <View
          pointerEvents="box-none"
          className="absolute inset-x-4"
          style={{
            bottom: (docked ? bottomClearance : insets.bottom) + 12,
            ...(rail ? { left: ANDROID_WORKSPACE_RAIL_WIDTH + 16 } : {}),
          }}
        >
          <Notice
            floating
            icon="info.circle"
            message={AVALON_APP_COPY.hostOlder}
            onDismiss={() => setHostOlderDismissed(true)}
          />
        </View>
      ) : null}
      {!docked ? null : rail ? (
        // Over the tabs, whose row keeps its room, so opening it out covers them and moves nothing.
        <View
          className="absolute inset-y-0 left-0 overflow-hidden"
          style={railOverlay ? { right: 0 } : { width: ANDROID_WORKSPACE_RAIL_WIDTH }}
        >
          {dock}
        </View>
      ) : (
        dock
      )}
    </View>
  );
}

const NO_BADGES = {};
/** The dock floats over the rows, so they fade out under it as they do under the header. */
const HEADER_EDGES = nativeHeaderScrollEdgeEffects(Platform.OS, Platform.Version);
const DOCKED_EDGES = {
  ...HEADER_EDGES,
  bottom: HEADER_EDGES.top === "soft" ? ("soft" as const) : HEADER_EDGES.bottom,
};
/** Unread messages on Chats, and what needs this person on the bell. All but Spaces are kept offline per host. */
function useAvalonDockBadges(target: AvalonWorkTarget | null) {
  const open = useAvalonOpen(target);
  const { host, state: rawState } = useAvalonInbox();
  const matchingInbox =
    target === null
      ? rawState
      : host._tag === "host" && host.environmentId === target.environmentId
        ? filterAvalonInboxState(rawState, host, target.orgId)
        : ({ _tag: "loading" } as const);
  const overlaid = selectAvalonOverlaidCounts(matchingInbox, target?.orgId ?? null, open);
  const known =
    overlaid.chatsMark !== null && overlaid.waiting !== null
      ? { chats: overlaid.chatsMark, waiting: overlaid.waiting }
      : null;
  const key = avalonDockBadgeCacheKey(target, host);
  const [last, setLast] = useState({ key, counts: known });
  if (
    known !== null &&
    (key !== last.key ||
      known.chats !== last.counts?.chats ||
      known.waiting !== last.counts?.waiting)
  ) {
    setLast({ key, counts: known });
  }
  const counts = known ?? (key !== null && last.key === key ? last.counts : null);
  const chats = counts === null ? null : avalonAttentionBadge(counts.chats);
  return {
    badges: chats === null ? NO_BADGES : { chats },
    needs: (counts?.waiting ?? 0) + overlaid.spaceWaits,
  };
}

/** A tab's state that isn't its list, inside the scroll view that clears the floating bar. */
function AvalonHomeMessage(props: {
  readonly title: string;
  readonly bottomClearance: number;
  readonly children: React.ReactNode;
}) {
  return (
    <>
      <AppBar title={props.title} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: avalonTabFoot(props.bottomClearance),
            gap: 12,
          }}
        >
          {props.children}
        </AvalonScrollView>
      </ScreenContent>
    </>
  );
}

/** First run of an Avalon-only app: the way in, where a company starts, and nothing about coding. */
function AvalonWelcome() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const m = useMessages();
  const gt = useGT();
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <NativeStackScreenOptions options={{ headerShown: false }} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={{
            flexGrow: 1,
            justifyContent: "center",
            paddingHorizontal: 24,
            paddingTop: Math.max(insets.top + 24, 48),
            paddingBottom: Math.max(insets.bottom + 24, 40),
          }}
        >
          <View className="w-full max-w-sm gap-8 self-center">
            <View className="items-center gap-4">
              <AvalonBrandMark size={60} />
              <View className="items-center gap-1.5">
                <Text textRole="title" className="text-center font-t3-bold text-foreground">
                  {gt`Welcome to Avalon Flow`}
                </Text>
                <Text textRole="body" className="text-center text-foreground-muted">
                  {gt`Your team and AI agents, working together.`}
                </Text>
              </View>
            </View>
            <View className="gap-4">
              <View className="gap-3">
                <Button
                  tone="primary"
                  fullWidth
                  label={m(AVALON_JOIN_TEAM)}
                  onPress={() => navigation.navigate("AvalonJoin")}
                />
                <Button
                  tone="text"
                  fullWidth
                  label={m(AVALON_RECOVERY_COPY.entry)}
                  onPress={() => navigation.navigate("AvalonRecover")}
                />
              </View>
              <Text textRole="footnote" className="text-center text-foreground-muted">
                {m(AVALON_START_COMPANY)}
              </Text>
            </View>
          </View>
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
