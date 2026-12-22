import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { avalonChartView } from "@t3tools/client-runtime/avalon/avalonChart";
import { avalonDatesAgenda } from "@t3tools/client-runtime/avalon/avalonDates";
import {
  AVALON_MONEY,
  avalonMoneyView,
  avalonReportMonths,
  type AvalonMoneyFigure,
} from "@t3tools/client-runtime/avalon/avalonMoney";
import {
  AVALON_MONEY_HOME,
  avalonBankDetail,
  avalonFigureEntries,
} from "@t3tools/client-runtime/avalon/avalonMoneyHome";
import type { AvalonAttentionOpen } from "@t3tools/client-runtime/avalon/avalonAttention";
import {
  EnvironmentId,
  AvalonOrgId,
  type AvalonMoneySummary,
  type AvalonRecordKey,
} from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListSection } from "../../components/ui/ListSection";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { AvalonAttentionSection } from "./AvalonAttention";
import { AvalonGoals } from "./AvalonGoals";
import { AvalonReceiptsSection } from "./AvalonInvoice";
import {
  AvalonBudgetsSection,
  AvalonOutlookSection,
  AvalonQuotesSection,
} from "./AvalonMoneyAnswers";
import { AvalonHeroFigure, AvalonMoneyRow, type AvalonMoneyPageParams } from "./AvalonMoneyHome";
import { AvalonMoneySuggested } from "./AvalonMoneySuggested";
import { AvalonSubscriptionsSection } from "./AvalonSubscriptions";
import { AvalonDateRowLine, useAvalonOpenList } from "./AvalonWorkMoney";
import { AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonMoneyHeroSkeleton } from "./components/AvalonSkeletons";
import { AvalonFoldSection, AvalonWorkFrame } from "./components/AvalonWorkPieces";
import { AvalonChart } from "./widgets/AvalonChart";
import { avalonClient } from "./state/avalonClient";
import {
  avalonListsOf,
  useAvalonLists,
  useAvalonMoneySummary,
  useAvalonRates,
} from "./state/useAvalonMoney";
import { useAvalonCash } from "./state/useAvalonMoneyAnswers";
import { useAvalonSectionOn } from "./state/useAvalonShell";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "./state/useAvalonWork";

/** A page Money's home opens: In the bank, the month, the next 30 days, To look at, set-up. */
export function AvalonMoneyPageScreen({ route }: StaticScreenProps<AvalonMoneyPageParams>) {
  const target = {
    environmentId: EnvironmentId.make(route.params.environmentId),
    orgId: AvalonOrgId.make(route.params.orgId),
  };
  switch (route.params.page) {
    case "bank":
      return <BankPage {...target} />;
    case "month":
      return <MonthPage {...target} />;
    case "outlook":
      return <OutlookPage {...target} />;
    case "look":
      return <LookPage {...target} />;
    case "setup":
      return <SetupPage {...target} />;
    case "entries":
      return <EntriesPage {...target} figure={route.params.figure ?? ""} />;
  }
}

function Page(props: { readonly title: string; readonly children: React.ReactNode }) {
  const navigation = useNavigation();
  return (
    <AvalonWorkFrame title={props.title} onBack={() => navigation.goBack()}>
      {props.children}
    </AvalonWorkFrame>
  );
}

function Plain(props: { readonly children: string }) {
  return (
    <Text textRole="body" className="bg-grouped-card px-4 py-3 text-foreground-muted">
      {props.children}
    </Text>
  );
}

/** The Money summary as the home reads it, so a page opens on what the home already holds. */
function useSummary(target: AvalonWorkTarget) {
  const datesAllowed = useAtomValue(avalonClient.workDates.permissionAtom(target.environmentId));
  return useAvalonMoneySummary(target, { enabled: true, use: datesAllowed ? "screen" : "rows" });
}

const useOpenEntry = (target: AvalonWorkTarget) => {
  const navigation = useNavigation();
  return (task: AvalonRecordKey) => navigation.navigate("AvalonWorkItem", { ...target, task });
};

