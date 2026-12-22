import { msg, useMessages } from "gt-react-native";
import { useAvalonListViewer } from "./state/avalonChatOnly";
import { avalonViewerReachKey } from "@t3tools/client-runtime/avalon/avalonJoin";
import {
  AVALON_MORE_FAILED,
  AVALON_CHECK_CONNECTION,
  AVALON_RETRY,
  avalonFailure,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_CALENDAR,
  avalonCalendarDeviceKey,
  avalonCalendarNotice,
  avalonCalendarSwitchShown,
  type AvalonCalendarRowView,
} from "@t3tools/client-runtime/avalon/avalonCalendar";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { avalonBillsEntry } from "@t3tools/client-runtime/avalon/avalonBills";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_DATES,
  avalonAgendaWindow,
  avalonDatesAgenda,
  avalonDatesMonth,
  avalonMonthWindow,
  avalonOwnerToday,
  avalonShiftMonth,
  type AvalonDatesEntry,
} from "@t3tools/client-runtime/avalon/avalonDates";
import { avalonEntryFacts } from "@t3tools/client-runtime/avalon/avalonAttention";
import {
  AVALON_LIST_WATCH,
  AVALON_LIST_WATCHES_CHANGE,
  AVALON_LISTS,
  avalonListMissing,
  avalonCategoryLabel,
  avalonListChips,
  avalonListColumns,
  avalonListFieldsForViewer,
  avalonListOpenToTeam,
  avalonListOffersClients,
  avalonListFilterParam,
  avalonListFooter,
  avalonListGroupings,
  avalonListHeader,
  avalonListFilterCleared,
  avalonListFilterLabel,
  avalonListNothing,
  avalonListRow,
  avalonListCheckDraftOf,
  avalonListCheckFields,
  avalonListCheckInput,
  avalonListCheckWords,
  avalonListRemindChoices,
  avalonListWatches,
  avalonListWatchesEditable,
  type AvalonListCheckDraft,
  type AvalonListColumn,
  type AvalonListFilter,
  type AvalonListRowView,
} from "@t3tools/client-runtime/avalon/avalonLists";
import {
  avalonListSettingsOnPhone,
  avalonMoneyListChips,
} from "@t3tools/client-runtime/avalon/avalonMoney";
import { AVALON_MONEY_FORMS } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import {
  avalonListMonth,
  avalonListTabs,
  avalonInvoiceEmpty,
  avalonMoneyListItems,
  avalonMoneyListWorded,
  type AvalonInvoiceClientView,
  type AvalonMoneyListItem,
  type AvalonMoneyListRowView,
} from "@t3tools/client-runtime/avalon/avalonMoneyLists";
import { avalonIsBankRegister, avalonSectionOn } from "@t3tools/client-runtime/avalon/avalonShell";
import type { AvalonWorkRef } from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_WORK_HOME } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import type { AvalonWorkLive } from "@t3tools/client-runtime/avalon/avalonWorkStream";
import {
  EnvironmentId,
  AvalonListId,
  avalonOwnerLevel,
  AvalonOrgId,
  type AvalonListDefinition,
  type AvalonShell,
  type AvalonListUpdateInput,
  type AvalonRecordKey,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppBar } from "./components/AvalonAppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { AvalonMonthGrid, avalonPhoneWeekStartsOn } from "./components/AvalonMonthGrid";
