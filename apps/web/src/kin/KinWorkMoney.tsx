import { kinTeamAccessAtom } from "@t3tools/client-runtime/kin/kinAccess";
import { kinPlaceReach } from "@t3tools/client-runtime/kin/kinJoin";
import {
  KIN_MONEY,
  KIN_MONEY_BLOCKS,
  kinMoneyView,
  type KinListOpen,
  type KinMoneyBlock,
} from "@t3tools/client-runtime/kin/kinMoney";
import { kinDirectoryOrgsAtom } from "@t3tools/client-runtime/kin/kinRefresh";
import { kinSectionOffNotice, kinSectionOn } from "@t3tools/client-runtime/kin/kinShell";
import {
  KIN_WORK_LOAD_FAILED,
  kinWorkFailuresOf,
  kinWorkRefused,
} from "@t3tools/client-runtime/kin/kinWork";
import type { KinWorkLive } from "@t3tools/client-runtime/kin/kinWorkStream";
import {
  kinNothingShown,
  kinScopeNote,
  kinViewerScope,
  type KinViewerScope,
} from "@t3tools/client-runtime/kin/kinViewerScope";
import {
  kinHandoverHeld,
  kinOwnerLevel,
  type EnvironmentId,
  type KinAccessMeResult,
  type KinOrgId,
  type KinRecordKey,
  type KinShell,
  type KinSpaceSlot,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { KIN_ASK_RECORD } from "@t3tools/client-runtime/kin/kinAskRecord";
import { KIN_BANK_SENDERS } from "@t3tools/client-runtime/kin/kinBankSenders";
import { KIN_CURRENCY } from "@t3tools/client-runtime/kin/kinCurrency";
import { KIN_BANK } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_MONEY_HOME_COPY, kinBankHero } from "@t3tools/client-runtime/kin/kinMoneyHome";
import { KIN_RECEIPTS } from "@t3tools/client-runtime/kin/kinInvoices";
import { KIN_MONEY_FORMS } from "@t3tools/client-runtime/kin/kinMoneyForms";
import { KIN_BILLS } from "@t3tools/client-runtime/kin/kinBills";
import { useRouter } from "@tanstack/react-router";
import { useLocale, useMessages } from "gt-react";
import { MessageSquareIcon, PlusIcon, BotIcon, SettingsIcon } from "lucide-react";
import { KIN_CHIEF_OF_STAFF } from "@t3tools/client-runtime/kin/kinLeadPresentation";
import { useRef, useState, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useKinBillReader } from "./useKinBills";
import { useKinOpenBillsChat } from "./useKinOpenChat";
import { KinCountryFirst } from "./KinCountryFirst";
import { kinClient, retryKinAccess } from "./kinClient";
import { KinRatesDialog } from "./KinMoneyEstimate";
import {
  KinMoneyBank,
  KinMoneyLedgerTabs,
  KinMoneyLook,
  KinMoneyMonthAndNext,
  KinMoneyMoreRow,
  KinMoneyOwed,
  KinMoneyPartners,
  KinMoneyRecent,
  KinMoneySummaryStatus,
  useKinMoneyFacts,
  type KinOpenMoneyPage,
} from "./KinMoneyHome";
import { KinNewExpenseDialog, KinNewInvoiceDialog } from "./KinMoneyForms";
import { KinNewReceiptDialog } from "./KinReceipts";
import { KinGoals } from "./KinGoals";
import { openKinSettings } from "./kinSettingsAddress";
import { openKinLeadForm } from "./KinNewLeadButton";
import { useKinGoals } from "./useKinAttention";
import { useNowMinuteMs } from "./useKinClock";
import {
  useKinAccessMeAt,
  useKinOwnerLevel,
  useKinPlaceReach,
  useKinViewerScope,
} from "./useKinOwnerLevel";
import { KinLoadFailed, KinWorkNotice, KinWorkSection, KinWorkStaleLine } from "./KinWorkParts";
import {
  kinListsOf,
  useKinAskAgent,
  useKinCountryNeeded,
  useKinMoneySummary,
  type KinListsHandle,
} from "./useKinMoney";
import { useKinCash } from "./useKinMoneyAnswers";
import type { KinPlaceDialog } from "./kinPlaces";
import type { KinWorkDirectory, KinWorkTarget } from "./useKinWork";
import { useKinShell } from "./useKinShell";

