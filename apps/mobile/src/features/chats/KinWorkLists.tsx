import { useMessages } from "gt-react-native";
import { KIN_MARKETING, kinContactListOfClients } from "@t3tools/client-runtime/kin/kinMarketing";
import type { KinMarketing } from "@t3tools/contracts";
import { KIN_IMPORT } from "@t3tools/client-runtime/kin/kinImport";
import {
  useKinClientsStart,
  useKinOpensClients,
  useKinSeesClients,
  useKinViewerScope,
} from "./state/kinChatOnly";
import { useKinSectionOn } from "./state/useKinShell";
import { KIN_MORE_FAILED, KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { LegendList } from "@legendapp/list/react-native";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import {
  KIN_CLIENTS as KIN_CLIENTS_WORDS,
  KIN_MINE,
  kinClientsSide,
  kinMineChoices,
  kinMineOpens,
  kinMineOwner,
  type KinMineSide,
  kinClientsShowChoices,
  kinClientsTabs,
  kinClientsTabShown,
  KIN_PROJECTS,
  KIN_PROJECT_VIEWS,
  kinClientRow,
  kinClientsSearchLabel,
  kinClientsChosenAtom,
  kinClientsChosenKey,
  kinClientsQuery,
  kinClientsNothing,
  type KinClientsFilter,
  kinProjectsByClient,
  kinProjectsEnd,
  kinProjectsGroupCount,
  kinProjectsNothing,
  type KinClientsTab,
  type KinHealthView,
  type KinProjectsFilter,
  type KinProjectRowView,
} from "@t3tools/client-runtime/kin/kinWorkClients";
import { KIN_WORK_FORM_COPY } from "@t3tools/client-runtime/kin/kinWorkForms";
import { KIN_WORK_HOME } from "@t3tools/client-runtime/kin/kinWorkHome";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { kinListShown } from "@t3tools/client-runtime/kin/kinWorkList";
import {
  KIN_WORK_CRM_LISTS,
  kinWorkListsMoved,
  type KinWorkLive,
} from "@t3tools/client-runtime/kin/kinWorkStream";
import { kinWorkOffline, type KinWorkRef } from "@t3tools/client-runtime/kin/kinWork";
import type { EnvironmentId, KinPersonId, KinRecordKey, KinSpaceId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppBar } from "./components/KinAppBar";
import { KinSpaceInlineBar, KinSpaceInlineContent, KinSpaceInlineList } from "./KinSpaceInline";
import { useKinSpacePageQuery } from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinSegmentedControl } from "./components/KinSegmentedControl";
import { cn } from "../../lib/cn";
import { kinHostNowMs } from "@t3tools/client-runtime/kin/kinNow";
import { useNowMinuteMs } from "../../lib/clock";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../state/atom-registry";
import { kinTabActions, kinTabBar, useKinTab, kinTabFoot } from "./components/KinTab";
import { KinScrollView, useKinBottomInset } from "./components/KinScrollView";
import { useKinListPull } from "./components/useKinListPull";
import { KinLoading } from "./components/KinScreenState";
import { KinWorkRowSkeletons } from "./components/KinSkeletons";
import { KinWorkPrivateMark, KinWorkStaleNotice } from "./components/KinWorkPieces";
import { kinClient } from "./state/kinClient";
import { kinHomeTabAtom } from "./state/kinHomeTab";
import { kinBarAtom } from "./state/useKinBar";
import { useKinProspectsHome, useKinProspectsShown, useKinSpaces } from "./state/useKinSpaces";
import { useKinWorkLink } from "./state/kinWorkLink";
import {
  refreshKinWorkLive,
  useKinClientsList,
  useKinProjectsList,
  type KinWorkDirectory,
  type KinWorkTarget,
} from "./state/useKinWork";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { useKinHostAt } from "./state/useKinHost";
import { kinBarOneAdd } from "./kinBarAdds";
import { KinDealsView, KinListPinned, kinScopeMenu } from "./KinDealsList";
import { useKinExportList, useKinMarketing } from "./KinMarketing";
import { kinLines, useKinTextGrows } from "./components/kinTextGrows";
import { useKinSectionNamed, useKinSectionWords, useKinShell } from "./state/useKinShell";
import { kinSectionNamedWords } from "@t3tools/client-runtime/kin/kinShell";

const HEALTH_TONE: Record<KinHealthView["tone"], string> = {
  good: "text-foreground-muted",
  warning: "text-foreground",
  bad: "text-danger-foreground",
};

/** How a project is going, in a word. Computed by the server, never set here. */
export function KinWorkHealthWord(props: { readonly health: KinHealthView }) {
  return (
    <Text textRole="footnote" className={cn("font-t3-medium", HEALTH_TONE[props.health.tone])}>
      {props.health.label}
    </Text>
  );
}

interface NamedRow {
  readonly key: KinRecordKey;
  readonly name: string;
  /** "Prospect", in the accent colour ahead of the line. */
  readonly mark?: string | null;
  readonly line: string;
  readonly next?: string | null;
  /** `next` says there is no next step: amber. */
  readonly noNext?: boolean;
  readonly late?: boolean;
  /** A client's one urgent fact: red for overdue money, amber for a quiet month. */
  readonly tone?: "bad" | "warn" | null;
  readonly nextLate?: boolean;
  readonly health?: KinHealthView | null;
  readonly risk?: KinProjectRowView["risk"];
  readonly private: boolean;
  readonly accessibilityLabel: string;
}

