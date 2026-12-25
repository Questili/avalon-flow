import { AvalonLiveActive } from "@t3tools/client-runtime/avalon/react/avalonHookApp";
import { useAvalonComputerAttention } from "@t3tools/client-runtime/avalon/react/useAvalonComputerAttention";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { CommonActions, useNavigation, useRoute } from "@react-navigation/native";
import { AVALON_APP_COPY } from "@t3tools/client-runtime/avalon/avalonAppCopy";
import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import { AVALON_TEAMMATE_WELCOME } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { AVALON_HOME } from "@t3tools/client-runtime/avalon/avalonHome";
import { AVALON_RECOVERY_COPY } from "@t3tools/client-runtime/avalon/avalonRecovery";
import {
  avalonDockBack,
  avalonDockSelection,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import { useAvalonBellUnread } from "@t3tools/client-runtime/avalon/react/useAvalonBell";
import { AsyncResult, Atom } from "effect/reactivity";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Activity, use, useEffect, useLayoutEffect, useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import type { AvalonBarProps } from "./components/avalonMenus";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { environmentCatalog } from "../../connection/catalog";
import { useHardwareBack } from "../../lib/backHandler";
import { AVALON_ONLY } from "../../lib/avalonOnly";
import { getMobileUniwindThemeName } from "../../lib/mobileThemeRuntime";
import { NativeScrollEdgeEffectsContext } from "../../native/NativeScrollViewMarker";
import { nativeHeaderScrollEdgeEffects } from "../../native/scrollEdgeEffects";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { AvalonComputerAttention, type AvalonBarAction } from "./components/AvalonAppBar";
import { AvalonBrandMark } from "./components/AvalonBrandMark";
import { AvalonDock, avalonDockClearance } from "./components/AvalonDock";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonSkeletonStatus, AvalonWorkRowSkeletons } from "./components/AvalonSkeletons";
import { AvalonTabContext, avalonTabFoot } from "./components/AvalonTab";
import { AvalonWorkFrame } from "./components/AvalonWorkPieces";
import { AvalonChatsList, useAvalonChatsBar } from "./AvalonChatsScreen";
import { AvalonStart } from "./components/AvalonReadyMadeSpaces";
import { AvalonFilesPage } from "./AvalonFilesScreen";
import { AvalonHomeSpaceTab } from "./AvalonHomeSpaceTab";
import { AvalonSpacesTab } from "./AvalonSpacesTab";
import {
  avalonBellBarAction,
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
import { avalonBell, avalonClient } from "./state/avalonClient";
import { readAvalonHomeScope } from "./state/avalonHome";
import {
  avalonHomeScope,
  avalonHomeTabAtom,
  chooseAvalonHomeTab,
  requestAvalonHomeTab,
  selectAvalonHomeTab,
  setAvalonHomeTab,
  type AvalonHomeTabScope,
} from "./state/avalonHomeTab";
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- promotes a one-shot tab request into this company/viewer's own slot once resolved
  useEffect(() => {
    if (pendingMatch && homeScope !== null && held.pending !== null) {
      setAvalonHomeTab(appAtomRegistry, homeScope, held.pending.tab);
    }
  }, [pendingMatch, homeScope, held.pending]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drop a Space the host took away or unpinned so it does not linger in selection state
  useEffect(() => {
    if (leave && homeScope !== null) {
      setAvalonHomeTab(appAtomRegistry, homeScope, null);
    }
  }, [leave, homeScope]);
  const docked = props.tabs.length > 1;
  const edges = use(NativeScrollEdgeEffectsContext);
  const bottomClearance = docked ? avalonDockClearance(insets.bottom) : 0;
  const [hostOlderDismissed, setHostOlderDismissed] = useState(false);
  const { badges, needs, news } = useAvalonDockBadges(workTarget);
  const attention = useAvalonComputerAttention(avalonClient, ended === null ? workTarget : null);
  const select = (next: AvalonPhoneDockTab) => {
    chooseAvalonHomeTab(appAtomRegistry, { homeScope, hostEnvironmentId, tab: next });
  };
  const back = avalonDockBack(tab, props.tabs);
  useHardwareBack(docked && back !== null, () => {
    if (back !== null) select(back);
    return true;
  });
  const bell: AvalonBarAction | null =
    workTarget === null
      ? null
      : avalonBellBarAction({
          workTarget,
          needs,
          news,
          bellLabel: m(AVALON_HOME.bell),
          needYouLabel: (count) => gt`${{ count }} need you`,
          newUpdatesLabel: gt`new updates`,
          onOpen: (target) => navigation.navigate("AvalonWaiting", target),
        });
  const settings: AppBarAction = {
    accessibilityLabel: gt({ context: "button: opens app settings" })`Settings`,
    icon: "gearshape",
    primary: true,
    onPress: () => navigation.navigate("SettingsAvalon"),
  };

  const renderTab = (id: AvalonPhoneDockTab) => {
    const body = avalonPhoneTabBody({
      tab: id,
      accessEnded: ended !== null,
      company: workTarget !== null,
      finding: props.finding === true,
    });
    if (body._tag === "accessEnded") {
      return (
        <AvalonHomeMessage
          title="Avalon Flow"
          bottomClearance={bottomClearance}
          actions={[settings]}
        >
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
        <AvalonWorkFrame title={props.titles?.[id] ?? (id === "spaces" ? gt`Spaces` : gt`Files`)}>
          <AvalonSkeletonStatus label={gt`Loading`}>
            <AvalonWorkRowSkeletons />
          </AvalonSkeletonStatus>
        </AvalonWorkFrame>
      );
    }
    if (body._tag === "start" && workTarget !== null) {
      return (
        <AvalonStartTab
          target={workTarget}
          bottomClearance={bottomClearance}
          actions={bell === null ? [settings] : [bell, settings]}
        />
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
        actions={bell === null ? [settings] : [bell, settings]}
        {...(teammate ? { empty: AVALON_TEAMMATE_WELCOME } : {})}
      />
    );
  };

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
        <AvalonTabContext value={docked ? { bottomClearance, holdDraft } : null}>
          <NativeScrollEdgeEffectsContext value={docked ? DOCKED_EDGES : edges}>
            {nextMounted.map((id) => (
              <AvalonLiveActive key={`${id}:${nextThemes.fresh[id] ?? 0}`} active={id === tab}>
                <Activity mode={id === tab ? "visible" : "hidden"}>
                  <View className="flex-1">{renderTab(id)}</View>
                </Activity>
              </AvalonLiveActive>
            ))}
          </NativeScrollEdgeEffectsContext>
        </AvalonTabContext>
      </AvalonComputerAttention>
      {props.hostOlder && !hostOlderDismissed ? (
        <View
          pointerEvents="box-none"
          className="absolute inset-x-4"
          style={{ bottom: (docked ? bottomClearance : insets.bottom) + 12 }}
        >
          <Notice
            floating
            icon="info.circle"
            message={AVALON_APP_COPY.hostOlder}
            onDismiss={() => setHostOlderDismissed(true)}
          />
        </View>
      ) : null}
      {!docked ? null : (
        <AvalonDock<AvalonPhoneDockTab>
          {...(props.titles === undefined ? {} : { titles: props.titles })}
          {...(props.icons === undefined ? {} : { icons: props.icons })}
          tabs={props.tabs}
          selectedTab={tab}
          onSelect={select}
          onHold={
            workTarget === null
              ? undefined
              : () => navigation.navigate("AvalonAllSpaces", workTarget)
          }
          badges={badges}
        />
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
/** What Chats counts, and what the bell does. All but Spaces are kept offline per host. */
function useAvalonDockBadges(target: AvalonWorkTarget | null) {
  const open = useAvalonOpen(target);
  const mayRead = useAtomValue(avalonBell.listRead.permissionAtom(target?.environmentId ?? null));
  const news = useAvalonBellUnread(avalonBell, mayRead ? target : null) > 0;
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
    news,
  };
}

/** The first tab while the company has no Space, under the bar and "+" that Chats has. */
function AvalonStartTab(props: {
  readonly target: AvalonWorkTarget;
  readonly bottomClearance: number;
  readonly actions: ReadonlyArray<AppBarAction>;
}) {
  const { target } = props;
  const canAddLead = useAtomValue(avalonClient.leadCreate.permissionAtom(target.environmentId));
  const bar = useAvalonChatsBar(target, { actions: props.actions }, canAddLead);
  const m = useMessages();
  return (
    <AvalonHomeMessage
      {...bar}
      title={m(AVALON_HOME.title)}
      bottomClearance={props.bottomClearance}
    >
      <View className="gap-1 px-1">
        <Text textRole="title" accessibilityRole="header" className="font-t3-bold text-foreground">
          {m(AVALON_HOME.start)}
        </Text>
        <Text textRole="body" className="text-foreground-muted">
          {m(AVALON_HOME.startSays)}
        </Text>
      </View>
      <AvalonStart target={target} />
    </AvalonHomeMessage>
  );
}

/** A tab's state that isn't its list, inside the scroll view that clears the floating bar. */
function AvalonHomeMessage(
  props: Pick<AvalonBarProps, "title" | "actions" | "menus"> & {
    readonly bottomClearance: number;
    readonly children: React.ReactNode;
  },
) {
  return (
    <>
      <AppBar title={props.title} actions={props.actions} menus={props.menus} />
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
