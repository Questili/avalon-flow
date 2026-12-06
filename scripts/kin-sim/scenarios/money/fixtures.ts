import { KIN_DEFAULT_HOME_CURRENCY, KIN_MONEY_PARTS } from "@t3tools/contracts";

import { faultMatrix } from "../../faults/index.ts";
import type { SimRule, SimScenario } from "../../types.ts";

const faults = faultMatrix();

export const hang = (method: string, payloadContains?: unknown): SimRule => ({
  id: `hold.${method}`,
  match: { method, ...(payloadContains === undefined ? {} : { payloadContains }) },
  action: { kind: "hang" },
});

export const replace = (method: string, value: unknown, payloadContains?: unknown): SimRule => ({
  id: `replace.${method}`,
  match: { method, ...(payloadContains === undefined ? {} : { payloadContains }) },
  action: { kind: "replace", value },
});

export const busy = (method: string, payloadContains?: unknown): SimRule =>
  failure(method, "unavailable", payloadContains);

type Reason = "unavailable" | "not_allowed" | "not_found" | "conflict" | "invalid_state";

export function failure(method: string, reason: Reason, payloadContains?: unknown): SimRule {
  const rule = faults[method]?.find(({ id }) => id === `fault.${method}.KinChatError`);
  if (rule?.action.kind !== "fail") throw new Error(`${method} has no declared KinChatError`);
  return {
    id: `${rule.id}.${reason}`,
    match: { method, ...(payloadContains === undefined ? {} : { payloadContains }) },
    action: {
      kind: "fail",
      error: {
        _tag: "KinChatError",
        reason,
        message: "This money request did not complete.",
      },
    },
  };
}

export const summaryStream = { parts: ["summary"] };
export const pageStream = { parts: KIN_MONEY_PARTS.filter((part) => part !== "summary") };
export const moneyStream = "kin.money.subscribe";
export const companyProfile = "kin.work.companyProfile";
export const bankSenders = "kin.bankSenders.list";
export const billList = "kin.bills.list";

export const tap = (target: string) => ({ do: "tap", target }) as const;
export const type = (target: string, value: string) => ({ do: "type", target, value }) as const;
export const wait = (target: string) => ({ do: "wait", target }) as const;

export function scene(
  id: string,
  title: string,
  web: string | undefined,
  text: string,
  config: Omit<SimScenario, "id" | "title" | "open" | "settle" | "as"> & {
    readonly phone?: string;
    readonly as?: SimScenario["as"];
  },
): SimScenario {
  const { phone, as = "owner", ...rest } = config;
  return {
    id: `money.${id}`,
    title,
    as,
    open: {
      ...(web === undefined ? {} : { web }),
      ...(phone === undefined ? {} : { phone }),
    },
    settle: { text },
    ...rest,
  };
}

// The live stream retries unavailable without exposing it to the UI; old-host reads do expose it.
export const plainMoney = replace("kin.refreshes.subscribe", { streams: ["pulse", "open"] });

export const disconnectedRead = (method: string, payloadContains?: unknown): SimRule => ({
  id: `defect.${method}.no-answer`,
  match: { method, ...(payloadContains === undefined ? {} : { payloadContains }) },
  action: { kind: "defect", message: "The simulated read did not answer." },
});

export function deviceRefused(method: string, payloadContains?: unknown): SimRule {
  const rule = faults[method]?.find(
    ({ id }) => id === `fault.${method}.EnvironmentAuthorizationError`,
  );
  if (rule?.action.kind !== "fail")
    throw new Error(`${method} has no declared authorization error`);
  return {
    id: rule.id,
    action: rule.action,
    match: { method, ...(payloadContains === undefined ? {} : { payloadContains }) },
  };
}

export const moneyAmount = (minor: number) =>
  new Intl.NumberFormat("en", {
    style: "currency",
    currency: KIN_DEFAULT_HOME_CURRENCY,
    currencyDisplay: "narrowSymbol",
  }).format(minor / 100);