/** In the bank: each account's figures as rows, what was recorded since, and what isn't counted. */
function BankPage(props: AvalonWorkTarget) {
  const now = new Date(useNowMinuteMs());
  const { state, refresh } = useAvalonCash(props, true);
  const rates = useAvalonRates(props);
  const open = useOpenEntry(props);
  if (state._tag !== "ready")
    return (
      <Page title={AVALON_MONEY_HOME.bank}>
        {state._tag === "loading" ? (
          <AvalonLoading
            label={AVALON_MONEY_HOME.loading}
            onRetry={refresh}
            skeleton={<AvalonMoneyHeroSkeleton />}
          />
        ) : (
          <ListSection>
            <AvalonLoadFailedRow
              title={AVALON_MONEY_HOME.loadFailed}
              cause={state._tag === "failed" ? state.cause : null}
              onRetry={refresh}
            />
          </ListSection>
        )}
      </Page>
    );
  const detail = avalonBankDetail(state.value, now, rates?.home ?? null);
  const row = (one: (typeof detail.notCounted)[number]) => {
    const { key } = one;
    return (
      <AvalonMoneyRow
        key={one.id}
        label={one.label}
        line={one.line}
        look={one.look}
        amounts={one.amount === null ? [] : [one.amount]}
        onPress={key === null ? null : () => open(key as AvalonRecordKey)}
      />
    );
  };
  return (
    <Page title={AVALON_MONEY_HOME.bank}>
      {detail.hero.state === "read" ? (
        <View className="gap-2 px-2">
          {detail.hero.figures.map((figure, index) => (
            <AvalonHeroFigure key={figure.id} figure={figure} first={index === 0} />
          ))}
        </View>
      ) : (
        <Text textRole="body" className="px-2 text-foreground-muted">
          {AVALON_MONEY_HOME.notReadDetail}
        </Text>
      )}
      {detail.accounts.map((account) => (
        <ListSection key={account.id} title={account.title}>
          {account.rows.map(row)}
        </ListSection>
      ))}
      {detail.recorded.map((group) => (
        <ListSection key={group.id} title={group.title}>
          {group.rows.map(row)}
        </ListSection>
      ))}
      {detail.hero.state === "read" ? (
        <Text textRole="footnote" className="px-4 text-foreground-muted">
          {detail.note}
        </Text>
      ) : null}
      {detail.notCounted.length === 0 ? null : (
        <ListSection title={AVALON_MONEY_HOME.detail.notCounted}>
          {detail.notCounted.map(row)}
        </ListSection>
      )}
    </Page>
  );
}

/** One figure, a line per currency. It opens the entries it was added up from. */
function Figure(props: {
  readonly figure: AvalonMoneyFigure;
  readonly onOpen: (open: NonNullable<AvalonMoneyFigure["open"]>) => void;
}) {
  const { figure } = props;
  const { open } = figure;
  return (
    <Pressable
      accessibilityRole={open === null ? "text" : "button"}
      accessibilityLabel={[figure.label, figure.lines.join(" and "), figure.note]
        .filter((part) => part !== null)
        .join(". ")}
      {...(open === null ? {} : { accessibilityHint: "Shows the entries" })}
      disabled={open === null}
      onPress={() => (open === null ? undefined : props.onOpen(open))}
      className="min-h-11 min-w-0 flex-1 gap-0.5 active:opacity-60"
    >
      <Text textRole="footnote" className="text-foreground-muted">
        {figure.label}
      </Text>
      {figure.lines.map((line) => (
        <Text
          key={line}
          textRole="headline"
          selectable
          className={cn(
            "font-t3-bold tabular-nums",
            figure.late ? "text-danger-foreground" : "text-foreground",
          )}
        >
          {line}
        </Text>
      ))}
      {figure.note === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {figure.note}
        </Text>
      )}
    </Pressable>
  );
}

function SummaryPage(props: {
  readonly target: AvalonWorkTarget;
  readonly title: (summary: AvalonMoneySummary) => string;
  readonly children: (summary: AvalonMoneySummary) => React.ReactNode;
}) {
  const money = useSummary(props.target);
  const { state } = money;
  if (state._tag !== "ready")
    return (
      <Page title={AVALON_MONEY.title}>
        {state._tag === "loading" ? (
          <AvalonLoading
            label="Loading Money"
            onRetry={money.refresh}
            skeleton={<AvalonMoneyHeroSkeleton />}
          />
        ) : (
          <ListSection>
            <AvalonLoadFailedRow
              title={AVALON_MONEY.loadFailed}
              cause={state._tag === "failed" ? state.cause : null}
              onRetry={money.refresh}
            />
          </ListSection>
        )}
      </Page>
    );
  return <Page title={props.title(state.value)}>{props.children(state.value)}</Page>;
}

/** This month: what came in and went out, tax withheld, and spending by category. */
function MonthPage(props: AvalonWorkTarget) {
  const lists = useAvalonLists(props, { enabled: true, money: true });
  const openList = useAvalonOpenList(props);
  return (
    <SummaryPage target={props} title={(summary) => avalonMoneyView(summary, []).monthLabel}>
      {(summary) => {
        const view = avalonMoneyView(summary, avalonListsOf(lists));
        return (
          <>
            <ListSection>
              <View className="flex-row gap-4 bg-grouped-card px-4 py-2.5">
                <Figure figure={view.received} onOpen={openList} />
                <Figure figure={view.spent} onOpen={openList} />
              </View>
              {view.tdsDeducted === null ? null : (
                <View className="flex-row gap-4 bg-grouped-card px-4 py-2.5">
                  <Figure figure={view.tdsDeducted} onOpen={openList} />
                </View>
              )}
            </ListSection>
            {view.categories.length === 0 ? null : (
              <ListSection title={AVALON_MONEY.byCategory}>
                {view.categories.map((category) => {
                  const { open } = category;
                  return (
                    <AvalonMoneyRow
                      key={category.key}
                      label={category.label}
                      amounts={[category.amount]}
                      onPress={open === null ? null : () => openList(open)}
                    />
                  );
                })}
              </ListSection>
            )}
          </>
        );
      }}
    </SummaryPage>
  );
}

