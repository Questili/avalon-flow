import { AVALON_CLIENT_PAGE } from "@t3tools/client-runtime/avalon/avalonWorkClients";
import { LegendList } from "@legendapp/list/react-native";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_DEAL_NUMBERS,
  avalonDealFigures,
  avalonDealMonthRows,
  avalonDealPeopleRows,
  avalonDealWeekGroups,
  AVALON_DEALS,
  AVALON_DEALS_STATES,
  avalonDealConcernRows,
  avalonDealRow,
  avalonDealsByStage,
  avalonDealsHeader,
  avalonDealsMatching,
  avalonDealsCount,
  avalonDealsQuery,
  avalonDealsNothing,
  avalonDealsNotRead,
  avalonDealsSection,
  type AvalonDealNextView,
  type AvalonDealRowView,
  type AvalonDealsFilter,
  type AvalonDealsWho,
} from "@t3tools/client-runtime/avalon/avalonDeals";
import { AVALON_WORK_HOME } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import {
  AVALON_CLIENTS,
  avalonClientsChosenKey,
  avalonMineChoices,
  avalonMineChosenAtom,
  avalonMineOpens,
  type AvalonMineSide,
} from "@t3tools/client-runtime/avalon/avalonWorkClients";
import {
  avalonWorkSamePrincipal,
  type AvalonWorkNames,
} from "@t3tools/client-runtime/avalon/avalonWork";
import type {
  AvalonDealNumbers,
  AvalonDealState,
  AvalonDealsResult,
  AvalonPersonId,
  AvalonRecordKey,
  AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppBar } from "./components/AvalonAppBar";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AVALON_DEALS_TAB } from "./components/avalonDockTitles";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  avalonTabActions,
  avalonTabBar,
  useAvalonTab,
  avalonTabFoot,
} from "./components/AvalonTab";
import { useAvalonBottomInset } from "./components/AvalonScrollView";
import { useAvalonListPull } from "./components/useAvalonListPull";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonWorkRowSkeletons } from "./components/AvalonSkeletons";
import {
  AvalonFoldSection,
  AvalonWorkPrivateMark,
  AvalonWorkStaleNotice,
} from "./components/AvalonWorkPieces";
import { useAvalonIsOwnerLevel } from "./state/avalonChatOnly";
import { useAvalonWorkLink } from "./state/avalonWorkLink";
import { useAvalonDeals, useAvalonDealsStart } from "./state/useAvalonDeals";
import { useAvalonRates } from "./state/useAvalonMoney";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "./state/useAvalonWork";
import { avalonLines, useAvalonTextGrows } from "./components/avalonTextGrows";
import { useAvalonSectionNamed } from "./state/useAvalonShell";

const TONE: Record<AvalonDealNextView["tone"], string> = {
  plain: "text-foreground-muted",
  missing: "text-warning-foreground",
  late: "text-danger-foreground",
};

/** A deal's next step, or that it has none (amber), or that it is late (red). */
export function AvalonDealNextLine(props: { readonly next: AvalonDealNextView | null }) {
  const grows = useAvalonTextGrows();
  if (props.next === null) return null;
  return (
    <Text
      textRole="footnote"
      numberOfLines={avalonLines(1, grows)}
      className={TONE[props.next.tone]}
    >
      {props.next.text}
    </Text>
  );
}

