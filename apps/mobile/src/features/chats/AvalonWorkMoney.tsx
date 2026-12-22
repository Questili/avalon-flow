import {
  avalonAccessMeAtom,
  avalonTeamAccessAtom,
} from "@t3tools/client-runtime/avalon/avalonAccess";
import { AVALON_READ_COPY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { avalonPlaceReach } from "@t3tools/client-runtime/avalon/avalonJoin";
import { avalonDirectoryOrgsAtom } from "@t3tools/client-runtime/avalon/avalonRefresh";
import {
  avalonSectionOffNotice,
  avalonSectionOn,
} from "@t3tools/client-runtime/avalon/avalonShell";
import {
  AVALON_WORK_LOAD_FAILED,
  avalonWorkFailuresOf,
  avalonWorkOffline,
  avalonWorkRefused,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonWorkReadUnreachable } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import {
  avalonMoneyNothingShown,
  avalonScopeNote,
  avalonViewerScope,
  type AvalonViewerScope,
} from "@t3tools/client-runtime/avalon/avalonViewerScope";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_DATES,
  avalonDatesAgenda,
  type AvalonDateRowView,
} from "@t3tools/client-runtime/avalon/avalonDates";
import {
  AVALON_MONEY,
  AVALON_MONEY_BLOCKS,
  avalonMoneyView,
  type AvalonListOpen,
  type AvalonMoneyBlock,
} from "@t3tools/client-runtime/avalon/avalonMoney";
import {
  AVALON_MONEY_HOME,
  AVALON_MONEY_HOME_COPY,
} from "@t3tools/client-runtime/avalon/avalonMoneyHome";
import { AVALON_BANK_SENDERS } from "@t3tools/client-runtime/avalon/avalonBankSenders";
import { AVALON_CURRENCY } from "@t3tools/client-runtime/avalon/avalonCurrency";
import { AVALON_BANK } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_MONEY_FORMS } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import { AVALON_WORK_HOME } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import type { AvalonWorkLive } from "@t3tools/client-runtime/avalon/avalonWorkStream";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { Fragment } from "react";
import {
  avalonOwnerLevel,
  type AvalonAccessMeResult,
  type AvalonListDefinition,
  type AvalonMoneySummary,
  type AvalonRecordKey,
  type AvalonShell,
  type AvalonSpaceSlot,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AvalonWorkSearch } from "./AvalonWorkSearch";
