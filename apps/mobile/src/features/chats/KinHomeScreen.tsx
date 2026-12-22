import { KinLiveActive } from "@t3tools/client-runtime/kin/react/kinHookApp";
import { useKinComputerAttention } from "@t3tools/client-runtime/kin/react/useKinComputerAttention";
import { KinComputerAttention } from "./components/KinAppBar";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react-native";
import { CommonActions, useNavigation, useRoute } from "@react-navigation/native";
import { KIN_TEAMMATE_WELCOME } from "@t3tools/client-runtime/kin/kinChatListRows";
import {
  kinCachedDockKey,
  resolveKinColdOpenDock,
  type KinCachedDockSnapshot,
} from "@t3tools/client-runtime/kin/kinDockCache";
import { KIN_GUIDE_COPY } from "@t3tools/client-runtime/kin/kinGuides";
import { kinDockBack, kinDockSelection } from "@t3tools/client-runtime/kin/kinNavigation";
import { kinAttentionBadge } from "@t3tools/client-runtime/kin/kinAttention";
import { kinBadgeCount } from "@t3tools/client-runtime/kin/kinInboxModel";
import {
  kinAccessEndedCopy,
  kinDockTabs,
  type KinDockTab,
} from "@t3tools/client-runtime/kin/kinJoin";
import type { SessionGrantInput } from "@t3tools/contracts";
import { KIN_APP_COPY } from "@t3tools/client-runtime/kin/kinAppCopy";
import { AsyncResult, Atom } from "effect/reactivity";
import { Activity, useEffect, useLayoutEffect, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useHardwareBack } from "../../lib/backHandler";
import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinScrollView } from "./components/KinScrollView";
import { environmentCatalog } from "../../connection/catalog";
import { KIN_ONLY } from "../../lib/kinOnly";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession } from "../../state/session";
import { KinChatsList } from "./KinChatsScreen";
import { kinDockBadges, kinDockIcons } from "./kinBar";
import {
  kinBarDuringDraft,
  kinHomeEnded,
  kinHomeTabBody,
  kinMountedTabs,
  kinTabOpensSpace,
  kinTabThemes,
  type KinHomeEnded,
  type KinTabThemes,
} from "./kinHomeTabs";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { getMobileUniwindThemeName } from "../../lib/mobileThemeRuntime";
import { KinSpaceTab } from "./KinSpacesScreen";
import { KinDock, kinDockClearance, type KinDockProps } from "./components/KinDock";
import { KinBrandMark } from "./components/KinBrandMark";
import { kinOpenSpaceCounts } from "@t3tools/client-runtime/kin/engine/waits";
import { useKinOpen, useKinTasksNeedsYou } from "./state/useKinAttention";
import { KinPlace } from "./KinWorkScreen";
import { KinTabContext, kinTabFoot } from "./components/KinTab";
import { kinHomeTabAtom } from "./state/kinHomeTab";
import { useKinAccessEnded, useKinAppShell, useKinRevoked } from "./state/kinChatOnly";
import { CONNECT_TO_TEAM, KIN_JOIN_TEAM, KIN_SIGNED_OUT } from "./kinOnlyCopy";
import { KIN_RECOVERY_COPY } from "@t3tools/client-runtime/kin/kinRecovery";
import { kinClient, kinCachedDockAtom, saveKinDockAtom } from "./state/kinClient";
import { useKinHost } from "./state/useKinHost";
import { useKinInbox } from "./state/useKinInbox";
import { useKinBar } from "./state/useKinBar";
import type { KinWorkTarget } from "./state/useKinWork";

const ACCESS_ENDED = kinAccessEndedCopy("phone");

const noSessionAtom = Atom.make(null);
const noCachedDockAtom = Atom.make<AsyncResult.AsyncResult<KinCachedDockSnapshot | null, unknown>>(
  AsyncResult.success(null),
);

/**
 * Kin as the whole app: Chats, then each place of Work as a tab of the dock the coding workspace
 * uses, with a Settings button on each tab's bar. A teammate, who can't read Work, gets Chats alone.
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
  const session = useAtomValue(
    host._tag === "host"
      ? environmentSession.sessionStateValueAtom(host.environmentId)
      : noSessionAtom,
  );
  const cachedDockResult = useAtomValue(
    host._tag === "host" ? kinCachedDockAtom(host.environmentId) : noCachedDockAtom,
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
  const chatsOnly =
    session !== null && kinDockTabs(session, true, { money: false, clients: false }).length === 1;
  // An ended session shows its message alone: no dock, nothing the phone held of the company.
  if (ended !== null) {
    return (
      <KinHomeTabs tabs={["chats"]} known workTarget={null} hostOlder={hostOlder} ended={ended} />
    );
  }
  if (chatsOnly) {
    return <KinHomeTabs tabs={["chats"]} known workTarget={null} hostOlder={hostOlder} />;
  }
  if (workTarget === null) {
    const cold = resolveKinColdOpenDock({
      liveTabs: null,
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
    <KinHomeWithWork
      session={session}
      workTarget={workTarget}
      hostOlder={hostOlder}
      cachedDock={cachedDock}
      cachedReady={cachedDockResult._tag === "Success"}
    />
  );
}

/**
 * The dock for a viewer who may read Work: a place the host refuses them leaves it. Until the host
 * has said who this is (a cold start offline), the dock this device last drew stands in.
 */