/** A client or a project as a row that opens it. */
export function KinWorkNamedRow(props: {
  readonly row: NamedRow;
  readonly onOpenRisk?: ((risk: NonNullable<KinProjectRowView["risk"]>) => void) | undefined;
  readonly onPress: () => void;
  /** Inside a rounded section the divider keeps to the section's edges. */
  readonly inset?: boolean;
}) {
  const grows = useKinTextGrows();
  const { row } = props;
  const { risk } = row;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={row.accessibilityLabel}
        onPress={props.onPress}
        className={cn(
          "min-h-16 flex-row items-start gap-3 py-3 active:opacity-60",
          props.inset ? "px-4" : "px-5",
        )}
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <Text
              textRole="body"
              numberOfLines={kinLines(2, grows)}
              className="min-w-0 shrink text-foreground"
            >
              {row.name}
            </Text>
            {row.private ? <KinWorkPrivateMark label="" /> : null}
          </View>
          {row.mark == null && row.line === "" ? null : (
            <Text
              textRole="footnote"
              numberOfLines={kinLines(1, grows)}
              className={
                row.tone === "bad"
                  ? "text-danger-foreground"
                  : row.tone === "warn"
                    ? "text-warning-foreground"
                    : "text-foreground-muted"
              }
            >
              {row.mark == null ? null : (
                <Text textRole="footnote" className="font-t3-medium text-primary-text">
                  {row.mark}
                </Text>
              )}
              {row.mark != null && row.line !== "" ? " · " : null}
              {row.line}
            </Text>
          )}
          {row.next == null ? null : (
            <Text
              textRole="footnote"
              numberOfLines={kinLines(1, grows)}
              className={
                row.nextLate === true
                  ? "text-danger-foreground"
                  : row.noNext
                    ? "text-warning-foreground"
                    : "text-foreground-muted"
              }
            >
              {row.next}
            </Text>
          )}
        </View>
        {row.health != null ? (
          <KinWorkHealthWord health={row.health} />
        ) : row.late ? (
          <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
            Late
          </Text>
        ) : null}
      </Pressable>
      {risk == null || props.onOpenRisk === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={() => props.onOpenRisk?.(risk)}
          className={cn("min-h-11 justify-center active:opacity-60", props.inset ? "px-4" : "px-5")}
        >
          <Text textRole="footnote" className="text-primary-text">
            {risk.label}
          </Text>
        </Pressable>
      )}
      <View className={cn("h-px bg-border-subtle", props.inset ? "ml-4" : "ml-5")} />
    </>
  );
}

type ListProps = KinWorkTarget & {
  readonly live: KinWorkLive;
  readonly stale: boolean;
  readonly directory: KinWorkDirectory;
};

type ListItem =
  | { readonly type: "row"; readonly id: string; readonly row: NamedRow }
  | {
      readonly type: "group";
      readonly id: string;
      readonly title: string;
      /** The client the heading opens; null for projects not for a client. */
      readonly party: KinRecordKey | null;
      /** How many projects it holds, once there are two or more. */
      readonly count?: number | null;
    };

