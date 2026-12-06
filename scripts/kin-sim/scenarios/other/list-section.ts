import { hang, readFault, webFaultText } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const open = {
  web: "/kin/$environmentId/$orgId/list/work",
  phone: "/kin/$environmentId/$orgId/lists/work",
};
const method = "kin.work.subscribe";

export const listSectionLoading = {
  id: "other.list-section.loading",
  title: "List place: counts have not arrived",
  covers: ["web.list-section-page.loading"],
  as: "owner",
  open,
  rules: [hang(method)],
  settle: { text: "Loading List" },
} satisfies SimScenario;

export const listSectionFailed = {
  id: "other.list-section.offline-answer",
  title: "List place: work counts did not answer",
  covers: [
    "web.list-section-page.failed-kin-work-load-failed.offline",
    "web.list-section-page.notice-kin-work-load-failed",
  ],
  as: "owner",
  open,
  rules: [readFault(method, "offline")],
  settle: { text: webFaultText("offline", "Couldn't load tasks") },
} satisfies SimScenario;

export const listSectionRefused = {
  id: "other.list-section.refused",
  title: "List place: work subscription is refused",
  covers: ["web.list-section-page.failed-state-tag-refused", "web.list-section-page.notice-notice"],
  as: "owner",
  open,
  rules: [readFault(method, "refused")],
  settle: { text: "Only the owner can open this" },
} satisfies SimScenario;