import * as Dialog from "../../components/ui/Dialog";
import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListSection } from "../../components/ui/ListSection";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAvalonMoneyFacts } from "./AvalonAttention";
import { AvalonGoals } from "./AvalonGoals";
import {
  AvalonMoneyBank,
  AvalonMoneyFolds,
  AvalonMoneyLedgers,
  AvalonMoneyLook,
  AvalonMoneyOwed,
  AvalonMoneyPartners,
  AvalonMoneyRecent,
  AvalonMoneySetupRow,
  useAvalonOpenMoneyPage,
} from "./AvalonMoneyHome";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { avalonTabActions, useAvalonTab, avalonTabFoot } from "./components/AvalonTab";
import { AvalonFoldSection, AvalonWorkStaleNotice } from "./components/AvalonWorkPieces";
import { avalonClient, retryAvalonAccess } from "./state/avalonClient";
import { useAvalonBillReader } from "./state/useAvalonBills";
import { useAvalonOpenBillsChat } from "./state/useAvalonOpenChat";
import { AvalonChooseCountry } from "./components/AvalonCountryFirst";
import {
  avalonListsOf,
  useAvalonAskAgent,
  useAvalonLists,
  useAvalonMoneySummary,
} from "./state/useAvalonMoney";
import { useAvalonHostAt } from "./state/useAvalonHost";
import {
  refreshAvalonWorkLive,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { AvalonLoadFailed, AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonMoneyHeroSkeleton } from "./components/AvalonSkeletons";
import { avalonLines, useAvalonTextGrows } from "./components/avalonTextGrows";

type Shared = AvalonWorkTarget & {
  readonly live: AvalonWorkLive;
  readonly stale: boolean;
  readonly directory: AvalonWorkDirectory;
};

/** Where a figure's entries open: the list, narrowed to them. */
export function useAvalonOpenList(target: AvalonWorkTarget) {
  const navigation = useNavigation();
  return (open: AvalonListOpen) =>
    navigation.navigate("AvalonList", {
      ...target,
      list: open.list,
      filter: JSON.stringify(open.filter),
    });
}

const noTeamAccessAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonAccessMeResult, unknown>> =
  Atom.make(AsyncResult.initial());

export type AvalonMoneyAccess =
  | { readonly _tag: "workRefused" }
  | {
      readonly _tag: "sectionOff";
      readonly notice: { readonly title: string; readonly detail: string };
    }
  | { readonly _tag: "refused" }
  | { readonly _tag: "failed"; readonly cause: unknown }
  | { readonly _tag: "pending" }
  | {
      readonly _tag: "allowed";
      readonly ownerLevel: boolean;
      readonly shell: AvalonShell | undefined;
      readonly countryNeeded: boolean;
      readonly scope: AvalonViewerScope;
    };

/**
 * Decides whether Money may read or show controls without issuing Money RPCs.
 * Reads the target org's own live access answer so direct links and other teams never reuse
 * another company's shell or permissions.
 */
export function useAvalonMoneyAccess(target: AvalonWorkTarget): AvalonMoneyAccess {
  const workAllowed = useAtomValue(avalonClient.workRead.permissionStateAtom(target.environmentId));
  const envMe = useAtomValue(avalonAccessMeAtom(connectionAtomRuntime, target.environmentId));
  const firstOrg = useAtomValue(avalonDirectoryOrgsAtom(target.environmentId))[0];
  const otherOrg = firstOrg !== undefined && firstOrg !== target.orgId;
  const needsTeam = envMe === null || otherOrg;
  const teamResult = useAtomValue(
    needsTeam
      ? avalonTeamAccessAtom(connectionAtomRuntime, target.environmentId, target.orgId)
      : noTeamAccessAtom,
  );
  const teamMe = AsyncResult.getOrElse(teamResult, () => null);
  const me = teamMe ?? (otherOrg ? null : envMe);
  const shell = me?.shell;
  const ownerLevel = avalonOwnerLevel(me?.access);
  const reach = avalonPlaceReach(me);
  if (workAllowed === "refused") return { _tag: "workRefused" };
  const sectionOff = avalonSectionOffNotice(shell, "money", ownerLevel);
  if (sectionOff !== null) return { _tag: "sectionOff", notice: sectionOff };
  if (me?.refused?.money === true || (!ownerLevel && reach !== null && !reach.money))
    return { _tag: "refused" };
  if (me === null && needsTeam && teamResult._tag === "Failure" && !teamResult.waiting) {
    if (avalonWorkFailuresOf(teamResult.cause).some(avalonWorkRefused)) return { _tag: "refused" };
    return { _tag: "failed", cause: teamResult.cause };
  }
  if (me === null) return { _tag: "pending" };
  if (!ownerLevel && reach === null) {
    // Hosts older than `places` expose Money only to owner-level viewers.
    return { _tag: "refused" };
  }
  return {
    _tag: "allowed",
    ownerLevel,
    shell,
    countryNeeded: me.countryNeeded === true,
    scope: avalonViewerScope(me),
  };
}

export type AvalonMoneyBankSetup = { readonly alerts: boolean; readonly statement: boolean };
const ALL_BANK_SETUP: AvalonMoneyBankSetup = { alerts: true, statement: true };

/**
 * Money's ways in, as bar menus: Add (the day's four) and set-up. While the country waits,
 * when Money is turned off, or when the viewer may not open Money, returns no menus.
 * `bankSetup` picks which bank set-up actions the menu offers, as a Space may place them itself.
 */
export function useAvalonMoneyMenus(
  target: AvalonWorkTarget,
  waiting: boolean,
  bankSetup = ALL_BANK_SETUP,
): ReadonlyArray<AppBarMenu> {
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const access = useAvalonMoneyAccess(target);
  const active = !waiting && access._tag === "allowed";
  const agent = useAvalonAskAgent(target, "money");
  const ownerLevel = active && access.ownerLevel;
  const canReceipt =
    useAtomValue(avalonClient.makeReceipt.permissionAtom(target.environmentId)) && ownerLevel;
  // Invoices and quotes off: no way to make one.
  const invoicesOn = active && avalonSectionOn(access.shell, "invoices");
  const canInvoice =
    useAtomValue(avalonClient.workNewInvoice.permissionAtom(target.environmentId)) &&
    invoicesOn &&
    ownerLevel;
  const canExpense =
    useAtomValue(avalonClient.workNewExpense.permissionAtom(target.environmentId)) && ownerLevel;
  const canBills =
    useAtomValue(avalonClient.billsAdd.permissionAtom(target.environmentId)) && ownerLevel;
  const canAlerts = useAtomValue(avalonClient.bankSendersList.permissionAtom(target.environmentId));
  const canRates =
    useAtomValue(avalonClient.companyRead.permissionAtom(target.environmentId)) && ownerLevel;
  const reader = useAvalonBillReader(active ? target : null);
  const openBills = useAvalonOpenBillsChat();
  if (!active) return [];
  const base = {
    environmentId: String(target.environmentId),
    orgId: String(target.orgId),
  };
  // The day's four; goals, budgets, subscriptions and quotes are added in their own sections.
  const daily: ReadonlyArray<AppBarMenuItem> = [
    ...(canInvoice
      ? [
          {
            id: "invoice",
            title: AVALON_MONEY_FORMS.invoice.add,
            icon: "doc.text" as const,
            onPress: () => navigation.navigate("AvalonInvoiceNew", base),
          },
        ]
      : []),
    // Typed by hand where the host takes it; else the agent logs it, as before.
    ...(canExpense
      ? [
          {
            id: "expense",
            title: AVALON_WORK_HOME.addExpense,
            icon: "tag" as const,
            onPress: () => navigation.navigate("AvalonExpenseNew", base),
          },
        ]
      : agent === null
        ? []
        : [
            {
              id: "expense",
              title: AVALON_WORK_HOME.addExpense,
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
            title: AVALON_BILLS.add,
            subtitle: gt`Photos or PDFs in an agent chat`,
            icon: "photo" as const,
            onPress: () =>
              void openBills(target.environmentId, target.orgId, reader.agentId).then((problem) => {
                if (problem !== null) Dialog.alert(problem);
              }),
          },
        ]
      : []),
    ...(canReceipt
      ? [
          {
            id: "receipt",
            title: gt`Issue receipt`,
            subtitle: gt`For money received in advance`,
            icon: "doc.text" as const,
            onPress: () => navigation.navigate("AvalonReceiptNew", base),
          },
        ]
      : []),
  ];
  const addItems = daily;
  // Set once, so behind its own quiet menu: bank alerts and statements (the owner level's), rates.
  const setupItems: ReadonlyArray<AppBarMenuItem> = [
    ...(ownerLevel && canAlerts && bankSetup.alerts
      ? [
          {
            id: "bank-alerts",
            title: AVALON_BANK_SENDERS.title,
            icon: "envelope" as const,
            onPress: () => navigation.navigate("AvalonCompany", { ...base, section: "bankAlerts" }),
          },
        ]
      : []),
    ...(ownerLevel && bankSetup.statement && agent !== null
      ? [
          {
            id: "statement",
            title: AVALON_BANK.upload,
            icon: "arrow.up.doc" as const,
            onPress: () => agent.ask(AVALON_BANK.uploadMessage),
          },
        ]
      : []),
    ...(canRates
      ? [
          {
            id: "rates",
            title: AVALON_CURRENCY.rates,
            icon: "arrow.left.arrow.right" as const,
            onPress: () => navigation.navigate("AvalonRates", base),
          },
        ]
      : []),
  ];
  return [
    ...(addItems.length === 0
      ? []
      : [{ title: AVALON_WORK_HOME.add, icon: "plus" as const, primary: true, items: addItems }]),
    ...(setupItems.length === 0
      ? []
      : [
          {
            title: m(AVALON_MONEY_HOME_COPY.setup),
            icon: "ellipsis" as const,
            items: setupItems,
          },
        ]),
  ];
}

type AreaFrameProps = {
  readonly target: AvalonWorkTarget;
  readonly stale: boolean;
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
  /** While the company's country is not chosen, only a goal is offered: nothing that records money. */
  readonly waiting?: boolean;
  /** False while Money is off, refused, loading, failed, or waiting on country setup. */
  readonly menusAllowed?: boolean;
  /** When the figures shown were read, said while Avalon isn't answering. */
  readonly readAt?: number | null;
};

/** Money's page, with its ways to add and to hand over to an agent in the bar. */
function AreaFrame(props: AreaFrameProps & { readonly children: React.ReactNode }) {
  const navigation = useNavigation();
  const tab = useAvalonTab();
  const menus = useAvalonMoneyMenus(
    props.target,
    props.waiting === true || props.menusAllowed === false,
  );
  // The counts may be what failed, so they are read again with the area's own figures.
  const refresh = () => {
    refreshAvalonWorkLive(props.target);
    props.onRefresh();
  };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AvalonWorkSearch
        {...props.target}
        inline={{
          header: {
            title: AVALON_WORK_HOME.places.money,
            ...(tab === null ? { onBack: () => navigation.goBack() } : {}),
            actions: avalonTabActions(tab, []),
            menus,
          },
          refreshing: props.refreshing,
          onRefresh: refresh,
          bottomClearance: tab?.bottomClearance ?? 0,
        }}
      >
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          // Pull to read the figures again; the bar keeps no Refresh button.
          refreshControl={<RefreshControl refreshing={props.refreshing} onRefresh={refresh} />}
          contentContainerStyle={{
            paddingTop: 8,
            paddingBottom: avalonTabFoot(tab?.bottomClearance ?? 0),
            gap: 16,
          }}
        >
          {props.stale ? (
            <View className="px-4">
              <AvalonWorkStaleNotice
                environmentId={props.target.environmentId}
                onRetry={refresh}
                readAt={props.readAt ?? null}
              />
            </View>
          ) : null}
          <View className="gap-4 px-4">{props.children}</View>
        </AvalonScrollView>
      </AvalonWorkSearch>
    </View>
  );
}