import { AvalonWorkPlacePicker } from "./components/AvalonWorkPlacePicker";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonWorkRowSkeletons } from "./components/AvalonSkeletons";
import {
  AvalonMissingLink,
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkStaleNotice,
  AvalonWorkTextField,
} from "./components/AvalonWorkPieces";
import { AvalonWorkStateSymbol } from "./components/AvalonWorkStateSymbol";
import { AvalonTasksUndoToast } from "./components/AvalonTasksUndoToast";
import { avalonLines, useAvalonTextGrows } from "./components/avalonTextGrows";
import { AvalonDateRowLine } from "./AvalonWorkMoney";
import { avalonCalendarHiddenAtom, setAvalonCalendarShownAtom } from "./state/avalonCalendarShown";
import { avalonClient } from "./state/avalonClient";
import { useAvalonBillBatches, useAvalonCanScanBills } from "./state/useAvalonBills";
import {
  useAvalonCalendar,
  useAvalonDates,
  useAvalonInlinePay,
  useAvalonListChanges,
  useAvalonListContext,
  useAvalonListEntries,
  useAvalonLists,
  useAvalonRates,
} from "./state/useAvalonMoney";
import {
  refreshAvalonWorkLive,
  useAvalonWork,
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import {
  avalonTabActions,
  avalonTabBar,
  avalonTabFoot,
  useAvalonTab,
} from "./components/AvalonTab";
import { useAvalonBottomInset } from "./components/AvalonScrollView";
import { useAvalonListPull } from "./components/useAvalonListPull";
import { useAvalonAttention } from "./state/useAvalonAttention";

export type AvalonListParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly list: string;
  /** A filter to open narrowed to, as a Money figure passes it. */
  readonly filter?: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeList = Schema.decodeUnknownOption(AvalonListId);
// "No client" in the client filter: not a client, so its key can never be a record's.
const NO_CLIENT: AvalonWorkRef = { key: "none", title: AVALON_LISTS.noClient };

/** One list an agent set up, whatever it holds: its entries, narrowed and added up. */
export function AvalonListScreen({ route }: StaticScreenProps<AvalonListParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const list = Option.getOrNull(decodeList(route.params.list));
  if (environmentId === null || orgId === null || list === null) {
    return (
      <AvalonWorkFrame title={AVALON_LISTS.title} onBack={() => navigation.goBack()}>
        <AvalonMissingLink
          title="This link doesn't open a list"
          kind="entry"
          environmentId={environmentId}
          orgId={orgId}
        />
      </AvalonWorkFrame>
    );
  }
  // A fresh reader per list and filter: a link to another list never shows this one's rows.
  return (
    <AvalonListGate
      key={`${list}:${route.params.filter ?? ""}`}
      environmentId={environmentId}
      orgId={orgId}
      list={list}
      initial={avalonListFilterParam(route.params.filter)}
    />
  );
}

function AvalonListGate(
  props: AvalonWorkTarget & { readonly list: AvalonListId; readonly initial: AvalonListFilter },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const tab = useAvalonTab();
  const me = useAvalonListViewer(props.environmentId, props.orgId);
  const canCreate = useAtomValue(avalonClient.workCreate.permissionAtom(props.environmentId));
  const work = useAvalonWork(props);
  const ready = work._tag === "ready";
  const directory = useAvalonWorkDirectory(props, ready);
  const lists = useAvalonLists(props, {
    enabled: ready,
    archived: true,
  });
  // A tab has no Back: the dock is the way out.
  const back = tab === null ? () => navigation.goBack() : undefined;
  if (work._tag === "refused" || lists.state._tag === "refused") {
    return (
      <AvalonWorkFrame title={AVALON_LISTS.title} onBack={back}>
        <EmptyState variant="plain" {...AVALON_LISTS.onlyOwner} />
      </AvalonWorkFrame>
    );
  }
  if (work._tag !== "ready" || lists.state._tag === "loading") {
    return (
      <AvalonWorkFrame title={AVALON_LISTS.title} onBack={back}>
        {work._tag === "failed" || work._tag === "offline" ? (
          <EmptyState
            variant="plain"
            title={AVALON_LISTS.entriesFailed}
            detail={m(AVALON_CHECK_CONNECTION)}
          />
        ) : (
          <AvalonLoading
            label="Loading list"
            onRetry={lists.refresh}
            skeleton={<AvalonWorkRowSkeletons />}
          />
        )}
      </AvalonWorkFrame>
    );
  }
  const def =
    lists.state._tag === "ready"
      ? lists.state.value.lists.find((one) => one.list === props.list)
      : undefined;
  if (def === undefined) {
    const found = lists.state._tag === "ready";
    const words = avalonListMissing(me);
    if (found && words === AVALON_LISTS.onlyOwner) {
      return (
        <AvalonWorkFrame title={AVALON_LISTS.title} onBack={back}>
          <EmptyState variant="plain" title={words.title} detail={words.detail} />
        </AvalonWorkFrame>
      );
    }
    const failure = avalonFailure(
      lists.state._tag === "failed" ? lists.state.cause : null,
      "",
      undefined,
      m,
    );
    const retry = !found && failure.retry;
    return (
      <AvalonWorkFrame title={AVALON_LISTS.title} onBack={back}>
        <EmptyState
          variant="plain"
          title={found ? m(AVALON_LISTS.listGone) : AVALON_LISTS.loadFailed}
          detail={found ? m(AVALON_LISTS.goneDetail) : failure.text.trim()}
          action={
            retry || back !== undefined ? (
              <Button
                tone="secondary"
                label={retry ? m(AVALON_RETRY) : m(msg("Back"))}
                onPress={retry || back === undefined ? lists.refresh : back}
              />
            ) : undefined
          }
        />
      </AvalonWorkFrame>
    );
  }
  const ownerLevel = avalonOwnerLevel(me?.access);
  const money = ownerLevel || me?.places?.money === true;
  return (
    <AvalonListEntries
      key={`${props.environmentId}:${props.orgId}:${def.list}:${def.team}:${def.teamSince}:${me?.personId}:${avalonViewerReachKey(me ?? {})}`}
      {...props}
      ownerLevel={ownerLevel}
      canCreate={canCreate && me !== null}
      shell={me?.shell}
      def={def.team ? avalonListFieldsForViewer(def, money) : def}
      live={work.live}
      stale={work.stale || (lists.state._tag === "ready" && lists.state.stale)}
      directory={directory}
    />
  );
}

const TABLE_ROW = "h-14 justify-center border-b border-border-subtle px-3";

/**
 * The list as a table on a phone: the entry's name stays put while its columns scroll sideways.
 * Rows keep one height, so the pinned names and the scrolling cells stay on the same line.
 */
function AvalonListTable(props: {
  readonly columns: ReadonlyArray<AvalonListColumn>;
  readonly rows: ReadonlyArray<AvalonListRowView>;
  readonly onOpen: (key: AvalonRecordKey) => void;
}) {
  const [first, ...rest] = props.columns;
  if (first === undefined) return null;
  return (
    <View className="flex-row border-t border-border-subtle">
      <View className="w-40 border-r border-border bg-screen">
        <View className={`${TABLE_ROW} bg-grouped-card`}>
          <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
            {first.label}
          </Text>
        </View>
        {props.rows.map((row) => (
          <Pressable
            key={row.key}
            accessibilityRole="button"
            accessibilityLabel={row.accessibilityLabel}
            onPress={() => props.onOpen(row.key)}
            className={`${TABLE_ROW} active:opacity-60`}
          >
            <Text
              textRole="footnote"
              numberOfLines={2}
              className={row.closed ? "text-foreground-muted" : "text-foreground"}
            >
              {row.cells[first.id] ?? ""}
            </Text>
          </Pressable>
        ))}
      </View>
      <ScrollView horizontal className="flex-1" keyboardShouldPersistTaps="handled">
        <View>
          <View className="flex-row bg-grouped-card">
            {rest.map((column) => (
              <View key={column.id} className={`${TABLE_ROW} w-32`}>
                <Text
                  textRole="footnote"
                  numberOfLines={1}
                  className={
                    column.numeric
                      ? "text-right font-t3-medium text-foreground-muted"
                      : "font-t3-medium text-foreground-muted"
                  }
                >
                  {column.label}
                </Text>
              </View>
            ))}
          </View>
          {props.rows.map((row) => (
            <Pressable
              key={row.key}
              accessible={false}
              onPress={() => props.onOpen(row.key)}
              className="flex-row active:opacity-60"
            >
              {rest.map((column) => (
                <View key={column.id} className={`${TABLE_ROW} w-32`}>
                  <Text
                    textRole="footnote"
                    numberOfLines={2}
                    className={
                      column.numeric
                        ? "text-right tabular-nums text-foreground"
                        : column.id === "due" && row.late
                          ? "text-danger-foreground"
                          : "text-foreground"
                    }
                  >
                    {row.cells[column.id] ?? ""}
                  </Text>
                </View>
              ))}
            </Pressable>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

/** A list's one filter, like Tasks': its state, category and client, how it splits, and the table. */
function avalonListFilterMenu(props: {
  readonly def: AvalonListDefinition;
  readonly filter: AvalonListFilter;
  readonly groupings: ReadonlyArray<AvalonListFilter["groupBy"]>;
  readonly table: boolean;
  readonly onTable: (table: boolean) => void;
  readonly onChange: (filter: AvalonListFilter) => void;
  /** This month, `YYYY-MM`, for Expenses' month tab. */
  readonly month: string;
  /** When the horizontal tab strip is already visible, omit the duplicate Show submenu. */
  readonly hasTabs: boolean;
  readonly resolve: ReturnType<typeof useMessages>;
}): AppBarMenu {
  const { def, filter, onChange } = props;
  return {
    title: AVALON_WORK_HOME.filter,
    icon: "line.3.horizontal.decrease.circle",
    items: [
      ...(props.hasTabs
        ? []
        : [
            {
              id: "show",
              title: AVALON_WORK_HOME.show,
              inline: true,
              items: (
                avalonMoneyListChips(def, filter, props.month, props.resolve) ??
                avalonListChips(def, filter, props.resolve)
              ).map((chip) => ({
                id: `show:${chip.id}`,
                title: chip.label,
                selected: chip.selected,
                onPress: () => onChange(chip.filter),
              })),
            },
          ]),
      ...(def.categories.length === 0
        ? []
        : [
            {
              id: "category",
              title: AVALON_LISTS.entry.category,
              items: [
                {
                  id: "category:any",
                  title: AVALON_LISTS.anyCategory,
                  selected: filter.category === null && !filter.noCategory,
                  onPress: () => onChange({ ...filter, category: null, noCategory: false }),
                },
                ...def.categories.map((category) => ({
                  id: `category:${category}`,
                  title: avalonCategoryLabel(category, def),
                  selected: filter.category === category,
                  onPress: () => onChange({ ...filter, category, noCategory: false }),
                })),
                {
                  id: "category:none",
                  title: AVALON_LISTS.noCategory,
                  selected: filter.noCategory,
                  onPress: () => onChange({ ...filter, category: null, noCategory: true }),
                },
              ],
            },
          ]),
      ...(props.groupings.length <= 1
        ? []
        : [
            {
              id: "group",
              title: AVALON_LISTS.groupBy,
              items: props.groupings.map((groupBy) => ({
                id: `group:${groupBy}`,
                title: groupBy === "none" ? "No grouping" : AVALON_LISTS.group[groupBy],
                selected: groupBy === filter.groupBy,
                onPress: () => onChange({ ...filter, groupBy }),
              })),
            },
          ]),
      {
        id: "view",
        title: AVALON_LISTS.view,
        inline: true,
        items: [
          {
            id: "view:rows",
            title: AVALON_LISTS.rows,
            selected: !props.table,
            onPress: () => props.onTable(false),
          },
          {
            id: "view:table",
            title: AVALON_LISTS.table,
            selected: props.table,
            onPress: () => props.onTable(true),
          },
        ],
      },
    ],
  };
}

function AvalonListEntries(
  props: AvalonWorkTarget & {
    readonly def: AvalonListDefinition;
    readonly ownerLevel: boolean;
    readonly canCreate: boolean;
    readonly shell: AvalonShell | undefined | null;
    readonly live: AvalonWorkLive;
    readonly stale: boolean;
    readonly directory: AvalonWorkDirectory;
    readonly initial: AvalonListFilter;
  },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const tab = useAvalonTab();
  const bottomInset = useAvalonBottomInset();
  const { def, environmentId, orgId } = props;
  const context = useAvalonListContext(props, props.directory);
  const watches = avalonListWatches(def);
  const { ownerLevel } = props;
  // Late, due today or off its check, in the host's own words: the pulse read Tasks shares.
  const facts = avalonEntryFacts(useAvalonAttention(props));
  const canEdit =
    useAtomValue(avalonClient.workListUpdate.permissionAtom(environmentId)) &&
    (ownerLevel || (!def.builtIn && def.team === true));
  const { shell } = props;
  const canInvoice = useAtomValue(avalonClient.workNewInvoice.permissionAtom(environmentId));
  const canExpense = useAtomValue(avalonClient.workNewExpense.permissionAtom(environmentId));
  // Money's own lists ask the host for a count per tab, each client's figures, and bank matches.
  const worded = avalonMoneyListWorded(def);
  const { state, entries, totals, beside } = useAvalonListEntries(
    props,
    def.list,
    props.initial,
    props.stale ? null : props.live.seq,
    worded
      ? {
          stateCounts: true,
          ...(def.list === "invoices" ? { partyTotals: true, invoiceDays: true } : {}),
          ...(avalonIsBankRegister(def) ? { matches: true } : {}),
          ...(avalonIsBankRegister(def) || def.list === "expenses" ? { newestFirst: true } : {}),
        }
      : {},
  );
  const inlinePay = useAvalonInlinePay(props, { onChanged: entries.refresh });
  const rates = useAvalonRates(props, worded);
  const [flat, setFlat] = useState(false);
  const listRef = useRef<LegendListRef>(null);
  const { filter } = state;
  const { refresh } = entries;
  const rev = useRef(def.rev);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host adds a list up by its settings, so its figures are read again when those change
  useEffect(() => {
    if (rev.current === def.rev) return;
    rev.current = def.rev;
    refresh();
  }, [def.rev, refresh]);
  const header = avalonListHeader(def, filter, totals, state.total, context.yearStartMonth);
  const [table, setTable] = useState(false);
  // A Money list words its rows itself; the plain rows are built only where they show.
  const rows =
    worded && !table
      ? []
      : state.records.map((record) =>
          avalonListRow(record, def, context, { party: filter.party?.key ?? null }),
        );
  const month = avalonListMonth(beside.counts, context);
  const countedMonth = beside.counts?.month;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the company's month turned over under a held count, so the host is asked for this month's
  useEffect(() => {
    if (countedMonth !== undefined && countedMonth !== month) refresh();
  }, [countedMonth, month, refresh]);
  const tabs = worded ? avalonListTabs(def, filter, month, beside.counts, m) : [];
  const items: ReadonlyArray<AvalonListItem> = table
    ? []
    : worded
      ? avalonMoneyListItems({
          def,
          records: state.records,
          context,
          filter,
          matched: beside.matched,
          parties: beside.parties,
          omitted: beside.omitted,
          days: beside.days,
          flat,
          total: state.total,
          // Counts come from the same hosts that page newest first.
          dayOrdered: beside.counts !== null,
          rates,
        })
      : rows.map((row) => ({ kind: "plain", id: row.key, row }));
  const narrowed = avalonListFilterLabel(def, filter);
  const { clients } = useAvalonWorkChoices(props, true);
  const clientsOn = avalonSectionOn(shell, "clients");
  const columns = avalonListColumns(def, state.records, m);
  const groupings = avalonListGroupings(def);
  const footer = avalonListFooter(state.records.length, state.total, state.more);
  const open = (task: AvalonRecordKey) =>
    navigation.navigate("AvalonWorkItem", { environmentId, orgId, task });
  const retry = () => {
    refreshAvalonWorkLive(props);
    entries.refresh();
  };
  const pull = useAvalonListPull(state.loading || state.refreshing, retry);
  const target = { environmentId: String(environmentId), orgId: String(orgId) };
  const addEntry =
    props.canCreate && !props.stale && def.archivedAt === null && avalonListOpenToTeam(def, shell)
      ? {
          accessibilityLabel: m(msg("Add entry")),
          icon: "plus" as const,
          primary: true,
          onPress: () =>
            navigation.navigate("AvalonListEntryNew", { environmentId, orgId, list: def.list }),
        }
      : null;
  const invoiceEmpty = def.list === "invoices" ? avalonInvoiceEmpty(filter, m) : null;
  const allClients = invoiceEmpty?.allClients;
  const nothing =
    invoiceEmpty ??
    avalonListNothing(
      def,
      filter,
      addEntry === null ? undefined : m(msg("You can also send a photo or file to an agent.")),
    );
  const add =
    def.archivedAt !== null
      ? null
      : def.list === "invoices" && canInvoice
        ? {
            accessibilityLabel: AVALON_MONEY_FORMS.invoice.title,
            icon: "plus" as const,
            primary: true,
            onPress: () =>
              navigation.navigate("AvalonInvoiceNew", {
                ...target,
                ...(filter.party === null
                  ? {}
                  : { party: filter.party.key, partyName: filter.party.title }),
              }),
          }
        : def.list === "expenses" && canExpense
          ? {
              accessibilityLabel: AVALON_MONEY_FORMS.expense.title,
              icon: "plus" as const,
              primary: true,
              onPress: () => navigation.navigate("AvalonExpenseNew", target),
            }
          : addEntry;
  const actions = [
    ...(add === null ? [] : [add]),
    ...(canEdit && avalonListSettingsOnPhone(def)
      ? [
          {
            accessibilityLabel: AVALON_LISTS.edit.title,
            icon: "slider.horizontal.3" as const,
            onPress: () =>
              navigation.navigate("AvalonListSettings", {
                environmentId,
                orgId,
                list: def.list,
              }),
          },
        ]
      : []),
  ];
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={def.name}
        {...avalonTabBar(tab, {
          onBack: () => navigation.goBack(),
          search: {
            compactToolbar: false,
            placement: "top",
            value: filter.text,
            onChangeText: (text) => entries.setFilter({ ...filter, text }),
            placeholder: m(AVALON_LISTS.search),
            closeAccessibilityLabel: "Close search",
            clearAccessibilityLabel: "Clear search",
          },
        })}
        refresh={{ accessibilityLabel: "Refresh", onPress: retry }}
        menus={[
          avalonListFilterMenu({
            def,
            filter,
            groupings,
            table,
            onTable: setTable,
            onChange: entries.setFilter,
            month,
            hasTabs: tabs.length > 0,
            resolve: m,
          }),
        ]}
        {...(actions.length === 0 && tab === null
          ? {}
          : { actions: avalonTabActions(tab, actions) })}
      />
      <ScreenContent surface="screen">
        <LegendList<AvalonListItem>
          ref={listRef}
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
          keyExtractor={(item) => item.id}
          getItemType={(item) => item.kind}
          extraData={{ state, busyKey: inlinePay.busyKey }}
          estimatedItemSize={68}
          recycleItems
          onEndReached={() => void entries.loadMore()}
          onEndReachedThreshold={0.5}
          ListHeaderComponent={
            <View className="gap-3 pb-1 pt-2">
              {avalonListWatchesEditable(def, shell, canEdit) ? (
                <View className="px-4">
                  <AvalonListWatchControls {...props} />
                </View>
              ) : watches.length === 0 ? null : (
                <View className="px-5">
                  {watches.map((line) => (
                    <Text key={line} textRole="footnote" className="text-foreground-muted">
                      {line}
                    </Text>
                  ))}
                  {ownerLevel ? (
                    <Text textRole="footnote" className="text-foreground-muted">
                      {AVALON_LIST_WATCHES_CHANGE}
                    </Text>
                  ) : null}
                </View>
              )}
              {props.stale || state.stale ? (
                <View className="px-4">
                  <AvalonWorkStaleNotice environmentId={environmentId} onRetry={retry} />
                </View>
              ) : null}
              {def.list === "expenses" ? <AvalonBillsAddedRow {...props} /> : null}
              {!clientsOn || !avalonListOffersClients(state.records, filter) ? null : (
                <View className="px-4">
                  <ListSection>
                    <AvalonWorkPlacePicker
                      target={props}
                      noun="client"
                      icon="person.2"
                      label={AVALON_LISTS.clientFilter}
                      none={AVALON_LISTS.anyClient}
                      extra={NO_CLIENT}
                      held={filter.noParty ? NO_CLIENT : filter.party}
                      choices={clients}
                      disabled={false}
                      onPick={(party) =>
                        entries.setFilter(
                          party?.key === NO_CLIENT.key
                            ? { ...filter, noParty: true, party: null }
                            : { ...filter, noParty: false, party },
                        )
                      }
                    />
                  </ListSection>
                </View>
              )}
              {tabs.length === 0 ? null : (
                <AvalonListTabStrip
                  tabs={tabs}
                  onPick={(next) => {
                    setFlat(false);
                    entries.setFilter(next);
                  }}
                />
              )}
              {narrowed === null || worded ? null : (
                <View className="flex-row px-4">
                  <Chip
                    label={narrowed}
                    selected
                    trailingIcon="xmark"
                    accessibilityLabel={`Showing ${narrowed}. ${AVALON_WORK_HOME.clearFilter}`}
                    onPress={() => entries.setFilter(avalonListFilterCleared(filter))}
                  />
                </View>
              )}
              {state.loading || state.failed !== null ? null : (
                <View className="flex-row flex-wrap items-end gap-x-6 gap-y-2 px-5">
                  {header.figures.map((figure, index) => (
                    <View key={figure.id} className="gap-0.5">
                      {figure.label === null ? null : (
                        <Text textRole="footnote" className="text-foreground-muted">
                          {figure.label}
                        </Text>
                      )}
                      {figure.lines.map((line) => (
                        <Text
                          key={line}
                          textRole={index === 0 ? "title" : "body"}
                          selectable
                          className={
                            index === 0
                              ? "font-t3-bold tabular-nums text-foreground"
                              : "tabular-nums text-foreground"
                          }
                        >
                          {line}
                        </Text>
                      ))}
                    </View>
                  ))}
                  {header.count === null ? null : (
                    <Text textRole="footnote" className="pb-0.5 text-foreground-muted">
                      {header.count}
                    </Text>
                  )}
                </View>
              )}
              {header.groups.length === 0 ? null : (
                <View className="px-4">
                  <ListSection>
                    {header.groups.map((group) => {
                      const { narrowed } = group;
                      return (
                        <Pressable
                          key={group.key}
                          accessibilityRole={narrowed === null ? "text" : "button"}
                          accessibilityState={{ selected: group.selected }}
                          accessibilityLabel={[
                            group.label,
                            group.count,
                            ...group.totals,
                            group.billed,
                          ]
                            .filter((part) => part !== null)
                            .join(". ")}
                          disabled={narrowed === null}
                          onPress={() =>
                            narrowed === null ? undefined : entries.setFilter(narrowed)
                          }
                          className="min-h-11 flex-row items-center gap-3 bg-grouped-card px-4 py-2.5 active:opacity-60"
                        >
                          <View className="min-w-0 flex-1">
                            <Text
                              textRole="body"
                              numberOfLines={1}
                              className={
                                group.selected
                                  ? "font-t3-medium text-foreground"
                                  : "text-foreground"
                              }
                            >
                              {group.label}
                            </Text>
                            <Text textRole="footnote" className="text-foreground-muted">
                              {group.count}
                            </Text>
                          </View>
                          <View className="items-end">
                            {group.totals.map((line) => (
                              <Text
                                key={line}
                                textRole="body"
                                className="tabular-nums text-foreground"
                              >
                                {line}
                              </Text>
                            ))}
                            {group.billed === null ? null : (
                              <Text
                                textRole="footnote"
                                className="tabular-nums text-foreground-muted"
                              >
                                {group.billed}
                              </Text>
                            )}
                          </View>
                        </Pressable>
                      );
                    })}
                  </ListSection>
                </View>
              )}
              {table && rows.length > 0 ? (
                <AvalonListTable columns={columns} rows={rows} onOpen={open} />
              ) : null}
            </View>
          }
          ListEmptyComponent={
            table && rows.length > 0 ? null : (
              <View className="px-4 pt-4">
                {state.loading ? (
                  <AvalonLoading
                    label="Loading entries"
                    onRetry={entries.refresh}
                    skeleton={<AvalonWorkRowSkeletons />}
                  />
                ) : state.failed !== null ? (
                  <AvalonLoadFailed
                    title={AVALON_LISTS.entriesFailed}
                    cause={state.failed}
                    onRetry={entries.refresh}
                  />
                ) : (
                  <EmptyState
                    variant="plain"
                    {...nothing}
                    {...(allClients != null
                      ? {
                          actionLabel: allClients.label,
                          onAction: () => entries.setFilter(allClients.filter),
                        }
                      : addEntry === null
                        ? {}
                        : {
                            actionLabel: addEntry.accessibilityLabel,
                            onAction: addEntry.onPress,
                          })}
                  />
                )}
              </View>
            )
          }
          ListFooterComponent={
            footer === null ? null : (
              <View className="items-start gap-2 px-5 py-4">
                <Text textRole="footnote" className="text-foreground-muted">
                  {state.moreFailed ? m(AVALON_MORE_FAILED) : footer}
                </Text>
                {state.more ? (
                  <Button
                    tone="secondary"
                    size="compact"
                    label={state.moreFailed ? m(AVALON_RETRY) : "Show more"}
                    loading={state.loadingMore}
                    disabled={state.loadingMore}
                    onPress={() => void entries.loadMore()}
                  />
                ) : null}
              </View>
            )
          }
          renderItem={({ item }) => {
            switch (item.kind) {
              case "plain":
                return (
                  <AvalonListRowLine
                    row={item.row}
                    facts={facts.get(item.row.key)}
                    saving={inlinePay.busyKey === item.row.key}
                    onMarkPaid={
                      inlinePay.canMark(item.row.payable)
                        ? () => void inlinePay.markPaid(item.row)
                        : undefined
                    }
                    onPress={() => open(item.row.key)}
                  />
                );
              case "row":
                return (
                  <AvalonMoneyListLine
                    row={item.row}
                    saving={inlinePay.busyKey === item.row.key}
                    onMarkPaid={
                      inlinePay.canMark(item.row.payable)
                        ? () => void inlinePay.markPaid(item.row)
                        : undefined
                    }
                    onPress={() => open(item.row.opens)}
                  />
                );
              case "day":
                return (
                  <Text
                    textRole="footnote"
                    accessibilityRole="header"
                    className="px-5 pb-1 pt-4 font-t3-medium text-foreground-muted"
                  >
                    {item.label}
                  </Text>
                );
              case "owing":
                return (
                  <AvalonInvoiceClientLine
                    owing={item.owing}
                    onPress={() =>
                      entries.setFilter(
                        item.owing.party === null
                          ? { ...filter, noParty: true, party: null }
                          : { ...filter, noParty: false, party: item.owing.party },
                      )
                    }
                  />
                );
              case "every":
                return (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setFlat(true);
                      void listRef.current?.scrollToOffset({ offset: 0, animated: false });
                    }}
                    className="min-h-12 flex-row items-center px-5 active:opacity-60"
                  >
                    <Text textRole="body" className="flex-1 font-t3-medium text-primary-text">
                      {item.label}
                    </Text>
                    <SymbolView
                      name="chevron.right"
                      size={13}
                      tintColorClassName="accent-icon-muted"
                    />
                  </Pressable>
                );
            }
          }}
        />
      </ScreenContent>
      {inlinePay.notice === null ? null : (
        <AvalonTasksUndoToast
          key={inlinePay.notice.id}
          text={inlinePay.notice.text}
          bottom={bottomInset + 12}
          onUndo={inlinePay.notice.undo}
          onDismiss={inlinePay.dismiss}
        />
      )}
    </View>
  );
}

type AvalonListItem =
  | { readonly kind: "plain"; readonly id: string; readonly row: AvalonListRowView }
  | AvalonMoneyListItem;

/** Money's tabs, each with the host's count, and any narrowing no tab names; scrolls sideways. */
function AvalonListTabStrip(props: {
  readonly tabs: ReturnType<typeof avalonListTabs>;
  readonly onPick: (filter: AvalonListFilter) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
    >
      {props.tabs.map((tab) => (
        <Chip
          key={tab.id}
          label={tab.count === null ? tab.label : `${tab.label} ${tab.count}`}
          selected={tab.selected}
          accessibilityLabel={tab.count === null ? tab.label : `${tab.label}, ${tab.count}`}
          onPress={() => props.onPick(tab.filter)}
        />
      ))}
    </ScrollView>
  );
}

/** A Money list's row: what it is, where it stands (orange to look at, red when late), its amount. */
function AvalonMoneyListLine(props: {
  readonly row: AvalonMoneyListRowView;
  readonly saving?: boolean | undefined;
  readonly onMarkPaid?: (() => void) | undefined;
  readonly onPress: () => void;
}) {
  const { row, onMarkPaid } = props;
  const body = (
    <>
      <View className="min-w-0 flex-1 gap-0.5 py-2">
        <Text
          textRole="body"
          numberOfLines={2}
          className={row.closed ? "text-foreground-muted" : "text-foreground"}
        >
          {row.title}
        </Text>
        {row.line === "" && row.late === null ? null : (
          <Text
            textRole="footnote"
            numberOfLines={2}
            className={
              row.look ? "font-t3-medium text-warning-foreground" : "text-foreground-muted"
            }
          >
            {row.late === null ? null : (
              <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
                {keepWhole(row.late)}
              </Text>
            )}
            {row.late === null || row.line === "" ? row.line : ` · ${row.line}`}
          </Text>
        )}
      </View>
      <View className="items-end gap-0.5 py-2 pl-3">
        {row.amount === null ? null : (
          <Text textRole="body" className="tabular-nums text-foreground">
            {row.amount}
          </Text>
        )}
        {row.about === null ? null : (
          <Text textRole="footnote" className="tabular-nums text-foreground-muted">
            {row.about}
          </Text>
        )}
        {row.owed === null ? null : (
          <Text textRole="footnote" className="tabular-nums text-foreground-muted">
            {row.owed}
          </Text>
        )}
      </View>
    </>
  );
  return (
    <>
      {onMarkPaid === undefined ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={row.accessibilityLabel}
          onPress={props.onPress}
          className="min-h-13 flex-row items-center pr-5 active:opacity-60"
        >
          <View className="h-11 w-12 items-center justify-center pl-2">
            <AvalonWorkStateSymbol state={row.state} />
          </View>
          {body}
        </Pressable>
      ) : (
        <View className="min-h-13 flex-row items-center pr-5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${AVALON_LISTS.entry.markPaid}: ${row.title}`}
            disabled={props.saving}
            onPress={onMarkPaid}
            className="h-11 w-12 items-center justify-center pl-2 active:opacity-60"
          >
            <AvalonWorkStateSymbol state={row.state} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={row.accessibilityLabel}
            onPress={props.onPress}
            className="min-w-0 flex-1 flex-row items-center active:opacity-60"
          >
            {body}
          </Pressable>
        </View>
      )}
      <View className="ml-12 h-px bg-border-subtle" />
    </>
  );
}

/** Spaces that never break, so "18 days late" moves to the next line whole. */
const keepWhole = (text: string) => text.replaceAll(" ", "\u00A0");

/** One client's invoices: how many, what is owed, and the overdue part in red. */
function AvalonInvoiceClientLine(props: {
  readonly owing: AvalonInvoiceClientView;
  readonly onPress: () => void;
}) {
  const { owing } = props;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[owing.title, owing.line, owing.late, ...owing.amounts]
          .filter((part) => part !== null)
          .join(". ")}
        accessibilityHint="Shows this client's invoices"
        onPress={props.onPress}
        className="min-h-16 flex-row items-center gap-3 px-5 py-3 active:opacity-60"
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="body" numberOfLines={2} className="text-foreground">
            {owing.title}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {owing.line}
            {owing.late === null ? null : (
              <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
                {` · ${keepWhole(owing.late)}`}
              </Text>
            )}
          </Text>
        </View>
        <View className="items-end">
          {owing.amounts.map((amount) => (
            <Text key={amount} textRole="body" className="tabular-nums text-foreground">
              {amount}
            </Text>
          ))}
        </View>
        <SymbolView name="chevron.right" size={13} tintColorClassName="accent-icon-muted" />
      </Pressable>
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}

/** One entry of any list: its name, what the list says about it, and its amount when it has one. */
export function AvalonListRowLine(props: {
  readonly row: AvalonListRowView;
  /** What the host says of it being late, due today or off its check. */
  readonly facts?: ReadonlyArray<string> | undefined;
  readonly saving?: boolean | undefined;
  readonly onMarkPaid?: (() => void) | undefined;
  readonly onPress: () => void;
  /** Inside a rounded section the row keeps to the section's edges. */
  readonly inset?: boolean;
}) {
  const { row, onMarkPaid } = props;
  const m = useMessages();
  const rowClass = props.inset
    ? "min-h-16 flex-row items-start bg-grouped-card pr-4"
    : "min-h-16 flex-row items-start pr-5";
  const body = (
    <>
      <View className="min-w-0 flex-1 gap-0.5 py-3">
        <Text
          textRole="body"
          numberOfLines={2}
          className={row.closed ? "text-foreground-muted" : "text-foreground"}
        >
          {row.title}
        </Text>
        <Text textRole="footnote" numberOfLines={2} className="text-foreground-muted">
          {row.line}
        </Text>
        {props.facts === undefined ? null : (
          <Text textRole="footnote" className="text-danger-foreground">
            {props.facts.join(" ")}
          </Text>
        )}
      </View>
      <View className="items-end gap-0.5 py-3 pl-3">
        {row.amount === null ? null : (
          <Text textRole="body" className="tabular-nums text-foreground">
            {row.amount}
          </Text>
        )}
        {row.owed === null ? null : (
          <Text textRole="footnote" className="tabular-nums text-foreground-muted">
            {row.owed}
          </Text>
        )}
        {row.late ? (
          <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
            {m(AVALON_LISTS.late)}
          </Text>
        ) : null}
      </View>
    </>
  );
  return (
    <>
      {onMarkPaid === undefined ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={row.accessibilityLabel}
          onPress={props.onPress}
          className={`${rowClass} active:opacity-60`}
        >
          <View className="h-12 w-12 items-center justify-center pl-2">
            <AvalonWorkStateSymbol state={row.state} />
          </View>
          {body}
        </Pressable>
      ) : (
        <View className={rowClass}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${AVALON_LISTS.entry.markPaid}: ${row.title}`}
            disabled={props.saving}
            onPress={onMarkPaid}
            className="h-12 w-12 items-center justify-center pl-2 active:opacity-60"
          >
            <AvalonWorkStateSymbol state={row.state} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={row.accessibilityLabel}
            onPress={props.onPress}
            className="min-w-0 flex-1 flex-row items-start active:opacity-60"
          >
            {body}
          </Pressable>
        </View>
      )}
      <View className="ml-12 h-px bg-border-subtle" />
    </>
  );
}

/** A calendar event: never late or closed, read only, and opened on the provider's own page. */
function AvalonCalendarRowLine(props: {
  readonly event: AvalonCalendarRowView;
  readonly dim: boolean;
}) {
  const grows = useAvalonTextGrows();
  const { event } = props;
  const { link } = event;
  const look = cn(
    "min-h-14 flex-row items-center gap-3 bg-grouped-card px-4 py-2.5",
    props.dim && "opacity-70",
  );
  const content = (
    <>
      <SymbolView name="calendar.badge.clock" size={18} tintColorClassName="accent-icon-muted" />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="body" numberOfLines={avalonLines(2, grows)} className="text-foreground">
          {event.title}
        </Text>
        <Text
          textRole="footnote"
          numberOfLines={avalonLines(2, grows)}
          className="text-foreground-muted"
        >
          {event.line}
        </Text>
      </View>
      {link === null ? null : (
        <SymbolView name="arrow.up.right" size={13} tintColorClassName="accent-icon-muted" />
      )}
    </>
  );
  return link === null ? (
    <View accessible accessibilityLabel={event.accessibilityLabel} className={look}>
      {content}
    </View>
  ) : (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={event.accessibilityLabel}
      onPress={() => void tryOpenExternalUrl(link, "external-link")}
      className={cn(look, "active:opacity-60")}
    >
      {content}
    </Pressable>
  );
}

export type AvalonDatesParams = { readonly environmentId: string; readonly orgId: string };

/** Everything with a date, across every list, a day at a time. */
export function AvalonDatesScreen({ route }: StaticScreenProps<AvalonDatesParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null) {
    return (
      <AvalonWorkFrame title={AVALON_DATES.title} onBack={() => navigation.goBack()}>
        <AvalonMissingLink
          title="This link doesn't open anything"
          kind="date"
          environmentId={environmentId}
          orgId={orgId}
        />
      </AvalonWorkFrame>
    );
  }
  return <AvalonDatesBody environmentId={environmentId} orgId={orgId} />;
}

function AvalonDatesBody(props: AvalonWorkTarget) {
  const m = useMessages();
  const navigation = useNavigation();
  const work = useAvalonWork(props);
  const ready = work._tag === "ready";
  const { names } = useAvalonWorkDirectory(props, ready);
  const now = new Date(useNowMinuteMs());
  const [openOnly, setOpenOnly] = useState(true);
  const today = avalonOwnerToday(now, names);
  const [mode, setMode] = useState<"agenda" | "month">("agenda");
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [picked, setPicked] = useState<string | null>(null);
  const window = !ready
    ? null
    : mode === "agenda"
      ? avalonAgendaWindow(today, names.zone)
      : avalonMonthWindow(month, names.zone);
  const { state, retry } = useAvalonDates(
    props,
    window,
    openOnly,
    ready && !work.stale ? work.live.seq : null,
  );
  // Remembered on this phone for this person in this company; nothing is asked while off.
  const hidden = useAtomValue(avalonCalendarHiddenAtom);
  const saveCalendarShown = useAtomSet(setAvalonCalendarShownAtom);
  const [chosen, setChosen] = useState<{ readonly key: string; readonly on: boolean } | null>(null);
  const deviceKey =
    names.me === null ? null : avalonCalendarDeviceKey(props.environmentId, props.orgId, names.me);
  const calendarOn =
    deviceKey === null
      ? null
      : chosen?.key === deviceKey
        ? chosen.on
        : AsyncResult.isSuccess(hidden)
          ? !hidden.value.has(deviceKey)
          : null;
  const calendar = useAvalonCalendar(props, window, calendarOn);
  const events = calendar.state._tag === "ready" ? calendar.state.calendar : undefined;
  const eventsDim = calendar.state._tag === "ready" && calendar.state.refreshing;
  const calendarNotice = avalonCalendarNotice(calendar.state, { connectionsInSettings: false });
  const showCalendarToggle = deviceKey !== null && avalonCalendarSwitchShown(calendar.state);
  const filterItems: AppBarMenuItem[] = [
    ...(showCalendarToggle
      ? [
          {
            id: "calendar",
            title: AVALON_CALENDAR.toggle,
            selected: calendarOn === true,
            onPress: () => {
              const next = calendarOn !== true;
              saveCalendarShown({ key: deviceKey, shown: next });
              setChosen({ key: deviceKey, on: next });
            },
          },
        ]
      : []),
    {
      id: "openOnly",
      title: AVALON_DATES.openOnly,
      selected: openOnly,
      onPress: () => setOpenOnly((prev) => !prev),
    },
  ];
  const frame = {
    title: AVALON_DATES.title,
    onBack: () => navigation.goBack(),
    menus: [
      {
        title: AVALON_WORK_HOME.filter,
        icon: "line.3.horizontal.decrease.circle" as const,
        items: filterItems,
      },
    ],
    refresh: {
      accessibilityLabel: "Refresh",
      onPress: () => {
        retry();
        calendar.retry();
      },
    },
  };
  const openMailboxes = () =>
    navigation.navigate("AvalonMyMailbox", {
      environmentId: props.environmentId,
      orgId: props.orgId,
    });
  const calendarLine =
    calendarNotice === null ? null : (
      <View className="flex-row flex-wrap items-center gap-2 px-2">
        {calendarNotice.mailboxes ? (
          <Pressable
            accessibilityRole="link"
            onPress={openMailboxes}
            className="min-w-0 flex-1 active:opacity-60"
          >
            <Text textRole="footnote" className="text-foreground-muted underline">
              {calendarNotice.text}
            </Text>
          </Pressable>
        ) : (
          <Text
            textRole="footnote"
            accessibilityLiveRegion={calendarNotice.status ? "polite" : "none"}
            className="min-w-0 flex-1 text-foreground-muted"
          >
            {calendarNotice.text}
          </Text>
        )}
        {calendarNotice.retry ? (
          <Button
            tone="secondary"
            size="compact"
            label={m(AVALON_RETRY)}
            onPress={calendar.retry}
          />
        ) : null}
      </View>
    );
  const entryLine = (entry: AvalonDatesEntry) =>
    entry.kind === "work" ? (
      <AvalonDateRowLine
        key={entry.id}
        row={entry.row}
        onPress={() => navigation.navigate("AvalonWorkItem", { ...props, task: entry.row.key })}
      />
    ) : (
      <AvalonCalendarRowLine key={entry.id} event={entry.event} dim={eventsDim} />
    );
  if (work._tag === "refused") {
    return (
      <AvalonWorkFrame {...frame}>
        <EmptyState variant="plain" {...AVALON_LISTS.onlyOwner} />
      </AvalonWorkFrame>
    );
  }
  const failed = state._tag === "failed" || work._tag === "failed" || work._tag === "offline";
  const modes = (
    <View className="flex-row gap-2 px-2">
      <Chip
        label={AVALON_DATES.agenda}
        selected={mode === "agenda"}
        onPress={() => setMode("agenda")}
      />
      <Chip
        label={AVALON_DATES.month}
        selected={mode === "month"}
        onPress={() => setMode("month")}
      />
    </View>
  );
  // A month keeps its grid while its entries are read, so stepping through months never blanks.
  if (mode === "month" && ready && !failed) {
    const grid = avalonDatesMonth(
      month,
      state._tag === "ready" ? state.rows : [],
      names,
      now,
      events,
      avalonPhoneWeekStartsOn(),
    );
    const day = picked !== null && picked.startsWith(month) ? picked : null;
    const shown = day ?? (today.startsWith(month) ? today : null);
    const entries = grid.weeks.flat().find((cell) => cell.day === shown)?.entries ?? [];
    const dated = grid.weeks.flat().filter((cell) => cell.inMonth && cell.entries.length > 0);
    const [firstEntry] = entries;
    return (
      <AvalonWorkFrame {...frame}>
        {modes}
        {calendarLine}
        <AvalonMonthGrid
          label={grid.label}
          weeks={grid.weeks}
          selected={shown}
          onPick={(next) => {
            setPicked(next);
            if (!next.startsWith(month)) setMonth(next.slice(0, 7));
          }}
          onShift={(by) => setMonth(avalonShiftMonth(month, by))}
        />
        {state._tag !== "ready" ? (
          <AvalonWorkLoading label="Loading dates" />
        ) : shown !== null && firstEntry !== undefined ? (
          <ListSection
            title={firstEntry.kind === "work" ? firstEntry.row.when : firstEntry.event.when}
          >
            {entries.map(entryLine)}
          </ListSection>
        ) : (
          <Text textRole="footnote" className="px-2 text-foreground-muted">
            {dated.length === 0
              ? "Nothing dated this month."
              : shown === null
                ? "Tap a day with a dot to see what falls on it."
                : "Nothing on this day."}
          </Text>
        )}
      </AvalonWorkFrame>
    );
  }
  if (state._tag !== "ready") {
    return (
      <AvalonWorkFrame {...frame}>
        {failed ? (
          <AvalonLoadFailed title={AVALON_DATES.loadFailed} cause={null} onRetry={retry} />
        ) : (
          <AvalonWorkLoading label="Loading dates" />
        )}
      </AvalonWorkFrame>
    );
  }
  const days = avalonDatesAgenda(state.rows, names, now, events);
  return (
    <AvalonWorkFrame {...frame}>
      {modes}
      {calendarLine}
      {days.length === 0 ? (
        <EmptyState variant="plain" {...AVALON_DATES.none} />
      ) : (
        days.map((day) => (
          <ListSection key={day.day} title={day.label}>
            {day.entries.map(entryLine)}
          </ListSection>
        ))
      )}
      {state.more ? (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {AVALON_DATES.more}
        </Text>
      ) : null}
    </AvalonWorkFrame>
  );
}

/** On Expenses, one quiet row to Scanned bills: once there are any, or for who may scan. */
function AvalonBillsAddedRow(props: AvalonWorkTarget) {
  const navigation = useNavigation();
  const { allowed, state } = useAvalonBillBatches(props);
  const canScan = useAvalonCanScanBills(props);
  const nowMs = useNowMinuteMs();
  if (!allowed || state._tag !== "ready") return null;
  const entry = avalonBillsEntry(state.value.batches, new Date(nowMs), canScan);
  if (entry === null) return null;
  const { batchId } = entry;
  return (
    <View className="px-4">
      <ListSection>
        <ListRow
          icon="doc.text"
          label={entry.label}
          description={entry.detail}
          onPress={() =>
            navigation.navigate("AvalonBills", {
              environmentId: String(props.environmentId),
              orgId: String(props.orgId),
              ...(batchId === null ? {} : { batch: batchId }),
            })
          }
        />
      </ListSection>
    </View>
  );
}

/** One choice of a few, picked from a menu right on its row. */
function WatchPick(props: {
  readonly label: string;
  readonly current: string;
  readonly choices: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly disabled: boolean;
  readonly onPick: (id: string) => void;
}) {
  const shown = props.choices.find((one) => one.id === props.current)?.label ?? "";
  return (
    <Menu
      title={props.label}
      accessibilityRole="button"
      accessibilityLabel={`${props.label}: ${shown}. Change`}
      actions={props.choices.map((choice) => ({
        id: choice.id,
        title: choice.label,
        state: choice.id === props.current ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent: { event } }) => {
        if (!props.disabled && event !== props.current) props.onPick(event);
      }}
    >
      <View pointerEvents="none">
        <ListRowLayout label={props.label} detail={shown} disabled={props.disabled} />
      </View>
    </Menu>
  );
}

// A fixed number in a check, not a field: field keys start with a letter.
const A_NUMBER = "#number";

/** What Avalon watches on a section list, set by the owner level here: its reminder day and its check. */
function AvalonListWatchControls(props: AvalonWorkTarget & { readonly def: AvalonListDefinition }) {
  const { def, orgId } = props;
  const changes = useAvalonListChanges(props);
  const [draft, setDraft] = useState<AvalonListCheckDraft | null>(null);
  const edit = (next: AvalonListCheckDraft) => {
    changes.dismiss();
    setDraft(next);
  };
  const remind = avalonListRemindChoices(def);
  const numbers = avalonListCheckFields(def).map((field) => ({
    id: field.key,
    label: field.label,
  }));
  const rule = avalonListCheckWords(def);
  const send = (patch: Pick<AvalonListUpdateInput, "remindOn" | "check">) =>
    changes.send({ orgId, list: def.list, rev: def.rev, accept: ["remindOn", "check"], ...patch });
  const save = async (held: AvalonListCheckDraft) => {
    const checked = avalonListCheckInput(held);
    if (!checked.ok) return changes.setProblem(checked.problem);
    if (await send({ check: checked.check })) setDraft(null);
  };
  return (
    <View className="gap-3">
      {changes.problem === null ? null : (
        <Notice message={changes.problem} tone="danger" onDismiss={changes.dismiss} />
      )}
      <ListSection>
        <WatchPick
          label={AVALON_LIST_WATCH.remindOn}
          current={remind.current}
          choices={remind.choices}
          disabled={changes.busy}
          onPick={(id) => {
            const choice = remind.choices.find((one) => one.id === id);
            if (choice !== undefined) void send({ remindOn: choice.remindOn });
          }}
        />
        {numbers.length === 0 && rule === null ? null : draft === null ? (
          <>
            <ListRowLayout
              label={AVALON_LIST_WATCH.warnWhen}
              description={rule ?? AVALON_LIST_WATCH.notSet}
            />
            {numbers.length === 0 ? null : (
              <ListActionRow
                label={AVALON_LIST_WATCH.change}
                disabled={changes.busy}
                onPress={() => {
                  changes.dismiss();
                  setDraft(avalonListCheckDraftOf(def));
                }}
              />
            )}
            {rule === null ? null : (
              <ListActionRow
                label={AVALON_LIST_WATCH.stop}
                disabled={changes.busy}
                onPress={() => void send({ check: null })}
              />
            )}
          </>
        ) : (
          <>
            <WatchPick
              label={AVALON_LIST_WATCH.field}
              current={draft.field}
              choices={numbers}
              disabled={changes.busy}
              onPick={(field) =>
                edit({ ...draft, field, other: draft.other === field ? "" : draft.other })
              }
            />
            <WatchPick
              label={AVALON_LIST_WATCH.side}
              current={draft.side}
              choices={[
                { id: "below", label: AVALON_LIST_WATCH.below },
                { id: "above", label: AVALON_LIST_WATCH.above },
              ]}
              disabled={changes.busy}
              onPick={(side) => (side === "below" || side === "above") && edit({ ...draft, side })}
            />
            <WatchPick
              label={AVALON_LIST_WATCH.compare}
              current={draft.other === "" ? A_NUMBER : draft.other}
              choices={[
                { id: A_NUMBER, label: AVALON_LIST_WATCH.aNumber },
                ...numbers.filter((field) => field.id !== draft.field),
              ]}
              disabled={changes.busy}
              onPick={(other) => edit({ ...draft, other: other === A_NUMBER ? "" : other })}
            />
            {draft.other === "" ? (
              <AvalonWorkTextField
                label={AVALON_LIST_WATCH.number}
                value={draft.number}
                keyboard="decimal"
                disabled={changes.busy}
                onChangeText={(number) => edit({ ...draft, number })}
              />
            ) : null}
            <ListActionRow
              label={AVALON_LIST_WATCH.save}
              loading={changes.busy}
              onPress={() => void save(draft)}
            />
            <ListActionRow
              label={AVALON_LIST_WATCH.cancel}
              disabled={changes.busy}
              onPress={() => {
                changes.dismiss();
                setDraft(null);
              }}
            />
          </>
        )}
      </ListSection>
    </View>
  );
}
