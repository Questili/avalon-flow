import { avalonTeamAccessAtom } from "@t3tools/client-runtime/avalon/avalonAccess";
import { avalonPlaceReach } from "@t3tools/client-runtime/avalon/avalonJoin";
import {
  AVALON_MONEY,
  AVALON_MONEY_BLOCKS,
  avalonMoneyView,
  type AvalonListOpen,
  type AvalonMoneyBlock,
} from "@t3tools/client-runtime/avalon/avalonMoney";
import { avalonDirectoryOrgsAtom } from "@t3tools/client-runtime/avalon/avalonRefresh";
import {
  avalonSectionOffNotice,
  avalonSectionOn,
} from "@t3tools/client-runtime/avalon/avalonShell";
import {
  AVALON_WORK_LOAD_FAILED,
  avalonWorkFailuresOf,
  avalonWorkRefused,
} from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonWorkLive } from "@t3tools/client-runtime/avalon/avalonWorkStream";
import {
  avalonMoneyNothingShown,
  avalonScopeNote,
  avalonViewerScope,
  type AvalonViewerScope,
} from "@t3tools/client-runtime/avalon/avalonViewerScope";
import {
  avalonOwnerLevel,
  type EnvironmentId,
  type AvalonAccessMeResult,
  type AvalonOrgId,
  type AvalonRecordKey,
  type AvalonShell,
  type AvalonSpaceSlot,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { AVALON_ASK_RECORD } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import { AVALON_BANK_SENDERS } from "@t3tools/client-runtime/avalon/avalonBankSenders";
import { AVALON_CURRENCY } from "@t3tools/client-runtime/avalon/avalonCurrency";
import { AVALON_BANK } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_MONEY_HOME_COPY,
  avalonBankHero,
} from "@t3tools/client-runtime/avalon/avalonMoneyHome";
import { AVALON_RECEIPTS } from "@t3tools/client-runtime/avalon/avalonInvoices";
import { AVALON_MONEY_FORMS } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { MessageSquareIcon, PlusIcon, BotIcon, SettingsIcon } from "lucide-react";
import { AVALON_CHIEF_OF_STAFF } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { useRef, useState, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAvalonBillReader } from "./useAvalonBills";
import { useAvalonOpenBillsChat } from "./useAvalonOpenBillsChat";
import { AvalonCountryFirst } from "./AvalonCountryFirst";
import { avalonClient, retryAvalonAccess } from "./avalonClient";
import { AvalonRatesDialog } from "./AvalonMoneyEstimate";
import {
  AvalonMoneyBank,
  AvalonMoneyLedgerTabs,
  AvalonMoneyLook,
  AvalonMoneyMonthAndNext,
  AvalonMoneyMoreRow,
  AvalonMoneyOwed,
  AvalonMoneyPartners,
  AvalonMoneyRecent,
  AvalonMoneySummaryStatus,
  useAvalonMoneyFacts,
  type AvalonOpenMoneyPage,
} from "./AvalonMoneyHome";
import { AvalonNewExpenseDialog, AvalonNewInvoiceDialog } from "./AvalonMoneyForms";
import { AvalonNewReceiptDialog } from "./AvalonReceipts";
import { AvalonGoals } from "./AvalonGoals";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { openAvalonLeadForm } from "./AvalonNewLeadButton";
import { useAvalonGoals } from "./useAvalonAttention";
import { useNowMinuteMs } from "./useAvalonClock";
import {
  useAvalonAccessMeAt,
  useAvalonOwnerLevel,
  useAvalonPlaceReach,
  useAvalonViewerScope,
} from "./useAvalonOwnerLevel";
import {
  AvalonLoadFailed,
  AvalonWorkNotice,
  AvalonWorkSection,
  AvalonWorkStaleLine,
} from "./AvalonWorkParts";
import {
  avalonListsOf,
  useAvalonAskAgent,
  useAvalonCountryNeeded,
  useAvalonMoneySummary,
  type AvalonListsHandle,
} from "./useAvalonMoney";
import { useAvalonCash } from "./useAvalonMoneyAnswers";
import type { AvalonPlaceDialog } from "./avalonPlaces";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "./useAvalonWork";
import { useAvalonShell } from "./useAvalonShell";

