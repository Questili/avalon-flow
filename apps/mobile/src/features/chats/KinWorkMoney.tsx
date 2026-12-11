import { KIN_BILLS } from "@t3tools/client-runtime/kin/kinBills";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { kinWorkOffline } from "@t3tools/client-runtime/kin/kinWork";
import { kinWorkReadUnreachable } from "@t3tools/client-runtime/kin/kinWorkForms";
import { kinNothingShown, kinScopeNote } from "@t3tools/client-runtime/kin/kinViewerScope";
import { useNavigation } from "@react-navigation/native";
import {
  KIN_DATES,
  kinDatesAgenda,
  type KinDateRowView,
} from "@t3tools/client-runtime/kin/kinDates";
import {
  KIN_MONEY,
  KIN_MONEY_BLOCKS,
  kinMoneyView,
  type KinListOpen,
  type KinMoneyBlock,
} from "@t3tools/client-runtime/kin/kinMoney";
import { KIN_MONEY_HOME, KIN_MONEY_HOME_COPY } from "@t3tools/client-runtime/kin/kinMoneyHome";
import { KIN_BANK_SENDERS } from "@t3tools/client-runtime/kin/kinBankSenders";
import { KIN_CURRENCY } from "@t3tools/client-runtime/kin/kinCurrency";
import { KIN_BANK } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_MONEY_FORMS } from "@t3tools/client-runtime/kin/kinMoneyForms";
import { KIN_WORK_HOME, kinWorkAskDraft } from "@t3tools/client-runtime/kin/kinWorkHome";
import type { KinWorkLive } from "@t3tools/client-runtime/kin/kinWorkStream";
import { useAtomValue } from "@effect/atom-react";
import { Fragment } from "react";
import type { KinMoneySummary } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import * as Dialog from "../../components/ui/Dialog";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListSection } from "../../components/ui/ListSection";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { useKinMoneyFacts } from "./KinAttention";
import { KinGoals } from "./KinGoals";
import {
  KinMoneyBank,
  KinMoneyFolds,
  KinMoneyLedgers,
  KinMoneyLook,
  KinMoneyOwed,
  KinMoneyPartners,
  KinMoneyRecent,
  KinMoneySetupRow,
  useKinOpenMoneyPage,
} from "./KinMoneyHome";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinScrollView } from "./components/KinScrollView";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { kinTabActions, useKinTab, kinTabFoot } from "./components/KinTab";
import { KinFoldSection, KinWorkStaleNotice } from "./components/KinWorkPieces";
import { kinClient } from "./state/kinClient";
import { useKinBillReader } from "./state/useKinBills";
import { useKinOpenBillsChat } from "./state/useKinOpenChat";
import { KinChooseCountry } from "./components/KinCountryFirst";
import { useKinIsOwnerLevel, useKinPlaceReach, useKinViewerScope } from "./state/kinChatOnly";
import {
  kinListsOf,
  useKinAskAgent,
  useKinCountryNeeded,
  useKinLists,
  useKinMoneySummary,
} from "./state/useKinMoney";
import { useKinHostAt } from "./state/useKinHost";
import { refreshKinWorkLive, type KinWorkDirectory, type KinWorkTarget } from "./state/useKinWork";
import { KinLoadFailedRow } from "./components/KinLoadFailed";
import { kinLines, useKinTextGrows } from "./components/kinTextGrows";
import { useKinSectionOn, useKinShell } from "./state/useKinShell";

type Shared = KinWorkTarget & {
  readonly live: KinWorkLive;
  readonly stale: boolean;
  readonly directory: KinWorkDirectory;
};

/** Where a figure's entries open: the list, narrowed to them. */
export function useKinOpenList(target: KinWorkTarget) {
  const navigation = useNavigation();
  return (open: KinListOpen) =>
    navigation.navigate("KinList", {
      ...target,
      list: open.list,
      filter: JSON.stringify(open.filter),
    });
}

