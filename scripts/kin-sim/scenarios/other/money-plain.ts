import type { SimRule } from "./types.local.ts";

// Money's client deliberately uses the individual RPCs when a host doesn't advertise the Money stream.
export const plainMoney = {
  id: "other.money-plain",
  match: { method: "kin.refreshes.subscribe" },
  action: { kind: "replace", value: { streams: ["open", "pulse"] } },
} satisfies SimRule;
export const moreMoney = {
  web: "/kin/$environmentId/$orgId/money?money=more",
  phone: "Open Money, then More",
};