/** Clients or projects as a list: only the rows in view mount, and more load at the foot. */
function NamedList(props: {
  readonly inline?: boolean | undefined;
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly subtitle?: string | undefined;
  /** What the list shows, as one menu in the bar. */
  readonly menu: AppBarMenu;
  readonly extraMenus?: ReadonlyArray<AppBarMenu> | undefined;
  readonly stale: boolean;
  /** Pinned above the rows: which of Clients, Deals and Projects shows, and whose. */
  readonly header: React.ReactNode | null;
  /** Scrolls above the rows inside the single LegendList, e.g. Space blocks or tab headers. */
  readonly listHeader?: React.ReactNode | undefined;
  /** Scrolls below the rows inside the single LegendList, e.g. Space blocks after the home slot. */
  readonly listFooter?: React.ReactNode | undefined;
  readonly onBack?: (() => void) | undefined;
  readonly items: ReadonlyArray<ListItem>;
  readonly shown: number;
  readonly state: {
    readonly seq: number | null;
    readonly loading: boolean;
    readonly refreshing: boolean;
    readonly failed: unknown;
    readonly more: boolean;
    readonly moreFailed: boolean;
    readonly loadingMore: boolean;
    readonly total: number | null;
    readonly readAt: number | null;
  };
  readonly list: { readonly refresh: () => void; readonly loadMore: () => Promise<void> | void };
  readonly search: { readonly text: string; readonly placeholder: string };
  readonly onSearch: (text: string) => void;
  readonly nothing: React.ReactNode;
  readonly add: {
    readonly label: string;
    readonly same?: string | undefined;
    readonly onPress: () => void;
  } | null;
  readonly addMenu?: AppBarMenu | null | undefined;
  /** Beside Add: Clients' Import a file, for the owner level. */
  readonly bring?: AppBarAction | null;
  /** Beside the filter: Clients' Export list. */
  readonly share?: AppBarAction | null;
  readonly loading: string;
  readonly loadFailed: string;
  readonly extra: unknown;
  readonly onOpen: (key: KinRecordKey) => void;
  readonly onOpenClient: (key: KinRecordKey) => void;
  readonly onOpenRisk?: (risk: NonNullable<KinProjectRowView["risk"]>) => void;
  /** Said under the last row once everything has come. */
  readonly end?: string | null;
}) {
  const m = useMessages();
  const shell = useKinShell(props.environmentId);
  const named = <Words extends object>(words: Words) => kinSectionNamedWords(shell, words);
  const navigation = useNavigation();
  const tab = useKinTab();
  const bottomInset = useKinBottomInset();
  const { state, list, add, items } = props;
  const pull = useKinListPull(state.loading || state.refreshing, list.refresh);
  const shown = kinListShown(state, kinHostLink(useKinHostAt(props.environmentId)));
  const inline = props.inline;
  const Bar = inline ? KinSpaceInlineBar : AppBar;
  const Content = inline ? KinSpaceInlineContent : ScreenContent;
  const List = inline ? KinSpaceInlineList<ListItem> : LegendList<ListItem>;
  const bar = kinBarOneAdd({
    actions: [
      ...(props.bring === undefined || props.bring === null ? [] : [props.bring]),
      ...(props.share === undefined || props.share === null ? [] : [props.share]),
      ...(add === null
        ? []
        : [
            {
              accessibilityLabel: add.label,
              ...(add.same === undefined ? {} : { same: add.same }),
              icon: "plus" as const,
              primary: true,
              onPress: add.onPress,
            },
          ]),
    ],
    menus: [
      props.menu,
      ...(props.addMenu === undefined || props.addMenu === null ? [] : [props.addMenu]),
      ...(props.extraMenus ?? []).filter((menu) => menu.items.length > 0),
    ],
  });
  return (
    <View collapsable={false} className={inline ? "-mx-4" : "flex-1 bg-screen"}>
      <Bar
        title={props.title}
        subtitle={props.subtitle}
        refresh={{ accessibilityLabel: "Refresh", onPress: list.refresh }}
        actions={kinTabActions(inline ? null : tab, bar.actions)}
        menus={bar.menus}
        {...kinTabBar(tab, {
          onBack: props.onBack ?? (() => navigation.goBack()),
          search: {
            compactToolbar: false,
            placement: "top",
            value: props.search.text,
            onChangeText: props.onSearch,
            placeholder: props.search.placeholder,
            closeAccessibilityLabel: "Close search",
            clearAccessibilityLabel: "Clear search",
          },
        })}
      />
      <Content surface="screen">
        {props.header == null ? null : <KinListPinned>{props.header}</KinListPinned>}
        <List
          renderScrollComponent={NativeScrollView}
          {...pull}
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingBottom: tab === null ? 96 + bottomInset : kinTabFoot(tab.bottomClearance),
          }}
          data={items}
          keyExtractor={(item: ListItem) => item.id}
          getItemType={(item) => item.type}
          extraData={props.extra}
          estimatedItemSize={72}
          recycleItems
          onEndReached={() => void list.loadMore()}
          onEndReachedThreshold={0.5}
          ListHeaderComponent={
            props.listHeader != null || (shown === "rows" && props.stale) ? (
              <View className="gap-3">
                {props.listHeader == null ? null : (
                  <View className="gap-5 px-4 pt-3">{props.listHeader}</View>
                )}
                {shown === "rows" && props.stale ? (
                  <View className="px-4 pt-2">
                    <KinWorkStaleNotice
                      environmentId={props.environmentId}
                      onRetry={list.refresh}
                      readAt={state.readAt}
                    />
                  </View>
                ) : null}
              </View>
            ) : null
          }
          ListEmptyComponent={
            <View className="px-4 pt-4">
              {shown === "offline" ? (
                <EmptyState variant="plain" {...named(kinWorkOffline("clients"))} />
              ) : shown === "loading" ? (
                <KinLoading
                  label={props.loading}
                  onRetry={list.refresh}
                  skeleton={<KinWorkRowSkeletons />}
                />
              ) : shown === "failed" ? (
                <KinLoadFailed
                  title={props.loadFailed}
                  cause={state.failed}
                  onRetry={list.refresh}
                />
              ) : (
                props.nothing
              )}
            </View>
          }
          ListFooterComponent={
            <>
              {!state.more ? (
                props.end === undefined || props.end === null ? null : (
                  <Text textRole="footnote" className="px-5 py-4 text-foreground-muted">
                    {props.end}
                  </Text>
                )
              ) : (
                <View className="items-start gap-2 px-5 py-4">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {state.moreFailed
                      ? m(KIN_MORE_FAILED)
                      : `Showing ${props.shown} of ${state.total ?? props.shown}`}
                  </Text>
                  <Button
                    tone="secondary"
                    size="compact"
                    label={state.moreFailed ? m(KIN_RETRY) : "Show more"}
                    loading={state.loadingMore}
                    disabled={state.loadingMore}
                    onPress={() => void list.loadMore()}
                  />
                </View>
              )}
              {props.listFooter == null ? null : (
                <View className="gap-5 px-4 pt-4">{props.listFooter}</View>
              )}
            </>
          }
          renderItem={({ item }: { item: ListItem }) =>
            item.type === "group" ? (
              <KinProjectsGroupHeading item={item} onOpen={props.onOpenClient} />
            ) : (
              <KinWorkNamedRow
                row={item.row}
                onOpenRisk={props.onOpenRisk}
                onPress={() => props.onOpen(item.row.key)}
              />
            )
          }
        />
      </Content>
    </View>
  );
}

/** A client's heading over its projects opens the client; "Not for a client" opens nothing. */
function KinProjectsGroupHeading(props: {
  readonly item: Extract<ListItem, { readonly type: "group" }>;
  readonly onOpen: (key: KinRecordKey) => void;
}) {
  const { title, party, count } = props.item;
  const text = (
    <Text
      textRole="footnote"
      accessibilityRole="header"
      numberOfLines={2}
      className="min-w-0 shrink font-t3-medium text-foreground-muted"
    >
      {title}
      {count === undefined || count === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">{`  ${count}`}</Text>
      )}
    </Text>
  );
  return party === null ? (
    <View className="px-5 pt-5 pb-1">{text}</View>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint="Opens the client"
      onPress={() => props.onOpen(party)}
      className="flex-row items-center gap-1.5 px-5 pt-5 pb-1 active:opacity-60"
    >
      {text}
      <SymbolView
        name="chevron.right"
        size={12}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
    </Pressable>
  );
}

/**
 * Kept while the app stays open, so Clients opens on the side last chosen: by each person on each
 * Kin, so someone signing in after another on this phone starts on their own.
 */
const kinClientsTabAtom = Atom.family((_viewer: string) =>
  Atom.make<KinClientsTab>("clients").pipe(Atom.keepAlive),
);

type Showing = {
  readonly clients: Omit<KinClientsFilter, "text">;
  readonly view: KinProjectsFilter["view"];
};