/** One deal as a row that opens it: what, for whom, its value and its next step. */
export function AvalonDealRowButton(props: {
  readonly row: AvalonDealRowView;
  readonly pill?: string;
  /** Inside a rounded section the divider keeps to the section's edges. */
  readonly inset?: boolean;
  /** Shown under the row, such as why it was lost. */
  readonly note?: string | null;
  readonly onPress: () => void;
}) {
  const grows = useAvalonTextGrows();
  const { row } = props;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={row.accessibilityLabel}
        onPress={props.onPress}
        className={cn(
          "min-h-16 flex-row items-start gap-3 py-3 active:opacity-60",
          props.inset ? "bg-grouped-card px-4" : "px-5",
        )}
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <Text
              textRole="body"
              numberOfLines={avalonLines(2, grows)}
              className="min-w-0 shrink text-foreground"
            >
              {row.title}
            </Text>
            {row.private ? <AvalonWorkPrivateMark label="" /> : null}
          </View>
          {row.line === "" ? null : (
            <Text
              textRole="footnote"
              numberOfLines={avalonLines(1, grows)}
              className="text-foreground-muted"
            >
              {row.line}
            </Text>
          )}
          <AvalonDealNextLine next={row.next} />
          {props.note == null ? null : (
            <Text textRole="footnote" numberOfLines={2} className="text-foreground-muted">
              {props.note}
            </Text>
          )}
        </View>
        <View className="shrink-0 items-end gap-1">
          {row.value === null ? null : (
            <Text textRole="body" className="text-foreground tabular-nums">
              {row.value}
            </Text>
          )}
          {props.pill === undefined ? null : (
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              {props.pill}
            </Text>
          )}
        </View>
      </Pressable>
      <View className={cn("h-px bg-border-subtle", props.inset ? "ml-4" : "ml-5")} />
    </>
  );
}

type Item =
  | {
      readonly type: "stage";
      readonly id: string;
      readonly name: string;
      readonly count: number;
      readonly total: string;
    }
  | {
      readonly type: "deal";
      readonly id: string;
      readonly row: AvalonDealRowView;
      readonly note: string | null;
    };

/** Which deals, as the bar's one Show menu; including whose deals appear. */
function dealsMenu(
  filter: AvalonDealsFilter,
  onFilter: (filter: AvalonDealsFilter) => void,
): AppBarMenu {
  return {
    title: AVALON_WORK_HOME.show,
    icon: "line.3.horizontal.decrease.circle",
    items: [
      {
        id: "which",
        title: AVALON_DEALS.which,
        inline: true,
        items: AVALON_DEALS_STATES.map((state) => ({
          id: `which:${state.id}`,
          title: state.label,
          selected: filter.state === state.id,
          onPress: () => onFilter({ ...filter, state: state.id }),
        })),
      },
    ],
  };
}

/**
 * Above a list and outside its scroll, so what it holds stays while the rows move. On iOS it
 * clears the bar the rows otherwise slide under.
 */
export function AvalonListPinned(props: { readonly children: React.ReactNode }) {
  const bar = useBarOverlap();
  return (
    <View className="gap-2 bg-screen px-4 pb-2" style={{ paddingTop: bar + 8 }}>
      {props.children}
    </View>
  );
}

/** Keep scope with the other filters, not in a second row of tabs. */
export function avalonScopeMenu(
  menu: AppBarMenu,
  side: AvalonMineSide | null,
  counts: Parameters<typeof avalonMineChoices>[0],
  choose: (side: AvalonMineSide) => void,
): AppBarMenu {
  if (side === null) return menu;
  const options = avalonMineChoices(counts);
  return {
    ...menu,
    items: [
      {
        id: "scope",
        title: "",
        inline: true,
        items: options.map(({ value, label }) => ({
          id: `scope:${value}`,
          title: label,
          selected: side === value,
          onPress: () => choose(value),
        })),
      },
      ...menu.items,
    ],
  };
}