/** Money's page, with its ways to add and to hand over to an agent in the bar. */
function AreaFrame(props: {
  readonly target: KinWorkTarget;
  readonly stale: boolean;
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
  /** While the company's country is not chosen, only a goal is offered: nothing that records money. */
  readonly waiting?: boolean;
  /** When the figures shown were read, said while Kin isn't answering. */
  readonly readAt?: number | null;
  readonly children: React.ReactNode;
}) {
  const navigation = useNavigation();
  const tab = useKinTab();
  const m = useMessages();
  const agent = useKinAskAgent(props.target, "money");
  const canReceipt = useAtomValue(kinClient.makeReceipt.permissionAtom(props.target.environmentId));
  // Invoices and quotes off: no way to make one.
  const invoicesOn = useKinSectionOn(props.target.environmentId, "invoices");
  const canInvoice =
    useAtomValue(kinClient.workNewInvoice.permissionAtom(props.target.environmentId)) && invoicesOn;
  const canExpense = useAtomValue(
    kinClient.workNewExpense.permissionAtom(props.target.environmentId),
  );
  const canBills = useAtomValue(kinClient.billsAdd.permissionAtom(props.target.environmentId));
  const canRates = useAtomValue(kinClient.companyRead.permissionAtom(props.target.environmentId));
  const ownerLevel = useKinIsOwnerLevel(props.target.environmentId);
  const reader = useKinBillReader(props.target);
  const openBills = useKinOpenBillsChat();
  const base = {
    environmentId: String(props.target.environmentId),
    orgId: String(props.target.orgId),
  };
  // The day's four; goals, budgets, subscriptions and quotes are added in their own sections.
  const daily: ReadonlyArray<AppBarMenuItem> = [
    ...(canInvoice
      ? [
          {
            id: "invoice",
            title: KIN_MONEY_FORMS.invoice.add,
            subtitle: KIN_MONEY_FORMS.invoice.addDetail,
            icon: "doc.text" as const,
            onPress: () => navigation.navigate("KinInvoiceNew", base),
          },
        ]
      : []),
    // Typed by hand where the host takes it; else the agent logs it, as before.
    ...(canExpense
      ? [
          {
            id: "expense",
            title: KIN_WORK_HOME.addExpense,
            subtitle: KIN_MONEY_FORMS.expense.addDetail,
            icon: "tag" as const,
            onPress: () => navigation.navigate("KinExpenseNew", base),
          },
        ]
      : agent === null
        ? []
        : [
            {
              id: "expense",
              title: KIN_WORK_HOME.addExpense,
              subtitle: `${agent.name} logs it`,
              icon: "tag" as const,
              onPress: () => agent.ask("Log an expense: "),
            },
          ]),
    // Bills are added in the chat with the agent that reads them.
    ...(canBills && reader != null
      ? [
          {
            id: "bills",
            title: KIN_BILLS.add,
            subtitle: KIN_BILLS.addDetail,
            icon: "photo" as const,
            onPress: () =>
              void openBills(props.target.environmentId, props.target.orgId, reader.agentId).then(
                (problem) => {
                  if (problem !== null) Dialog.alert(problem);
                },
              ),
          },
        ]
      : []),
    ...(canReceipt
      ? [
          {
            id: "receipt",
            title: KIN_WORK_HOME.addReceipt,
            subtitle: "Numbered, with its PDF",
            icon: "doc.text" as const,
            onPress: () => navigation.navigate("KinReceiptNew", base),
          },
        ]
      : []),
  ];
  // While the country waits, nothing that records money; a goal is set in its own section.
  const addItems = props.waiting === true ? [] : daily;
  // Set once, so behind its own quiet menu: bank alerts and statements (the owner level's), rates.
  const setupItems: ReadonlyArray<AppBarMenuItem> =
    props.waiting === true
      ? []
      : [
          ...(ownerLevel
            ? [
                {
                  id: "bank-alerts",
                  title: KIN_BANK_SENDERS.title,
                  icon: "envelope" as const,
                  onPress: () => navigation.navigate("KinCompany", base),
                },
                ...(agent === null
                  ? []
                  : [
                      {
                        id: "statement",
                        title: KIN_BANK.upload,
                        icon: "arrow.up.doc" as const,
                        onPress: () => agent.ask(KIN_BANK.uploadMessage),
                      },
                    ]),
              ]
            : []),
          ...(canRates
            ? [
                {
                  id: "rates",
                  title: KIN_CURRENCY.rates,
                  icon: "arrow.left.arrow.right" as const,
                  onPress: () => navigation.navigate("KinRates", base),
                },
              ]
            : []),
        ];
  // The counts may be what failed, so they are read again with the area's own figures.
  const refresh = () => {
    refreshKinWorkLive(props.target);
    props.onRefresh();
  };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={KIN_WORK_HOME.places.money}
        {...(tab === null ? { onBack: () => navigation.goBack() } : {})}
        actions={kinTabActions(tab, [
          // Money has no list to filter, so its search finds anything, like the web's.
          {
            accessibilityLabel: KIN_WORK_HOME.search,
            icon: "magnifyingglass",
            onPress: () => navigation.navigate("KinSearch", base),
          },
          ...(agent === null
            ? []
            : [
                {
                  accessibilityLabel: `Ask ${agent.name}`,
                  icon: "bubble.left" as const,
                  onPress: () => agent.ask(kinWorkAskDraft("money")),
                },
              ]),
        ])}
        menus={[
          ...(addItems.length === 0
            ? []
            : [
                { title: KIN_WORK_HOME.add, icon: "plus" as const, primary: true, items: addItems },
              ]),
          ...(setupItems.length === 0
            ? []
            : [
                {
                  title: m(KIN_MONEY_HOME_COPY.setup),
                  icon: "slider.horizontal.3" as const,
                  items: setupItems,
                },
              ]),
        ]}
      />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          // Pull to read the figures again; the bar keeps no Refresh button.
          refreshControl={<RefreshControl refreshing={props.refreshing} onRefresh={refresh} />}
          contentContainerStyle={{
            paddingTop: 8,
            paddingBottom: kinTabFoot(tab?.bottomClearance ?? 0),
            gap: 16,
          }}
        >
          {props.stale ? (
            <View className="px-4">
              <KinWorkStaleNotice
                environmentId={props.target.environmentId}
                onRetry={refresh}
                readAt={props.readAt ?? null}
              />
            </View>
          ) : null}
          <View className="gap-4 px-4">{props.children}</View>
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

/** Something with a date, whatever list it is in. */
export function KinDateRowLine(props: {
  readonly row: KinDateRowView;
  /** Says the day on the row, where no heading above it does. */
  readonly dated?: boolean;
  readonly onPress: () => void;
}) {
  const grows = useKinTextGrows();
  const { row } = props;
  const detail = [props.dated ? row.when : null, row.time, row.line]
    .filter((part) => part !== null)
    .join(" · ");
  const hasTrailing = row.amount !== null || row.late;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={row.accessibilityLabel}
      onPress={props.onPress}
      className={cn(
        "min-h-14 bg-grouped-card px-4 py-2.5 active:opacity-60",
        grows ? "gap-1.5" : "flex-row items-center gap-3",
      )}
    >
      <View className={cn("gap-0.5", !grows && "min-w-0 flex-1")}>
        <Text
          textRole="body"
          numberOfLines={kinLines(2, grows)}
          className={row.closed ? "text-foreground-muted" : "text-foreground"}
        >
          {row.title}
        </Text>
        <Text
          textRole="footnote"
          numberOfLines={kinLines(1, grows)}
          className="text-foreground-muted"
        >
          {detail}
        </Text>
      </View>
      {hasTrailing ? (
        <View
          className={cn(
            grows ? "flex-row flex-wrap items-center gap-x-3 gap-y-0.5" : "items-end gap-0.5",
          )}
        >
          {row.amount === null ? null : (
            <Text textRole="body" className="tabular-nums text-foreground">
              {row.amount}
            </Text>
          )}
          {row.late ? (
            <Text textRole="footnote" className="font-t3-medium text-danger-foreground">
              {KIN_DATES.overdue}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
}

/** Money: who owes us, what came in and went out, the year so far, and what is coming up. */
export function KinMoneyArea(props: Shared) {
  const navigation = useNavigation();
  const target = { environmentId: props.environmentId, orgId: props.orgId };
  const invoicesOn = useKinSectionOn(props.environmentId, "invoices");
  const shell = useKinShell(props.environmentId);
  const seq = props.stale ? null : props.live.seq;
  const datesAllowed = useAtomValue(kinClient.workDates.permissionAtom(target.environmentId));
  // Only a viewer who can't open Dates is drawn the coming-up rows themselves.
  const money = useKinMoneySummary(target, {
    enabled: true,
    use: datesAllowed ? "screen" : "rows",
  });
  const lists = useKinLists(target, { enabled: true, money: true });
  const agent = useKinAskAgent(target);
  const canAddLead = useAtomValue(kinClient.leadCreate.permissionAtom(target.environmentId));
  const now = new Date(useNowMinuteMs());
  const openList = useKinOpenList(target);
  const openPage = useKinOpenMoneyPage(target);
  const { names } = props.directory;
  const facts = useKinMoneyFacts(target, names);
  const scope = useKinViewerScope(props.environmentId);
  const countryNeeded = useKinCountryNeeded(target);
  const ownerLevel = useKinIsOwnerLevel(props.environmentId);
  const reach = useKinPlaceReach(props.environmentId);
  const scopeNote = kinScopeNote("money", scope);
  const { state } = money;
  const link = kinHostLink(useKinHostAt(props.environmentId));
  const stale = props.stale || (state._tag === "ready" && state.stale);
  const frame = {
    target,
    stale,
    onRefresh: () => {
      money.refresh();
      lists.refresh();
    },
    refreshing: state._tag === "ready" && (money.waiting || lists.waiting),
  };
  const upcoming = (summary: KinMoneySummary) =>
    summary.upcomingTotal === 0 ? null : datesAllowed ? (
      <KinFoldSection
        title={KIN_MONEY.upcoming}
        summary={KIN_MONEY.upcomingCount(summary.upcomingTotal)}
        onOpen={() => navigation.navigate("KinDates", target)}
      />
    ) : (
      // A teammate can't read the whole calendar; what Money already sent unfolds here.
      <KinFoldSection
        title={KIN_MONEY.upcoming}
        summary={KIN_MONEY.upcomingCount(summary.upcomingTotal)}
      >
        {kinDatesAgenda(summary.upcoming, names, now).flatMap((day) =>
          day.rows.map((row) => (
            <KinDateRowLine
              key={row.id}
              row={row}
              onPress={() => navigation.navigate("KinWorkItem", { ...target, task: row.key })}
            />
          )),
        )}
      </KinFoldSection>
    );
  // No figures and nothing that records money; Dates and Goals stay. A teammate kept out of
  // Money sees Money's own refusal, as before.
  if (countryNeeded && (ownerLevel || reach?.money === true)) {
    return (
      <AreaFrame {...frame} waiting>
        {ownerLevel ? (
          <EmptyState
            variant="plain"
            {...KIN_MONEY.countryFirst}
            action={<KinChooseCountry target={target} />}
          />
        ) : (
          <EmptyState variant="plain" {...KIN_MONEY.countryFirstMember} />
        )}
        <View className="gap-2">
          {state._tag === "ready" ? upcoming(state.value) : null}
          <KinGoals {...target} seq={seq} />
        </View>
      </AreaFrame>
    );
  }
  if (state._tag !== "ready") {
    const unreachable = kinWorkReadUnreachable(state, link);
    if (unreachable || state._tag === "refused")
      return (
        <AreaFrame {...frame} stale={props.stale && !unreachable}>
          <EmptyState
            variant="plain"
            {...(unreachable ? kinWorkOffline("money") : KIN_MONEY.onlyOwner)}
          />
        </AreaFrame>
      );
    // The same layout while it loads or after a failure: each part says so in its own place.
    return (
      <AreaFrame {...frame}>
        <KinMoneyBank {...target} onOpen={() => openPage("bank")} />
        <KinMoneyRecent {...target} onOpenList={openList} />
        <ListSection title={KIN_MONEY_HOME.owed}>
          {state._tag === "loading" ? (
            <Text textRole="body" className="bg-grouped-card px-4 py-3 text-foreground-muted">
              {KIN_MONEY_HOME.loading}
            </Text>
          ) : (
            <KinLoadFailedRow
              title={KIN_MONEY.loadFailed}
              cause={state._tag === "failed" ? state.cause : null}
              onRetry={money.refresh}
            />
          )}
        </ListSection>
        <KinMoneySetupRow {...target} />
      </AreaFrame>
    );
  }
  const summary = state.value;
  const view = kinMoneyView(summary, kinListsOf(lists), shell);
  const blocks: Record<KinMoneyBlock, React.ReactNode> = {
    bank: (
      <KinMoneyBank
        {...target}
        quiet={view.empty && agent === null && canAddLead}
        onOpen={() => openPage("bank")}
      />
    ),
    recent: <KinMoneyRecent {...target} onOpenList={openList} />,
    owed: view.empty ? null : (
      <KinMoneyOwed
        summary={summary}
        lists={kinListsOf(lists)}
        invoicesOn={invoicesOn}
        onOpenList={openList}
        onOpenEntry={(task) => navigation.navigate("KinWorkItem", { ...target, task })}
      />
    ),
    partners: <KinMoneyPartners {...target} />,
    folds: view.empty ? (
      <KinMoneySetupRow {...target} />
    ) : (
      <KinMoneyFolds {...target} summary={summary} />
    ),
    ledgers: view.empty ? null : (
      <KinMoneyLedgers
        {...target}
        lists={kinListsOf(lists)}
        invoicesOn={invoicesOn}
        onOpenList={openList}
      />
    ),
    look: view.empty ? null : (
      <KinMoneyLook
        {...target}
        summary={summary}
        facts={facts}
        suggested={view.suggested}
        onOpenEntry={(task) => navigation.navigate("KinWorkItem", { ...target, task })}
      />
    ),
  };
  // Before anything is tracked, one sentence says what Money will show; the bank leads the way in.
  const first =
    !view.empty || !scope.all ? null : agent !== null ? null : canAddLead ? (
      <Button
        tone="primary"
        label={KIN_MONEY.createChief}
        onPress={() => navigation.navigate("KinLeadForm", { ...target, suggest: "chief" })}
      />
    ) : null;
  return (
    <AreaFrame {...frame} readAt={Date.parse(summary.asOf)} stale={stale}>
      {scopeNote === null ? null : (
        <Text textRole="body" className="px-2 text-foreground-muted">
          {scopeNote}
        </Text>
      )}
      {KIN_MONEY_BLOCKS.map((block) => (
        <Fragment key={block}>{blocks[block]}</Fragment>
      ))}
      {view.empty ? (
        <EmptyState
          variant="plain"
          {...(kinNothingShown("money", scope) ?? KIN_MONEY.none)}
          {...(first === null ? {} : { action: first })}
        />
      ) : null}
    </AreaFrame>
  );
}