/** Which clients, and for someone who sees them all, where they came from. */
function clientsMenu(
  showing: Showing,
  onShow: (showing: Showing) => void,
  seesClients: boolean,
  marketing: KinMarketing,
  named: (text: string) => string,
  prospects: boolean,
): AppBarMenu["items"] {
  const { clients } = showing;
  return [
    {
      id: "show",
      title: "",
      inline: true,
      items: kinClientsShowChoices(seesClients, prospects).map((one) => ({
        id: `show:${one.id}`,
        title: named(one.label),
        selected: clients.show === one.id,
        onPress: () => onShow({ ...showing, clients: { ...clients, show: one.id } }),
      })),
    },
    ...(!seesClients
      ? []
      : [
          {
            id: "cameFrom",
            title: KIN_MARKETING.cameFrom,
            items: [
              {
                id: "cameFrom:anywhere",
                title: KIN_MARKETING.cameFromAnywhere,
                selected: clients.cameFrom == null,
                onPress: () => onShow({ ...showing, clients: { ...clients, cameFrom: null } }),
              },
              ...marketing.cameFrom.map((one) => ({
                id: `cameFrom:${one.source}`,
                title: one.campaign ? `${one.label} (${KIN_MARKETING.campaign})` : one.label,
                selected: clients.cameFrom === one.source,
                onPress: () =>
                  onShow({ ...showing, clients: { ...clients, cameFrom: one.source } }),
              })),
            ],
          },
          {
            id: "tag",
            title: KIN_MARKETING.tag,
            items: [
              {
                id: "tag:any",
                title: KIN_MARKETING.anyTag,
                selected: clients.tag == null,
                onPress: () => onShow({ ...showing, clients: { ...clients, tag: null } }),
              },
              ...marketing.tags.map((tag) => ({
                id: `tag:${tag}`,
                title: tag,
                selected: clients.tag === tag,
                onPress: () => onShow({ ...showing, clients: { ...clients, tag } }),
              })),
            ],
          },
        ]
    ).filter((group) => group.items.length > 1 || !group.items[0]?.selected),
  ];
}

/** The Show menu holds the states of whichever of Clients and Projects is showing. */
function showMenu(
  tab: KinClientsTab,
  showing: Showing,
  onShow: (showing: Showing) => void,
  seesClients: boolean,
  marketing: KinMarketing,
  named: (text: string) => string,
  prospects: boolean,
): AppBarMenu {
  return {
    title: KIN_WORK_HOME.show,
    icon: "line.3.horizontal.decrease.circle",
    items:
      tab === "clients"
        ? clientsMenu(showing, onShow, seesClients, marketing, named, prospects)
        : KIN_PROJECT_VIEWS.map((view) => ({
            id: view.id,
            title: view.label,
            selected: showing.view === view.id,
            onPress: () => onShow({ ...showing, view: view.id }),
          })),
  };
}

function ClientsLoading(props: {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly menu: AppBarMenu;
  readonly extraMenus?: ReadonlyArray<AppBarMenu> | undefined;
  readonly header: React.ReactNode | null;
  readonly listHeader?: React.ReactNode | undefined;
  readonly listFooter?: React.ReactNode | undefined;
  readonly onBack?: (() => void) | undefined;
  readonly onRefresh: () => void;
}) {
  const named = useKinSectionNamed(props.environmentId);
  const navigation = useNavigation();
  const tab = useKinTab();
  const extraMenus = (props.extraMenus ?? []).filter((menu) => menu.items.length > 0);
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={props.title}
        menus={[props.menu, ...extraMenus]}
        {...(tab
          ? { actions: kinTabActions(tab, []) }
          : { onBack: props.onBack ?? (() => navigation.goBack()) })}
      />
      <ScreenContent surface="screen">
        {props.header == null ? null : <KinListPinned>{props.header}</KinListPinned>}
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: kinTabFoot(tab?.bottomClearance ?? 0),
            gap: 20,
          }}
        >
          {props.listHeader}
          <KinLoading
            label={named("Loading clients")}
            onRetry={props.onRefresh}
            skeleton={<KinWorkRowSkeletons />}
          />
          {props.listFooter}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

type SpaceChromeProps = {
  readonly inline?: boolean | undefined;
  readonly title?: string | undefined;
  readonly extraMenus?: ReadonlyArray<AppBarMenu> | undefined;
  readonly listHeader?: React.ReactNode | undefined;
  readonly listFooter?: React.ReactNode | undefined;
  readonly onRefresh?: (() => void) | undefined;
  readonly onBack?: (() => void) | undefined;
};

type ClientsShowing = ReturnType<typeof useClientsShowing>;

/**
 * The clients list's Show filter, side and export, kept once for Work's Clients tab and the
 * Clients space. While Projects or Deals shows, the side doesn't touch what Clients keeps.
 */
