import { kinMoneyView } from "@t3tools/client-runtime/kin/kinMoney";
import { KIN_MONEY_HOME, kinFigureEntries } from "@t3tools/client-runtime/kin/kinMoneyHome";

import type { KinMoneyWhere } from "./kinPlaces";
import { useNowMinuteMs } from "./useKinClock";
import { useKinMoneySummary } from "./useKinMoney";
import { useKinCash, useKinOutlook } from "./useKinMoneyAnswers";
import type { KinWorkTarget } from "./useKinWork";

/**
 * The page's name in the breadcrumb, from what the host answered this reader; null while it hasn't,
 * or when it refused, so nothing in the address (a partner's name, a page) is ever echoed back.
 */
export function useKinMoneyPageTitle(target: KinWorkTarget, where: KinMoneyWhere | null) {
  const page = where?.money ?? null;
  const now = new Date(useNowMinuteMs());
  const cash = useKinCash(target, page === "bank" || page === "entries").state;
  const summary = useKinMoneySummary(target, {
    enabled: page === "month" || page === "look" || page === "more",
    use: "screen",
  }).state;
  const outlook = useKinOutlook(target, page === "outlook").state;
  switch (page) {
    case null:
      return null;
    case "bank":
      return cash._tag === "ready" ? KIN_MONEY_HOME.bank : null;
    case "entries":
      return cash._tag === "ready"
        ? (kinFigureEntries(cash.value, where?.figure ?? "", now)?.title ?? null)
        : null;
    case "month":
      return summary._tag === "ready" ? kinMoneyView(summary.value, []).monthLabel : null;
    case "look":
      return summary._tag === "ready" ? KIN_MONEY_HOME.toLook : null;
    case "more":
      return summary._tag === "ready" ? KIN_MONEY_HOME.setupTitle : null;
    case "outlook":
      return outlook._tag === "ready" ? KIN_MONEY_HOME.nextDays : null;
  }
}