type MoneyProps = KinWorkTarget & {
  readonly live: KinWorkLive;
  readonly stale: boolean;
  readonly directory: KinWorkDirectory;
} & Omit<HomeProps, "names" | "parts" | "children" | "stale">;

/** Money's home wherever it is drawn: its own page, or a Space that shows it. */
type HomeProps = KinWorkTarget & {
  /** Work's own stream fell behind; the summary's own staleness is added to it. */
  readonly stale: boolean;
  readonly names: KinWorkDirectory["names"];
  /** The blocks shown; each column keeps their order. */
  readonly parts: ReadonlyArray<KinMoneyBlock>;
  readonly block?: KinSpaceSlot | undefined;
  /**
   * The Money slots beside this one on a Space's page: only the lead says what they would all
   * repeat (behind, scope, nothing yet, Retry).
   */
  readonly shared?: KinMoneyShared | undefined;
  /** Drawn above the ledger tabs, inside the same scroll, such as a Space's other blocks. */
  readonly children?: ReactNode;
  readonly lists: KinListsHandle;
  readonly onOpenList: (open: KinListOpen) => void;
  readonly onOpenKey: (key: KinRecordKey) => void;
  readonly onOpenPage: KinOpenMoneyPage;
  readonly onDates: () => void;
  /** Called alongside summary retry when a stale notice is retried. */
  readonly onRefresh?: () => void;
  /** Where the home was scrolled when one of its rows opened a page, taken back once on return. */
  readonly scroll: {
    readonly remember: (top: number | null) => void;
    readonly take: () => number | null;
  };
};

export interface KinMoneyShared {
  readonly lead: boolean;
  readonly parts: ReadonlyArray<KinMoneyBlock>;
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
      readonly holdsBooks: boolean;
      readonly shell: KinShell | null | undefined;
      readonly scope: KinViewerScope;
      readonly countryNeeded?: boolean;
    };

/**
 * Decides whether Money may read or show controls without issuing Money RPCs.
 * Checks Work access, then Money's section switch, then viewer permission and pending access.
 */
export function useKinMoneyAccess(
  target: { readonly environmentId: EnvironmentId; readonly orgId?: KinOrgId },
  options?: { readonly waitForMe?: boolean },
): KinMoneyAccess {
  const { environmentId, orgId } = target;
  const workAllowed = useAtomValue(kinClient.workRead.permissionStateAtom(environmentId));
  const envShell = useKinShell(environmentId);
  const envOwnerLevel = useKinOwnerLevel(environmentId);
  const envReach = useKinPlaceReach(environmentId);
  const envMe = useKinAccessMeAt(environmentId);
  const envScope = useKinViewerScope(environmentId);
  const firstOrg = useAtomValue(kinDirectoryOrgsAtom(environmentId))[0];
  const otherOrg = orgId !== undefined && firstOrg !== undefined && firstOrg !== orgId;
  const needsTeam =
    orgId !== undefined && (otherOrg || (options?.waitForMe === true && envMe === null));
  const teamResult = useAtomValue(
    needsTeam ? kinTeamAccessAtom(connectionAtomRuntime, environmentId, orgId) : noTeamAccessAtom,
  );
  const teamMe = AsyncResult.getOrElse(teamResult, () => null);
  const me = teamMe ?? (otherOrg ? null : envMe);
  const shell = teamMe !== null ? teamMe.shell : otherOrg ? null : envShell;
  const ownerLevel = me !== null ? kinOwnerLevel(me.access) : otherOrg ? false : envOwnerLevel;
  const holdsBooks = ownerLevel || kinHandoverHeld(me?.handovers, "books");
  const reach = teamMe !== null ? kinPlaceReach(teamMe) : otherOrg ? null : envReach;
  if (workAllowed === "refused") return { _tag: "workRefused" };
  const sectionOff = kinSectionOffNotice(shell, "money", ownerLevel);
  if (sectionOff !== null) return { _tag: "sectionOff", notice: sectionOff };
  if (me?.refused?.money === true || (!holdsBooks && reach !== null && !reach.money))
    return { _tag: "refused" };
  if (me === null && needsTeam && teamResult._tag === "Failure" && !teamResult.waiting) {
    if (kinWorkFailuresOf(teamResult.cause).some(kinWorkRefused)) return { _tag: "refused" };
    return { _tag: "failed", cause: teamResult.cause };
  }
  if (otherOrg && me === null) return { _tag: "pending" };
  if (!holdsBooks && reach === null) {
    // Hosts older than `places` expose Money only to owner-level viewers.
    return me !== null ? { _tag: "refused" } : { _tag: "pending" };
  }
  if (options?.waitForMe === true && me === null && reach === null && shell == null) {
    return { _tag: "pending" };
  }
  return {
    _tag: "allowed",
    ownerLevel,
    holdsBooks,
    shell,
    scope: me !== null ? kinViewerScope(me) : envScope,
    ...(me !== null ? { countryNeeded: me.countryNeeded === true } : {}),
  };
}