function useClientsShowing(props: ListProps, tab: KinClientsTab) {
  const named = useKinSectionNamed(props.environmentId);
  const { me } = props.directory.names;
  const start = useKinClientsStart(props.environmentId);
  const seesClients = useKinSeesClients(props.environmentId) === true;
  const chosen = kinClientsChosenAtom(kinClientsChosenKey(props.environmentId, me));
  const [held] = useState(() => appAtomRegistry.get(chosen));
  const [showing, setShown] = useState<Showing>(() => ({
    clients: held ?? { show: start.show, lookedAfter: "anyone" },
    view: "open",
  }));
  // The side picked here; until then the list opens as `kinMineOpens` says.
  const [side, setSide] = useState<KinMineSide | null>(null);
  const lookedAfterOf = (shown: KinMineSide): KinClientsFilter["lookedAfter"] =>
    shown === "mine" ? (kinMineOwner(me) ?? "anyone") : "anyone";
  const setShowing = (next: Showing) => {
    if (next.clients !== showing.clients) appAtomRegistry.set(chosen, next.clients);
    setShown(next);
  };
  const marketing = useKinMarketing(props);
  const prospects = useKinProspectsShown(props);
  const prospectsHome = useKinProspectsHome(props);
  const prospectsElsewhere = prospectsHome === true;
  const exporter = useKinExportList(props);
  // Whatever changes, the side shown is kept with it.
  const clientsOf = (shown: KinMineSide) =>
    tab === "clients" ? { ...showing.clients, lookedAfter: lookedAfterOf(shown) } : showing.clients;
  const menuFor = (shown: KinMineSide) =>
    showMenu(
      tab,
      { ...showing, clients: clientsOf(shown) },
      setShowing,
      seesClients,
      marketing,
      named,
      prospects,
    );
  // Export sits beside the filter, not inside it: it acts on the list, it doesn't narrow it.
  const exportFor = (shown: KinMineSide | null): AppBarAction | null =>
    tab === "clients" && seesClients
      ? {
          accessibilityLabel: KIN_MARKETING.exportList,
          icon: "square.and.arrow.up",
          onPress: () =>
            void exporter.run(
              kinContactListOfClients(
                kinClientsQuery(
                  props.orgId,
                  { ...(shown === null ? (held ?? start) : clientsOf(shown)), text: "" },
                  { prospectsElsewhere },
                ),
              ),
            ),
        }
      : null;
  const onSide = (next: KinMineSide) => {
    setSide(next);
    setShowing({ ...showing, clients: { ...showing.clients, lookedAfter: lookedAfterOf(next) } });
  };
  return {
    named,
    me,
    seesClients,
    held,
    showing,
    setShowing,
    side,
    onSide,
    prospectsHome,
    prospectsElsewhere,
    menuFor,
    exportFor,
  };
}

/** Clients, or their projects grouped under them, one segment at a time. */
export function KinClientsList(
  props: ListProps & {
    readonly projects: boolean;
    readonly searchDeals?: boolean;
    /** Projects start narrowed to this client, as its page's "All N projects" asks. */
    readonly party?: KinWorkRef | null;
    readonly renderProspects?: (props: {
      readonly space: KinSpaceId;
      readonly title: string;
      readonly header: React.ReactNode;
    }) => React.ReactNode;
  },
) {
  const named = useKinSectionNamed(props.environmentId);
  const { me } = props.directory.names;
  const remembered = kinClientsTabAtom(JSON.stringify([props.environmentId, props.orgId, me]));
  const [asked, setTab] = useState<KinClientsTab>(() =>
    props.projects ? "projects" : appAtomRegistry.get(remembered),
  );
  const seesClients = useKinSeesClients(props.environmentId) === true;
  // Deals are for someone with Clients on, while the company runs deals; the segment they last
  // chose may no longer be theirs.
  const dealsOn = useKinSectionOn(props.environmentId, "deals");
  const seesDeals = seesClients && dealsOn;
  const prospectSpace = useKinSpaces(props).find((space) => space.id === "prospects");
  // The old Deals segment and the Prospects space are the same destination. A host
  // without that space still needs Deals so someone can make the first one.
  const sales = seesClients && prospectSpace !== undefined && props.renderProspects !== undefined;
  const tab = kinClientsTabShown(asked, seesDeals || sales);
  const clients = useClientsShowing(props, tab);
  const options = kinClientsTabs(seesDeals || sales).map((one) => ({
    value: one.id,
    label: one.id === "deals" && sales ? prospectSpace.name : named(one.label),
  }));
  const header = (
    <KinSegmentedControl
      options={options}
      selected={tab}
      onSelect={(next) => {
        appAtomRegistry.set(remembered, next);
        setTab(next);
      }}
      role="tab"
    />
  );
  if (props.searchDeals && seesDeals)
    return (
      <KinDealsView
        environmentId={props.environmentId}
        orgId={props.orgId}
        directory={props.directory}
        stale={props.stale}
        header={null}
      />
    );
  if (
    tab === "deals" &&
    sales &&
    prospectSpace !== undefined &&
    props.renderProspects !== undefined
  )
    return props.renderProspects({
      space: prospectSpace.id,
      title: named(KIN_CLIENTS_WORDS.title),
      header,
    });
  if (tab === "deals")
    return (
      <KinDealsView
        environmentId={props.environmentId}
        orgId={props.orgId}
        directory={props.directory}
        stale={props.stale}
        header={header}
      />
    );
  if (tab === "projects")
    return (
      <ProjectsView
        key={`projects:${clients.showing.view}:${seesClients ? "clients" : "member"}`}
        {...props}
        menu={clients.menuFor("mine")}
        header={header}
        view={clients.showing.view}
        party={seesClients ? (props.party ?? null) : null}
        projectOnly={!seesClients}
      />
    );
  return <ClientsSides {...props} header={header} clients={clients} />;
}

/** Standalone Clients home for Spaces: full filters, Mine/Everyone, export, import and create, with a jump to Projects Space. */
export function KinClientsHome(props: ListProps & SpaceChromeProps) {
  const navigation = useNavigation();
  const tab = useKinTab();
  const clients = useClientsShowing(props, "clients");
  const projectsSpace = useKinSpaces(props).find(
    (space) => space.id === "projects" && !space.archived,
  );
  const openProjects = () => {
    if (tab !== null && appAtomRegistry.get(kinBarAtom(props)).tabs.includes("space:projects")) {
      appAtomRegistry.set(kinHomeTabAtom, { tab: "space:projects" });
      return;
    }
    if (projectsSpace !== undefined) {
      navigation.dispatch(
        StackActions.push("KinSpace", {
          environmentId: String(props.environmentId),
          orgId: String(props.orgId),
          space: "projects",
        }),
      );
      return;
    }
    navigation.dispatch(
      StackActions.push("KinWork", {
        environmentId: String(props.environmentId),
        orgId: String(props.orgId),
        show: "projects",
      }),
    );
  };
  const header = (
    <KinSegmentedControl
      options={kinClientsTabs(false).map((one) => ({
        value: one.id,
        label:
          one.id === "projects" && projectsSpace ? projectsSpace.name : clients.named(one.label),
      }))}
      selected="clients"
      onSelect={(next) => {
        if (next === "projects") openProjects();
      }}
      role="tab"
    />
  );
  return <ClientsSides {...props} header={props.inline ? null : header} clients={clients} />;
}