/** Something with a date, whatever list it is in. */
export function AvalonDateRowLine(props: {
  readonly row: AvalonDateRowView;
  /** Says the day on the row, where no heading above it does. */
  readonly dated?: boolean;
  readonly onPress: () => void;
}) {
  const grows = useAvalonTextGrows();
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
          numberOfLines={avalonLines(2, grows)}
          className={row.closed ? "text-foreground-muted" : "text-foreground"}
        >
          {row.title}
        </Text>
        <Text
          textRole="footnote"
          numberOfLines={avalonLines(1, grows)}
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
              {AVALON_DATES.overdue}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
}

/** Money: who owes us, what came in and went out, the year so far, and what is coming up. */
export function AvalonMoneyArea(props: Shared) {
  const home = useAvalonMoneyHome({
    target: { environmentId: props.environmentId, orgId: props.orgId },
    stale: props.stale,
    seq: props.stale ? null : props.live.seq,
    names: props.directory.names,
    parts: AVALON_MONEY_BLOCKS,
  });
  return <AreaFrame {...home.frame}>{home.body}</AreaFrame>;
}

function WaitingMoneyBody(props: {
  readonly inline?: boolean;
  readonly target: AvalonWorkTarget;
  readonly ownerLevel: boolean;
  readonly summary: AvalonMoneySummary | null;
  readonly datesAllowed: boolean;
  readonly names: AvalonWorkDirectory["names"];
  readonly seq: number | null;
}) {
  const navigation = useNavigation();
  const now = new Date(useNowMinuteMs());
  const { target, summary } = props;
  const upcoming =
    summary === null ? null : props.datesAllowed ? (
      <AvalonFoldSection
        title={AVALON_MONEY.allDates}
        summary={AVALON_MONEY.upcomingCount(summary.upcomingTotal)}
        onOpen={() => navigation.navigate("AvalonDates", target)}
      />
    ) : summary.upcomingTotal === 0 ? null : (
      // A teammate can't read the whole calendar; what Money already sent unfolds here.
      <AvalonFoldSection
        title={AVALON_MONEY.upcoming}
        summary={AVALON_MONEY.upcomingCount(summary.upcomingTotal)}
      >
        {avalonDatesAgenda(summary.upcoming, props.names, now).flatMap((day) =>
          day.rows.map((row) => (
            <AvalonDateRowLine
              key={row.id}
              row={row}
              onPress={() => navigation.navigate("AvalonWorkItem", { ...target, task: row.key })}
            />
          )),
        )}
      </AvalonFoldSection>
    );
  return (
    <>
      {props.ownerLevel ? (
        <EmptyState
          variant="plain"
          {...AVALON_MONEY.countryFirst}
          action={<AvalonChooseCountry target={target} />}
        />
      ) : (
        <EmptyState variant="plain" {...AVALON_MONEY.countryFirstMember} />
      )}
      {props.inline ? null : (
        <View className="gap-2">
          {upcoming}
          <AvalonGoals {...target} seq={props.seq} />
        </View>
      )}
    </>
  );
}