function hasExtraBlocks(children: ReactNode): boolean {
  return children !== undefined && children !== null && children !== false;
}

/** A notice in Money's slot, keeping any extra Space blocks above it in the same scroll. */
export function KinMoneyNotice(props: {
  readonly notice: { readonly title: string; readonly detail: string };
  readonly children?: ReactNode;
}) {
  if (!hasExtraBlocks(props.children)) return <KinWorkNotice {...props.notice} />;
  return (
    <div className={SCROLLS}>
      <div className={PAGE}>
        <div className="flex flex-col gap-6">{props.children}</div>
        <KinWorkNotice {...props.notice} />
      </div>
    </div>
  );
}

/**
 * The host adds everything up; this only lays it out.
 */
export function KinWorkMoney(props: MoneyProps) {
  return <KinMoneyHome {...props} names={props.directory.names} parts={KIN_MONEY_BLOCKS} />;
}

/** Money's home in a flex column: it scrolls by itself, below whatever header is above it. */
export function KinMoneyHome(props: HomeProps) {
  const access = useKinMoneyAccess(props, { waitForMe: props.block !== undefined });
  if (access._tag === "workRefused")
    return <KinMoneyNotice notice={KIN_MONEY.onlyOwner}>{props.children}</KinMoneyNotice>;
  if (access._tag === "sectionOff")
    return <KinMoneyNotice notice={access.notice}>{props.children}</KinMoneyNotice>;
  if (access._tag === "refused")
    return <KinMoneyNotice notice={KIN_MONEY.onlyOwner}>{props.children}</KinMoneyNotice>;
  if (access._tag === "failed") {
    const onRetry = () => {
      retryKinAccess(props.environmentId);
      appAtomRegistry.refresh(
        kinTeamAccessAtom(connectionAtomRuntime, props.environmentId, props.orgId),
      );
      props.onRefresh?.();
    };
    return (
      <div className={SCROLLS}>
        <div className={PAGE}>
          {hasExtraBlocks(props.children) ? (
            <div className="flex flex-col gap-6">{props.children}</div>
          ) : null}
          <KinLoadFailed
            what={KIN_WORK_LOAD_FAILED}
            cause={access.cause}
            onRetry={onRetry}
            className="w-full"
          />
        </div>
      </div>
    );
  }
  if (access._tag === "pending") {
    return hasExtraBlocks(props.children) ? (
      <div className={SCROLLS}>
        <div className={PAGE}>
          <div className="flex flex-col gap-6">{props.children}</div>
        </div>
      </div>
    ) : null;
  }
  const home = (
    <MoneyHome
      {...props}
      ownerLevel={access.ownerLevel}
      shell={access.shell}
      scope={access.scope}
    />
  );
  if (access.countryNeeded === false) return home;
  if (props.block)
    return props.shared?.lead === false ? (
      <CountryQuiet environmentId={props.environmentId}>{home}</CountryQuiet>
    ) : (
      <KinCountryFirst environmentId={props.environmentId}>{home}</KinCountryFirst>
    );
  return (
    <KinCountryFirst environmentId={props.environmentId} waiting={<WaitingMoney {...props} />}>
      {home}
    </KinCountryFirst>
  );
}