type MoneyProps = AvalonWorkTarget & {
  readonly live: AvalonWorkLive;
  readonly stale: boolean;
  readonly directory: AvalonWorkDirectory;
} & Omit<HomeProps, "names" | "parts" | "children" | "stale">;

/** Money's home wherever it is drawn: its own page, or a Space that shows it. */
type HomeProps = AvalonWorkTarget & {
  /** Work's own stream fell behind; the summary's own staleness is added to it. */
  readonly stale: boolean;
  readonly names: AvalonWorkDirectory["names"];
  /** The blocks shown; each column keeps their order. */
  readonly parts: ReadonlyArray<AvalonMoneyBlock>;
  readonly block?: AvalonSpaceSlot | undefined;
  /**
   * The Money slots beside this one on a Space's page: only the lead says what they would all
   * repeat (behind, scope, nothing yet, Retry).
   */
  readonly shared?: AvalonMoneyShared | undefined;
  /** Drawn above the ledger tabs, inside the same scroll, such as a Space's other blocks. */
  readonly children?: ReactNode;
  readonly lists: AvalonListsHandle;
  readonly onOpenList: (open: AvalonListOpen) => void;
  readonly onOpenKey: (key: AvalonRecordKey) => void;
  readonly onOpenPage: AvalonOpenMoneyPage;
  readonly onDates: () => void;
  /** Called alongside summary retry when a stale notice is retried. */
  readonly onRefresh?: () => void;
  /** Where the home was scrolled when one of its rows opened a page, taken back once on return. */
  readonly scroll: {
    readonly remember: (top: number | null) => void;
    readonly take: () => number | null;
  };
};

export interface AvalonMoneyShared {
  readonly lead: boolean;
  readonly parts: ReadonlyArray<AvalonMoneyBlock>;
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
      readonly shell: AvalonShell | null | undefined;
      readonly scope: AvalonViewerScope;
      readonly countryNeeded?: boolean;
    };

/**
 * Decides whether Money may read or show controls without issuing Money RPCs.
 * Checks Work access, then Money's section switch, then viewer permission and pending access.
 */