function MoneyPendingBody(props: {
  readonly target: AvalonWorkTarget;
  readonly ownerLevel: boolean;
  readonly state:
    | { readonly _tag: "loading" }
    | { readonly _tag: "failed"; readonly cause: unknown }
    | { readonly _tag: "gone" };
  readonly parts: ReadonlyArray<AvalonMoneyBlock>;
  readonly onRetry: () => void;
}) {
  const openList = useAvalonOpenList(props.target);
  const openPage = useAvalonOpenMoneyPage(props.target);
  const { target, ownerLevel, parts, state } = props;
  const hasOwed = parts.includes("owed");
  const summaryWaiting = parts.some(
    (block) => block === "look" || block === "ledgers" || block === "folds",
  );
  const hasVisiblePending =
    ownerLevel &&
    parts.some((block) => block === "bank" || block === "recent" || block === "partners");
  const showFallbackStatus =
    !hasOwed &&
    (state._tag !== "loading" || (parts.length > 0 && (summaryWaiting || !hasVisiblePending)));
  const statusRow =
    state._tag === "loading" ? (
      <Text textRole="body" className="bg-grouped-card px-4 py-3 text-foreground-muted">
        {AVALON_MONEY_HOME.loading}
      </Text>
    ) : (
      <AvalonLoadFailedRow
        title={AVALON_MONEY.loadFailed}
        cause={state._tag === "failed" ? state.cause : null}
        onRetry={props.onRetry}
      />
    );
  const blocks: Record<AvalonMoneyBlock, React.ReactNode> = {
    owed: <ListSection title={AVALON_MONEY_HOME.owed}>{statusRow}</ListSection>,
    bank: ownerLevel ? (
      <AvalonMoneyBank {...target} ownerLevel={ownerLevel} onOpen={() => openPage("bank")} />
    ) : null,
    recent: ownerLevel ? (
      <AvalonMoneyRecent {...target} ownerLevel={ownerLevel} onOpenList={openList} />
    ) : null,
    partners: ownerLevel ? <AvalonMoneyPartners {...target} ownerLevel={ownerLevel} /> : null,
    folds: <AvalonMoneySetupRow {...target} ownerLevel={ownerLevel} />,
    ledgers: null,
    look: null,
  };
  return (
    <>
      {showFallbackStatus ? <ListSection>{statusRow}</ListSection> : null}
      {parts.map((block) => (
        <Fragment key={block}>{blocks[block]}</Fragment>
      ))}
    </>
  );
}

