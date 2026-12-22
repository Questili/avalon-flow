import { useMessages } from "gt-react-native";
import { AVALON_IMPORT } from "@t3tools/client-runtime/avalon/avalonImport";
import {
  useAvalonClientsStart,
  useAvalonOpensClients,
  useAvalonSeesClients,
  useAvalonViewerScope,
} from "./state/avalonChatOnly";
import { useAvalonSectionOn } from "./state/useAvalonShell";
import { AVALON_MORE_FAILED, AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { LegendList } from "@legendapp/list/react-native";
import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import {
  AVALON_CLIENTS as AVALON_CLIENTS_WORDS,
  AVALON_MINE,
  avalonClientsSide,
  avalonMineChoices,
  avalonMineOpens,
  avalonMineOwner,
  type AvalonMineSide,
  avalonClientsShowChoices,
  avalonClientsTabs,
  avalonClientsTabShown,
  AVALON_PROJECTS,
  AVALON_PROJECT_VIEWS,
  avalonClientRow,
  avalonClientsSearchLabel,
  avalonClientsChosenAtom,
  avalonClientsChosenKey,
  avalonClientsNothing,
  type AvalonClientsFilter,
  avalonProjectsByClient,
  avalonProjectsEnd,
  avalonProjectsGroupCount,
  avalonProjectsNothing,
  type AvalonClientsTab,
  type AvalonHealthView,
  type AvalonProjectsFilter,
  type AvalonProjectRowView,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  avalonInitials,
  avalonInitialsFontSize,
  avalonInitialsTone,
} from "@t3tools/client-runtime/avalon/avalonFaces";
import { AVALON_WORK_FORM_COPY } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { AVALON_WORK_HOME } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonListShown } from "@t3tools/client-runtime/avalon/avalonWorkList";
import {
  AVALON_WORK_CRM_LISTS,
  avalonWorkListsMark,
  type AvalonWorkLive,
} from "@t3tools/client-runtime/avalon/avalonWorkStream";
import { avalonWorkOffline, type AvalonWorkRef } from "@t3tools/client-runtime/avalon/avalonWork";
import type {
  EnvironmentId,
  AvalonPersonId,
  AvalonRecordKey,
  AvalonSpaceId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppBar } from "./components/AvalonAppBar";
