import { KIN_MONEY, kinMoneyView, type KinListOpen } from "@t3tools/client-runtime/kin/kinMoney";
import type { KinWorkLive } from "@t3tools/client-runtime/kin/kinWorkStream";
import { kinNothingShown, kinScopeNote } from "@t3tools/client-runtime/kin/kinViewerScope";
import type { KinRecordKey } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { KIN_ASK_RECORD } from "@t3tools/client-runtime/kin/kinAskRecord";
import { KIN_BANK_SENDERS } from "@t3tools/client-runtime/kin/kinBankSenders";
import { KIN_CURRENCY } from "@t3tools/client-runtime/kin/kinCurrency";
import { KIN_BANK } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_MONEY_HOME_COPY } from "@t3tools/client-runtime/kin/kinMoneyHome";
import { KIN_RECEIPTS } from "@t3tools/client-runtime/kin/kinInvoices";
import { KIN_MONEY_FORMS } from "@t3tools/client-runtime/kin/kinMoneyForms";
import { KIN_BILLS } from "@t3tools/client-runtime/kin/kinBills";
import { useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { MessageSquareIcon, PlusIcon, BotIcon, SettingsIcon } from "lucide-react";
import { KIN_CHIEF_OF_STAFF } from "@t3tools/client-runtime/kin/kinLeadPresentation";
import { useRef, useState, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { toastManager } from "../components/ui/toast";
import { useKinBillReader } from "./useKinBills";
import { useKinOpenBillsChat } from "./useKinOpenChat";
import { KinCountryFirst } from "./KinCountryFirst";
import { kinClient } from "./kinClient";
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
  useKinMoneyFacts,
  type KinOpenMoneyPage,
} from "./KinMoneyHome";
import { KinNewExpenseDialog, KinNewInvoiceDialog } from "./KinMoneyForms";
import { KinNewReceiptDialog } from "./KinReceipts";
import { KinGoals } from "./KinGoals";
import { openKinSettings } from "./kinSettingsAddress";
import { openKinLeadForm } from "./KinNewLeadButton";
import { useKinGoals } from "./useKinAttention";
import { useKinOwnerLevel, useKinPlaceReach, useKinViewerScope } from "./useKinOwnerLevel";
import { KinWorkNotice, KinWorkSection, KinWorkStaleLine } from "./KinWorkParts";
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
import { useKinSectionOn, useKinShell } from "./useKinShell";

type MoneyProps = KinWorkTarget & {
  readonly live: KinWorkLive;
  readonly stale: boolean;
  readonly directory: KinWorkDirectory;
  readonly lists: KinListsHandle;
  readonly onOpenList: (open: KinListOpen) => void;
  readonly onOpenKey: (key: KinRecordKey) => void;
  readonly onOpenPage: KinOpenMoneyPage;
  readonly onDates: () => void;
  /** Where the home was scrolled when one of its rows opened a page, taken back once on return. */
  readonly scroll: {
    readonly remember: (top: number | null) => void;
    readonly take: () => number | null;
  };
};

/**
 * Money: the bank's own figure first, then what moved, what is owed either way and the partners,
 * each opening its own page. The host adds everything up; this only lays it out.
 */
export function KinWorkMoney(props: MoneyProps) {
  return (
    <KinCountryFirst environmentId={props.environmentId} waiting={<WaitingMoney {...props} />}>
      <MoneyHome {...props} />
    </KinCountryFirst>
  );
}

/** Money while the country waits: no figures and nothing that records money; Dates and Goals stay. */
function WaitingMoney(props: MoneyProps) {
  const { state } = useKinMoneySummary(props, { enabled: true, use: "screen" });
  const goals = useKinGoals(props, { enabled: true, money: true });
  const upcoming = state._tag === "ready" ? state.value.upcomingTotal : 0;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-1 px-4">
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

/**
 * The home's two columns on a wide window: the bank, what to look at and what moved on the left;
 * owed, partners, the month and More on the right. Narrower, the left stacks over the right, so the
 * order on screen is the order of the page, and the keyboard's, at every width.
 */
function Columns(props: {
  readonly bank: ReactNode;
  readonly look: ReactNode;
  readonly recent: ReactNode;
  readonly owed: ReactNode;
  readonly partners: ReactNode;
  readonly month: ReactNode;
  readonly more: ReactNode;
}) {
  // A part with nothing to show leaves an empty slot; `empty:hidden` keeps it out of the gaps.
  const slot = "empty:hidden";
  return (
    <div className="@container">
      <div className="flex flex-col gap-4 @4xl:flex-row @4xl:items-start @4xl:gap-6">
        {/* A viewer the bank is kept from has nothing on the left; the right column then reads alone. */}
        <div className="flex min-w-0 flex-col gap-4 @4xl:flex-[3] [&:not(:has(>:not(:empty)))]:hidden">
          <div className={slot}>{props.bank}</div>
          <div className={slot}>{props.look}</div>
          <div className={slot}>{props.recent}</div>
        </div>
        <div className="flex min-w-0 flex-col gap-4 @4xl:max-w-3xl @4xl:flex-[2]">
          <div className={slot}>{props.owed}</div>
          <div className={slot}>{props.partners}</div>
          <div className={slot}>{props.month}</div>
          <div className={slot}>{props.more}</div>
        </div>
      </div>
    </div>
  );
}

function MoneyHome(props: MoneyProps) {
  const { state, refresh } = useKinMoneySummary(props, { enabled: true, use: "screen" });
  const agent = useKinAskAgent(props);
  // Invoices and quotes off: what clients owe (invoices) leaves the page.
  const invoicesOn = useKinSectionOn(props.environmentId, "invoices");
  const shell = useKinShell(props.environmentId);
  const canAddLead = useAtomValue(kinClient.leadCreate.permissionAtom(props.environmentId));
  const facts = useKinMoneyFacts(props, props.directory.names);
  const scope = useKinViewerScope(props.environmentId);
  const scopeNote = kinScopeNote("money", scope);
  const scroller = useRef<HTMLDivElement | null>(null);
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  const reach = useKinPlaceReach(props.environmentId);
  // The host's rule (`moneyReader`) is already known here: nothing of Money mounts for whoever it refuses.
  if (state._tag === "refused" || (!ownerLevel && reach !== null && !reach.money))
    return <KinWorkNotice {...KIN_MONEY.onlyOwner} />;
  if (!ownerLevel && reach === null) return null;
  const leaving = () => {
    props.scroll.remember(scroller.current?.scrollTop ?? null);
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
  const lists = kinListsOf(props.lists);
  const view = ready === null ? null : kinMoneyView(ready, lists, shell);
  const empty = view?.empty === true;
  // Before anything is tracked, one sentence says what Money will show, and the way to start.
  const first =
    !empty || !scope.all ? null : agent !== null ? (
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
        scroller.current = node;
        // Back from a page this home opened lands where it was left.
        const top = node === null ? null : props.scroll.take();
        if (node !== null && top !== null) node.scrollTop = top;
      }}
      data-kin-money-home=""
      className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain pb-8 scrollbar-gutter-both"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 pt-4 @4xl:gap-6 lg:px-6">
        {props.stale || (state._tag === "ready" && state.stale) ? (
          <KinWorkStaleLine
            environmentId={props.environmentId}
            onRetry={refresh}
            readAt={ready === null ? null : Date.parse(ready.asOf)}
          />
        ) : null}
        {scopeNote === null ? null : <p className="text-sm text-muted-foreground">{scopeNote}</p>}
        {empty ? null : (
          <KinMoneyLedgerTabs
            lists={lists}
            invoicesOn={invoicesOn}
            onOpenList={onOpenList}
            onOpenPage={onOpenPage}
          />
        )}
        <Columns
          bank={ownerLevel ? <KinMoneyBank {...props} onOpen={() => onOpenPage("bank")} /> : null}
          look={
            ready === null || view === null || empty ? null : (
              <KinMoneyLook
                summary={ready}
                facts={facts}
                suggested={view.suggested}
                onOpenPage={onOpenPage}
                onOpenKey={props.onOpenKey}
              />
            )
          }
          recent={
            ownerLevel ? (
              <KinMoneyRecent {...props} onOpenList={onOpenList} onOpenKey={props.onOpenKey} />
            ) : null
          }
          owed={
            empty ? null : (
              <KinMoneyOwed
                summary={ready}
                failed={state._tag === "loading" ? null : refresh}
                lists={lists}
                invoicesOn={invoicesOn}
                onOpenList={onOpenList}
                onOpenKey={props.onOpenKey}
              />
            )
          }
          partners={<KinMoneyPartners {...props} onOpenPage={onOpenPage} />}
          month={
            ready === null || empty ? null : (
              <KinMoneyMonthAndNext
                {...props}
                summary={ready}
                outlook={ownerLevel}
                onOpenPage={onOpenPage}
              />
            )
          }
          more={empty ? <KinMoneyMoreRow onOpenPage={onOpenPage} /> : null}
        />
        {empty ? (
          <KinWorkNotice
            {...(kinNothingShown("money", scope) ?? KIN_MONEY.none)}
            {...(first === null ? {} : { action: first })}
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * Money's ways in, beside its title: Add (the day's four: invoice, expense, scanned bills, receipt),
 * Ask its agent, and set-up behind a gear. Goals, budgets, subscriptions and quotes are added in
 * their own sections under Reports. While the country waits, nothing that records money; whoever
 * Money refuses gets none.
 */
export function KinMoneyActions(
  props: KinWorkTarget & {
    readonly live: KinWorkLive;
    readonly stale: boolean;
    readonly lists: KinListsHandle;
    /** Where a new invoice or expense opens once saved. */
    readonly onOpenKey: (key: KinRecordKey) => void;
    /** The form Money's address asks for (`invoice`, `expense`), and how it leaves the address. */
    readonly dialog: KinPlaceDialog | null;
    readonly onDialog: (next: KinPlaceDialog | null) => void;
  },
) {
  const m = useMessages();
  const router = useRouter();
  const { state } = useKinMoneySummary(props, { enabled: true, use: "screen" });
  const agent = useKinAskAgent(props);
  const statementAgent = useKinAskAgent(props, "money");
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  // Bank figures and statements are the owner level's; a teammate never asks for them.
  const cash = useKinCash(props, ownerLevel).state;
  const needed = useKinCountryNeeded(props);
  const reach = useKinPlaceReach(props.environmentId);
  const waiting = needed && (ownerLevel || reach?.money === true);
  const canReceipt = useAtomValue(kinClient.makeReceipt.permissionAtom(props.environmentId));
  const invoicesOn = useKinSectionOn(props.environmentId, "invoices");
  const canInvoice =
    useAtomValue(kinClient.workNewInvoice.permissionAtom(props.environmentId)) && invoicesOn;
  const canExpense = useAtomValue(kinClient.workNewExpense.permissionAtom(props.environmentId));
  const canRates = useAtomValue(kinClient.companyRead.permissionAtom(props.environmentId));
  const canAlerts = useAtomValue(kinClient.bankSendersList.permissionAtom(props.environmentId));
  const reader = useKinBillReader(props);
  const openBills = useKinOpenBillsChat();
  // Bills are added in the chat with the agent that reads them.
  const canBills =
    useAtomValue(kinClient.billsAdd.permissionAtom(props.environmentId)) && reader != null;
  const [adding, setAdding] = useState<"receipt" | "invoice" | "expense" | null>(null);
  const [ratesOpen, setRatesOpen] = useState(false);
  // A saved form opens its record, which takes the form out of the address by itself.
  const saved = useRef(false);
  if (!waiting && state._tag !== "ready") return null;
  const addBills = async () => {
    if (reader == null) return;
    const problem = await openBills(props.environmentId, props.orgId, reader.agentId);
    if (problem !== null) toastManager.add({ type: "error", title: problem });
  };
  const records = !waiting;
  // The palette's New invoice and New expense open the form by Money's address, so Back closes it.
  const asked =
    records && props.dialog === "invoice" && canInvoice
      ? "invoice"
      : records && props.dialog === "expense" && canExpense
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
  const anything = records && (canReceipt || canInvoice || canExpense || canBills);
  const statement =
    records &&
    ownerLevel &&
    statementAgent !== null &&
    cash._tag !== "refused" &&
    cash._tag !== "gone"
      ? statementAgent
      : null;
  const setup = records && (canAlerts || statement !== null || canRates);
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
            {canRates ? (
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
            {canInvoice ? (
              <MenuItem onClick={() => setAdding("invoice")}>
                {KIN_MONEY_FORMS.invoice.add}
              </MenuItem>
            ) : null}
            {canExpense ? (
              <MenuItem onClick={() => setAdding("expense")}>
                {KIN_MONEY_FORMS.expense.add}
              </MenuItem>
            ) : null}
            {canBills ? <MenuItem onClick={() => void addBills()}>{KIN_BILLS.add}</MenuItem> : null}
            {canReceipt ? (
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
