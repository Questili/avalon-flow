import { KinLiveActive } from "@t3tools/client-runtime/kin/react/kinHookApp";
import { useKinComputerAttention } from "@t3tools/client-runtime/kin/react/useKinComputerAttention";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { CommonActions, useNavigation, useRoute } from "@react-navigation/native";
import { KIN_APP_COPY } from "@t3tools/client-runtime/kin/kinAppCopy";
import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import { KIN_TEAMMATE_WELCOME } from "@t3tools/client-runtime/kin/kinChatListRows";
import { KIN_GUIDE_COPY } from "@t3tools/client-runtime/kin/kinGuides";
import { kinBadgeCount, selectKinInboxView } from "@t3tools/client-runtime/kin/kinInboxModel";
import { kinAccessEndedCopy } from "@t3tools/client-runtime/kin/kinJoin";
import { kinDockBack, kinDockSelection } from "@t3tools/client-runtime/kin/kinNavigation";
import { useKinBellUnread } from "@t3tools/client-runtime/kin/react/useKinBell";
import { KIN_RECOVERY_COPY } from "@t3tools/client-runtime/kin/kinRecovery";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { Activity, useEffect, useLayoutEffect, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { environmentCatalog } from "../../connection/catalog";
import { useHardwareBack } from "../../lib/backHandler";
import { KIN_ONLY } from "../../lib/kinOnly";
import { getMobileUniwindThemeName } from "../../lib/mobileThemeRuntime";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { KinComputerAttention } from "./components/KinAppBar";
import { KinBrandMark } from "./components/KinBrandMark";
import { KinDock, kinDockClearance } from "./components/KinDock";
import { KinScrollView } from "./components/KinScrollView";
import { KinTabContext, kinTabFoot } from "./components/KinTab";
import { KinChatsList } from "./KinChatsScreen";
import { KinFilesPage } from "./KinFilesScreen";
import { KinHomeSpaceTab } from "./KinHomeSpaceTab";
import {
  kinHomeEnded,
  kinMountedTabs,
  kinPhoneTabBody,
  kinTabThemes,
  type KinHomeEnded,
  type KinTabThemes,
} from "./kinHomeTabs";
import type { KinSpacePlace } from "@t3tools/client-runtime/kin/engine/places";
import { kinOpenSpaceCounts } from "@t3tools/client-runtime/kin/engine/waits";
import { useKinOpen } from "./state/useKinAttention";
import { CONNECT_TO_TEAM, KIN_JOIN_TEAM, KIN_SIGNED_OUT } from "./kinOnlyCopy";
import {
  isKinPhoneDockTab,
  kinPhoneCachedDockKey,
  kinPhoneColdOpenDock,
  kinPhoneDockBadges,
  kinPhoneSpaceId,
  kinPhoneTabNow,
  type KinPhoneCachedDock,
  type KinPhoneDockIcons,
  type KinPhoneDockTab,
} from "./kinPhoneDock";
import { KinWaitingScreen } from "./KinWaitingScreen";
import { useKinAccessEnded, useKinAppShell, useKinRevoked } from "./state/kinChatOnly";
import { kinBell, kinClient } from "./state/kinClient";
import { kinHomeTabAtom } from "./state/kinHomeTab";
import { useKinHost } from "./state/useKinHost";
import { useKinInbox } from "./state/useKinInbox";
import {
  kinPhoneCachedDockAtom,
  saveKinPhoneCachedDockAtom,
  useKinPhoneDock,
} from "./state/useKinPhoneDock";
import type { KinWorkTarget } from "./state/useKinWork";

const ACCESS_ENDED = kinAccessEndedCopy("phone");

const noCachedDockAtom = Atom.make<AsyncResult.AsyncResult<KinPhoneCachedDock | null, unknown>>(
  AsyncResult.success(null),
);

/**
 * Kin as the whole app: Home, Chats, Files, and the person's chosen Spaces on the dock, with
 * every other Space one tap away in the Spaces sheet.
 */
export function KinHomeScreen(props: {
  /** The host predates the phone app requirement: one line says so, and nothing is held. */
  readonly hostOlder?: boolean;
}) {
  const { params } = useRoute();
  const navigation = useNavigation();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only consume a chat link after navigation's discard guards have accepted it
  useLayoutEffect(() => {
    if (params && "kinOpenChats" in params && params.kinOpenChats === true) {
      appAtomRegistry.set(kinHomeTabAtom, { tab: "chats" });
      navigation.dispatch(CommonActions.setParams({ kinOpenChats: undefined }));
    }
  }, [navigation, params]);
  const hostOlder = props.hostOlder === true;
  const host = useKinHost();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const cachedDockResult = useAtomValue(
    host._tag === "host" ? kinPhoneCachedDockAtom(host.environmentId) : noCachedDockAtom,
  );
  const cachedDock = AsyncResult.getOrElse(cachedDockResult, () => null);
  const orgId =
    host._tag === "host" && host.probe._tag === "ready"
      ? (host.probe.orgs.me[0]?.orgId ?? null)
      : null;
  const workTarget =
    host._tag === "host" && orgId !== null ? { environmentId: host.environmentId, orgId } : null;
  // Only the company on screen: another paired company's ended access leaves this one alone.
  const revoked = useKinRevoked();
  const teammateEnded = useKinAccessEnded();
  const ended = kinHomeEnded(host, revoked, teammateEnded);

  if (KIN_ONLY && !catalog.isReady) return <View className="flex-1 bg-screen" />;
  if (KIN_ONLY && catalog.entries.size === 0) return <KinWelcome />;
  // An ended session shows its message alone: no dock, nothing the phone held of the company.
  if (ended !== null) {
    return (
      <KinHomeTabs tabs={["chats"]} known workTarget={null} hostOlder={hostOlder} ended={ended} />
    );
  }
  if (workTarget === null) {
    const cold = kinPhoneColdOpenDock({
      live: null,
      cached: host._tag === "host" ? cachedDock : null,
    });
    return (
      <KinHomeTabs
        tabs={cold.tabs}
        titles={cold.titles}
        icons={cold.icons}
        known={false}
        workTarget={null}
        hostOlder={hostOlder}
      />
    );
  }
  return (
    <KinHomeWithSpaces
      workTarget={workTarget}
      hostOlder={hostOlder}
      cachedDock={cachedDock}
      cachedReady={cachedDockResult._tag === "Success"}
    />
  );
}

/**
 * The dock for a signed-in company: Home, Chats, Files, and the person's chosen Spaces.
 * Until the host answers on a cold start, the last live dock cached on this phone stands in.
 */
function KinHomeWithSpaces(props: {
  readonly workTarget: KinWorkTarget;
  readonly hostOlder: boolean;
  readonly cachedDock: KinPhoneCachedDock | null;
  readonly cachedReady: boolean;
}) {
  const { environmentId } = props.workTarget;
  const phoneDock = useKinPhoneDock(props.workTarget);
  const drawn = { tabs: phoneDock.tabs, titles: phoneDock.titles, icons: phoneDock.icons };
  const live = phoneDock.answered ? drawn : null;
  const dock = kinPhoneColdOpenDock({ live, cached: props.cachedDock });
  const save = useAtomSet(saveKinPhoneCachedDockAtom);
  const liveSnapshot: KinPhoneCachedDock | null = phoneDock.known ? drawn : null;
  const liveKey = kinPhoneCachedDockKey(liveSnapshot);
  const cachedKey = kinPhoneCachedDockKey(props.cachedDock);
  const shouldSave = liveSnapshot !== null && props.cachedReady && liveKey !== cachedKey;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves the live dock snapshot to device storage so cold open renders the person's chosen Spaces on frame 0
  useEffect(() => {
    if (shouldSave && liveSnapshot !== null) {
      save({ environmentId, snapshot: liveSnapshot });
    }
  }, [shouldSave, liveSnapshot, environmentId, save]);

  return (
    <KinHomeTabs
      tabs={dock.tabs}
      titles={dock.titles}
      icons={dock.icons}
      places={phoneDock.places}
      known={dock.known && phoneDock.known}
      workTarget={props.workTarget}
      hostOlder={props.hostOlder}
    />
  );
}

function KinHomeTabs(props: {
  readonly tabs: ReadonlyArray<KinPhoneDockTab>;
  readonly titles?: Readonly<Record<string, string>>;
  readonly icons?: KinPhoneDockIcons;
  readonly places?: ReadonlyArray<KinSpacePlace>;
  /** The host has said which Spaces this person may open; a cached dock moves nobody. */
  readonly known: boolean;
  readonly workTarget: KinWorkTarget | null;
  readonly hostOlder: boolean;
  /** This company ended the phone's session: a teammate's access, or an owner's sign-in. */
  readonly ended?: KinHomeEnded;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const gt = useGT();
  const { workTarget } = props;
  const teammate = useKinAppShell() === "chatOnly";
  const ended = props.ended ?? null;
  const endedCopy =
    ended === "owner"
      ? {
          title: m(KIN_SIGNED_OUT.title),
          detail: m(KIN_SIGNED_OUT.detail),
          action: m(KIN_SIGNED_OUT.action),
          open: () => navigation.navigate("SettingsEnvironmentNew"),
        }
      : {
          title: m(ACCESS_ENDED.title),
          detail: m(ACCESS_ENDED.detail),
          action: m(ACCESS_ENDED.action),
          open: () => navigation.navigate("KinJoin"),
        };
  const insets = useSafeAreaInsets();
  const held = useAtomValue(kinHomeTabAtom);
  const [, holdDraft] = useState(false);
  const heldTab: KinPhoneDockTab = isKinPhoneDockTab(held.tab) ? held.tab : "chats";
  const places = props.places ?? [];
  const heldNow = kinPhoneTabNow(heldTab, places);
  const { shown: tab, leave } = kinDockSelection<KinPhoneDockTab>({
    held: heldNow,
    tabs: props.tabs,
    known: props.known,
  });
  // A tab stays mounted once visited, paused while hidden, so it comes back where it was left.
  const [mounted, setMounted] = useState<ReadonlyArray<KinPhoneDockTab>>(() => [tab]);
  const nextMounted = kinMountedTabs(mounted, tab, props.tabs);
  if (nextMounted !== mounted) setMounted(nextMounted);
  const { themeId, themeAppearance } = useAppearancePreferences();
  const [themes, setThemes] = useState<KinTabThemes<KinPhoneDockTab> | null>(null);
  const nextThemes = kinTabThemes(themes, tab, getMobileUniwindThemeName(themeId, themeAppearance));
  if (nextThemes !== themes) setThemes(nextThemes);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drop a Space the host took away or unpinned so it does not linger in selection state
  useEffect(() => {
    if (leave) {
      appAtomRegistry.set(kinHomeTabAtom, { tab: "chats" });
    }
  }, [leave]);
  const docked = props.tabs.length > 1;
  const bottomClearance = docked ? kinDockClearance(insets.bottom) : 0;
  const [hostOlderDismissed, setHostOlderDismissed] = useState(false);
  const badges = useKinDockBadges(workTarget, places);
  const attention = useKinComputerAttention(kinClient, ended === null ? workTarget : null);
  const select = (next: KinPhoneDockTab) => appAtomRegistry.set(kinHomeTabAtom, { tab: next });
  const back = kinDockBack(tab);
  useHardwareBack(docked && back !== null, () => {
    if (back !== null) select(back);
    return true;
  });
  const allSpaces: AppBarAction | null =
    workTarget !== null && docked
      ? {
          accessibilityLabel: m(KIN_GUIDE_COPY.allSpaces),
          icon: "square.grid.2x2",
          primary: true,
          onPress: () => navigation.navigate("KinAllSpaces", workTarget),
        }
      : null;
  const settings: AppBarAction = {
    accessibilityLabel: gt({ context: "button: opens app settings" })`Settings`,
    icon: "gearshape",
    primary: true,
    onPress: () => navigation.navigate("SettingsKin"),
  };

  const renderTab = (id: KinPhoneDockTab) => {
    const body = kinPhoneTabBody({
      tab: id,
      accessEnded: ended !== null,
      company: workTarget !== null,
    });
    if (body._tag === "accessEnded") {
      return (
        <KinHomeMessage title="Avalon Flow" bottomClearance={bottomClearance} actions={[settings]}>
          <EmptyState
            variant="plain"
            title={endedCopy.title}
            detail={endedCopy.detail}
            actionLabel={endedCopy.action}
            onAction={endedCopy.open}
          />
        </KinHomeMessage>
      );
    }
    if (body._tag === "files" && workTarget !== null) {
      return (
        <KinFilesPage
          key={`${workTarget.environmentId}:${workTarget.orgId}:files`}
          environmentId={workTarget.environmentId}
          orgId={workTarget.orgId}
          folderId={null}
          trash={false}
        />
      );
    }
    if (body._tag === "waiting") {
      return <KinWaitingScreen actions={allSpaces ? [allSpaces] : undefined} />;
    }
    if (body._tag === "engine" && workTarget !== null) {
      return (
        <KinHomeSpaceTab
          key={`${workTarget.environmentId}:${workTarget.orgId}:${body.space}`}
          target={workTarget}
          space={body.space}
          opens={(id === heldNow ? kinPhoneSpaceId(heldTab) : null) ?? body.space}
          title={props.titles?.[id] ?? body.space}
        />
      );
    }
    return (
      <KinChatsList
        bottomClearance={bottomClearance}
        actions={[settings]}
        {...(teammate ? { empty: KIN_TEAMMATE_WELCOME } : {})}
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
      <KinComputerAttention value={attention}>
        <KinTabContext value={docked ? { bottomClearance, settings, holdDraft } : null}>
          {nextMounted.map((id) => (
            <KinLiveActive key={`${id}:${nextThemes.fresh[id] ?? 0}`} active={id === tab}>
              <Activity mode={id === tab ? "visible" : "hidden"}>
                <View className="flex-1">{renderTab(id)}</View>
              </Activity>
            </KinLiveActive>
          ))}
        </KinTabContext>
      </KinComputerAttention>
      {props.hostOlder && !hostOlderDismissed ? (
        <View
          pointerEvents="box-none"
          className="absolute inset-x-4"
          style={{ bottom: (docked ? bottomClearance : insets.bottom) + 12 }}
        >
          <Notice
            floating
            icon="info.circle"
            message={KIN_APP_COPY.hostOlder}
            onDismiss={() => setHostOlderDismissed(true)}
          />
        </View>
      ) : null}
      {!docked ? null : (
        <KinDock<KinPhoneDockTab>
          {...(props.titles === undefined ? {} : { titles: props.titles })}
          {...(props.icons === undefined ? {} : { icons: props.icons })}
          tabs={props.tabs}
          selectedTab={tab}
          onSelect={select}
          badges={badges}
        />
      )}
    </View>
  );
}

/** Badges for Home, Chats and each Space's tab. Home and Chats are kept offline per host. */
function useKinDockBadges(target: KinWorkTarget | null, places: ReadonlyArray<KinSpacePlace>) {
  const spaceCounts = kinOpenSpaceCounts(useKinOpen(target));
  const mayRead = useAtomValue(kinBell.listRead.permissionAtom(target?.environmentId ?? null));
  const news = useKinBellUnread(kinBell, mayRead ? target : null) > 0;
  const { host, state } = useKinInbox();
  const known =
    state._tag === "ready"
      ? {
          unread: kinBadgeCount(state.inbox.value),
          waiting: selectKinInboxView(state.inbox.value).waiting.length,
        }
      : null;
  const key = host._tag === "host" ? host.environmentId : null;
  const [last, setLast] = useState({ key, counts: known });
  if (
    known !== null &&
    (key !== last.key ||
      known.unread !== last.counts?.unread ||
      known.waiting !== last.counts?.waiting)
  ) {
    setLast({ key, counts: known });
  }
  const counts = known ?? (last.key === key ? last.counts : null);
  return kinPhoneDockBadges({
    unread: counts === null ? null : kinAttentionBadge(counts.unread),
    waitingCount:
      (counts?.waiting ?? 0) + Object.values(spaceCounts).reduce((sum, count) => sum + count, 0),
    news,
    spaceCounts,
    places,
  });
}

/** A tab's state that isn't its list, inside the scroll view that clears the floating bar. */
function KinHomeMessage(props: {
  readonly title: string;
  readonly bottomClearance: number;
  readonly actions?: ReadonlyArray<AppBarAction> | undefined;
  readonly children: React.ReactNode;
}) {
  return (
    <>
      <AppBar title={props.title} actions={props.actions} />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: kinTabFoot(props.bottomClearance),
            gap: 12,
          }}
        >
          {props.children}
        </KinScrollView>
      </ScreenContent>
    </>
  );
}

/** First run of a Kin-only app: the two ways in, and nothing about coding. */
function KinWelcome() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const m = useMessages();
  const gt = useGT();
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <NativeStackScreenOptions options={{ headerShown: false }} />
      <ScreenContent surface="screen">
        <KinScrollView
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
              <KinBrandMark size={60} />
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
              <View className="gap-1.5">
                <Button
                  tone="primary"
                  fullWidth
                  label={m(KIN_JOIN_TEAM)}
                  onPress={() => navigation.navigate("KinJoin")}
                />
                <Text textRole="footnote" className="text-center text-foreground-muted">
                  {gt`Use the invite link or QR code your team sent you.`}
                </Text>
              </View>
              <View className="gap-1.5">
                <Button
                  tone="secondary"
                  fullWidth
                  label={m(CONNECT_TO_TEAM)}
                  onPress={() => navigation.navigate("ConnectionsNew")}
                />
                <Text textRole="footnote" className="text-center text-foreground-muted">
                  {gt`Scan or enter a pairing code from your team's host.`}
                </Text>
              </View>
            </View>
            <View className="pt-1">
              <Button
                tone="text"
                fullWidth
                label={m(KIN_RECOVERY_COPY.entry)}
                onPress={() => navigation.navigate("KinRecover")}
              />
            </View>
          </View>
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}