import {
  AvalonSpaceInlineBar,
  AvalonSpaceInlineContent,
  AvalonSpaceInlineList,
} from "./AvalonSpaceInline";
import { useAvalonSpacePageQuery } from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonSegmentedControl } from "./components/AvalonSegmentedControl";
import { cn } from "../../lib/cn";
import { avalonHostNowMs } from "@t3tools/client-runtime/avalon/avalonNow";
import { useNowMinuteMs } from "../../lib/clock";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  avalonTabActions,
  avalonTabBar,
  useAvalonTab,
  avalonTabFoot,
} from "./components/AvalonTab";
import { AvalonScrollView, useAvalonBottomInset } from "./components/AvalonScrollView";
import { useAvalonListPull } from "./components/useAvalonListPull";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonWorkRowSkeletons } from "./components/AvalonSkeletons";
import { AvalonWorkPrivateMark, AvalonWorkStaleNotice } from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import { avalonHomeTabAtom } from "./state/avalonHomeTab";
import { avalonBarAtom } from "./state/useAvalonBar";
import {
  useAvalonProspectsHome,
  useAvalonProspectsShown,
  useAvalonSpaces,
} from "./state/useAvalonSpaces";
import { useAvalonWorkLink } from "./state/avalonWorkLink";
import {
  refreshAvalonWorkLive,
  useAvalonClientsList,
  useAvalonProjectsList,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { useAvalonHostAt } from "./state/useAvalonHost";
import { avalonBarOneAdd } from "./avalonBarAdds";
import { AvalonDealsView, AvalonListPinned, avalonScopeMenu } from "./AvalonDealsList";
import { avalonLines, useAvalonTextGrows } from "./components/avalonTextGrows";
import {
  useAvalonSectionNamed,
  useAvalonSectionWords,
  useAvalonShell,
} from "./state/useAvalonShell";
import { avalonSectionNamedWords } from "@t3tools/client-runtime/avalon/avalonShell";

const HEALTH_TONE: Record<AvalonHealthView["tone"], string> = {
  good: "text-foreground-muted",
  warning: "text-foreground",
  bad: "text-danger-foreground",
};

/** How a project is going, in a word. Computed by the server, never set here. */
export function AvalonWorkHealthWord(props: { readonly health: AvalonHealthView }) {
  return (
    <Text textRole="footnote" className={cn("font-t3-medium", HEALTH_TONE[props.health.tone])}>
      {props.health.label}
    </Text>
  );
}

interface NamedRow {
  readonly key: AvalonRecordKey;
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
  readonly health?: AvalonHealthView | null;
  readonly risk?: AvalonProjectRowView["risk"];
  readonly private: boolean;
  readonly accessibilityLabel: string;
}

/** A client or a project as a row that opens it. */
export function AvalonWorkNamedRow(props: {
  readonly row: NamedRow;
  readonly onOpenRisk?: ((risk: NonNullable<AvalonProjectRowView["risk"]>) => void) | undefined;
  readonly onPress: () => void;
  /** Inside a rounded section the divider keeps to the section's edges. */
  readonly inset?: boolean;
}) {
  const grows = useAvalonTextGrows();
  const { row } = props;
  const { risk } = row;
  const letters = avalonInitials(row.name);
  const body = (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={row.accessibilityLabel}
        onPress={props.onPress}
        className={cn(
          "min-h-16 flex-row items-center gap-3 py-3 active:opacity-60",
          props.inset ? "px-4" : "px-4",
        )}
      >
        {props.inset ? null : (
          <View
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            className="items-center justify-center rounded-full"
            style={{
              width: 36,
              height: 36,
              backgroundColor: avalonInitialsTone(row.key),
            }}
          >
            <Text
              allowFontScaling={false}
              numberOfLines={1}
              className="font-t3-bold text-white"
              style={{ fontSize: avalonInitialsFontSize(letters, 36), lineHeight: 36 }}
            >
              {letters}
            </Text>
          </View>
        )}
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <Text
              textRole="body"
              numberOfLines={avalonLines(2, grows)}
              className="min-w-0 shrink font-t3-medium text-foreground"
            >
              {row.name}
            </Text>
            {row.private ? <AvalonWorkPrivateMark label="" /> : null}
          </View>
          {row.mark == null && row.line === "" ? null : (
            <Text
              textRole="footnote"
              numberOfLines={avalonLines(1, grows)}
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
              numberOfLines={avalonLines(1, grows)}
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
          <AvalonWorkHealthWord health={row.health} />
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
          className="min-h-11 justify-center px-4 active:opacity-60"
        >
          <Text textRole="footnote" className="text-primary-text">
            {risk.label}
          </Text>
        </Pressable>
      )}
    </>
  );
  if (props.inset) {
    return (
      <>
        {body}
        <View className="ml-4 h-px bg-border-subtle" />
      </>
    );
  }
  return (
    <View className="mx-4 mb-2 overflow-hidden rounded-2xl border-continuous bg-grouped-card">
      {body}
    </View>
  );
}

type ListProps = AvalonWorkTarget & {
  readonly live: AvalonWorkLive;
  readonly stale: boolean;
  readonly directory: AvalonWorkDirectory;
};

type ListItem =
  | { readonly type: "row"; readonly id: string; readonly row: NamedRow }
  | {
      readonly type: "group";
      readonly id: string;
      readonly title: string;
      /** The client the heading opens; null for projects not for a client. */
      readonly party: AvalonRecordKey | null;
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
  readonly onOpen: (key: AvalonRecordKey) => void;
  readonly onOpenClient: (key: AvalonRecordKey) => void;
  readonly onOpenRisk?: (risk: NonNullable<AvalonProjectRowView["risk"]>) => void;
  /** Said under the last row once everything has come. */
  readonly end?: string | null;
}) {
  const m = useMessages();
  const shell = useAvalonShell(props.environmentId);
  const named = <Words extends object>(words: Words) => avalonSectionNamedWords(shell, words);
  const navigation = useNavigation();
  const tab = useAvalonTab();
  const bottomInset = useAvalonBottomInset();
  const { state, list, add, items } = props;
  const pull = useAvalonListPull(state.loading || state.refreshing, list.refresh);
  const shown = avalonListShown(state, avalonHostLink(useAvalonHostAt(props.environmentId)));
  const inline = props.inline;
  const Bar = inline ? AvalonSpaceInlineBar : AppBar;
  const Content = inline ? AvalonSpaceInlineContent : ScreenContent;
  const List = inline ? AvalonSpaceInlineList<ListItem> : LegendList<ListItem>;
  const bar = avalonBarOneAdd({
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
        actions={avalonTabActions(inline ? null : tab, bar.actions)}
        menus={bar.menus}
        {...avalonTabBar(tab, {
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
        {props.header == null ? null : <AvalonListPinned>{props.header}</AvalonListPinned>}
        <List
          renderScrollComponent={NativeScrollView}
          {...pull}
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingBottom: tab === null ? 96 + bottomInset : avalonTabFoot(tab.bottomClearance),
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
                    <AvalonWorkStaleNotice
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
                <EmptyState variant="plain" {...named(avalonWorkOffline("clients"))} />
              ) : shown === "loading" ? (
                <AvalonLoading
                  label={props.loading}
                  onRetry={list.refresh}
                  skeleton={<AvalonWorkRowSkeletons />}
                />
              ) : shown === "failed" ? (
                <AvalonLoadFailed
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
                      ? m(AVALON_MORE_FAILED)
                      : `Showing ${props.shown} of ${state.total ?? props.shown}`}
                  </Text>
                  <Button
                    tone="secondary"
                    size="compact"
                    label={state.moreFailed ? m(AVALON_RETRY) : "Show more"}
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
              <AvalonProjectsGroupHeading item={item} onOpen={props.onOpenClient} />
            ) : (
              <AvalonWorkNamedRow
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
function AvalonProjectsGroupHeading(props: {
  readonly item: Extract<ListItem, { readonly type: "group" }>;
  readonly onOpen: (key: AvalonRecordKey) => void;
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
 * Avalon, so someone signing in after another on this phone starts on their own.
 */
const avalonClientsTabAtom = Atom.family((_viewer: string) =>
  Atom.make<AvalonClientsTab>("clients").pipe(Atom.keepAlive),
);

type Showing = {
  readonly clients: Omit<AvalonClientsFilter, "text">;
  readonly view: AvalonProjectsFilter["view"];
};

/** Which clients to show. */
function clientsMenu(
  showing: Showing,
  onShow: (showing: Showing) => void,
  seesClients: boolean,
  named: (text: string) => string,
  prospects: boolean,
): AppBarMenu["items"] {
  const { clients } = showing;
  return [
    {
      id: "show",
      title: "",
      inline: true,
      items: avalonClientsShowChoices(seesClients, prospects).map((one) => ({
        id: `show:${one.id}`,
        title: named(one.label),
        selected: clients.show === one.id,
        onPress: () => onShow({ ...showing, clients: { ...clients, show: one.id } }),
      })),
    },
  ];
}

/** The Show menu holds the states of whichever of Clients and Projects is showing. */
function showMenu(
  tab: AvalonClientsTab,
  showing: Showing,
  onShow: (showing: Showing) => void,
  seesClients: boolean,
  named: (text: string) => string,
  prospects: boolean,
): AppBarMenu {
  return {
    title: AVALON_WORK_HOME.show,
    icon: "line.3.horizontal.decrease.circle",
    items:
      tab === "clients"
        ? clientsMenu(showing, onShow, seesClients, named, prospects)
        : AVALON_PROJECT_VIEWS.map((view) => ({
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
  const named = useAvalonSectionNamed(props.environmentId);
  const navigation = useNavigation();
  const tab = useAvalonTab();
  const extraMenus = (props.extraMenus ?? []).filter((menu) => menu.items.length > 0);
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={props.title}
        menus={[props.menu, ...extraMenus]}
        {...(tab
          ? { actions: avalonTabActions(tab, []) }
          : { onBack: props.onBack ?? (() => navigation.goBack()) })}
      />
      <ScreenContent surface="screen">
        {props.header == null ? null : <AvalonListPinned>{props.header}</AvalonListPinned>}
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: avalonTabFoot(tab?.bottomClearance ?? 0),
            gap: 20,
          }}
        >
          {props.listHeader}
          <AvalonLoading
            label={named("Loading clients")}
            onRetry={props.onRefresh}
            skeleton={<AvalonWorkRowSkeletons />}
          />
          {props.listFooter}
        </AvalonScrollView>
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
function useClientsShowing(props: ListProps, tab: AvalonClientsTab) {
  const named = useAvalonSectionNamed(props.environmentId);
  const { me } = props.directory.names;
  const start = useAvalonClientsStart(props.environmentId);
  const seesClients = useAvalonSeesClients(props.environmentId) === true;
  const chosen = avalonClientsChosenAtom(avalonClientsChosenKey(props.environmentId, me));
  const [held] = useState(() => appAtomRegistry.get(chosen));
  const [showing, setShown] = useState<Showing>(() => ({
    clients: held ?? { show: start.show, lookedAfter: "anyone" },
    view: "open",
  }));
  // The side picked here; until then the list opens as `avalonMineOpens` says.
  const [side, setSide] = useState<AvalonMineSide | null>(null);
  const lookedAfterOf = (shown: AvalonMineSide): AvalonClientsFilter["lookedAfter"] =>
    shown === "mine" ? (avalonMineOwner(me) ?? "anyone") : "anyone";
  const setShowing = (next: Showing) => {
    if (next.clients !== showing.clients) appAtomRegistry.set(chosen, next.clients);
    setShown(next);
  };
  const prospects = useAvalonProspectsShown(props);
  const prospectsHome = useAvalonProspectsHome(props);
  const prospectsElsewhere = prospectsHome === true;
  // Whatever changes, the side shown is kept with it.
  const clientsOf = (shown: AvalonMineSide) =>
    tab === "clients" ? { ...showing.clients, lookedAfter: lookedAfterOf(shown) } : showing.clients;
  const menuFor = (shown: AvalonMineSide) =>
    showMenu(
      tab,
      { ...showing, clients: clientsOf(shown) },
      setShowing,
      seesClients,
      named,
      prospects,
    );
  const onSide = (next: AvalonMineSide) => {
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
  };
}

/** Clients, or their projects grouped under them, one segment at a time. */
export function AvalonClientsList(
  props: ListProps & {
    readonly projects: boolean;
    readonly searchDeals?: boolean;
    /** Projects start narrowed to this client, as its page's "All N projects" asks. */
    readonly party?: AvalonWorkRef | null;
    readonly renderProspects?: (props: {
      readonly space: AvalonSpaceId;
      readonly title: string;
      readonly header: React.ReactNode;
    }) => React.ReactNode;
  },
) {
  const named = useAvalonSectionNamed(props.environmentId);
  const { me } = props.directory.names;
  const remembered = avalonClientsTabAtom(JSON.stringify([props.environmentId, props.orgId, me]));
  const [asked, setTab] = useState<AvalonClientsTab>(() =>
    props.projects ? "projects" : appAtomRegistry.get(remembered),
  );
  const seesClients = useAvalonSeesClients(props.environmentId) === true;
  // Deals are for someone with Clients on, while the company runs deals; the segment they last
  // chose may no longer be theirs.
  const dealsOn = useAvalonSectionOn(props.environmentId, "deals");
  const seesDeals = seesClients && dealsOn;
  const prospectSpace = useAvalonSpaces(props).find((space) => space.id === "prospects");
  // The old Deals segment and the Prospects space are the same destination. A host
  // without that space still needs Deals so someone can make the first one.
  const sales = seesClients && prospectSpace !== undefined && props.renderProspects !== undefined;
  const tab = avalonClientsTabShown(asked, seesDeals || sales);
  const clients = useClientsShowing(props, tab);
  const options = avalonClientsTabs(seesDeals || sales).map((one) => ({
    value: one.id,
    label: one.id === "deals" && sales ? prospectSpace.name : named(one.label),
  }));
  const header = (
    <AvalonSegmentedControl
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
      <AvalonDealsView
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
      title: named(AVALON_CLIENTS_WORDS.title),
      header,
    });
  if (tab === "deals")
    return (
      <AvalonDealsView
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
export function AvalonClientsHome(props: ListProps & SpaceChromeProps) {
  const navigation = useNavigation();
  const tab = useAvalonTab();
  const clients = useClientsShowing(props, "clients");
  const projectsSpace = useAvalonSpaces(props).find(
    (space) => space.id === "projects" && !space.archived,
  );
  const openProjects = () => {
    if (tab !== null && appAtomRegistry.get(avalonBarAtom(props)).tabs.includes("space:projects")) {
      appAtomRegistry.set(avalonHomeTabAtom, { tab: "space:projects" });
      return;
    }
    if (projectsSpace !== undefined) {
      navigation.dispatch(
        StackActions.push("AvalonSpace", {
          environmentId: String(props.environmentId),
          orgId: String(props.orgId),
          space: "projects",
        }),
      );
      return;
    }
    navigation.dispatch(
      StackActions.push("AvalonWork", {
        environmentId: String(props.environmentId),
        orgId: String(props.orgId),
        show: "projects",
      }),
    );
  };
  const header = (
    <AvalonSegmentedControl
      options={avalonClientsTabs(false).map((one) => ({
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
    if (props.inline) return <AvalonWorkRowSkeletons />;
    return (
      <ClientsLoading
        environmentId={props.environmentId}
        title={props.title ?? shown.named(AVALON_CLIENTS_WORDS.title)}
        menu={shown.menuFor("mine")}
        extraMenus={props.extraMenus}
        header={props.header}
        listHeader={props.listHeader}
        listFooter={props.listFooter}
        onBack={props.onBack}
        onRefresh={() => {
          refreshAvalonWorkLive(props);
          props.onRefresh?.();
        }}
      />
    );
  }
  const key = `clients:${shown.prospectsElsewhere ? "elsewhere" : "here"}:${showing.clients.show}:${showing.clients.cameFrom ?? ""}:${showing.clients.tag ?? ""}`;
  const clients: ClientsProps = {
    ...props,
    menuFor: shown.menuFor,
    prospectsElsewhere: shown.prospectsElsewhere,
    showing: {
      show: showing.clients.show,
      lookedAfter: "anyone",
      ...(showing.clients.cameFrom == null ? {} : { cameFrom: showing.clients.cameFrom }),
      ...(showing.clients.tag == null ? {} : { tag: showing.clients.tag }),
      text: "",
    } satisfies AvalonClientsFilter,
    side: shown.side,
    remembered: held === null ? null : avalonClientsSide(held.lookedAfter, me),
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
export function AvalonProjectsHome(
  props: ListProps &
    SpaceChromeProps & {
      readonly party?: AvalonWorkRef | null | undefined;
      readonly projectOnly?: boolean | undefined;
    },
) {
  const named = useAvalonSectionNamed(props.environmentId);
  const [view, setView] = useState<AvalonProjectsFilter["view"]>("open");
  const menu = showMenu(
    "projects",
    { clients: { show: "open", lookedAfter: "anyone" }, view },
    (next) => setView(next.view),
    false,
    named,
    false,
  );
  return (
    <ProjectsView
      key={`projects:${view}:${props.projectOnly ? "member" : "clients"}:${props.party?.key ?? ""}`}
      {...props}
      title={props.title ?? AVALON_PROJECTS.title}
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
  readonly menuFor: (shown: AvalonMineSide) => AppBarMenu;
  readonly prospectsElsewhere: boolean;
  /** Which clients, whoever looks after them. */
  readonly showing: AvalonClientsFilter;
  readonly side: AvalonMineSide | null;
  readonly remembered: AvalonMineSide | null;
  readonly onSide: (side: AvalonMineSide) => void;
  /** The owner level adds clients; a teammate with Clients on adds prospects. */
  readonly canAdd: boolean;
};

type ClientsList = ReturnType<typeof useAvalonClientsList>;

/** Both sides read at once, so each shows its count and the switch moves without a wait. */
function ClientsBoth(props: ClientsProps & { readonly me: AvalonPersonId }) {
  const mark = props.stale ? null : avalonWorkListsMark(props.live, AVALON_WORK_CRM_LISTS);
  const elsewhere = { prospectsElsewhere: props.prospectsElsewhere };
  const mine = useAvalonClientsList(
    props,
    mark,
    {
      ...props.showing,
      lookedAfter: { _tag: "person", personId: props.me },
    },
    elsewhere,
  );
  const everyone = useAvalonClientsList(props, mark, props.showing, elsewhere);
  return <ClientsView {...props} mine={mine} everyone={everyone} />;
}

/** Until the host says who the viewer is, there is no Mine to show. */
function ClientsEveryone(props: ClientsProps) {
  const everyone = useAvalonClientsList(
    props,
    props.stale ? null : avalonWorkListsMark(props.live, AVALON_WORK_CRM_LISTS),
    props.showing,
    { prospectsElsewhere: props.prospectsElsewhere },
  );
  return <ClientsView {...props} mine={null} everyone={everyone} />;
}

/** Projects' New project, for a viewer who may create one and reaches clients. */
export function useAvalonProjectsAdd(target: AvalonWorkTarget, party: AvalonWorkRef | null = null) {
  const navigation = useNavigation();
  const { environmentId, orgId } = target;
  const canCreate = useAtomValue(avalonClient.workProjectCreate.permissionAtom(environmentId));
  const reachesClients = useAvalonOpensClients(environmentId);
  return canCreate && reachesClients
    ? {
        label: AVALON_PROJECTS.add,
        same: "newProject",
        onPress: () =>
          navigation.navigate("AvalonProjectForm", {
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
export function useAvalonClientsAdd(target: AvalonWorkTarget, canAdd: boolean) {
  const AVALON_CLIENTS = useAvalonSectionWords(target.environmentId, AVALON_CLIENTS_WORDS);
  const named = useAvalonSectionNamed(target.environmentId);
  const navigation = useNavigation();
  const { environmentId, orgId } = target;
  const scope = useAvalonViewerScope(environmentId);
  const prospects = useAvalonProspectsShown(target);
  const canCreateClient = useAtomValue(avalonClient.workClientCreate.permissionAtom(environmentId));
  const project = useAvalonProjectsAdd(target);
  const canAddClient = canAdd && canCreateClient;
  const canImport = useAtomValue(avalonClient.importApply.permissionAtom(environmentId));
  const bring: AppBarAction | null =
    canAdd && canImport
      ? {
          accessibilityLabel: AVALON_IMPORT.entry,
          icon: "tray.and.arrow.down",
          onPress: () => navigation.navigate("AvalonImport", { environmentId, orgId }),
        }
      : null;
  const addItems: ReadonlyArray<Extract<AppBarMenuItem, { readonly onPress: () => void }>> = [
    ...(canAddClient
      ? [
          {
            id: scope.all ? "newClient" : "newProspect",
            title: scope.all ? AVALON_CLIENTS.add : AVALON_CLIENTS.addProspect,
            onPress: () =>
              navigation.navigate("AvalonClientForm", {
                environmentId,
                orgId,
                ...(scope.all ? {} : { prospect: true }),
              }),
          },
          ...(scope.all && prospects
            ? [
                {
                  id: "newProspect",
                  title: named(AVALON_WORK_FORM_COPY.party.prospectTitle),
                  onPress: () =>
                    navigation.navigate("AvalonClientForm", {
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
      ? { title: AVALON_WORK_HOME.add, icon: "plus" as const, primary: true, items: addItems }
      : null;
  // A company without prospects is offered a client; a teammate only ever adds a prospect.
  const addProspect = !canAddClient
    ? null
    : !prospects && scope.all
      ? {
          label: AVALON_CLIENTS.add,
          onPress: () => navigation.navigate("AvalonClientForm", { environmentId, orgId }),
        }
      : {
          label: AVALON_CLIENTS.addProspect,
          onPress: () =>
            navigation.navigate("AvalonClientForm", { environmentId, orgId, prospect: true }),
        };
  return { add, addMenu, addProspect, bring };
}

/** Keep the last chosen scope for Export even when the directory itself isn't on the page. */
export function useAvalonUnlistedClients(props: ListProps) {
  const clients = useClientsShowing(props, "clients");
  const { add, addMenu, bring } = useAvalonClientsAdd(props, clients.seesClients);
  return { add, addMenu, bring, share: null };
}

const clientsCount = (list: ClientsList | null) =>
  list === null || list.state.total === null ? null : { n: list.state.total };

function ClientsView(
  props: ClientsProps & { readonly mine: ClientsList | null; readonly everyone: ClientsList },
) {
  const AVALON_CLIENTS = useAvalonSectionWords(props.environmentId, AVALON_CLIENTS_WORDS);
  const named = useAvalonSectionNamed(props.environmentId);
  const openRecord = useAvalonWorkLink();
  const { environmentId, orgId } = props;
  const scope = useAvalonViewerScope(environmentId);
  const now = new Date(avalonHostNowMs(useNowMinuteMs(), props.live.summary));
  const counts = { mine: clientsCount(props.mine), everyone: clientsCount(props.everyone) };
  // A Mine that can't be read opens nothing of its own: the list opens on Everyone.
  const opens =
    props.side ??
    avalonMineOpens(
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
  useAvalonSpacePageQuery(props.inline, filter.text, searchBoth);
  const prospects = useAvalonProspectsShown(props);
  const m = useMessages();
  const nothing = avalonClientsNothing(
    filter,
    scope,
    props.directory.names.me,
    AVALON_MINE.everyone,
    prospects,
    m,
  );
  const { add, addMenu, addProspect, bring } = useAvalonClientsAdd(props, props.canAdd);
  const openClient = (to: AvalonRecordKey) =>
    openRecord("AvalonClient", { environmentId, orgId, party: to });
  return (
    <NamedList
      inline={props.inline}
      environmentId={environmentId}
      title={props.title ?? AVALON_CLIENTS.title}
      menu={avalonScopeMenu(
        props.menuFor(opens ?? "mine"),
        props.mine === null ? null : opens,
        counts,
        props.onSide,
      )}
      extraMenus={props.extraMenus}
      subtitle={
        props.mine === null || (props.inline && filter.text.trim() && !state.records.length)
          ? undefined
          : avalonMineChoices(counts).find((one) => one.value === opens)?.label
      }
      header={props.header}
      listHeader={props.listHeader}
      listFooter={props.listFooter}
      onBack={props.onBack}
      stale={props.stale || state.stale}
      items={state.records.map((row) => ({
        type: "row" as const,
        id: row.key,
        row: avalonClientRow(row, props.directory.names, now, m),
      }))}
      shown={state.records.length}
      state={state}
      list={{
        loadMore: list.loadMore,
        // The counts are read again too: they may be what failed.
        refresh: () => {
          refreshAvalonWorkLive(props);
          props.mine?.list.refresh();
          props.everyone.list.refresh();
          props.onRefresh?.();
        },
      }}
      extra={state}
      search={{
        text: filter.text,
        placeholder: avalonClientsSearchLabel(AVALON_CLIENTS.search, filter.text, state.total),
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
      share={null}
      loading={named("Loading clients")}
      loadFailed={AVALON_CLIENTS.loadFailed}
      onOpen={openClient}
      onOpenClient={openClient}
    />
  );
}

type ProjectsViewProps = ViewProps & {
  readonly view: AvalonProjectsFilter["view"];
  readonly party: AvalonWorkRef | null;
  readonly projectOnly?: boolean | undefined;
};

/**
 * Projects under their client. A project-only member reads theirs without Clients, so nothing here
 * opens a client or tells of its last contact.
 */
function ProjectsView(props: ProjectsViewProps) {
  const opensClients = props.projectOnly !== true;
  const { state, list } = useAvalonProjectsList(
    props,
    props.stale ? null : avalonWorkListsMark(props.live, AVALON_WORK_CRM_LISTS),
    props.view,
    true,
    opensClients ? props.party : null,
    !opensClients,
  );
  const AVALON_CLIENTS = useAvalonSectionWords(props.environmentId, AVALON_CLIENTS_WORDS);
  const openRecord = useAvalonWorkLink();
  const { environmentId, orgId } = props;
  const add = useAvalonProjectsAdd(props);
  const scope = useAvalonViewerScope(environmentId);
  const now = new Date(avalonHostNowMs(useNowMinuteMs(), props.live.summary));
  const { filter } = state;
  useAvalonSpacePageQuery(props.inline, filter.text, (text) =>
    list.setFilter({ ...list.getState().filter, text }),
  );
  const { party } = filter;
  const m = useMessages();
  const items = avalonProjectsByClient(state.records, props.directory.names, now, m).flatMap(
    (group): ReadonlyArray<ListItem> => [
      {
        type: "group",
        id: `group:${group.id}`,
        title: group.title,
        party: opensClients ? group.party : null,
        count: avalonProjectsGroupCount(group, state.more),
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
          accessibilityLabel={`Showing ${party.title}. ${AVALON_WORK_HOME.clearFilter}`}
          onPress={() => list.setFilter({ view: filter.view, text: filter.text })}
        />
      </View>
    );
  const nothing = avalonProjectsNothing(filter, scope);
  return (
    <NamedList
      inline={props.inline}
      end={avalonProjectsEnd(filter, state.records.length, state.more)}
      environmentId={environmentId}
      title={props.title ?? AVALON_CLIENTS.title}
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
          refreshAvalonWorkLive(props);
          list.refresh();
          props.onRefresh?.();
        },
      }}
      extra={state}
      search={{ text: filter.text, placeholder: AVALON_PROJECTS.search }}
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
      loadFailed={AVALON_PROJECTS.loadFailed}
      onOpen={(project) => openRecord("AvalonProject", { environmentId, orgId, project })}
      onOpenRisk={(risk) =>
        risk.opensClient
          ? opensClients
            ? openRecord("AvalonClient", { environmentId, orgId, party: risk.key })
            : undefined
          : openRecord("AvalonWorkItem", { environmentId, orgId, task: risk.key })
      }
      onOpenClient={(party) =>
        opensClients ? openRecord("AvalonClient", { environmentId, orgId, party }) : undefined
      }
    />
  );
}