function KinHomeWithWork(props: {
  readonly session: SessionGrantInput | null;
  readonly workTarget: KinWorkTarget;
  readonly hostOlder: boolean;
  readonly cachedDock: KinCachedDockSnapshot | null;
  readonly cachedReady: boolean;
}) {
  const { environmentId } = props.workTarget;
  const bar = useKinBar(props.workTarget);
  const live = props.session === null || !bar.answered ? null : bar.tabs;
  const liveTitles = Object.fromEntries(bar.choices.map((choice) => [choice.id, choice.title]));
  const liveIcons = kinDockIcons(bar.spaces);
  const dock = resolveKinColdOpenDock({
    liveTabs: live,
    liveTitles,
    liveIcons,
    cached: props.cachedDock,
  });
  const save = useAtomSet(saveKinDockAtom);
  const liveSnapshot: KinCachedDockSnapshot | null =
    live !== null && bar.known ? { tabs: live, titles: liveTitles, icons: liveIcons } : null;
  const liveKey = liveSnapshot === null ? "" : kinCachedDockKey(liveSnapshot);
  const cachedKey = kinCachedDockKey(props.cachedDock);
  const shouldSave = liveSnapshot !== null && props.cachedReady && liveKey !== cachedKey;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the live dock (including pinned custom Spaces) to device storage so cold open renders the real bar on frame 0
  useEffect(() => {
    if (shouldSave && liveSnapshot !== null) {
      save({ environmentId, snapshot: liveSnapshot });
    }
  }, [shouldSave, liveSnapshot, environmentId, save]);
  return (
    <KinHomeTabs
      tabs={dock.tabs}
      layouts={Object.fromEntries(bar.choices.map((choice) => [choice.id, choice.layout]))}
      titles={dock.titles}
      icons={dock.icons}
      spaces={!bar.answered || bar.status === "loading" ? null : bar.spaces}
      known={dock.known && bar.known}
      workTarget={props.workTarget}
      hostOlder={props.hostOlder}
    />
  );
}