function OutlookPage(props: AvalonWorkTarget) {
  const rates = useAvalonRates(props);
  return (
    <Page title={AVALON_MONEY_HOME.nextDays}>
      <AvalonOutlookSection {...props} seq={null} rates={rates} partners={false} />
    </Page>
  );
}

/** What to look at: money facts for this person, and entries agents suggested. */
function LookPage(props: AvalonWorkTarget) {
  const navigation = useNavigation();
  const openList = useAvalonOpenList(props);
  const lists = useAvalonLists(props, { enabled: true, money: true });
  const directory = useAvalonWorkDirectory(props, true);
  const open = useOpenEntry(props);
  const money = useSummary(props);
  const openRecord = (to: AvalonAttentionOpen) => {
    if (to.type === "record") navigation.navigate("AvalonWorkItem", { ...props, task: to.key });
  };
  const view =
    money.state._tag === "ready" ? avalonMoneyView(money.state.value, avalonListsOf(lists)) : null;
  return (
    <Page title={AVALON_MONEY_HOME.toLook}>
      <AvalonAttentionSection
        {...props}
        scope={{ type: "money" }}
        names={directory.names}
        onOpen={openRecord}
      />
      {view === null || view.suggested.length === 0 ? null : (
        <AvalonMoneySuggested
          {...props}
          rows={view.suggested}
          more={view.suggestedMore}
          onOpenKey={open}
          onOpenList={openList}
          onChanged={money.refresh}
        />
      )}
    </Page>
  );
}

/**
 * Reports: the places people go from Money (quotes, budgets, expenses, subscriptions, dates,
 * receipts, goals, the year and the charts). What is set once (bank alerts, statements, exchange
 * rates) is in the set-up menu on Money's bar.
 */
function SetupPage(props: AvalonWorkTarget) {
  const [expanded, setExpanded] = useState(false);
  const m = useMessages();
  const navigation = useNavigation();
  const now = new Date(useNowMinuteMs());
  const rates = useAvalonRates(props);
  const datesAllowed = useAtomValue(avalonClient.workDates.permissionAtom(props.environmentId));
  const invoicesOn = useAvalonSectionOn(props.environmentId, "invoices");
  const lists = useAvalonLists(props, { enabled: true, money: true });
  const directory = useAvalonWorkDirectory(props, true);
  const openList = useAvalonOpenList(props);
  const open = useOpenEntry(props);
  return (
    <SummaryPage target={props} title={() => AVALON_MONEY_HOME.setupTitle}>
      {(summary) => {
        const view = avalonMoneyView(summary, avalonListsOf(lists));
        const { expenses } = view;
        const months = avalonReportMonths(view.months, expanded, m);
        return (
          <>
            <View className="gap-2">
              {invoicesOn ? (
                <AvalonQuotesSection
                  {...props}
                  seq={null}
                  rates={rates}
                  lists={avalonListsOf(lists)}
                />
              ) : null}
              <AvalonBudgetsSection
                {...props}
                seq={null}
                rates={rates}
                lists={avalonListsOf(lists)}
              />
              {expenses === null ? null : (
                <AvalonFoldSection
                  title={expenses.label}
                  summary={expenses.summary}
                  onOpen={() => openList(expenses.open)}
                />
              )}
              <AvalonSubscriptionsSection
                {...props}
                lists={avalonListsOf(lists)}
                directory={directory}
                seq={null}
                rates={rates}
              />
              {datesAllowed ? (
                <AvalonFoldSection
                  title={AVALON_MONEY.allDates}
                  summary={AVALON_MONEY.upcomingCount(summary.upcomingTotal)}
                  onOpen={() => navigation.navigate("AvalonDates", props)}
                />
              ) : summary.upcomingTotal === 0 ? null : (
                <AvalonFoldSection
                  title={AVALON_MONEY.upcoming}
                  summary={AVALON_MONEY.upcomingCount(summary.upcomingTotal)}
                >
                  {avalonDatesAgenda(summary.upcoming, directory.names, now).flatMap((day) =>
                    day.rows.map((row) => (
                      <AvalonDateRowLine key={row.id} row={row} onPress={() => open(row.key)} />
                    )),
                  )}
                </AvalonFoldSection>
              )}
              <AvalonReceiptsSection {...props} seq={null} />
              <AvalonGoals {...props} seq={null} />
              <AvalonFoldSection title={view.yearLabel} summary={null}>
                <View className="flex-row gap-4 bg-grouped-card px-4 py-2.5">
                  <Figure figure={view.yearReceived} onOpen={openList} />
                  <Figure figure={view.yearSpent} onOpen={openList} />
                </View>
                {view.yearTdsDeducted === null ? null : (
                  <View className="flex-row gap-4 bg-grouped-card px-4 py-2.5">
                    <Figure figure={view.yearTdsDeducted} onOpen={openList} />
                  </View>
                )}
              </AvalonFoldSection>
              <AvalonFoldSection title={AVALON_MONEY.months} summary={null}>
                {view.charts.map((chart) => (
                  <View
                    key={chart.unit.kind === "money" ? chart.unit.currency : ""}
                    className="bg-grouped-card px-4 py-2.5"
                  >
                    <AvalonChart view={avalonChartView(chart)} />
                  </View>
                ))}
                {months.rows.map((month) => {
                  const received = month.openReceived;
                  const spent = month.openSpent;
                  return (
                    <View key={month.month} className="gap-1 bg-grouped-card px-4 py-2.5">
                      <Text textRole="footnote" className="text-foreground-muted">
                        {month.label}
                      </Text>
                      <View className="flex-row gap-4">
                        <MonthFigure
                          label={AVALON_MONEY.received}
                          amount={month.received}
                          onOpen={received === null ? null : () => openList(received)}
                        />
                        <MonthFigure
                          label={AVALON_MONEY.spent}
                          amount={month.spent}
                          onOpen={spent === null ? null : () => openList(spent)}
                        />
                      </View>
                    </View>
                  );
                })}
                {months.toggle === null ? null : (
                  <ListActionRow label={months.toggle} onPress={() => setExpanded(!expanded)} />
                )}
              </AvalonFoldSection>
            </View>
          </>
        );
      }}
    </SummaryPage>
  );
}