/** A Space's other Money slots while the country waits: the lead's step stands for them all. */
function CountryQuiet(props: {
  readonly environmentId: EnvironmentId;
  readonly children: ReactNode;
}) {
  const needed = useKinCountryNeeded(props);
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  const me = useKinAccessMeAt(props.environmentId);
  const holdsBooks = ownerLevel || kinHandoverHeld(me?.handovers, "books");
  const reach = useKinPlaceReach(props.environmentId);
  // KinCountryFirst's own test for showing its step instead of what it wraps.
  return needed && (holdsBooks || reach?.money === true) ? null : props.children;
}

/** Money while the country waits: no figures and nothing that records money; Dates and Goals stay. */
function WaitingMoney(props: HomeProps) {
  const { state } = useKinMoneySummary(props, { enabled: true, use: "screen" });
  const goals = useKinGoals(props, { enabled: true, money: true });
  const upcoming = state._tag === "ready" ? state.value.upcomingTotal : 0;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-1 px-4">
      {!hasExtraBlocks(props.children) ? null : (
        <div className="flex flex-col gap-6 py-4">{props.children}</div>
      )}
      {state._tag !== "ready" ? null : (
        <KinWorkSection
          title={KIN_MONEY.allDates}
          fold={{ summary: KIN_MONEY.upcomingCount(upcoming), onOpen: props.onDates }}
        >
          {null}
        </KinWorkSection>
      )}
      <KinGoals {...props} goals={goals} />
    </div>
  );
}

const SCROLLS =
  "@container min-h-0 flex-1 overflow-y-auto overscroll-contain pb-8 scrollbar-gutter-both";
const PAGE = "mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 pt-4 @4xl:gap-6 lg:px-6";

/** The blocks that sit in the left column on a wide screen; the rest go right. */
const LEFT: ReadonlySet<KinMoneyBlock> = new Set(["owed", "look"]);

/**
 * Outstanding work on the left, balances on the right. Narrower, the left stacks over the right, so the
 * order on screen is the order of the page, and the keyboard's, at every width.
 */
function Columns(props: {
  readonly parts: ReadonlyArray<KinMoneyBlock>;
  readonly blocks: Record<Exclude<KinMoneyBlock, "ledgers">, ReactNode>;
  readonly inline: boolean;
}) {
  if (props.inline) {
    const part = props.parts[0];
    return part && part !== "ledgers" ? props.blocks[part] : null;
  }
  // A part with nothing to show leaves an empty slot; `empty:hidden` keeps it out of the gaps.
  const slot = (block: KinMoneyBlock) =>
    block === "ledgers" ? null : (
      <div key={block} data-kin-money-slot="" className="empty:hidden">
        {props.blocks[block]}
      </div>
    );
  const left = props.parts.filter((block) => LEFT.has(block));
  const right = props.parts.filter((block) => !LEFT.has(block) && block !== "ledgers");
  return (
    <div className="@container [&:not(:has([data-kin-money-slot]:not(:empty)))]:hidden">
      <div className="flex flex-col gap-4 @4xl:flex-row @4xl:items-start @4xl:gap-6">
        <div className="flex min-w-0 flex-col gap-4 @4xl:flex-[3] [&:not(:has(>:not(:empty)))]:hidden">
          {left.map(slot)}
        </div>
        <div className="flex min-w-0 flex-col gap-4 @4xl:max-w-3xl @4xl:flex-[2] [&:not(:has(>:not(:empty)))]:hidden">
          {right.map(slot)}
        </div>
      </div>
    </div>
  );
}

