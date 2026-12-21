import { kinAccessMeAtom, kinTeamAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { KIN_READ_COPY } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_BILLS } from "@t3tools/client-runtime/kin/kinBills";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { kinPlaceReach } from "@t3tools/client-runtime/kin/kinJoin";
import { kinDirectoryOrgsAtom } from "@t3tools/client-runtime/kin/kinRefresh";
import { kinSectionOffNotice, kinSectionOn } from "@t3tools/client-runtime/kin/kinShell";
import {
  KIN_WORK_LOAD_FAILED,
  kinWorkFailuresOf,
  kinWorkOffline,
  kinWorkRefused,
} from "@t3tools/client-runtime/kin/kinWork";
import { kinWorkReadUnreachable } from "@t3tools/client-runtime/kin/kinWorkForms";
import {
  kinMoneyNothingShown,
  kinScopeNote,
  kinViewerScope,
  type KinViewerScope,
} from "@t3tools/client-runtime/kin/kinViewerScope";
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
import { KIN_WORK_HOME } from "@t3tools/client-runtime/kin/kinWorkHome";
import type { KinWorkLive } from "@t3tools/client-runtime/kin/kinWorkStream";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { Fragment } from "react";
import {
  kinOwnerLevel,
  type KinAccessMeResult,
  type KinListDefinition,
  type KinMoneySummary,
  type KinRecordKey,
  type KinShell,
  type KinSpaceSlot,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { KinWorkSearch } from "./KinWorkSearch";
import * as Dialog from "../../components/ui/Dialog";
import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListSection } from "../../components/ui/ListSection";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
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
import { KinScrollView } from "./components/KinScrollView";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { kinTabActions, useKinTab, kinTabFoot } from "./components/KinTab";
import { KinFoldSection, KinWorkStaleNotice } from "./components/KinWorkPieces";
import { kinClient, retryKinAccess } from "./state/kinClient";
import { useKinBillReader } from "./state/useKinBills";
import { useKinOpenBillsChat } from "./state/useKinOpenChat";
import { KinChooseCountry } from "./components/KinCountryFirst";
import { kinListsOf, useKinAskAgent, useKinLists, useKinMoneySummary } from "./state/useKinMoney";
import { useKinHostAt } from "./state/useKinHost";
import { refreshKinWorkLive, type KinWorkDirectory, type KinWorkTarget } from "./state/useKinWork";
import { KinLoadFailed, KinLoadFailedRow } from "./components/KinLoadFailed";
import { KinLoading } from "./components/KinScreenState";
import { KinMoneyHeroSkeleton } from "./components/KinSkeletons";
import { kinLines, useKinTextGrows } from "./components/kinTextGrows";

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

const noTeamAccessAtom: Atom.Atom<AsyncResult.AsyncResult<KinAccessMeResult, unknown>> = Atom.make(
  AsyncResult.initial(),
);

export type KinMoneyAccess =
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
      readonly shell: KinShell | undefined;
      readonly countryNeeded: boolean;
      readonly scope: KinViewerScope;
    };

/**
 * Decides whether Money may read or show controls without issuing Money RPCs.
 * Reads the target org's own live access answer so direct links and other teams never reuse
 * another company's shell or permissions.
 */
export function useKinMoneyAccess(target: KinWorkTarget): KinMoneyAccess {
  const workAllowed = useAtomValue(kinClient.workRead.permissionStateAtom(target.environmentId));
  const envMe = useAtomValue(kinAccessMeAtom(connectionAtomRuntime, target.environmentId));
  const firstOrg = useAtomValue(kinDirectoryOrgsAtom(target.environmentId))[0];
  const otherOrg = firstOrg !== undefined && firstOrg !== target.orgId;
  const needsTeam = envMe === null || otherOrg;
  const teamResult = useAtomValue(
    needsTeam
      ? kinTeamAccessAtom(connectionAtomRuntime, target.environmentId, target.orgId)
      : noTeamAccessAtom,
  );
  const teamMe = AsyncResult.getOrElse(teamResult, () => null);
  const me = teamMe ?? (otherOrg ? null : envMe);
  const shell = me?.shell;
  const ownerLevel = kinOwnerLevel(me?.access);
  const reach = kinPlaceReach(me);
  if (workAllowed === "refused") return { _tag: "workRefused" };
  const sectionOff = kinSectionOffNotice(shell, "money", ownerLevel);
  if (sectionOff !== null) return { _tag: "sectionOff", notice: sectionOff };
  if (me?.refused?.money === true || (!ownerLevel && reach !== null && !reach.money))
    return { _tag: "refused" };
  if (me === null && needsTeam && teamResult._tag === "Failure" && !teamResult.waiting) {
    if (kinWorkFailuresOf(teamResult.cause).some(kinWorkRefused)) return { _tag: "refused" };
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
    scope: kinViewerScope(me),
  };
}

