import type { SimScenario } from "./types.local.ts";

export default {
  id: "other.kin-search.idle",
  webStateProof: { kind: "ordinary-state" },
  title: "Work search: empty search box and scope hint",
  covers: [
    "web.kin-search-dialog.dialog-kin-search-title",
    "web.kin-search-dialog.notice-notice",
    "web.kin-search-dialog.variant-state-text-trim",
  ],
  as: "owner",
  open: {
    web: "/kin/$environmentId/$orgId/tasks?open=search",
    phone: "Open search from Tasks; leave the search box empty",
  },
  settle: { text: "Search everything" },
} satisfies SimScenario;