export function useAvalonMoneyAccess(
  target: { readonly environmentId: EnvironmentId; readonly orgId?: AvalonOrgId },
  options?: { readonly waitForMe?: boolean },
): AvalonMoneyAccess {
  const { environmentId, orgId } = target;
  const workAllowed = useAtomValue(avalonClient.workRead.permissionStateAtom(environmentId));
  const envShell = useAvalonShell(environmentId);
  const envOwnerLevel = useAvalonOwnerLevel(environmentId);
  const envReach = useAvalonPlaceReach(environmentId);
  const envMe = useAvalonAccessMeAt(environmentId);
  const envScope = useAvalonViewerScope(environmentId);
  const firstOrg = useAtomValue(avalonDirectoryOrgsAtom(environmentId))[0];
  const otherOrg = orgId !== undefined && firstOrg !== undefined && firstOrg !== orgId;
  const needsTeam =
    orgId !== undefined && (otherOrg || (options?.waitForMe === true && envMe === null));
  const teamResult = useAtomValue(
    needsTeam
      ? avalonTeamAccessAtom(connectionAtomRuntime, environmentId, orgId)
      : noTeamAccessAtom,
  );
  const teamMe = AsyncResult.getOrElse(teamResult, () => null);
  const me = teamMe ?? (otherOrg ? null : envMe);
  const shell = teamMe !== null ? teamMe.shell : otherOrg ? null : envShell;
  const ownerLevel = me !== null ? avalonOwnerLevel(me.access) : otherOrg ? false : envOwnerLevel;
  const reach = teamMe !== null ? avalonPlaceReach(teamMe) : otherOrg ? null : envReach;
  if (workAllowed === "refused") return { _tag: "workRefused" };
  const sectionOff = avalonSectionOffNotice(shell, "money", ownerLevel);
  if (sectionOff !== null) return { _tag: "sectionOff", notice: sectionOff };
  if (me?.refused?.money === true || (!ownerLevel && reach !== null && !reach.money))
    return { _tag: "refused" };
  if (me === null && needsTeam && teamResult._tag === "Failure" && !teamResult.waiting) {
    if (avalonWorkFailuresOf(teamResult.cause).some(avalonWorkRefused)) return { _tag: "refused" };
    return { _tag: "failed", cause: teamResult.cause };
  }
  if (otherOrg && me === null) return { _tag: "pending" };
  if (!ownerLevel && reach === null) {
    // Hosts older than `places` expose Money only to owner-level viewers.
    return me !== null ? { _tag: "refused" } : { _tag: "pending" };
  }
  if (options?.waitForMe === true && me === null && reach === null && shell == null) {
    return { _tag: "pending" };
  }
  return {
    _tag: "allowed",
    ownerLevel,
    shell,
    scope: me !== null ? avalonViewerScope(me) : envScope,
    ...(me !== null ? { countryNeeded: me.countryNeeded === true } : {}),
  };
}

function hasExtraBlocks(children: ReactNode): boolean {
  return children !== undefined && children !== null && children !== false;
}

/** A notice in Money's slot, keeping any extra Space blocks above it in the same scroll. */
export function AvalonMoneyNotice(props: {
  readonly notice: { readonly title: string; readonly detail: string };
  readonly children?: ReactNode;
}) {
  if (!hasExtraBlocks(props.children)) return <AvalonWorkNotice {...props.notice} />;
  return (
    <div className={SCROLLS}>
      <div className={PAGE}>
        <div className="flex flex-col gap-6">{props.children}</div>
        <AvalonWorkNotice {...props.notice} />
      </div>
    </div>
  );
}

/**
 * The host adds everything up; this only lays it out.
 */
export function AvalonWorkMoney(props: MoneyProps) {
  return <AvalonMoneyHome {...props} names={props.directory.names} parts={AVALON_MONEY_BLOCKS} />;
}