function KinHomeTabs(props: {
  readonly tabs: ReadonlyArray<KinDockTab>;
  readonly titles?: Readonly<Record<string, string>>;
  readonly layouts?: Readonly<Record<string, "starter" | "customized" | undefined>>;
  readonly icons?: KinDockProps["icons"];
  /** The Spaces the host lists for this person; null until it has said. */
  readonly spaces?: ReadonlyArray<{ readonly id: string; readonly archived?: boolean }> | null;
  /** The host has said which places these are; a cached or not-yet-known dock moves nobody. */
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
  const [editing, holdDraft] = useState(false);
  const collapsedDeals =
    held.tab === "deals" && !props.tabs.includes("deals") && props.tabs.includes("space:prospects");
  const heldTab: KinDockTab = collapsedDeals ? "space:prospects" : held.tab;
  const opensSpace = (id: KinDockTab) =>
    kinTabOpensSpace(
      id,
      props.layouts?.[id] !== undefined,
      props.spaces === undefined ? [] : props.spaces,
    );
  // Don't swap out an open draft when a primary Space arrives; losing access still takes effect at once.
  const space = opensSpace(heldTab);
  const [lastSpace, setLastSpace] = useState(space);
  if (!editing && space !== lastSpace) setLastSpace(space);
  const tabs = kinBarDuringDraft(props.tabs, heldTab, editing, props.titles);
  const { shown: tab, leave } = kinDockSelection<KinDockTab>({
    held: heldTab,
    tabs,
    known: props.known,
  });
  // A tab stays mounted once visited, paused while hidden, so it comes back where it was left.
  const [mounted, setMounted] = useState<ReadonlyArray<KinDockTab>>(() => [tab]);
  const nextMounted = kinMountedTabs(mounted, tab, tabs);
  if (nextMounted !== mounted) setMounted(nextMounted);
  const { themeId, themeAppearance } = useAppearancePreferences();
  const [themes, setThemes] = useState<KinTabThemes<KinDockTab> | null>(null);
  const nextThemes = kinTabThemes(themes, tab, getMobileUniwindThemeName(themeId, themeAppearance));
  if (nextThemes !== themes) setThemes(nextThemes);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follow collapsed deals or drop a place the host took away so switching it back on doesn't reopen it
  useEffect(() => {
    if (collapsedDeals) {
      appAtomRegistry.set(kinHomeTabAtom, { tab: "space:prospects" });
    } else if (leave) {
      appAtomRegistry.set(kinHomeTabAtom, { tab: "chats" });
    }
  }, [collapsedDeals, leave]);
  const docked = tabs.length > 1;
  const bottomClearance = docked ? kinDockClearance(insets.bottom) : 0;
  const [hostOlderDismissed, setHostOlderDismissed] = useState(false);
  const unread = useKinUnreadBadge();
  const attention = useKinComputerAttention(kinClient, ended === null ? workTarget : null);
  const select = (next: KinDockTab) => appAtomRegistry.set(kinHomeTabAtom, { tab: next });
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
  const chatActions: readonly AppBarAction[] = allSpaces ? [allSpaces, settings] : [settings];
  const renderTab = (id: KinDockTab) => {
    const body = kinHomeTabBody({
      tab: id,
      space: editing && id === heldTab && opensSpace(id) ? lastSpace : opensSpace(id),
      accessEnded: ended !== null,
      work: workTarget !== null,
    });
    if (body._tag === "space" && workTarget !== null) {
      return (
        <KinSpaceTab
          target={workTarget}
          space={body.space}
          title={props.titles?.[id] ?? gt`Spaces`}
          header={null}
        />
      );
    }
    if (body._tag === "place" && workTarget !== null) {
      return (
        <KinPlace
          {...workTarget}
          place={{ place: body.place, projects: false, lists: false }}
          searchDeals={body.searchDeals}
          party={null}
          project={null}
        />
      );
    }
    return body._tag === "accessEnded" ? (
      <KinHomeMessage title="Avalon Flow" bottomClearance={bottomClearance} actions={[settings]}>
        <EmptyState
          variant="plain"
          title={endedCopy.title}
          detail={endedCopy.detail}
          actionLabel={endedCopy.action}
          onAction={endedCopy.open}
        />
      </KinHomeMessage>
    ) : (
      <KinChatsList
        bottomClearance={bottomClearance}
        actions={chatActions}
        {...(teammate ? { empty: KIN_TEAMMATE_WELCOME } : {})}
      />
    );
  };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      {/* Home's route carries the coding workspace's brand title, and a tab's bar keeps what the
          last tab set (a place's search), so each tab starts from a clean bar. */}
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
      {!docked ? null : workTarget === null ? (
        <KinDock
          {...(props.icons === undefined ? {} : { icons: props.icons })}
          {...(props.titles === undefined ? {} : { titles: props.titles })}
          tabs={tabs}
          selectedTab={tab}
          onSelect={select}
          {...(unread === null ? {} : { badges: { chats: unread } })}
        />
      ) : (
        <KinBadgedDock
          {...(props.icons === undefined ? {} : { icons: props.icons })}
          {...workTarget}
          {...(props.titles === undefined ? {} : { titles: props.titles })}
          tabs={tabs}
          selectedTab={tab}
          onSelect={select}
          {...(unread === null ? {} : { badges: { chats: unread } })}
        />
      )}
    </View>
  );
}

/** The dock, with unread messages counted on Chats and what Needs you holds on Tasks (`useKinTasksNeedsYou`). */
function KinBadgedDock(props: KinWorkTarget & KinDockProps) {
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const count = useKinTasksNeedsYou(target);
  const spaceCounts = kinOpenSpaceCounts(useKinOpen(target));
  const badges = kinDockBadges({
    base: props.badges,
    tasksNeedsYou: count,
    spaceCounts,
  });
  return (
    <KinDock
      {...(props.icons === undefined ? {} : { icons: props.icons })}
      tabs={props.tabs}
      selectedTab={props.selectedTab}
      onSelect={props.onSelect}
      {...(props.titles === undefined ? {} : { titles: props.titles })}
      badges={badges}
    />
  );
}

/** The Chats list's unread total, the same count as the app icon's badge. */
function useKinUnreadBadge() {
  const { host, state } = useKinInbox();
  const known = state._tag === "ready" ? kinBadgeCount(state.inbox.value) : null;
  // Offline before the inbox is read again, the badge keeps the last number it showed.
  const key = host._tag === "host" ? host.environmentId : null;
  const [last, setLast] = useState({ key, count: known });
  if (known !== null && (known !== last.count || key !== last.key)) setLast({ key, count: known });
  const count = known ?? (last.key === key ? last.count : null);
  return count === null ? null : kinAttentionBadge(count);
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