function MoneyHome(
  props: HomeProps & {
    readonly ownerLevel: boolean;
    readonly shell: KinShell | null | undefined;
    readonly scope: KinViewerScope;
  },
) {
  const { state, refresh } = useKinMoneySummary(props, { enabled: true, use: "screen" });
  const agent = useKinAskAgent(props);
  const m = useMessages();
  // Invoices and quotes off: what clients owe (invoices) leaves the page.
  const { ownerLevel, shell, scope } = props;
  const invoicesOn = kinSectionOn(shell, "invoices");
  const canAddLead =
    useAtomValue(kinClient.leadCreate.permissionAtom(props.environmentId)) && ownerLevel;
  const inline = props.block !== undefined;
  const lead = props.shared?.lead ?? true;
  const pageParts = props.shared?.parts ?? props.parts;
  const title = props.block?.title;
  const locale = useLocale();
  const scopeNote = lead ? kinScopeNote("money", scope, m, locale) : null;
  const scroller = useRef<HTMLDivElement | null>(null);
  // A Space's other blocks stay whatever Money shows below them.
  const others = !hasExtraBlocks(props.children) ? null : (
    <div className="flex flex-col gap-6">{props.children}</div>
  );
  if (state._tag === "refused")
    return lead ? (
      <KinMoneyNotice notice={KIN_MONEY.onlyOwner}>{props.children}</KinMoneyNotice>
    ) : null;
  const onRetry = () => {
    refresh();
    props.onRefresh?.();
  };
  const leaving = () => {
    if (!inline) props.scroll.remember(scroller.current?.scrollTop ?? null);
  };
  const onOpenPage: KinOpenMoneyPage = (page, figure) => {
    leaving();
    props.onOpenPage(page, figure);
  };
  const onOpenList = (open: KinListOpen) => {
    leaving();
    props.onOpenList(open);
  };
  const ready = state._tag === "ready" ? state.value : null;
  const summaryLoading = state._tag === "loading";
  const summaryFailed = state._tag === "failed" || state._tag === "gone";
  const hasOwed = props.parts.includes("owed");
  const hasLook = props.parts.includes("look");
  // On a Space's page, the lead says the summary failed once, and only for a part that reads it.
  const summaryStatus =
    props.shared === undefined
      ? !hasOwed
      : lead &&
        !pageParts.includes("owed") &&
        pageParts.some((part) => part === "look" || part === "folds" || part === "ledgers");
  const lists = kinListsOf(props.lists);
  const view = ready === null ? null : kinMoneyView(ready, lists, shell);
  const empty = view?.empty === true;
  // Before anything is tracked, one sentence says what Money will show, and the way to start.
  const first =
    inline || !empty || !scope.all ? null : agent !== null ? (
      <Button onClick={() => agent.ask(KIN_MONEY.askMessage)}>
        <MessageSquareIcon />
        {KIN_MONEY.ask}
      </Button>
    ) : canAddLead ? (
      <Button
        onClick={() =>
          openKinLeadForm({
            environmentId: props.environmentId,
            orgId: props.orgId,
            lead: null,
            suggested: KIN_CHIEF_OF_STAFF,
          })
        }
      >
        <BotIcon />
        {KIN_MONEY.createChief}
      </Button>
    ) : null;
  return (
    <div
      ref={(node) => {
        if (inline) return;
        scroller.current = node;
        // Back from a page this home opened lands where it was left.
        const top = node === null ? null : props.scroll.take();
        if (node !== null && top !== null) node.scrollTop = top;
      }}
      data-kin-money-home={inline ? undefined : ""}
      className={inline ? "contents" : SCROLLS}
    >
      <div className={inline ? "contents" : PAGE}>
        {lead && (props.stale || (state._tag === "ready" && state.stale)) ? (
          <KinWorkStaleLine
            environmentId={props.environmentId}
            onRetry={onRetry}
            readAt={ready === null ? null : Date.parse(ready.asOf)}
          />
        ) : null}
        {scopeNote === null ? null : <p className="text-sm text-muted-foreground">{scopeNote}</p>}
        {others}
        {empty || !props.parts.includes("ledgers") ? null : (
          <KinMoneyLedgerTabs
            lists={lists}
            invoicesOn={invoicesOn}
            onOpenList={onOpenList}
            onOpenPage={onOpenPage}
          />
        )}
        {summaryStatus && summaryFailed ? <KinMoneySummaryStatus failed={onRetry} /> : null}
        <Columns
          inline={inline}
          parts={props.parts}
          blocks={{
            bank: ownerLevel ? (
              <KinMoneyBank
                {...props}
                slot={props.block?.slot}
                unreadOnly={props.block?.when === "bankUnread"}
                title={props.block?.title}
                onOpen={() => onOpenPage("bank")}
              />
            ) : null,
            look:
              !hasOwed && summaryLoading ? (
                <KinMoneySummaryStatus failed={null} />
              ) : ready === null || view === null || empty ? null : (
                <MoneyLook
                  target={props}
                  title={title}
                  summary={ready}
                  suggested={view.suggested}
                  onOpenPage={onOpenPage}
                  onOpenKey={props.onOpenKey}
                />
              ),
            recent: ownerLevel ? (
              <KinMoneyRecent
                {...props}
                title={title}
                onOpenList={onOpenList}
                onOpenKey={props.onOpenKey}
              />
            ) : null,
            owed: empty ? null : (
              <KinMoneyOwed
                title={title}
                summary={ready}
                failed={summaryLoading ? null : onRetry}
                lists={lists}
                invoicesOn={invoicesOn}
                onOpenList={onOpenList}
                onOpenKey={props.onOpenKey}
              />
            ),
            partners: ownerLevel ? (
              <KinMoneyPartners
                {...props}
                title={title}
                ownerLevel={ownerLevel}
                onOpenPage={onOpenPage}
              />
            ) : null,
            // This month and the next 30 days, or Reports alone while nothing is tracked.
            folds:
              !hasOwed && !hasLook && summaryLoading ? (
                <KinMoneySummaryStatus failed={null} />
              ) : ready === null ? null : empty ? (
                <KinMoneyMoreRow title={title} onOpenPage={onOpenPage} />
              ) : (
                <KinMoneyMonthAndNext
                  {...props}
                  title={title}
                  summary={ready}
                  outlook={ownerLevel}
                  onOpenPage={onOpenPage}
                />
              ),
          }}
        />
        {empty &&
        lead &&
        (!inline ||
          pageParts.some((part) => part === "owed" || part === "look" || part === "ledgers")) ? (
          <KinWorkNotice
            {...(kinNothingShown("money", scope, m, locale) ?? KIN_MONEY.none)}
            {...(first === null ? {} : { action: first })}
          />
        ) : null}
      </div>
    </div>
  );
}