/** Money's home in a flex column: it scrolls by itself, below whatever header is above it. */
export function AvalonMoneyHome(props: HomeProps) {
  const access = useAvalonMoneyAccess(props, { waitForMe: props.block !== undefined });
  if (access._tag === "workRefused")
    return <AvalonMoneyNotice notice={AVALON_MONEY.onlyOwner}>{props.children}</AvalonMoneyNotice>;
  if (access._tag === "sectionOff")
    return <AvalonMoneyNotice notice={access.notice}>{props.children}</AvalonMoneyNotice>;
  if (access._tag === "refused")
    return <AvalonMoneyNotice notice={AVALON_MONEY.onlyOwner}>{props.children}</AvalonMoneyNotice>;
  if (access._tag === "failed") {
    const onRetry = () => {
      retryAvalonAccess(props.environmentId);
      appAtomRegistry.refresh(
        avalonTeamAccessAtom(connectionAtomRuntime, props.environmentId, props.orgId),
      );
      props.onRefresh?.();
    };
    return (
      <div className={SCROLLS}>
        <div className={PAGE}>
          {hasExtraBlocks(props.children) ? (
            <div className="flex flex-col gap-6">{props.children}</div>
          ) : null}
          <AvalonLoadFailed
            what={AVALON_WORK_LOAD_FAILED}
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
      <AvalonCountryFirst environmentId={props.environmentId}>{home}</AvalonCountryFirst>
    );
  return (
    <AvalonCountryFirst environmentId={props.environmentId} waiting={<WaitingMoney {...props} />}>
      {home}
    </AvalonCountryFirst>
  );
}

/** A Space's other Money slots while the country waits: the lead's step stands for them all. */
function CountryQuiet(props: {
  readonly environmentId: EnvironmentId;
  readonly children: ReactNode;
}) {
  const needed = useAvalonCountryNeeded(props);
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const reach = useAvalonPlaceReach(props.environmentId);
  // AvalonCountryFirst's own test for showing its step instead of what it wraps.
  return needed && (ownerLevel || reach?.money === true) ? null : props.children;
}

/** Money while the country waits: no figures and nothing that records money; Dates and Goals stay. */
function WaitingMoney(props: HomeProps) {
  const { state } = useAvalonMoneySummary(props, { enabled: true, use: "screen" });
  const goals = useAvalonGoals(props, { enabled: true, money: true });
  const upcoming = state._tag === "ready" ? state.value.upcomingTotal : 0;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-1 px-4">
      {!hasExtraBlocks(props.children) ? null : (
        <div className="flex flex-col gap-6 py-4">{props.children}</div>
      )}
      {state._tag !== "ready" ? null : (
        <AvalonWorkSection
          title={AVALON_MONEY.allDates}
          fold={{ summary: AVALON_MONEY.upcomingCount(upcoming), onOpen: props.onDates }}
        >
          {null}
        </AvalonWorkSection>
      )}
      <AvalonGoals {...props} goals={goals} />
    </div>
  );
}

const SCROLLS =
  "@container min-h-0 flex-1 overflow-y-auto overscroll-contain pb-8 scrollbar-gutter-both";
const PAGE = "mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 pt-4 @4xl:gap-6 lg:px-6";

/** The blocks that sit in the primary column on a wide screen (and top on narrow); the rest go right. */
const LEFT: ReadonlySet<AvalonMoneyBlock> = new Set(["bank", "owed", "look"]);

/**
 * Outstanding work on the left, balances on the right. Narrower, the left stacks over the right, so the
 * order on screen is the order of the page, and the keyboard's, at every width.
 */
