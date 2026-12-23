import { makeAvalonMoneyAnswersHooks } from "@t3tools/client-runtime/avalon/react/avalonMoneyAnswersHooks";

import { avalonHookApp } from "./avalonHookApp";
import { useAvalonMoneyLive } from "./useAvalonMoneyLive";

export const {
  useAvalonCash,
  useAvalonOutlook,
  useAvalonBudgets,
  useAvalonBudgetSet,
  useAvalonEntryLines,
  useAvalonInvoiceFromQuote,
  useAvalonNewInvoice,
  useAvalonNewExpense,
  useAvalonMatchPartner,
} = makeAvalonMoneyAnswersHooks(avalonHookApp, { useAvalonMoneyLive });