function MoneyLook({
  target,
  ...props
}: Omit<React.ComponentProps<typeof KinMoneyLook>, "facts"> & { readonly target: HomeProps }) {
  const facts = useKinMoneyFacts(target, target.names);
  return <KinMoneyLook {...props} facts={facts} />;
}

export type KinMoneyActionsProps = KinWorkTarget & {
  readonly live?: KinWorkLive;
  readonly inline?: boolean;
  readonly stale?: boolean;
  readonly lists: KinListsHandle;
  /** Where a new invoice or expense opens once saved. */
  readonly onOpenKey: (key: KinRecordKey) => void;
  /** The form Money's address asks for (`invoice`, `expense`), and how it leaves the address. */
  readonly dialog: KinPlaceDialog | null;
  readonly onDialog: (next: KinPlaceDialog | null) => void;
  /**
   * In a Space, the setup actions placed beside these only until a balance is read: once one is,
   * set-up offers them here instead. Money's own page offers all of set-up without them.
   */
  readonly spaceBank?: { readonly alerts: boolean; readonly statement: boolean } | undefined;
};

/**
 * Money's ways in, beside its title: Add (the day's four: invoice, expense, scanned bills, receipt),
 * Ask its agent, and set-up behind a gear. Goals, budgets, subscriptions and quotes are added in
 * their own sections under Reports. While the country waits, nothing that records money; whoever
 * Money refuses or when Money is turned off gets none and issues no Money reads.
 */