function MoneyLookBlock(props: {
  readonly title?: string | undefined;
  readonly target: AvalonWorkTarget;
  readonly names: AvalonWorkDirectory["names"];
  readonly summary: AvalonMoneySummary;
  readonly suggested: ReturnType<typeof avalonMoneyView>["suggested"];
  readonly onOpenEntry: (key: AvalonRecordKey) => void;
}) {
  const facts = useAvalonMoneyFacts(props.target, props.names);
  return (
    <AvalonMoneyLook
      {...props.target}
      title={props.title}
      summary={props.summary}
      facts={facts}
      suggested={props.suggested}
      onOpenEntry={props.onOpenEntry}
    />
  );
}

type ReadyMoney = {
  readonly view: ReturnType<typeof avalonMoneyView>;
  readonly target: AvalonWorkTarget;
  readonly ownerLevel: boolean;
  readonly scope: AvalonViewerScope;
  readonly summary: AvalonMoneySummary;
  readonly lists: ReadonlyArray<AvalonListDefinition>;
  readonly shell: AvalonShell | undefined;
  readonly names: AvalonWorkDirectory["names"];
};

export function AvalonMoneyReadyPart(
  props: ReadyMoney & {
    readonly part: AvalonMoneyBlock;
    readonly block?: AvalonSpaceSlot;
    readonly quiet?: boolean;
  },
) {
  const navigation = useNavigation();
  const { target, ownerLevel, summary, lists, shell, view } = props;
  const title = props.block?.title;
  const invoicesOn = avalonSectionOn(shell, "invoices");
  const openList = useAvalonOpenList(target);
  const openPage = useAvalonOpenMoneyPage(target);
  const openEntry = (task: AvalonRecordKey) =>
    navigation.navigate("AvalonWorkItem", { ...target, task });
  switch (props.part) {
    case "bank":
      return ownerLevel ? (
        <AvalonMoneyBank
          {...target}
          ownerLevel={ownerLevel}
          title={title}
          slot={props.block?.slot}
          unreadOnly={props.block?.when === "bankUnread"}
          quiet={props.quiet === true}
          onOpen={() => openPage("bank")}
        />
      ) : null;
    case "recent":
      return ownerLevel ? (
        <AvalonMoneyRecent
          title={title}
          {...target}
          ownerLevel={ownerLevel}
          onOpenList={openList}
        />
      ) : null;
    case "owed":
      return view.empty ? null : (
        <AvalonMoneyOwed
          title={title}
          summary={summary}
          lists={lists}
          invoicesOn={invoicesOn}
          onOpenList={openList}
          onOpenEntry={openEntry}
        />
      );
    case "partners":
      return ownerLevel ? (
        <AvalonMoneyPartners title={title} {...target} ownerLevel={ownerLevel} />
      ) : null;
    case "folds":
      return view.empty ? (
        <AvalonMoneySetupRow title={title} {...target} ownerLevel={ownerLevel} />
      ) : (
        <AvalonMoneyFolds title={title} {...target} ownerLevel={ownerLevel} summary={summary} />
      );
    case "ledgers":
      return view.empty ? null : (
        <AvalonMoneyLedgers
          title={title}
          {...target}
          lists={lists}
          invoicesOn={invoicesOn}
          onOpenList={openList}
        />
      );
    case "look":
      return view.empty ? null : (
        <MoneyLookBlock
          title={title}
          target={target}
          names={props.names}
          summary={summary}
          suggested={view.suggested}
          onOpenEntry={openEntry}
        />
      );
  }
}