/** The clients themselves, both sides, once the host has said whether prospects live elsewhere. */
function ClientsSides({
  clients: shown,
  ...props
}: ListProps &
  SpaceChromeProps & {
    readonly header: React.ReactNode | null;
    readonly clients: ClientsShowing;
  }) {
  const { showing, held, me } = shown;
  if (shown.prospectsHome === null && !props.stale) {
    if (props.inline) return <KinWorkRowSkeletons />;
    return (
      <ClientsLoading
        environmentId={props.environmentId}
        title={props.title ?? shown.named(KIN_CLIENTS_WORDS.title)}
        menu={shown.menuFor("mine")}
        extraMenus={props.extraMenus}
        header={props.header}
        listHeader={props.listHeader}
        listFooter={props.listFooter}
        onBack={props.onBack}
        onRefresh={() => {
          refreshKinWorkLive(props);
          props.onRefresh?.();
        }}
      />
    );
  }
  const key = `clients:${shown.prospectsElsewhere ? "elsewhere" : "here"}:${showing.clients.show}:${showing.clients.cameFrom ?? ""}:${showing.clients.tag ?? ""}`;
  const clients: ClientsProps = {
    ...props,
    menuFor: shown.menuFor,
    exportFor: shown.exportFor,
    prospectsElsewhere: shown.prospectsElsewhere,
    showing: {
      show: showing.clients.show,
      lookedAfter: "anyone",
      ...(showing.clients.cameFrom == null ? {} : { cameFrom: showing.clients.cameFrom }),
      ...(showing.clients.tag == null ? {} : { tag: showing.clients.tag }),
      text: "",
    } satisfies KinClientsFilter,
    side: shown.side,
    remembered: held === null ? null : kinClientsSide(held.lookedAfter, me),
    onSide: shown.onSide,
    canAdd: shown.seesClients,
  };
  return me === null ? (
    <ClientsEveryone key={key} {...clients} />
  ) : (
    <ClientsBoth key={key} {...clients} me={me} />
  );
}

/** Standalone Projects home for Spaces: Open/Done/Dropped views, grouped by client, plus project-only members. */
export function KinProjectsHome(
  props: ListProps &
    SpaceChromeProps & {
      readonly party?: KinWorkRef | null | undefined;
      readonly projectOnly?: boolean | undefined;
    },
) {
  const named = useKinSectionNamed(props.environmentId);
  const [view, setView] = useState<KinProjectsFilter["view"]>("open");
  const menu = showMenu(
    "projects",
    { clients: { show: "open", lookedAfter: "anyone" }, view },
    (next) => setView(next.view),
    false,
    { tags: [], cameFrom: [] },
    named,
    false,
  );
  return (
    <ProjectsView
      key={`projects:${view}:${props.projectOnly ? "member" : "clients"}:${props.party?.key ?? ""}`}
      {...props}
      title={props.title ?? KIN_PROJECTS.title}
      menu={menu}
      header={null}
      view={view}
      party={props.projectOnly ? null : (props.party ?? null)}
    />
  );
}

type ViewProps = ListProps &
  SpaceChromeProps & {
    readonly menu: AppBarMenu;
    readonly header: React.ReactNode | null;
  };

type ClientsProps = Omit<ViewProps, "menu"> & {
  readonly menuFor: (shown: KinMineSide) => AppBarMenu;
  readonly exportFor: (shown: KinMineSide) => AppBarAction | null;
  readonly prospectsElsewhere: boolean;
  /** Which clients, whoever looks after them. */
  readonly showing: KinClientsFilter;
  readonly side: KinMineSide | null;
  readonly remembered: KinMineSide | null;
  readonly onSide: (side: KinMineSide) => void;
  /** The owner level adds clients; a teammate with Clients on adds prospects. */
  readonly canAdd: boolean;
};

type ClientsList = ReturnType<typeof useKinClientsList>;

/** Both sides read at once, so each shows its count and the switch moves without a wait. */
function ClientsBoth(props: ClientsProps & { readonly me: KinPersonId }) {
  const seq = props.stale ? null : kinWorkListsMoved(props.live, KIN_WORK_CRM_LISTS);
  const elsewhere = { prospectsElsewhere: props.prospectsElsewhere };
  const mine = useKinClientsList(
    props,
    seq,
    {
      ...props.showing,
      lookedAfter: { _tag: "person", personId: props.me },
    },
    elsewhere,
  );
  const everyone = useKinClientsList(props, seq, props.showing, elsewhere);
  return <ClientsView {...props} mine={mine} everyone={everyone} />;
}

/** Until the host says who the viewer is, there is no Mine to show. */
function ClientsEveryone(props: ClientsProps) {
  const everyone = useKinClientsList(
    props,
    props.stale ? null : kinWorkListsMoved(props.live, KIN_WORK_CRM_LISTS),
    props.showing,
    { prospectsElsewhere: props.prospectsElsewhere },
  );
  return <ClientsView {...props} mine={null} everyone={everyone} />;
}

/** Projects' New project, for a viewer who may create one and reaches clients. */
export function useKinProjectsAdd(target: KinWorkTarget, party: KinWorkRef | null = null) {
  const navigation = useNavigation();
  const { environmentId, orgId } = target;
  const canCreate = useAtomValue(kinClient.workProjectCreate.permissionAtom(environmentId));
  const reachesClients = useKinOpensClients(environmentId);
  return canCreate && reachesClients
    ? {
        label: KIN_PROJECTS.add,
        same: "newProject",
        onPress: () =>
          navigation.navigate("KinProjectForm", {
            environmentId,
            orgId,
            ...(party === null ? {} : { party: party.key, partyName: party.title }),
          }),
      }
    : null;
}

/**
 * Clients' Add: one button, or a menu once a prospect or project is offered beside the client.
 * `addProspect` is what an empty list offers.
 */