export function KinMoneyActions(props: KinMoneyActionsProps) {
  const access = useKinMoneyAccess(props, { waitForMe: props.inline === true });
  if (access._tag !== "allowed") return null;
  return (
    <MoneyActions
      {...props}
      ownerLevel={access.ownerLevel}
      holdsBooks={access.holdsBooks}
      shell={access.shell}
      {...(access.countryNeeded === undefined ? {} : { countryNeeded: access.countryNeeded })}
    />
  );
}

/**
 * What Money's Add and set-up offer this reader, one answer for Money's header and a Space's
 * commands: nothing that records money while the country waits. A null `billsFor` asks no one who
 * reads bills, so a caller that offers no Scan bills sends no read for it.
 */
export function useKinMoneyAdds(
  target: KinWorkTarget,
  access: {
    readonly ownerLevel: boolean;
    readonly holdsBooks?: boolean;
    readonly shell: KinShell | null | undefined;
    readonly countryNeeded?: boolean;
  },
  billsFor: KinWorkTarget | null = target,
) {
  const { environmentId, orgId } = target;
  const { ownerLevel } = access;
  const canRecord = access.holdsBooks ?? ownerLevel;
  const envNeeded = useKinCountryNeeded(target);
  const records = !(access.countryNeeded ?? envNeeded);
  const receipt = useAtomValue(kinClient.makeReceipt.permissionAtom(environmentId)) && canRecord;
  const invoice =
    useAtomValue(kinClient.workNewInvoice.permissionAtom(environmentId)) &&
    kinSectionOn(access.shell, "invoices") &&
    canRecord;
  const expense = useAtomValue(kinClient.workNewExpense.permissionAtom(environmentId)) && canRecord;
  const rates = useAtomValue(kinClient.companyRead.permissionAtom(environmentId)) && ownerLevel;
  const reader = useKinBillReader(billsFor);
  const openBills = useKinOpenBillsChat();
  // Bills are added in the chat with the agent that reads them.
  const bills =
    useAtomValue(kinClient.billsAdd.permissionAtom(environmentId)) && canRecord && reader != null;
  return {
    records,
    receipt: records && receipt,
    invoice: records && invoice,
    expense: records && expense,
    bills: records && bills,
    rates: records && rates,
    addBills: async () => {
      if (reader == null) return;
      const problem = await openBills(environmentId, orgId, reader.agentId);
      if (problem !== null) toastManager.add({ type: "error", title: problem });
    },
  };
}