export type KinMoneyBankSetup = { readonly alerts: boolean; readonly statement: boolean };
const ALL_BANK_SETUP: KinMoneyBankSetup = { alerts: true, statement: true };

/**
 * Money's ways in, as bar menus: Add (the day's four) and set-up. While the country waits,
 * when Money is turned off, or when the viewer may not open Money, returns no menus.
 * `bankSetup` picks which bank set-up actions the menu offers, as a Space may place them itself.
 */
export function useKinMoneyMenus(
  target: KinWorkTarget,
  waiting: boolean,
  bankSetup = ALL_BANK_SETUP,
): ReadonlyArray<AppBarMenu> {
  const navigation = useNavigation();
  const m = useMessages();
  const gt = useGT();
  const access = useKinMoneyAccess(target);
  const active = !waiting && access._tag === "allowed";
  const agent = useKinAskAgent(target, "money");
  const ownerLevel = active && access.ownerLevel;
  const canReceipt =
    useAtomValue(kinClient.makeReceipt.permissionAtom(target.environmentId)) && ownerLevel;
  // Invoices and quotes off: no way to make one.
  const invoicesOn = active && kinSectionOn(access.shell, "invoices");
  const canInvoice =
    useAtomValue(kinClient.workNewInvoice.permissionAtom(target.environmentId)) &&
    invoicesOn &&
    ownerLevel;
  const canExpense =
    useAtomValue(kinClient.workNewExpense.permissionAtom(target.environmentId)) && ownerLevel;
  const canBills =
    useAtomValue(kinClient.billsAdd.permissionAtom(target.environmentId)) && ownerLevel;
  const canAlerts = useAtomValue(kinClient.bankSendersList.permissionAtom(target.environmentId));
  const canRates =
    useAtomValue(kinClient.companyRead.permissionAtom(target.environmentId)) && ownerLevel;
  const reader = useKinBillReader(active ? target : null);
  const openBills = useKinOpenBillsChat();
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
            title: KIN_MONEY_FORMS.invoice.add,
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
            onPress: () => navigation.navigate("KinReceiptNew", base),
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
            title: KIN_BANK_SENDERS.title,
            icon: "envelope" as const,
            onPress: () => navigation.navigate("KinCompany", { ...base, section: "bankAlerts" }),
          },
        ]
      : []),
    ...(ownerLevel && bankSetup.statement && agent !== null
      ? [
          {
            id: "statement",
            title: KIN_BANK.upload,
            icon: "arrow.up.doc" as const,
            onPress: () => agent.ask(KIN_BANK.uploadMessage),
          },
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
  return [
    ...(addItems.length === 0
      ? []
      : [{ title: KIN_WORK_HOME.add, icon: "plus" as const, primary: true, items: addItems }]),
    ...(setupItems.length === 0
      ? []
      : [
          {
            title: m(KIN_MONEY_HOME_COPY.setup),
            icon: "ellipsis" as const,
            items: setupItems,
          },
        ]),
  ];
}

type AreaFrameProps = {
  readonly target: KinWorkTarget;
  readonly stale: boolean;
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
  /** While the company's country is not chosen, only a goal is offered: nothing that records money. */
  readonly waiting?: boolean;
  /** False while Money is off, refused, loading, failed, or waiting on country setup. */
  readonly menusAllowed?: boolean;
  /** When the figures shown were read, said while Kin isn't answering. */
  readonly readAt?: number | null;
};

/** Money's page, with its ways to add and to hand over to an agent in the bar. */
function AreaFrame(props: AreaFrameProps & { readonly children: React.ReactNode }) {
  const navigation = useNavigation();
  const tab = useKinTab();
  const menus = useKinMoneyMenus(
    props.target,
    props.waiting === true || props.menusAllowed === false,
  );
  // The counts may be what failed, so they are read again with the area's own figures.
  const refresh = () => {
    refreshKinWorkLive(props.target);
    props.onRefresh();
  };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <KinWorkSearch
        {...props.target}
        inline={{
          header: {
            title: KIN_WORK_HOME.places.money,
            ...(tab === null ? { onBack: () => navigation.goBack() } : {}),
            actions: kinTabActions(tab, []),
            menus,
          },
          refreshing: props.refreshing,
          onRefresh: refresh,
          bottomClearance: tab?.bottomClearance ?? 0,
        }}
      >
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
      </KinWorkSearch>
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
  const home = useKinMoneyHome({
    target: { environmentId: props.environmentId, orgId: props.orgId },
    stale: props.stale,
    seq: props.stale ? null : props.live.seq,
    names: props.directory.names,
    parts: KIN_MONEY_BLOCKS,
  });
  return <AreaFrame {...home.frame}>{home.body}</AreaFrame>;
}

function WaitingMoneyBody(props: {
  readonly inline?: boolean;
  readonly target: KinWorkTarget;
  readonly ownerLevel: boolean;
  readonly summary: KinMoneySummary | null;
  readonly datesAllowed: boolean;
  readonly names: KinWorkDirectory["names"];
  readonly seq: number | null;
}) {
  const navigation = useNavigation();
  const now = new Date(useNowMinuteMs());
  const { target, summary } = props;
  const upcoming =
    summary === null ? null : props.datesAllowed ? (
      <KinFoldSection
        title={KIN_MONEY.allDates}
        summary={KIN_MONEY.upcomingCount(summary.upcomingTotal)}
        onOpen={() => navigation.navigate("KinDates", target)}
      />
    ) : summary.upcomingTotal === 0 ? null : (
      // A teammate can't read the whole calendar; what Money already sent unfolds here.
      <KinFoldSection
        title={KIN_MONEY.upcoming}
        summary={KIN_MONEY.upcomingCount(summary.upcomingTotal)}
      >
        {kinDatesAgenda(summary.upcoming, props.names, now).flatMap((day) =>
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
  return (
    <>
      {props.ownerLevel ? (
        <EmptyState
          variant="plain"
          {...KIN_MONEY.countryFirst}
          action={<KinChooseCountry target={target} />}
        />
      ) : (
        <EmptyState variant="plain" {...KIN_MONEY.countryFirstMember} />
      )}
      {props.inline ? null : (
        <View className="gap-2">
          {upcoming}
          <KinGoals {...target} seq={props.seq} />
        </View>
      )}
    </>
  );
}

function MoneyPendingBody(props: {
  readonly target: KinWorkTarget;
  readonly ownerLevel: boolean;
  readonly state:
    | { readonly _tag: "loading" }
    | { readonly _tag: "failed"; readonly cause: unknown }
    | { readonly _tag: "gone" };
  readonly parts: ReadonlyArray<KinMoneyBlock>;
  readonly onRetry: () => void;
}) {
  const openList = useKinOpenList(props.target);
  const openPage = useKinOpenMoneyPage(props.target);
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
        {KIN_MONEY_HOME.loading}
      </Text>
    ) : (
      <KinLoadFailedRow
        title={KIN_MONEY.loadFailed}
        cause={state._tag === "failed" ? state.cause : null}
        onRetry={props.onRetry}
      />
    );
  const blocks: Record<KinMoneyBlock, React.ReactNode> = {
    owed: <ListSection title={KIN_MONEY_HOME.owed}>{statusRow}</ListSection>,
    bank: ownerLevel ? (
      <KinMoneyBank {...target} ownerLevel={ownerLevel} onOpen={() => openPage("bank")} />
    ) : null,
    recent: ownerLevel ? (
      <KinMoneyRecent {...target} ownerLevel={ownerLevel} onOpenList={openList} />
    ) : null,
    partners: ownerLevel ? <KinMoneyPartners {...target} ownerLevel={ownerLevel} /> : null,
    folds: <KinMoneySetupRow {...target} ownerLevel={ownerLevel} />,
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
  readonly target: KinWorkTarget;
  readonly names: KinWorkDirectory["names"];
  readonly summary: KinMoneySummary;
  readonly suggested: ReturnType<typeof kinMoneyView>["suggested"];
  readonly onOpenEntry: (key: KinRecordKey) => void;
}) {
  const facts = useKinMoneyFacts(props.target, props.names);
  return (
    <KinMoneyLook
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
  readonly view: ReturnType<typeof kinMoneyView>;
  readonly target: KinWorkTarget;
  readonly ownerLevel: boolean;
  readonly scope: KinViewerScope;
  readonly summary: KinMoneySummary;
  readonly lists: ReadonlyArray<KinListDefinition>;
  readonly shell: KinShell | undefined;
  readonly names: KinWorkDirectory["names"];
};

export function KinMoneyReadyPart(
  props: ReadyMoney & {
    readonly part: KinMoneyBlock;
    readonly block?: KinSpaceSlot;
    readonly quiet?: boolean;
  },
) {
  const navigation = useNavigation();
  const { target, ownerLevel, summary, lists, shell, view } = props;
  const title = props.block?.title;
  const invoicesOn = kinSectionOn(shell, "invoices");
  const openList = useKinOpenList(target);
  const openPage = useKinOpenMoneyPage(target);
  const openEntry = (task: KinRecordKey) => navigation.navigate("KinWorkItem", { ...target, task });
  switch (props.part) {
    case "bank":
      return ownerLevel ? (
        <KinMoneyBank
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
        <KinMoneyRecent title={title} {...target} ownerLevel={ownerLevel} onOpenList={openList} />
      ) : null;
    case "owed":
      return view.empty ? null : (
        <KinMoneyOwed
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
        <KinMoneyPartners title={title} {...target} ownerLevel={ownerLevel} />
      ) : null;
    case "folds":
      return view.empty ? (
        <KinMoneySetupRow title={title} {...target} ownerLevel={ownerLevel} />
      ) : (
        <KinMoneyFolds title={title} {...target} ownerLevel={ownerLevel} summary={summary} />
      );
    case "ledgers":
      return view.empty ? null : (
        <KinMoneyLedgers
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
    readonly parts: ReadonlyArray<KinMoneyBlock>;
    readonly inline?: { readonly showEmpty: boolean } | undefined;
  },
) {
  const navigation = useNavigation();
  const m = useMessages();
  const { target, ownerLevel, scope, parts, view } = props;
  const agent = useKinAskAgent(target);
  const canAddLead =
    useAtomValue(kinClient.leadCreate.permissionAtom(target.environmentId)) && ownerLevel;
  // A teammate keeping the books reads the whole ledger, so "only shared figures" isn't true for them.
  const keepsBooks = useAtomValue(kinClient.workPaymentRecord.permissionAtom(target.environmentId));
  const scopeNote = keepsBooks ? null : kinScopeNote("money", scope, m);
  // Before anything is tracked, one sentence says what Money will show; the bank leads the way in.
  const first =
    props.inline || !view.empty || !scope.all ? null : agent !== null ? null : canAddLead ? (
      <Button
        tone="primary"
        label={KIN_MONEY.createChief}
        onPress={() => navigation.navigate("KinLeadForm", { ...target, suggest: "chief" })}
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
        <KinMoneyReadyPart
          key={part}
          {...props}
          part={part}
          quiet={view.empty && agent === null && canAddLead}
        />
      ))}
      {view.empty && (props.inline?.showEmpty ?? true) ? (
        <EmptyState
          variant="plain"
          {...(kinMoneyNothingShown(scope, keepsBooks, m) ?? KIN_MONEY.none)}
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
export function useKinMoneyHome(input: {
  readonly inline?: { readonly showEmpty: boolean } | undefined;
  readonly target: KinWorkTarget;
  /** False while Work itself isn't ready yet; suppresses all Money reads and controls. */
  readonly enabled?: boolean;
  /** Work's own stream fell behind; the summary's own staleness is added here. */
  readonly stale: boolean;
  readonly seq: number | null;
  readonly names: KinWorkDirectory["names"];
  readonly parts: ReadonlyArray<KinMoneyBlock>;
}): {
  readonly frame: AreaFrameProps;
  readonly body: React.ReactNode;
  readonly ready?: ReadyMoney;
} {
  const m = useMessages();
  const { target, seq } = input;
  const access = useKinMoneyAccess(target);
  const allowed = input.enabled !== false && access._tag === "allowed";
  const datesAllowed = useAtomValue(kinClient.workDates.permissionAtom(target.environmentId));
  // Only a viewer who can't open Dates is drawn the coming-up rows themselves.
  const money = useKinMoneySummary(target, {
    enabled: allowed,
    use: input.inline || datesAllowed ? "screen" : "rows",
  });
  const lists = useKinLists(target, { enabled: allowed, money: true });
  const link = kinHostLink(useKinHostAt(target.environmentId));
  const refreshAccess = () => {
    retryKinAccess(target.environmentId);
    appAtomRegistry.refresh(
      kinTeamAccessAtom(connectionAtomRuntime, target.environmentId, target.orgId),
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
      body: <EmptyState variant="plain" {...KIN_MONEY.onlyOwner} />,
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
      body: <EmptyState variant="plain" {...KIN_MONEY.onlyOwner} />,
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
        <KinLoadFailed title={KIN_WORK_LOAD_FAILED} cause={access.cause} onRetry={refreshAccess} />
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
        <KinLoading
          label={m(KIN_READ_COPY.loading)}
          onRetry={refreshAccess}
          skeleton={<KinMoneyHeroSkeleton />}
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
    const unreachable = kinWorkReadUnreachable(state, link);
    if (unreachable || state._tag === "refused")
      return {
        frame: { ...frame, stale: input.stale && !unreachable, menusAllowed: false },
        body: (
          <EmptyState
            variant="plain"
            {...(unreachable ? kinWorkOffline("money") : KIN_MONEY.onlyOwner)}
          />
        ),
      };
    // The same layout while it loads or after a failure: each part says so in its own place.
    return {
      frame: { ...frame, menusAllowed: false },
      body:
        input.inline && state._tag === "loading" ? (
          <KinLoading
            label={m(KIN_READ_COPY.loading)}
            onRetry={money.refresh}
            skeleton={<KinMoneyHeroSkeleton />}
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
  const definitions = kinListsOf(lists);
  const ready = {
    view: kinMoneyView(summary, definitions, access.shell),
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