export function useKinClientsAdd(target: KinWorkTarget, canAdd: boolean) {
  const KIN_CLIENTS = useKinSectionWords(target.environmentId, KIN_CLIENTS_WORDS);
  const named = useKinSectionNamed(target.environmentId);
  const navigation = useNavigation();
  const { environmentId, orgId } = target;
  const scope = useKinViewerScope(environmentId);
  const prospects = useKinProspectsShown(target);
  const canCreateClient = useAtomValue(kinClient.workClientCreate.permissionAtom(environmentId));
  const project = useKinProjectsAdd(target);
  const canAddClient = canAdd && canCreateClient;
  const canImport = useAtomValue(kinClient.importApply.permissionAtom(environmentId));
  const bring: AppBarAction | null =
    canAdd && canImport
      ? {
          accessibilityLabel: KIN_IMPORT.entry,
          icon: "tray.and.arrow.down",
          onPress: () => navigation.navigate("KinImport", { environmentId, orgId }),
        }
      : null;
  const addItems: ReadonlyArray<Extract<AppBarMenuItem, { readonly onPress: () => void }>> = [
    ...(canAddClient
      ? [
          {
            id: scope.all ? "newClient" : "newProspect",
            title: scope.all ? KIN_CLIENTS.add : KIN_CLIENTS.addProspect,
            onPress: () =>
              navigation.navigate("KinClientForm", {
                environmentId,
                orgId,
                ...(scope.all ? {} : { prospect: true }),
              }),
          },
          ...(scope.all && prospects
            ? [
                {
                  id: "newProspect",
                  title: named(KIN_WORK_FORM_COPY.party.prospectTitle),
                  onPress: () =>
                    navigation.navigate("KinClientForm", {
                      environmentId,
                      orgId,
                      prospect: true,
                    }),
                },
              ]
            : []),
        ]
      : []),
    ...(project === null
      ? []
      : [{ id: "newProject", title: project.label, onPress: project.onPress }]),
  ];
  const onlyAdd = addItems.length === 1 ? addItems[0]! : null;
  const add =
    onlyAdd === null ? null : { label: onlyAdd.title, same: onlyAdd.id, onPress: onlyAdd.onPress };
  const addMenu: AppBarMenu | null =
    addItems.length > 1
      ? { title: KIN_WORK_HOME.add, icon: "plus" as const, primary: true, items: addItems }
      : null;
  // A company without prospects is offered a client; a teammate only ever adds a prospect.
  const addProspect = !canAddClient
    ? null
    : !prospects && scope.all
      ? {
          label: KIN_CLIENTS.add,
          onPress: () => navigation.navigate("KinClientForm", { environmentId, orgId }),
        }
      : {
          label: KIN_CLIENTS.addProspect,
          onPress: () =>
            navigation.navigate("KinClientForm", { environmentId, orgId, prospect: true }),
        };
  return { add, addMenu, addProspect, bring };
}

/** Keep the last chosen scope for Export even when the directory itself isn't on the page. */
export function useKinUnlistedClients(props: ListProps) {
  const clients = useClientsShowing(props, "clients");
  const { add, addMenu, bring } = useKinClientsAdd(props, clients.seesClients);
  const share = clients.prospectsHome === null ? null : clients.exportFor(null);
  return { add, addMenu, bring, share };
}

const clientsCount = (list: ClientsList | null) =>
  list === null || list.state.total === null ? null : { n: list.state.total };

function ClientsView(
  props: ClientsProps & { readonly mine: ClientsList | null; readonly everyone: ClientsList },
) {
  const KIN_CLIENTS = useKinSectionWords(props.environmentId, KIN_CLIENTS_WORDS);
  const named = useKinSectionNamed(props.environmentId);
  const openRecord = useKinWorkLink();
  const { environmentId, orgId } = props;
  const scope = useKinViewerScope(environmentId);
  const now = new Date(kinHostNowMs(useNowMinuteMs(), props.live.summary));
  const counts = { mine: clientsCount(props.mine), everyone: clientsCount(props.everyone) };
  // A Mine that can't be read opens nothing of its own: the list opens on Everyone.
  const opens =
    props.side ??
    kinMineOpens(
      props.remembered,
      props.mine === null
        ? { n: 0 }
        : (counts.mine ?? (props.mine.state.loading ? null : { n: 0 })),
    );
  // While Mine's count decides the side, its own read shows as loading.
  const { state, list } = opens === "everyone" || props.mine === null ? props.everyone : props.mine;
  const { filter } = state;
  // Both sides search alike, so each count says where the matches are.
  const searchBoth = (text: string) => {
    for (const side of [props.mine, props.everyone])
      side?.list.setFilter({ ...side.list.getState().filter, text });
  };
  useKinSpacePageQuery(props.inline, filter.text, searchBoth);
  const prospects = useKinProspectsShown(props);
  const m = useMessages();
  const nothing = kinClientsNothing(
    filter,
    scope,
    props.directory.names.me,
    KIN_MINE.everyone,
    prospects,
    m,
  );
  const { add, addMenu, addProspect, bring } = useKinClientsAdd(props, props.canAdd);
  const openClient = (to: KinRecordKey) =>
    openRecord("KinClient", { environmentId, orgId, party: to });
  return (
    <NamedList
      inline={props.inline}
      environmentId={environmentId}
      title={props.title ?? KIN_CLIENTS.title}
      menu={kinScopeMenu(
        props.menuFor(opens ?? "mine"),
        props.mine === null ? null : opens,
        counts,
        props.onSide,
      )}
      extraMenus={props.extraMenus}
      subtitle={
        props.mine === null || (props.inline && filter.text.trim() && !state.records.length)
          ? undefined
          : kinMineChoices(counts).find((one) => one.value === opens)?.label
      }
      header={props.header}
      listHeader={props.listHeader}
      listFooter={props.listFooter}
      onBack={props.onBack}
      stale={props.stale || state.stale}
      items={state.records.map((row) => ({
        type: "row" as const,
        id: row.key,
        row: kinClientRow(row, props.directory.names, now, m),
      }))}
      shown={state.records.length}
      state={state}
      list={{
        loadMore: list.loadMore,
        // The counts are read again too: they may be what failed.
        refresh: () => {
          refreshKinWorkLive(props);
          props.mine?.list.refresh();
          props.everyone.list.refresh();
          props.onRefresh?.();
        },
      }}
      extra={state}
      search={{
        text: filter.text,
        placeholder: kinClientsSearchLabel(KIN_CLIENTS.search, filter.text, state.total),
      }}
      onSearch={searchBoth}
      nothing={
        props.inline && filter.text.trim() ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {nothing.title}
          </Text>
        ) : (
          <EmptyState
            variant="plain"
            title={nothing.title}
            detail={nothing.detail}
            {...(nothing.offerNew && addProspect !== null
              ? {
                  action: (
                    <Button
                      tone="primary"
                      label={addProspect.label}
                      onPress={addProspect.onPress}
                    />
                  ),
                }
              : {})}
          />
        )
      }
      add={add}
      addMenu={addMenu}
      bring={bring}
      share={props.exportFor(opens ?? "mine")}
      loading={named("Loading clients")}
      loadFailed={KIN_CLIENTS.loadFailed}
      onOpen={openClient}
      onOpenClient={openClient}
    />
  );
}

