import { failedRead, hang } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const open = {
  web: "/kin/$environmentId/$orgId/money?subscriptions=true",
  phone: "/kin/$environmentId/$orgId/subscriptions",
};
const method = "kin.work.lists";

export const subscriptionsFault = (kind: "busy" | "offline") =>
  failedRead(kind, {
    id: "subscriptions",
    screen: "Subscriptions",
    method,
    what: "Couldn't load subscriptions",
    open,
    catalogue: "web.subscriptions.failed-kin-subscriptions-loadfailed",
  });

export const subscriptionsLoading = {
  id: "other.subscriptions.loading",
  title: "Subscriptions: loading the list of lists",
  covers: [
    "web.subscriptions.loading-kin-subscriptions-loadfailed",
    "web.subscriptions.loading-lists-state-tag-loading",
  ],
  as: "owner",
  open,
  rules: [hang(method)],
  settle: { text: "Loading subscriptions" },
} satisfies SimScenario;

export const subscriptionsMissing = {
  id: "other.subscriptions.no-list",
  webStateProof: { kind: "ordinary-state" },
  title: "Subscriptions: no subscriptions list exists",
  covers: ["web.subscriptions.notice-kin-subscriptions-none", "web.subscriptions.loading-def-null"],
  as: "owner",
  open,
  rules: [
    {
      id: "other.no-subscriptions-list",
      match: { method },
      action: { kind: "replace", value: { lists: [] } },
    },
  ],
  settle: { text: "No subscriptions yet" },
} satisfies SimScenario;