/** The Deals tab on the phone: open deals under each stage, won and lost under Show. */
export function AvalonDealsView(
  props: AvalonWorkTarget & {
    readonly directory: AvalonWorkDirectory;
    readonly stale: boolean;
    /** Which of Clients, Deals and Projects shows. */
    readonly header: React.ReactNode;
  },
) {
  const named = useAvalonSectionNamed(props.environmentId);
  const m = useMessages();
  const clientsTitle = named(AVALON_CLIENTS.title);
  const navigation = useNavigation();
  const tab = useAvalonTab();
  const bottomInset = useAvalonBottomInset();
  const { environmentId, orgId } = props;
  const { names } = props.directory;
  const ownerLevel = useAvalonIsOwnerLevel(environmentId);
  // Until the host says who this is nothing is read, and nothing says "Mine" on a guess.
  const start = useAvalonDealsStart(environmentId);
  const [which, setWhich] = useState<AvalonDealState>("open");
  // A person's row under the figures opens their deals; the switch is back once it's cleared.
  const [person, setPerson] = useState<AvalonPersonId | null>(null);
  const remembered = avalonMineChosenAtom(avalonClientsChosenKey(environmentId, names.me));
  const [asked, setAsked] = useState<AvalonMineSide | null>(null);
  const ask = (who: AvalonDealsWho, at: AvalonDealState) =>
    start === null ? null : avalonDealsQuery(orgId, { who, state: at }, start, names.me);
  const mine = useAvalonDeals(props, ask({ _tag: "me" }, which)?.input ?? null);
  const everyone = useAvalonDeals(props, ask({ _tag: "everyone" }, which)?.input ?? null);
  const theirs = useAvalonDeals(
    props,
    person === null ? null : (ask({ _tag: "person", personId: person }, which)?.input ?? null),
  );
  const countOf = (read: typeof mine) =>
    read.state._tag === "ready" ? avalonDealsCount(read.state.value, which) : null;
  const counts = {
    // Someone the host knows but who has no person id here has nothing of their own.
    mine: countOf(mine) ?? (start !== null && names.me === null ? { n: 0 } : null),
    everyone: countOf(everyone),
  };
  // A Mine that can't be read opens nothing of its own: the board opens on Everyone.
  const side =
    asked ??
    avalonMineOpens(
      appAtomRegistry.get(remembered).deals ?? null,
      counts.mine ?? (mine.state._tag === "loading" ? null : { n: 0 }),
    );
  const choose = (next: AvalonMineSide) => {
    appAtomRegistry.set(remembered, { ...appAtomRegistry.get(remembered), deals: next });
    setPerson(null);
    setAsked(next);
  };
  const filter: AvalonDealsFilter = {
    who:
      person !== null
        ? { _tag: "person", personId: person }
        : side === "mine"
          ? { _tag: "me" }
          : { _tag: "everyone" },
    state: which,
  };
  const shownRead = person !== null ? theirs : side === "mine" ? mine : everyone;
  const setFilter = (next: AvalonDealsFilter) => {
    setWhich(next.state);
    if (next.who._tag === "person") setPerson(next.who.personId);
    else if (next.who._tag === "me") choose("mine");
    else if (next.who._tag === "everyone" && person !== null) setPerson(null);
  };
  const [text, setText] = useState("");
  // Mine's count decides the side; until it is read the board shows it is loading.
  const dealsState = side === null ? ({ _tag: "loading" } as const) : shownRead.state;
  const refresh = () => {
    mine.refresh();
    everyone.refresh();
    if (person !== names.me) theirs.refresh();
  };
  const pull = useAvalonListPull(mine.waiting || everyone.waiting || theirs.waiting, refresh);
  const notRead = avalonDealsNotRead(dealsState);
  const rates = useAvalonRates(props, ownerLevel);
  const now = new Date(useNowMinuteMs());
  const result = dealsState._tag === "ready" ? dealsState.value : null;
  const deals = avalonDealsMatching(result?.deals ?? [], text);
  const items: ReadonlyArray<Item> =
    result === null
      ? []
      : filter.state === "open"
        ? avalonDealsByStage(result.stages, deals, names, now).flatMap((column) =>
            column.count === 0
              ? []
              : [
                  {
                    type: "stage" as const,
                    id: `stage:${column.id}`,
                    name: column.name,
                    count: column.count,
                    total: column.total,
                  },
                  ...column.rows.map((row) => ({
                    type: "deal" as const,
                    id: row.key,
                    row,
                    note: null,
                  })),
                ],
          )
        : deals.map((deal) => ({
            type: "deal" as const,
            id: deal.key,
            row: avalonDealRow(deal, names, now),
            note: deal.lostReason === undefined ? null : AVALON_DEALS.lostWhy(deal.lostReason),
          }));
  const header = result === null ? null : avalonDealsHeader(result.open, rates);
  const add =
    result?.canCreate === true
      ? () => navigation.navigate("AvalonDealNew", { environmentId, orgId })
      : null;
  const open = (deal: AvalonRecordKey) =>
    navigation.navigate("AvalonDeal", { environmentId, orgId, deal });
  const nothing = avalonDealsNothing(filter);
  const personChip =
    person === null
      ? null
      : AVALON_DEALS.personChip(names.people.get(person) ?? AVALON_DEALS.someone);
  const owner = person ?? (side === "mine" ? names.me : null);

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        // The place's own name, as on its Clients and Projects tabs.
        title={props.header === null ? m(AVALON_DEALS_TAB) : clientsTitle}
        refresh={{ accessibilityLabel: "Refresh", onPress: refresh }}
        actions={avalonTabActions(
          tab,
          add === null
            ? []
            : [
                {
                  accessibilityLabel: AVALON_DEALS.newDeal,
                  icon: "plus" as const,
                  primary: true,
                  onPress: add,
                },
              ],
        )}
        menus={[
          avalonScopeMenu(
            dealsMenu(filter, setFilter),
            person === null ? side : null,
            counts,
            choose,
          ),
        ]}
        subtitle={
          person === null
            ? avalonMineChoices(counts).find((one) => one.value === side)?.label
            : undefined
        }
        {...avalonTabBar(tab, {
          onBack: () => navigation.goBack(),
          search: {
            compactToolbar: false,
            placement: "top",
            value: text,
            onChangeText: setText,
            placeholder: AVALON_DEALS.search,
            closeAccessibilityLabel: "Close search",
            clearAccessibilityLabel: "Clear search",
          },
        })}
      />
      <ScreenContent surface="screen">
        {props.header !== null || personChip !== null ? (
          <AvalonListPinned>
            {props.header}
            {personChip === null ? null : (
              <View className="flex-row">
                <Chip
                  selected
                  icon="xmark"
                  label={personChip}
                  accessibilityLabel={`${personChip}. ${AVALON_DEALS.clearPerson}`}
                  onPress={() => setPerson(null)}
                />
              </View>
            )}
          </AvalonListPinned>
        ) : null}
        <LegendList<Item>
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
          getItemType={(item) => item.type}
          extraData={dealsState}
          estimatedItemSize={80}
          recycleItems
          ListHeaderComponent={
            <View className="gap-3 px-4 pt-2">
              {props.stale || (dealsState._tag === "ready" && dealsState.stale) ? (
                <AvalonWorkStaleNotice environmentId={environmentId} onRetry={refresh} />
              ) : null}
              {header === null || (result?.deals.length ?? 0) === 0 ? null : (
                <ListSection>
                  <View
                    accessible
                    accessibilityLabel={[
                      `${AVALON_DEALS.open}: ${header.count}`,
                      ...header.values,
                      header.estimate,
                    ]
                      .filter((part) => part !== null)
                      .join(". ")}
                    className="gap-0.5 bg-grouped-card px-4 py-3"
                  >
                    <Text textRole="footnote" className="text-foreground-muted">
                      {AVALON_DEALS.open}
                    </Text>
                    {header.values.map((line) => (
                      <Text
                        key={line}
                        textRole="headline"
                        className="font-t3-medium text-foreground tabular-nums"
                      >
                        {line}
                      </Text>
                    ))}
                    <Text
                      textRole={header.values.length === 0 ? "headline" : "footnote"}
                      className={
                        header.values.length === 0
                          ? "font-t3-medium text-foreground"
                          : "text-foreground-muted"
                      }
                    >
                      {header.count}
                    </Text>
                    {header.estimate === null ? null : (
                      <Text textRole="footnote" className="text-foreground-muted">
                        {AVALON_DEALS.estimate(header.estimate)}
                      </Text>
                    )}
                  </View>
                  <DealFigures numbers={result?.numbers} />
                </ListSection>
              )}
            </View>
          }
          ListEmptyComponent={
            <View className="px-4 pt-4">
              {dealsState._tag === "loading" ? (
                <AvalonLoading
                  label={`Loading ${AVALON_DEALS.title}`}
                  onRetry={refresh}
                  skeleton={<AvalonWorkRowSkeletons />}
                />
              ) : notRead !== null ? (
                <EmptyState variant="plain" {...notRead} />
              ) : dealsState._tag === "failed" ? (
                <AvalonLoadFailed
                  title={AVALON_DEALS.loadFailed}
                  cause={dealsState.cause}
                  onRetry={refresh}
                />
              ) : (result?.deals.length ?? 0) > 0 ? (
                <EmptyState
                  variant="plain"
                  title={`Nothing matches “${text.trim()}”`}
                  detail="Try another word."
                />
              ) : (
                <EmptyState
                  variant="card"
                  title={nothing.title}
                  detail={named(nothing.detail)}
                  {...(add === null || filter.state !== "open"
                    ? {}
                    : {
                        action: (
                          <Button
                            tone="primary"
                            icon="plus"
                            label={AVALON_DEALS.newDeal}
                            onPress={add}
                          />
                        ),
                      })}
                />
              )}
            </View>
          }
          ListFooterComponent={
            result === null ? null : (
              <>
                {result.more === 0 ? null : (
                  <Text textRole="footnote" className="px-5 py-4 text-foreground-muted">
                    {AVALON_DEALS.more(result.more)}
                  </Text>
                )}
                {result.numbers === undefined ? null : (
                  <DealNumbers numbers={result.numbers} names={names} onFilter={setFilter} />
                )}
                <WhatWeHear
                  concerns={result.concerns}
                  onOpen={(concern) =>
                    navigation.navigate("AvalonDealsConcern", {
                      environmentId,
                      orgId,
                      concern,
                      ...(owner === null ? {} : { owner }),
                    })
                  }
                />
              </>
            )
          }
          renderItem={({ item }) =>
            item.type === "stage" ? (
              <View
                accessible
                accessibilityRole="header"
                accessibilityLabel={[item.name, AVALON_DEALS.dealCount(item.count), item.total]
                  .filter((part) => part !== "")
                  .join(", ")}
                className="flex-row items-baseline gap-2 px-5 pt-5 pb-1"
              >
                <Text textRole="footnote" className="font-t3-medium text-foreground">
                  {item.name}
                </Text>
                <Text textRole="footnote" className="text-foreground-muted">
                  {item.count}
                </Text>
                <Text textRole="footnote" className="ml-auto text-foreground-muted tabular-nums">
                  {item.total}
                </Text>
              </View>
            ) : (
              <AvalonDealRowButton
                row={item.row}
                note={item.note}
                onPress={() => open(item.row.key)}
              />
            )
          }
        />
      </ScreenContent>
    </View>
  );
}

