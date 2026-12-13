import { KIN_BILLS } from "@t3tools/client-runtime/kin/kinBills";
import { KIN_CURRENCY } from "@t3tools/client-runtime/kin/kinCurrency";
import { KIN_RECEIPTS } from "@t3tools/client-runtime/kin/kinInvoices";
import { KIN_MONEY_FORMS } from "@t3tools/client-runtime/kin/kinMoneyForms";
import { ArrowRightLeftIcon, ScanLineIcon } from "lucide-react";
import { useState } from "react";

import { KinRatesDialog } from "../KinMoneyEstimate";
import { KinNewExpenseDialog, KinNewInvoiceDialog } from "../KinMoneyForms";
import { KinNewReceiptDialog } from "../KinReceipts";
import { useKinMoneyAccess, useKinMoneyAdds } from "../KinWorkMoney";
import type { Kit } from "./kit";
import {
  SpaceCommandButton,
  useSpaceCommandConnected,
  type SpaceMoneyCommandName,
} from "./SpaceCommand";
import { useMoneyOpens } from "./SpaceMoneyHome";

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
  return <Allowed {...props} access={access} />;
}

function Allowed(props: {
  readonly kit: Kit;
  readonly command: SpaceMoneyCommandName;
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
