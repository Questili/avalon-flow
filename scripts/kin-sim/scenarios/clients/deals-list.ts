import {
  alternateValue,
  concerned,
  deal,
  dealList,
  dealTitle,
  listReply,
  step,
} from "./deal-fixtures.ts";
import { dealsRoute, ids, phoneDeals, reply, scene, tap } from "./shared.ts";

const open = { web: dealsRoute, phone: phoneDeals };
const list = (...states: string[]) => ids("web.deals", ...states);
const manyRows = Array.from({ length: 160 }, (_, index) =>
  deal(index, {
    title:
      index === 0
        ? dealTitle
        : `Edition ${index + 1}: ${"Recycled paper specification and clinic artwork ".repeat(5).trim()}`,
    value: index % 2 === 0 ? alternateValue : { minor: 7_850_000, currency: "INR" },
    stage: index % 2 === 0 ? "new" : "in-talks",
    next: step(index),
  }),
);

export const one = scene("deals-one", {
  title: "One deal, one currency and a next step",
  covers: [...list("empty-empty.one", "empty-header-values-length-0.one"), "phone.deals.next-line"],
  open,
  rules: [listReply([deal(0, { next: step() })])],
  settle: dealTitle,
});

export const many = scene("deals-huge", {
  title: "A full pipeline with long deal titles in two currencies",
  covers: [...list("empty-empty.huge", "variant-board"), "phone.deals.many"],
  open,
  rules: [reply("kin.work.deals", dealList(manyRows, { more: 250 }))],
  settle: "250 more not shown; narrow the filters to see them.",
});

export const whose = scene("deals-whose-menu", {
  title: "Whose deals filter",
  covers: list("menu"),
  open,
  rules: [listReply(concerned)],
  steps: [tap("Whose deals: Everyone")],
  settle: "Someone…",
});

export const which = scene("deals-which-menu", {
  title: "Which deals filter",
  covers: list("menu-kin-deals-states-find"),
  open,
  rules: [listReply(concerned)],
  steps: [tap("Which deals: Open")],
  settle: "role=menuitemradio[name=Won]",
});

export const teammate = scene("deals-teammate", {
  title: "A teammate starts on their own deals",
  covers: ["phone.deals.mine-switch"],
  as: "teammate",
  open,
  rules: [listReply(concerned)],
  settle: "Whose deals: Me",
});