function MoneyActions(
  props: KinMoneyActionsProps & {
    readonly ownerLevel: boolean;
    readonly holdsBooks: boolean;
    readonly shell: KinShell | null | undefined;
    readonly countryNeeded?: boolean;
  },
) {
  const m = useMessages();
  const router = useRouter();
  const { state } = useKinMoneySummary(props, { enabled: true, use: "screen" });
  const agent = useKinAskAgent(props);
  const statementAgent = useKinAskAgent(props, "money");
  const { ownerLevel } = props;
  // Bank figures and statements are the owner level's; a teammate never asks for them.
  const bankSetup = ownerLevel && !props.inline;
  const placed = ownerLevel && props.inline === true ? (props.spaceBank ?? null) : null;
  const cash = useKinCash(
    props,
    bankSetup || placed?.alerts === true || placed?.statement === true,
  ).state;
  const now = useNowMinuteMs();
  // The placed actions left their slots once a balance was read; before that they are there.
  const bankRead =
    cash._tag === "ready" && kinBankHero(cash.value, new Date(now)).state !== "notRead";
  const adds = useKinMoneyAdds(props, props);
  const waiting = !adds.records;
  const canList = useAtomValue(kinClient.bankSendersList.permissionAtom(props.environmentId));
  // The same gate as the placed slot's own button, so moving it here grants nothing new.
  const canAdd = useAtomValue(kinClient.bankSendersAdd.permissionAtom(props.environmentId));
  const canAlerts = !props.inline ? canList : placed?.alerts === true && bankRead && canAdd;
  const [adding, setAdding] = useState<"receipt" | "invoice" | "expense" | null>(null);
  const [ratesOpen, setRatesOpen] = useState(false);
  // A saved form opens its record, which takes the form out of the address by itself.
  const saved = useRef(false);
  if (!waiting && state._tag !== "ready") return null;
  const records = !waiting;
  // The palette's New invoice and New expense open the form by Money's address, so Back closes it.
  const asked =
    props.dialog === "invoice" && adds.invoice
      ? "invoice"
      : props.dialog === "expense" && adds.expense
        ? "expense"
        : null;
  const form = adding ?? asked;
  const openSaved = (key: KinRecordKey) => {
    saved.current = true;
    props.onOpenKey(key);
  };
  const closeForm = () => {
    setAdding(null);
    if (asked !== null && !saved.current) props.onDialog(null);
    saved.current = false;
  };
  const anything = adds.receipt || adds.invoice || adds.expense || adds.bills;
  const statement =
    records &&
    (bankSetup || (placed?.statement === true && bankRead)) &&
    statementAgent !== null &&
    cash._tag !== "refused" &&
    cash._tag !== "gone"
      ? statementAgent
      : null;
  const setup = records && (canAlerts || statement !== null || adds.rates);
  return (
    <>
      {!setup ? null : (
        <Menu>
          <MenuTrigger
            render={
              <Button size="icon-sm" variant="ghost" aria-label={m(KIN_MONEY_HOME_COPY.setup)} />
            }
          >
            <SettingsIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            {canAlerts ? (
              <MenuItem
                onClick={() =>
                  openKinSettings(router.history, "connections", undefined, "kin-bank-senders")
                }
              >
                {KIN_BANK_SENDERS.title}
              </MenuItem>
            ) : null}
            {statement === null ? null : (
              <MenuItem onClick={() => statement.ask(KIN_BANK.uploadMessage)}>
                {KIN_BANK.upload}
              </MenuItem>
            )}
            {adds.rates ? (
              <MenuItem onClick={() => setRatesOpen(true)}>{KIN_CURRENCY.rates}</MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      )}
      {!records || agent === null ? null : (
        <Button size="sm" variant="ghost" onClick={() => agent.ask("")}>
          <MessageSquareIcon />
          <span className="max-w-40 truncate max-sm:sr-only">{KIN_ASK_RECORD.ask(agent.name)}</span>
        </Button>
      )}
      {!anything ? null : (
        <Menu>
          <MenuTrigger render={<Button size="sm" variant="default" />}>
            <PlusIcon />
            {KIN_MONEY.add}
          </MenuTrigger>
          <MenuPopup align="end">
            {adds.invoice ? (
              <MenuItem onClick={() => setAdding("invoice")}>
                {KIN_MONEY_FORMS.invoice.add}
              </MenuItem>
            ) : null}
            {adds.expense ? (
              <MenuItem onClick={() => setAdding("expense")}>
                {KIN_MONEY_FORMS.expense.add}
              </MenuItem>
            ) : null}
            {adds.bills ? (
              <MenuItem onClick={() => void adds.addBills()}>{KIN_BILLS.add}</MenuItem>
            ) : null}
            {adds.receipt ? (
              <MenuItem onClick={() => setAdding("receipt")}>{KIN_RECEIPTS.newReceipt}</MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      )}
      {ratesOpen ? <KinRatesDialog {...props} onClose={() => setRatesOpen(false)} /> : null}
      {adding === "receipt" ? (
        <KinNewReceiptDialog {...props} onClose={() => setAdding(null)} />
      ) : form === "invoice" ? (
        <KinNewInvoiceDialog {...props} onOpenKey={openSaved} onClose={closeForm} />
      ) : form === "expense" ? (
        <KinNewExpenseDialog {...props} onOpenKey={openSaved} onClose={closeForm} />
      ) : null}
    </>
  );
}