/** Won this month and this week, under Open: Avalon's counts, nothing until a deal exists. */
export function DealFigures(props: { readonly numbers: AvalonDealNumbers | undefined }) {
  const figures = avalonDealFigures(props.numbers);
  if (figures === null) return null;
  return (
    <>
      <View
        accessible
        accessibilityLabel={[
          `${figures.won.label}: ${figures.won.count}`,
          ...figures.won.values,
        ].join(". ")}
        className="gap-0.5 bg-grouped-card px-4 py-3"
      >
        <Text textRole="footnote" className="text-foreground-muted">
          {figures.won.label}
        </Text>
        {figures.won.values.map((line) => (
          <Text
            key={line}
            textRole="headline"
            className="font-t3-medium text-foreground tabular-nums"
          >
            {line}
          </Text>
        ))}
        <Text textRole="footnote" className="text-foreground-muted">
          {figures.won.count}
        </Text>
      </View>
      {figures.week === null ? null : (
        <View
          accessible
          accessibilityLabel={`${AVALON_DEAL_NUMBERS.thisWeek}: ${figures.week}`}
          className="gap-0.5 bg-grouped-card px-4 py-3"
        >
          <Text textRole="footnote" className="text-foreground-muted">
            {AVALON_DEAL_NUMBERS.thisWeek}
          </Text>
          <Text textRole="headline" className="font-t3-medium text-foreground tabular-nums">
            {figures.week}
          </Text>
        </View>
      )}
    </>
  );
}

