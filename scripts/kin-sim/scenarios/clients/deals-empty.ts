import { dealsRoute, ids, phoneDeals, scene, shape } from "./shared.ts";

export default scene("deals-empty", {
  title: "An empty Deals list",
  covers: [
    ...ids("web.deals", "empty-empty", "notice-notice", "empty-header-values-length-0"),
    "phone.deals.nothing",
  ],
  open: { web: dealsRoute, phone: phoneDeals },
  rules: [shape("kin.work.deals", { kind: "synth", profile: "empty" })],
  settle: "No deals yet",
});