type ProjectsViewProps = ViewProps & {
  readonly view: KinProjectsFilter["view"];
  readonly party: KinWorkRef | null;
  readonly projectOnly?: boolean | undefined;
};

/**
 * Projects under their client. A project-only member reads theirs without Clients, so nothing here
 * opens a client or tells of its last contact.
 */
function ProjectsView(props: ProjectsViewProps) {
  const opensClients = props.projectOnly !== true;
  const { state, list } = useKinProjectsList(
    props,
    props.stale ? null : kinWorkListsMoved(props.live, KIN_WORK_CRM_LISTS),
    props.view,
    true,
    opensClients ? props.party : null,
    !opensClients,
  );
  const KIN_CLIENTS = useKinSectionWords(props.environmentId, KIN_CLIENTS_WORDS);
  const openRecord = useKinWorkLink();
  const { environmentId, orgId } = props;
  const add = useKinProjectsAdd(props);
  const scope = useKinViewerScope(environmentId);
  const now = new Date(kinHostNowMs(useNowMinuteMs(), props.live.summary));
  const { filter } = state;
  useKinSpacePageQuery(props.inline, filter.text, (text) =>
    list.setFilter({ ...list.getState().filter, text }),
  );
  const { party } = filter;
  const m = useMessages();
  const items = kinProjectsByClient(state.records, props.directory.names, now, m).flatMap(
    (group): ReadonlyArray<ListItem> => [
      {
        type: "group",
        id: `group:${group.id}`,
        title: group.title,
        party: opensClients ? group.party : null,
        count: kinProjectsGroupCount(group, state.more),
      },
      ...group.rows.map((row): ListItem => ({
        type: "row",
        id: row.key,
        row: !opensClients && row.risk?.opensClient ? { ...row, risk: null } : row,
      })),
    ],
  );
  const partyChip =
    party === undefined ? null : (
      <View className="flex-row">
        <Chip
          label={party.title}
          selected
          trailingIcon="xmark"
          accessibilityLabel={`Showing ${party.title}. ${KIN_WORK_HOME.clearFilter}`}
          onPress={() => list.setFilter({ view: filter.view, text: filter.text })}
        />
      </View>
    );
  const nothing = kinProjectsNothing(filter, scope);
  return (
    <NamedList
      inline={props.inline}
      end={kinProjectsEnd(filter, state.records.length, state.more)}
      environmentId={environmentId}
      title={props.title ?? KIN_CLIENTS.title}
      menu={props.menu}
      extraMenus={props.extraMenus}
      header={
        props.header == null ? null : partyChip === null ? (
          props.header
        ) : (
          <View className="gap-3">
            {props.header}
            {partyChip}
          </View>
        )
      }
      listHeader={
        props.header == null && (props.listHeader != null || partyChip !== null) ? (
          <>
            {props.listHeader}
            {partyChip}
          </>
        ) : (
          props.listHeader
        )
      }
      listFooter={props.listFooter}
      onBack={props.onBack}
      stale={props.stale || state.stale}
      items={items}
      shown={state.records.length}
      state={state}
      list={{
        loadMore: list.loadMore,
        // The counts are read again too: they may be what failed.
        refresh: () => {
          refreshKinWorkLive(props);
          list.refresh();
          props.onRefresh?.();
        },
      }}
      extra={state}
      search={{ text: filter.text, placeholder: KIN_PROJECTS.search }}
      onSearch={(text) => list.setFilter({ ...filter, text })}
      nothing={
        props.header == null && !(props.inline && filter.text.trim()) ? (
          <EmptyState
            variant="plain"
            title={nothing.title}
            detail={nothing.detail}
            {...(nothing.offerNew && add !== null
              ? { action: <Button tone="primary" label={add.label} onPress={add.onPress} /> }
              : {})}
          />
        ) : (
          <Text textRole="body" className="px-1 text-foreground-muted">
            {nothing.title}
          </Text>
        )
      }
      add={add}
      loading="Loading projects"
      loadFailed={KIN_PROJECTS.loadFailed}
      onOpen={(project) => openRecord("KinProject", { environmentId, orgId, project })}
      onOpenRisk={(risk) =>
        risk.opensClient
          ? opensClients
            ? openRecord("KinClient", { environmentId, orgId, party: risk.key })
            : undefined
          : openRecord("KinWorkItem", { environmentId, orgId, task: risk.key })
      }
      onOpenClient={(party) =>
        opensClients ? openRecord("KinClient", { environmentId, orgId, party }) : undefined
      }
    />
  );
}