function MoneyReadyBody(
  props: ReadyMoney & {
    readonly parts: ReadonlyArray<AvalonMoneyBlock>;
    readonly inline?: { readonly showEmpty: boolean } | undefined;
  },
) {
  const navigation = useNavigation();
  const m = useMessages();
  const { target, ownerLevel, scope, parts, view } = props;
  const agent = useAvalonAskAgent(target);
  const canAddLead =
    useAtomValue(avalonClient.leadCreate.permissionAtom(target.environmentId)) && ownerLevel;
  // A teammate keeping the books reads the whole ledger, so "only shared figures" isn't true for them.
  const keepsBooks = useAtomValue(
    avalonClient.workPaymentRecord.permissionAtom(target.environmentId),
  );
  const scopeNote = keepsBooks ? null : avalonScopeNote("money", scope, m);
  // Before anything is tracked, one sentence says what Money will show; the bank leads the way in.
  const first =
    props.inline || !view.empty || !scope.all ? null : agent !== null ? null : canAddLead ? (
      <Button
        tone="primary"
        label={AVALON_MONEY.createChief}
        onPress={() => navigation.navigate("AvalonLeadForm", { ...target, suggest: "chief" })}
      />
    ) : null;
  return (
    <>
      {scopeNote === null ? null : (
        <Text textRole="body" className="px-2 text-foreground-muted">
          {scopeNote}
        </Text>
      )}
      {parts.map((part) => (
        <AvalonMoneyReadyPart
          key={part}
          {...props}
          part={part}
          quiet={view.empty && agent === null && canAddLead}
        />
      ))}
      {view.empty && (props.inline?.showEmpty ?? true) ? (
        <EmptyState
          variant="plain"
          {...(avalonMoneyNothingShown(scope, keepsBooks, m) ?? AVALON_MONEY.none)}
          {...(first === null ? {} : { action: first })}
        />
      ) : null}
    </>
  );
}