function Columns(props: {
  readonly parts: ReadonlyArray<AvalonMoneyBlock>;
  readonly blocks: Record<Exclude<AvalonMoneyBlock, "ledgers">, ReactNode>;
  readonly inline: boolean;
}) {
  if (props.inline) {
    const part = props.parts[0];
    return part && part !== "ledgers" ? props.blocks[part] : null;
  }
  // A part with nothing to show leaves an empty slot; `empty:hidden` keeps it out of the gaps.
  const slot = (block: AvalonMoneyBlock) =>
    block === "ledgers" ? null : (
      <div key={block} data-avalon-money-slot="" className="empty:hidden">
        {props.blocks[block]}
      </div>
    );
  const left = props.parts.filter((block) => LEFT.has(block));
  const right = props.parts.filter((block) => !LEFT.has(block) && block !== "ledgers");
  return (
    <div className="@container [&:not(:has([data-avalon-money-slot]:not(:empty)))]:hidden">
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
    readonly shell: AvalonShell | null | undefined;
    readonly scope: AvalonViewerScope;
  },
) {
  const { state, refresh } = useAvalonMoneySummary(props, { enabled: true, use: "screen" });
  const agent = useAvalonAskAgent(props);
  const m = useMessages();
  // Invoices and quotes off: what clients owe (invoices) leaves the page.
  const { ownerLevel, shell, scope } = props;
  const invoicesOn = avalonSectionOn(shell, "invoices");
  const canAddLead =
    useAtomValue(avalonClient.leadCreate.permissionAtom(props.environmentId)) && ownerLevel;
  const inline = props.block !== undefined;
  const lead = props.shared?.lead ?? true;
  const pageParts = props.shared?.parts ?? props.parts;
  const title = props.block?.title;
  // A teammate keeping the books reads the whole ledger, so "only shared figures" isn't true for them.
  const keepsBooks = useAtomValue(
    avalonClient.workPaymentRecord.permissionAtom(props.environmentId),
  );
  const scopeNote = lead && !keepsBooks ? avalonScopeNote("money", scope, m) : null;
  const scroller = useRef<HTMLDivElement | null>(null);
  // A Space's other blocks stay whatever Money shows below them.
  const others = !hasExtraBlocks(props.children) ? null : (
    <div className="flex flex-col gap-6">{props.children}</div>
  );
  if (state._tag === "refused")
    return lead ? (
      <AvalonMoneyNotice notice={AVALON_MONEY.onlyOwner}>{props.children}</AvalonMoneyNotice>
    ) : null;
  const onRetry = () => {
    refresh();
    props.onRefresh?.();
  };
  const leaving = () => {
    if (!inline) props.scroll.remember(scroller.current?.scrollTop ?? null);
  };
  const onOpenPage: AvalonOpenMoneyPage = (page, figure) => {
    leaving();
    props.onOpenPage(page, figure);
  };
  const onOpenList = (open: AvalonListOpen) => {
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
  const lists = avalonListsOf(props.lists);
  const view = ready === null ? null : avalonMoneyView(ready, lists, shell);
  const empty = view?.empty === true;
  // Before anything is tracked, one sentence says what Money will show, and the way to start.
  const first =
    inline || !empty || !scope.all ? null : agent !== null ? (
      <Button onClick={() => agent.ask(AVALON_MONEY.askMessage)}>
        <MessageSquareIcon />
        {AVALON_MONEY.ask}
      </Button>
    ) : canAddLead ? (
      <Button
        onClick={() =>
          openAvalonLeadForm({
            environmentId: props.environmentId,
            orgId: props.orgId,
            lead: null,
            suggested: AVALON_CHIEF_OF_STAFF,
          })
        }
      >
        <BotIcon />
        {AVALON_MONEY.createChief}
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
      data-avalon-money-home={inline ? undefined : ""}
      className={inline ? "contents" : SCROLLS}
    >
      <div className={inline ? "contents" : PAGE}>
        {lead && (props.stale || (state._tag === "ready" && state.stale)) ? (
          <AvalonWorkStaleLine
            environmentId={props.environmentId}
            onRetry={onRetry}
            readAt={ready === null ? null : Date.parse(ready.asOf)}
          />
        ) : null}
        {scopeNote === null ? null : <p className="text-sm text-muted-foreground">{scopeNote}</p>}
        {others}
        {empty || !props.parts.includes("ledgers") ? null : (
          <AvalonMoneyLedgerTabs
            lists={lists}
            invoicesOn={invoicesOn}
            onOpenList={onOpenList}
            onOpenPage={onOpenPage}
          />
        )}
        {summaryStatus && summaryFailed ? <AvalonMoneySummaryStatus failed={onRetry} /> : null}
        <Columns
          inline={inline}
          parts={props.parts}
          blocks={{
            bank: ownerLevel ? (
              <AvalonMoneyBank
                {...props}
                slot={props.block?.slot}
                unreadOnly={props.block?.when === "bankUnread"}
                title={props.block?.title}
                onOpen={() => onOpenPage("bank")}
              />
            ) : null,
            look:
              !hasOwed && summaryLoading ? (
                <AvalonMoneySummaryStatus failed={null} />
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
              <AvalonMoneyRecent
                {...props}
                title={title}
                onOpenList={onOpenList}
                onOpenKey={props.onOpenKey}
              />
            ) : null,
            owed: empty ? null : (
              <AvalonMoneyOwed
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
              <AvalonMoneyPartners
                {...props}
                title={title}
                ownerLevel={ownerLevel}
                onOpenPage={onOpenPage}
              />
            ) : null,
            // This month and the next 30 days, or Reports alone while nothing is tracked.
            folds:
              !hasOwed && !hasLook && summaryLoading ? (
                <AvalonMoneySummaryStatus failed={null} />
              ) : ready === null ? null : empty ? (
                <AvalonMoneyMoreRow
                  {...props}
                  title={title}
                  ownerLevel={ownerLevel}
                  onOpenPage={onOpenPage}
                  onDates={props.onDates}
                />
              ) : (
                <AvalonMoneyMonthAndNext
                  {...props}
                  title={title}
                  summary={ready}
                  outlook={ownerLevel}
                  onOpenPage={onOpenPage}
                  onDates={props.onDates}
                />
              ),
          }}
        />
        {empty &&
        lead &&
        (!inline ||
          pageParts.some((part) => part === "owed" || part === "look" || part === "ledgers")) ? (
          <AvalonWorkNotice
            {...(avalonMoneyNothingShown(scope, keepsBooks, m) ?? AVALON_MONEY.none)}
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
}: Omit<React.ComponentProps<typeof AvalonMoneyLook>, "facts"> & { readonly target: HomeProps }) {
  const facts = useAvalonMoneyFacts(target, target.names);
  return <AvalonMoneyLook {...props} facts={facts} />;
}

export type AvalonMoneyActionsProps = AvalonWorkTarget & {
  readonly live?: AvalonWorkLive;
  readonly inline?: boolean;
  readonly stale?: boolean;
  readonly lists: AvalonListsHandle;
  /** Where a new invoice or expense opens once saved. */
  readonly onOpenKey: (key: AvalonRecordKey) => void;
  /** The form Money's address asks for (`invoice`, `expense`), and how it leaves the address. */
  readonly dialog: AvalonPlaceDialog | null;
  readonly onDialog: (next: AvalonPlaceDialog | null) => void;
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
export function AvalonMoneyActions(props: AvalonMoneyActionsProps) {
  const access = useAvalonMoneyAccess(props, { waitForMe: props.inline === true });
  if (access._tag !== "allowed") return null;
  return (
    <MoneyActions
      {...props}
      ownerLevel={access.ownerLevel}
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
export function useAvalonMoneyAdds(
  target: AvalonWorkTarget,
  access: {
    readonly ownerLevel: boolean;
    readonly shell: AvalonShell | null | undefined;
    readonly countryNeeded?: boolean;
  },
  billsFor: AvalonWorkTarget | null = target,
) {
  const { environmentId, orgId } = target;
  const { ownerLevel } = access;
  const envNeeded = useAvalonCountryNeeded(target);
  const records = !(access.countryNeeded ?? envNeeded);
  const receipt =
    useAtomValue(avalonClient.makeReceipt.permissionAtom(environmentId)) && ownerLevel;
  const invoice =
    useAtomValue(avalonClient.workNewInvoice.permissionAtom(environmentId)) &&
    avalonSectionOn(access.shell, "invoices") &&
    ownerLevel;
  const expense =
    useAtomValue(avalonClient.workNewExpense.permissionAtom(environmentId)) && ownerLevel;
  const rates = useAtomValue(avalonClient.companyRead.permissionAtom(environmentId)) && ownerLevel;
  const reader = useAvalonBillReader(billsFor);
  const openBills = useAvalonOpenBillsChat();
  // Bills are added in the chat with the agent that reads them.
  const bills =
    useAtomValue(avalonClient.billsAdd.permissionAtom(environmentId)) &&
    ownerLevel &&
    reader != null;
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
  props: AvalonMoneyActionsProps & {
    readonly ownerLevel: boolean;
    readonly shell: AvalonShell | null | undefined;
    readonly countryNeeded?: boolean;
  },
) {
  const m = useMessages();
  const router = useRouter();
  const { state } = useAvalonMoneySummary(props, { enabled: true, use: "screen" });
  const agent = useAvalonAskAgent(props);
  const statementAgent = useAvalonAskAgent(props, "money");
  const { ownerLevel } = props;
  // Bank figures and statements are the owner level's; a teammate never asks for them.
  const bankSetup = ownerLevel && !props.inline;
  const placed = ownerLevel && props.inline === true ? (props.spaceBank ?? null) : null;
  const cash = useAvalonCash(
    props,
    bankSetup || placed?.alerts === true || placed?.statement === true,
  ).state;
  const now = useNowMinuteMs();
  // The placed actions left their slots once a balance was read; before that they are there.
  const bankRead =
    cash._tag === "ready" && avalonBankHero(cash.value, new Date(now)).state !== "notRead";
  const adds = useAvalonMoneyAdds(props, props);
  const waiting = !adds.records;
  const canList = useAtomValue(avalonClient.bankSendersList.permissionAtom(props.environmentId));
  // The same gate as the placed slot's own button, so moving it here grants nothing new.
  const canAdd = useAtomValue(avalonClient.bankSendersAdd.permissionAtom(props.environmentId));
  const canAlerts = bankSetup ? canList : placed?.alerts === true && bankRead && canAdd;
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
  const openSaved = (key: AvalonRecordKey) => {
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
              <Button size="icon-sm" variant="ghost" aria-label={m(AVALON_MONEY_HOME_COPY.setup)} />
            }
          >
            <SettingsIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            {canAlerts ? (
              <MenuItem
                onClick={() =>
                  openAvalonSettings(
                    router.history,
                    "connections",
                    undefined,
                    "avalon-bank-senders",
                  )
                }
              >
                {AVALON_BANK_SENDERS.title}
              </MenuItem>
            ) : null}
            {statement === null ? null : (
              <MenuItem onClick={() => statement.ask(AVALON_BANK.uploadMessage)}>
                {AVALON_BANK.upload}
              </MenuItem>
            )}
            {adds.rates ? (
              <MenuItem onClick={() => setRatesOpen(true)}>{AVALON_CURRENCY.rates}</MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      )}
      {!records || agent === null ? null : (
        <Button size="sm" variant="ghost" onClick={() => agent.ask("")}>
          <MessageSquareIcon />
          <span className="max-w-40 truncate max-sm:sr-only">
            {AVALON_ASK_RECORD.ask(agent.name)}
          </span>
        </Button>
      )}
      {!anything ? null : (
        <Menu>
          <MenuTrigger render={<Button size="sm" variant="default" />}>
            <PlusIcon />
            {AVALON_MONEY.add}
          </MenuTrigger>
          <MenuPopup align="end">
            {adds.invoice ? (
              <MenuItem onClick={() => setAdding("invoice")}>
                {AVALON_MONEY_FORMS.invoice.add}
              </MenuItem>
            ) : null}
            {adds.expense ? (
              <MenuItem onClick={() => setAdding("expense")}>
                {AVALON_MONEY_FORMS.expense.add}
              </MenuItem>
            ) : null}
            {adds.bills ? (
              <MenuItem onClick={() => void adds.addBills()}>{AVALON_BILLS.add}</MenuItem>
            ) : null}
            {adds.receipt ? (
              <MenuItem onClick={() => setAdding("receipt")}>{AVALON_RECEIPTS.newReceipt}</MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      )}
      {ratesOpen ? <AvalonRatesDialog {...props} onClose={() => setRatesOpen(false)} /> : null}
      {adding === "receipt" ? (
        <AvalonNewReceiptDialog {...props} onClose={() => setAdding(null)} />
      ) : form === "invoice" ? (
        <AvalonNewInvoiceDialog {...props} onOpenKey={openSaved} onClose={closeForm} />
      ) : form === "expense" ? (
        <AvalonNewExpenseDialog {...props} onOpenKey={openSaved} onClose={closeForm} />
      ) : null}
    </>
  );
}
