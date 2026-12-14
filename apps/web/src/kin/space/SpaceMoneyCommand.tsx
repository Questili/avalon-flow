import { useAtomValue } from "@effect/atom-react";
import { kinClient } from "../kinClient";
import { KIN_BILLS } from "@t3tools/client-runtime/kin/kinBills";
import { KIN_CURRENCY } from "@t3tools/client-runtime/kin/kinCurrency";
import { KIN_RECEIPTS } from "@t3tools/client-runtime/kin/kinInvoices";
import { KIN_LIST_DEFAULT_FILTER } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_QUOTES_LIST } from "@t3tools/client-runtime/kin/kinMoneyAnswers";
import { KIN_MONEY_FORMS } from "@t3tools/client-runtime/kin/kinMoneyForms";
import { kinMoneyTabs } from "@t3tools/client-runtime/kin/kinMoneyHome";
import { kinSectionOn } from "@t3tools/client-runtime/kin/kinShell";
import { KIN_SPACE_COMMANDS } from "@t3tools/contracts";
import {
  ArrowRightLeftIcon,
  CalendarClockIcon,
  CalendarDaysIcon,
  CalendarIcon,
  ChartColumnIcon,
  FileTextIcon,
  FilesIcon,
  RepeatIcon,
  ScanLineIcon,
  ScrollTextIcon,
  TargetIcon,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { KinRatesDialog } from "../KinMoneyEstimate";
import { KinNewExpenseDialog, KinNewInvoiceDialog } from "../KinMoneyForms";
import { KinNewReceiptDialog } from "../KinReceipts";
import type { KinRecordWhere } from "../kinPlaces";
import { useKinGoals } from "../useKinAttention";
import { kinListsOf, useKinLists } from "../useKinMoney";
import { useKinMoneyAccess, useKinMoneyAdds, type KinMoneyAccess } from "../KinWorkMoney";
import type { Kit } from "./kit";
import {
  SpaceCommandButton,
  useSpaceCommandConnected,
  type SpaceMoneyCommandName,
} from "./SpaceCommand";
import { useMoneyOpens } from "./SpaceMoneyHome";
import { SpaceToolButton } from "./SpaceTool";

/**
 * Money's Add and set-up as single commands: whoever Money refuses, or while Money is off, gets
 * none and sends no Money read. A saved invoice or expense opens on Money's page, one step over
 * this Space, as from Money's own Add.
 */
export function SpaceMoneyCommand(props: {
  readonly kit: Kit;
  readonly command: SpaceMoneyCommandName;
}) {
  const access = useKinMoneyAccess(props.kit.target, { waitForMe: true });
  if (access._tag !== "allowed") return null;
  if (isPage(props.command))
    return <MoneyPage kit={props.kit} command={props.command} access={access} />;
  return <Allowed {...props} command={props.command} access={access} />;
}

/**
 * Money's invoice or expense form, asked for by address on a composed Space, behind Money's own
 * gate. A save opens the record in the form's place, as Money's address-opened form does.
 */
export function SpaceMoneyForm(props: {
  readonly kit: Kit;
  readonly form: "invoice" | "expense";
  readonly onClose: () => void;
}) {
  const access = useKinMoneyAccess(props.kit.target, { waitForMe: true });
  return access._tag === "allowed" ? <MoneyForm {...props} access={access} /> : null;
}

function MoneyForm(
  props: Parameters<typeof SpaceMoneyForm>[0] & {
    readonly access: Extract<KinMoneyAccess, { readonly _tag: "allowed" }>;
  },
) {
  const { target } = props.kit;
  const adds = useKinMoneyAdds(target, props.access, null);
  const opens = useMoneyOpens(target, true);
  // The record replacing the form closes it too; that close must not also leave the address.
  const saved = useRef(false);
  const openSaved = (key: Parameters<typeof opens.entry>[0]) => {
    saved.current = true;
    opens.entry(key);
  };
  const close = () => {
    if (!saved.current) props.onClose();
    saved.current = false;
  };
  if (props.form === "invoice")
    return adds.invoice ? (
      <KinNewInvoiceDialog {...target} onOpenKey={openSaved} onClose={close} />
    ) : null;
  return adds.expense ? (
    <KinNewExpenseDialog {...target} onOpenKey={openSaved} onClose={close} />
  ) : null;
}

function Allowed(props: {
  readonly kit: Kit;
  readonly command: Exclude<SpaceMoneyCommandName, MoneyPageCommand>;
  readonly access: Parameters<typeof useKinMoneyAdds>[1];
}) {
  const { command } = props;
  const { target } = props.kit;
  const [open, setOpen] = useState(false);
  const connected = useSpaceCommandConnected(target);
  const adds = useKinMoneyAdds(target, props.access, command === "addBills" ? target : null);
  const opens = useMoneyOpens(target);
  const close = () => setOpen(false);
  if (command === "addBills")
    return adds.bills ? (
      <SpaceCommandButton
        label={KIN_BILLS.add}
        same={command}
        icon={ScanLineIcon}
        disabled={!connected}
        onClick={() => void adds.addBills()}
      />
    ) : null;
  const allowed = {
    newInvoice: adds.invoice,
    newExpense: adds.expense,
    newReceipt: adds.receipt,
    exchangeRates: adds.rates,
  }[command];
  if (!allowed) return null;
  const label = {
    newInvoice: KIN_MONEY_FORMS.invoice.title,
    newExpense: KIN_MONEY_FORMS.expense.title,
    newReceipt: KIN_RECEIPTS.newReceipt,
    exchangeRates: KIN_CURRENCY.rates,
  }[command];
  return (
    <>
      <SpaceCommandButton
        label={label}
        same={command}
        {...(command === "exchangeRates" ? { icon: ArrowRightLeftIcon } : {})}
        disabled={!connected}
        onClick={() => setOpen(true)}
      />
      {!open ? null : command === "newInvoice" ? (
        <KinNewInvoiceDialog {...target} onOpenKey={opens.entry} onClose={close} />
      ) : command === "newExpense" ? (
        <KinNewExpenseDialog {...target} onOpenKey={opens.entry} onClose={close} />
      ) : command === "newReceipt" ? (
        <KinNewReceiptDialog {...target} onClose={close} />
      ) : (
        <KinRatesDialog {...target} onClose={close} />
      )}
    </>
  );
}

/** Pages Money's home opens, each where Money's own row, tab or section opens it. */
const PAGES = {
  moneyDates: { icon: CalendarDaysIcon, where: { dates: true } },
  moneySubscriptions: { icon: RepeatIcon, where: { subscriptions: true } },
  moneyBills: { icon: FilesIcon, where: { bills: null } },
  moneyMonth: { icon: CalendarIcon, where: { money: "month" } },
  moneyOutlook: { icon: CalendarClockIcon, where: { money: "outlook" } },
  moneyReports: { icon: ChartColumnIcon, where: { money: "more" } },
  // Goals are kept in their section of Reports.
  moneyGoals: { icon: TargetIcon, where: { money: "more" } },
  moneyInvoices: { icon: FileTextIcon, where: null },
  moneyQuotes: { icon: ScrollTextIcon, where: null },
} as const satisfies Record<string, { icon: LucideIcon; where: KinRecordWhere | null }>;
type MoneyPageCommand = keyof typeof PAGES;
const isPage = (command: SpaceMoneyCommandName): command is MoneyPageCommand =>
  Object.hasOwn(PAGES, command);

/**
 * One of Money's pages as a header control, pushed one step over the Space so Back returns here.
 * Only owner-level readers get these; while the country waits, only All dates, as Money's home.
 */
function MoneyPage(props: {
  readonly kit: Kit;
  readonly command: MoneyPageCommand;
  readonly access: Extract<KinMoneyAccess, { readonly _tag: "allowed" }>;
}) {
  const { command, access } = props;
  const { target } = props.kit;
  const opens = useMoneyOpens(target);
  const ledger = command === "moneyInvoices" || command === "moneyQuotes";
  const invoicesOn = kinSectionOn(access.shell, "invoices");
  const lists = kinListsOf(
    useKinLists(target, { enabled: access.ownerLevel && ledger && invoicesOn, money: true }),
  );
  const goals = useKinGoals(target, {
    enabled: access.ownerLevel && command === "moneyGoals",
    money: true,
  });
  const dates = useAtomValue(kinClient.workDates.permissionAtom(target.environmentId));
  const bills = useAtomValue(kinClient.billsRead.permissionAtom(target.environmentId));
  if (
    !access.ownerLevel ||
    (command === "moneyDates" && !dates) ||
    (command === "moneyBills" && !bills)
  )
    return null;
  if (access.countryNeeded === true && command !== "moneyDates") return null;
  const page = PAGES[command];
  const open =
    command === "moneyInvoices"
      ? kinMoneyTabs(lists, invoicesOn).find((tab) => tab.id === "invoices")?.open
      : command === "moneyQuotes" && invoicesOn && lists.some((one) => one.list === KIN_QUOTES_LIST)
        ? { list: KIN_QUOTES_LIST, filter: KIN_LIST_DEFAULT_FILTER }
        : null;
  if (ledger && open == null) return null;
  if (
    command === "moneyGoals" &&
    (goals.state._tag !== "ready" || (goals.state.value.goals.length === 0 && !goals.canSave))
  )
    return null;
  return (
    <SpaceToolButton
      same={command}
      label={KIN_SPACE_COMMANDS[command]}
      icon={page.icon}
      onClick={() => {
        if (open != null) opens.list(open);
        else if (page.where !== null) opens.page(page.where);
      }}
    />
  );
}