function MonthFigure(props: {
  readonly label: string;
  readonly amount: string;
  readonly onOpen: (() => void) | null;
}) {
  const { onOpen } = props;
  return (
    <Pressable
      accessibilityRole={onOpen === null ? "text" : "button"}
      accessibilityLabel={`${props.label}: ${props.amount}`}
      disabled={onOpen === null}
      onPress={() => onOpen?.()}
      className="min-h-11 min-w-0 flex-1 justify-center active:opacity-60"
    >
      <Text textRole="footnote" className="text-foreground-muted">
        {props.label}
      </Text>
      <Text textRole="body" className="tabular-nums text-foreground">
        {props.amount}
      </Text>
    </Pressable>
  );
}

/** A partner's figure: its total at the top, then each entry behind it, each opening its entry. */
function EntriesPage(props: AvalonWorkTarget & { readonly figure: string }) {
  const now = new Date(useNowMinuteMs());
  const { state, refresh } = useAvalonCash(props, true);
  const open = useOpenEntry(props);
  const label = props.figure.split("\n")[1];
  const page = state._tag === "ready" ? avalonFigureEntries(state.value, props.figure, now) : null;
  return (
    <Page title={label ?? AVALON_MONEY.title}>
      {state._tag === "loading" ? (
        <AvalonLoading
          label={AVALON_MONEY_HOME.loading}
          onRetry={refresh}
          skeleton={<AvalonMoneyHeroSkeleton />}
        />
      ) : page === null ? (
        <ListSection>
          <Plain>{AVALON_MONEY_HOME.nothingBehind}</Plain>
        </ListSection>
      ) : (
        <>
          <View accessible className="gap-0.5 px-2">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              {page.title}
            </Text>
            {page.amounts.map((amount) => (
              <Text
                key={amount}
                textRole="largeTitle"
                selectable
                className="font-t3-bold tabular-nums text-foreground"
              >
                {amount}
              </Text>
            ))}
            {page.line === null ? null : (
              <Text textRole="footnote" className="text-foreground-muted">
                {page.line}
              </Text>
            )}
          </View>
          <ListSection>
            {page.rows.map((row) => {
              const { key } = row;
              return (
                <AvalonMoneyRow
                  key={row.id}
                  label={row.label}
                  line={row.line}
                  amounts={row.amount === null ? [] : [row.amount]}
                  onPress={key === null ? null : () => open(key as AvalonRecordKey)}
                />
              );
            })}
            {page.rows.length === 0 ? <Plain>{AVALON_MONEY_HOME.nothingBehind}</Plain> : null}
          </ListSection>
        </>
      )}
    </Page>
  );
}
