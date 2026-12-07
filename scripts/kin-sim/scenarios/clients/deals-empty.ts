import {
  contrastDealTitle,
  dealsRoute,
  ids,
  phoneDeals,
  scene,
  seedContrastDeal,
} from "./shared.ts";

export default scene("deals-empty", {
  title: "An empty Deals list",
  covers: [
    ...ids("web.deals", "empty-empty", "notice-notice", "empty-header-values-length-0"),
    "phone.deals.nothing",
  ],
  open: { web: dealsRoute, phone: phoneDeals },
  webStateProof: {
    kind: "ordinary-state",
    contrast: {
      setup: async (sim) => {
        await seedContrastDeal(sim);
      },
      ready: { target: `text:${contrastDealTitle}`, scroll: true },
    },
  },
  settle: "No deals yet",
});
