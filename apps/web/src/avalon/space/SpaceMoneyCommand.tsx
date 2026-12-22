import { useAtomValue } from "@effect/atom-react";
import { avalonClient } from "../avalonClient";
import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { AVALON_CURRENCY } from "@t3tools/client-runtime/avalon/avalonCurrency";
import { AVALON_RECEIPTS } from "@t3tools/client-runtime/avalon/avalonInvoices";
import { AVALON_MONEY_FORMS } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import { avalonSectionOn } from "@t3tools/client-runtime/avalon/avalonShell";
import { avalonSpaceMoneyPageTarget } from "@t3tools/client-runtime/avalon/avalonSpaceAdd";
import { AVALON_SPACE_COMMANDS } from "@t3tools/contracts";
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

import { AvalonRatesDialog } from "../AvalonMoneyEstimate";
import { AvalonNewExpenseDialog, AvalonNewInvoiceDialog } from "../AvalonMoneyForms";
import { AvalonNewReceiptDialog } from "../AvalonReceipts";
import type { AvalonRecordWhere } from "../avalonPlaces";
import { useAvalonGoals } from "../useAvalonAttention";
import { avalonListsOf, useAvalonLists } from "../useAvalonMoney";
import {
  useAvalonMoneyAccess,
  useAvalonMoneyAdds,
  type AvalonMoneyAccess,
} from "../AvalonWorkMoney";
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
  const access = useAvalonMoneyAccess(props.kit.target, { waitForMe: true });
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
  const access = useAvalonMoneyAccess(props.kit.target, { waitForMe: true });
  return access._tag === "allowed" ? <MoneyForm {...props} access={access} /> : null;
}

function MoneyForm(
  props: Parameters<typeof SpaceMoneyForm>[0] & {
    readonly access: Extract<AvalonMoneyAccess, { readonly _tag: "allowed" }>;
  },
) {
  const { target } = props.kit;
  const adds = useAvalonMoneyAdds(target, props.access, null);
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
      <AvalonNewInvoiceDialog {...target} onOpenKey={openSaved} onClose={close} />
    ) : null;
  return adds.expense ? (
    <AvalonNewExpenseDialog {...target} onOpenKey={openSaved} onClose={close} />
  ) : null;
}

function Allowed(props: {
  readonly kit: Kit;
  readonly command: Exclude<SpaceMoneyCommandName, MoneyPageCommand>;
  readonly access: Parameters<typeof useAvalonMoneyAdds>[1];
}) {
  const { command } = props;
  const { target } = props.kit;
  const [open, setOpen] = useState(false);
  const connected = useSpaceCommandConnected(target);
  const adds = useAvalonMoneyAdds(target, props.access, command === "addBills" ? target : null);
  const opens = useMoneyOpens(target);
  const close = () => setOpen(false);
  if (command === "addBills")
    return adds.bills ? (
      <SpaceCommandButton
        label={AVALON_BILLS.add}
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
    newInvoice: AVALON_MONEY_FORMS.invoice.title,
    newExpense: AVALON_MONEY_FORMS.expense.title,
    newReceipt: AVALON_RECEIPTS.newReceipt,
    exchangeRates: AVALON_CURRENCY.rates,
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
        <AvalonNewInvoiceDialog {...target} onOpenKey={opens.entry} onClose={close} />
      ) : command === "newExpense" ? (
        <AvalonNewExpenseDialog {...target} onOpenKey={opens.entry} onClose={close} />
      ) : command === "newReceipt" ? (
        <AvalonNewReceiptDialog {...target} onClose={close} />
      ) : (
        <AvalonRatesDialog {...target} onClose={close} />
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
} as const satisfies Record<string, { icon: LucideIcon; where: AvalonRecordWhere | null }>;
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
  readonly access: Extract<AvalonMoneyAccess, { readonly _tag: "allowed" }>;
}) {
  const { command, access } = props;
  const { target } = props.kit;
  const opens = useMoneyOpens(target);
  const ledger = command === "moneyInvoices" || command === "moneyQuotes";
  const invoicesOn = avalonSectionOn(access.shell, "invoices");
  const lists = avalonListsOf(
    useAvalonLists(target, { enabled: access.ownerLevel && ledger && invoicesOn, money: true }),
  );
  const goals = useAvalonGoals(target, {
    enabled: access.ownerLevel && command === "moneyGoals",
    money: true,
  });
  const dates = useAtomValue(avalonClient.workDates.permissionAtom(target.environmentId));
  const bills = useAtomValue(avalonClient.billsRead.permissionAtom(target.environmentId));
  const resolved = avalonSpaceMoneyPageTarget({
    command,
    ownerLevel: access.ownerLevel,
    countryNeeded: access.countryNeeded,
    shell: access.shell,
    canDates: dates,
    canReadBills: bills,
    lists,
    goals: {
      ready: goals.state._tag === "ready",
      count: goals.state._tag === "ready" ? goals.state.value.goals.length : 0,
      canSave: goals.canSave,
    },
  });
  if (resolved === null) return null;
  const page = PAGES[command];
  return (
    <SpaceToolButton
      same={command}
      label={AVALON_SPACE_COMMANDS[command]}
      icon={page.icon}
      onClick={() => {
        if (resolved.kind === "list") opens.list(resolved.open);
        else if (page.where !== null) opens.page(page.where);
      }}
    />
  );
}