/**
 * Money's home as its frame's state and its body, drawn by Money's own page and by a Space alike.
 * `parts` are the blocks shown, in order; loading, refusal and the country step are the page's.
 */
export function useAvalonMoneyHome(input: {
  readonly inline?: { readonly showEmpty: boolean } | undefined;
  readonly target: AvalonWorkTarget;
  /** False while Work itself isn't ready yet; suppresses all Money reads and controls. */
  readonly enabled?: boolean;
  /** Work's own stream fell behind; the summary's own staleness is added here. */
  readonly stale: boolean;
  readonly seq: number | null;
  readonly names: AvalonWorkDirectory["names"];
  readonly parts: ReadonlyArray<AvalonMoneyBlock>;
}): {
  readonly frame: AreaFrameProps;
  readonly body: React.ReactNode;
  readonly ready?: ReadyMoney;
} {
  const m = useMessages();
  const { target, seq } = input;
  const access = useAvalonMoneyAccess(target);
  const allowed = input.enabled !== false && access._tag === "allowed";
  const datesAllowed = useAtomValue(avalonClient.workDates.permissionAtom(target.environmentId));
  // Only a viewer who can't open Dates is drawn the coming-up rows themselves.
  const money = useAvalonMoneySummary(target, {
    enabled: allowed,
    use: input.inline || datesAllowed ? "screen" : "rows",
  });
  const lists = useAvalonLists(target, { enabled: allowed, money: true });
  const link = avalonHostLink(useAvalonHostAt(target.environmentId));
  const refreshAccess = () => {
    retryAvalonAccess(target.environmentId);
    appAtomRegistry.refresh(
      avalonTeamAccessAtom(connectionAtomRuntime, target.environmentId, target.orgId),
    );
  };
  if (access._tag === "workRefused") {
    return {
      frame: {
        target,
        stale: false,
        onRefresh: refreshAccess,
        refreshing: false,
        menusAllowed: false,
      },
      body: <EmptyState variant="plain" {...AVALON_MONEY.onlyOwner} />,
    };
  }
  if (access._tag === "sectionOff") {
    return {
      frame: {
        target,
        stale: false,
        onRefresh: refreshAccess,
        refreshing: false,
        menusAllowed: false,
      },
      body: <EmptyState variant="plain" {...access.notice} />,
    };
  }
  if (access._tag === "refused") {
    return {
      frame: {
        target,
        stale: false,
        onRefresh: refreshAccess,
        refreshing: false,
        menusAllowed: false,
      },
      body: <EmptyState variant="plain" {...AVALON_MONEY.onlyOwner} />,
    };
  }
  if (access._tag === "failed") {
    return {
      frame: {
        target,
        stale: false,
        onRefresh: refreshAccess,
        refreshing: false,
        menusAllowed: false,
      },
      body: (
        <AvalonLoadFailed
          title={AVALON_WORK_LOAD_FAILED}
          cause={access.cause}
          onRetry={refreshAccess}
        />
      ),
    };
  }
  if (!allowed) {
    return {
      frame: {
        target,
        stale: false,
        onRefresh: refreshAccess,
        refreshing: false,
        menusAllowed: false,
      },
      body: (
        <AvalonLoading
          label={m(AVALON_READ_COPY.loading)}
          onRetry={refreshAccess}
          skeleton={<AvalonMoneyHeroSkeleton />}
        />
      ),
    };
  }
  const { state } = money;
  const stale = input.stale || (state._tag === "ready" && state.stale);
  const frame = {
    target,
    stale,
    onRefresh: () => {
      money.refresh();
      lists.refresh();
    },
    refreshing: state._tag === "ready" && (money.waiting || lists.waiting),
  };
  // No figures and nothing that records money; Dates and Goals stay.
  if (access.countryNeeded) {
    return {
      frame: { ...frame, waiting: true, menusAllowed: false },
      body: (
        <WaitingMoneyBody
          inline={input.inline !== undefined}
          target={target}
          ownerLevel={access.ownerLevel}
          summary={state._tag === "ready" ? state.value : null}
          datesAllowed={datesAllowed}
          names={input.names}
          seq={seq}
        />
      ),
    };
  }
  if (state._tag !== "ready") {
    const unreachable = avalonWorkReadUnreachable(state, link);
    if (unreachable || state._tag === "refused")
      return {
        frame: { ...frame, stale: input.stale && !unreachable, menusAllowed: false },
        body: (
          <EmptyState
            variant="plain"
            {...(unreachable ? avalonWorkOffline("money") : AVALON_MONEY.onlyOwner)}
          />
        ),
      };
    // The same layout while it loads or after a failure: each part says so in its own place.
    return {
      frame: { ...frame, menusAllowed: false },
      body:
        input.inline && state._tag === "loading" ? (
          <AvalonLoading
            label={m(AVALON_READ_COPY.loading)}
            onRetry={money.refresh}
            skeleton={<AvalonMoneyHeroSkeleton />}
          />
        ) : (
          <MoneyPendingBody
            target={target}
            ownerLevel={access.ownerLevel}
            state={state}
            parts={input.parts}
            onRetry={money.refresh}
          />
        ),
    };
  }
  const summary = state.value;
  const definitions = avalonListsOf(lists);
  const ready = {
    view: avalonMoneyView(summary, definitions, access.shell),
    target,
    ownerLevel: access.ownerLevel,
    scope: access.scope,
    summary,
    lists: definitions,
    shell: access.shell,
    names: input.names,
  };
  return {
    frame: { ...frame, readAt: Date.parse(summary.asOf), stale, menusAllowed: true },
    ready,
    body: <MoneyReadyBody {...ready} inline={input.inline} parts={input.parts} />,
  };
}
