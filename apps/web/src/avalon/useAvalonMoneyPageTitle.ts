import { avalonMoneyView } from "@t3tools/client-runtime/avalon/avalonMoney";
import {
  AVALON_MONEY_HOME,
  avalonFigureEntries,
} from "@t3tools/client-runtime/avalon/avalonMoneyHome";

import type { AvalonMoneyWhere } from "./avalonPlaces";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonMoneySummary } from "./useAvalonMoney";
import { useAvalonCash, useAvalonOutlook } from "./useAvalonMoneyAnswers";
import type { AvalonWorkTarget } from "./useAvalonWork";

/**
 * The page's name in the breadcrumb, from what the host answered this reader; null while it hasn't,
 * or when it refused, so nothing in the address (a partner's name, a page) is ever echoed back.
 */
export function useAvalonMoneyPageTitle(target: AvalonWorkTarget, where: AvalonMoneyWhere | null) {
  const page = where?.money ?? null;
  const now = new Date(useNowMinuteMs());
  const cash = useAvalonCash(target, page === "bank" || page === "entries").state;
  const summary = useAvalonMoneySummary(target, {
    enabled: page === "month" || page === "look" || page === "more",
    use: "screen",
  }).state;
  const outlook = useAvalonOutlook(target, page === "outlook").state;
  switch (page) {
    case null:
      return null;
    case "bank":
      return cash._tag === "ready" ? AVALON_MONEY_HOME.bank : null;
    case "entries":
      return cash._tag === "ready"
        ? (avalonFigureEntries(cash.value, where?.figure ?? "", now)?.title ?? null)
        : null;
    case "month":
      return summary._tag === "ready" ? avalonMoneyView(summary.value, []).monthLabel : null;
    case "look":
      return summary._tag === "ready" ? AVALON_MONEY_HOME.toLook : null;
    case "more":
      return summary._tag === "ready" ? AVALON_MONEY_HOME.setupTitle : null;
    case "outlook":
      return outlook._tag === "ready" ? AVALON_MONEY_HOME.nextDays : null;
  }
}