/**
 * The figures' sections, folded as the page's others: this week in deals, each person's (only
 * their own for a sales person), and the owner level's month. A person's row opens their open
 * deals through the list's own filter.
 */
export function DealNumbers(
  props: {
    readonly numbers: AvalonDealNumbers;
    readonly names: AvalonWorkNames;
  } & (
    | { readonly onFilter: (filter: AvalonDealsFilter) => void }
    | {
        readonly owner: AvalonWorkPrincipal | null;
        readonly narrowTo: (owner: AvalonWorkPrincipal) => void;
      }
  ),
) {
  const figures = avalonDealFigures(props.numbers);
  const groups = avalonDealWeekGroups(props.numbers, props.names);
  const people = avalonDealPeopleRows(props.numbers, props.names);
  const month = avalonDealMonthRows(props.numbers);
  return (
    <View className={"onFilter" in props ? "gap-3 px-4 pt-5" : "gap-3"}>
      {groups.length === 0 ? null : (
        <AvalonFoldSection
          title={AVALON_DEAL_NUMBERS.thisWeekInDeals}
          summary={figures?.week ?? null}
        >
          <ListRowLayout label={AVALON_DEAL_NUMBERS.since(props.numbers.weekStart)} disabled />
          {groups.flatMap((group) => [
            <ListRowLayout key={group.id} label={group.title} disabled />,
            ...group.rows.map((row) => (
              <ListRowLayout
                key={`${group.id}:${row.key}`}
                label={row.title}
                {...(row.line === null ? {} : { description: row.line })}
                {...(row.value === null ? {} : { detail: row.value })}
              />
            )),
            ...(group.more === 0
              ? []
              : [
                  <ListRowLayout
                    key={`${group.id}:more`}
                    label={AVALON_DEAL_NUMBERS.more(group.more)}
                    disabled
                  />,
                ]),
          ])}
        </AvalonFoldSection>
      )}
      {people.length === 0 ? null : (
        // Only the owner level is sent the rate, and everyone's rows with it.
        <AvalonFoldSection
          title={
            props.numbers.winRate === undefined
              ? AVALON_DEAL_NUMBERS.yours
              : AVALON_DEAL_NUMBERS.byPerson
          }
          summary={null}
        >
          {people.map((row) => {
            const filter = row.filter;
            const content = {
              label: row.name,
              description: `${AVALON_DEAL_NUMBERS.wonThisMonth}: ${row.won.join(" · ")} · ${AVALON_DEAL_NUMBERS.lateFollowUps}: ${row.late}`,
              detail: row.open.join(" · "),
            };
            const onPress =
              "onFilter" in props
                ? filter === null
                  ? null
                  : () => props.onFilter(filter)
                : avalonWorkSamePrincipal(props.owner, row.owner)
                  ? null
                  : () => props.narrowTo(row.owner);
            return onPress === null || row.openCount === 0 ? (
              <ListRowLayout key={row.id} {...content} />
            ) : (
              <ListRow key={row.id} {...content} onPress={onPress} />
            );
          })}
        </AvalonFoldSection>
      )}
      {month.rows.length <= 1 ? null : (
        <AvalonFoldSection title={AVALON_DEAL_NUMBERS.month} summary={null}>
          {month.rows.map((row) => (
            <ListRowLayout key={row.label} label={row.label} detail={row.value} />
          ))}
          {month.sources.length === 0
            ? null
            : [
                <ListRowLayout key="sources" label={AVALON_DEAL_NUMBERS.sources} disabled />,
                ...month.sources.map((row) => (
                  <ListRowLayout key={`source:${row.label}`} label={row.label} detail={row.value} />
                )),
              ]}
        </AvalonFoldSection>
      )}
    </View>
  );
}

/** The concerns raised on the deals shown, counted by Avalon; nothing at all until one is raised. */
export function WhatWeHear(props: {
  readonly title?: string;
  readonly concerns: AvalonDealsResult["concerns"];
  readonly onOpen: (label: string) => void;
}) {
  const rows = avalonDealConcernRows(props.concerns);
  if (rows.length === 0) return null;
  return (
    <View className={props.title === undefined ? "gap-2 px-4 pt-5" : "gap-2"}>
      <ListSection title={props.title ?? AVALON_DEALS.whatWeHear}>
        {rows.map((row) => (
          <ListRow
            key={row.label}
            label={row.label}
            description={row.stands}
            detail={row.deals}
            onPress={() => props.onOpen(row.label)}
          />
        ))}
      </ListSection>
      <Text textRole="footnote" className="px-1 text-foreground-muted">
        {AVALON_DEALS.whatWeHearHint}
      </Text>
    </View>
  );
}

/** A client's page: its deals, open first, with New deal. */
export function AvalonClientDeals(
  props: AvalonWorkTarget & {
    readonly party: { readonly key: AvalonRecordKey; readonly title: string };
    readonly closed: boolean;
    readonly names: AvalonWorkNames;
    /** One counted row that unfolds in place, as a client's page shows its deals. */
    readonly fold?: boolean;
  },
) {
  const navigation = useNavigation();
  const openRecord = useAvalonWorkLink();
  const { environmentId, orgId, party } = props;
  const { state } = useAvalonDeals(props, { orgId, party: party.key });
  const now = new Date(useNowMinuteMs());
  if (state._tag !== "ready") return null;
  const section = avalonDealsSection(state.value.deals, props.names, now, party.key);
  const add =
    state.value.canCreate && !props.closed
      ? () =>
          navigation.navigate("AvalonDealNew", {
            environmentId,
            orgId,
            party: party.key,
            partyName: party.title,
          })
      : null;
  if (props.fold === true) {
    const first = section.rows[0];
    if (first === undefined)
      return add === null ? null : (
        <AvalonFoldSection
          title={AVALON_DEALS.section}
          summary={AVALON_DEALS.newDeal}
          onOpen={add}
        />
      );
    return (
      <AvalonFoldSection
        title={AVALON_DEALS.section}
        summary={AVALON_CLIENT_PAGE.dealsSummary(first, state.value.deals.length)}
      >
        {section.rows.map((row) => (
          <AvalonDealRowButton
            key={row.key}
            inset
            row={row}
            pill={row.pill}
            onPress={() => openRecord("AvalonDeal", { environmentId, orgId, deal: row.key })}
          />
        ))}
        {section.more === 0 ? null : <ListRowLayout label={`${section.more} more`} disabled />}
      </AvalonFoldSection>
    );
  }
  return (
    <ListSection title={AVALON_DEALS.section}>
      {section.rows.length === 0 ? (
        <ListRowLayout label={AVALON_DEALS.sectionNone} disabled />
      ) : (
        section.rows.map((row) => (
          <AvalonDealRowButton
            key={row.key}
            inset
            row={row}
            pill={row.pill}
            onPress={() => openRecord("AvalonDeal", { environmentId, orgId, deal: row.key })}
          />
        ))
      )}
      {section.more === 0 ? null : <ListRowLayout label={`${section.more} more`} disabled />}
      {add === null ? null : (
        <ListActionRow icon="plus" label={AVALON_DEALS.newDeal} onPress={add} />
      )}
    </ListSection>
  );
}
