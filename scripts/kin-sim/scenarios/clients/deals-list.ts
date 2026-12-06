import { KinPersonId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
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
  covers: [
    ...list("empty-empty.one", "empty-header-values-length-0.one", "empty-rows-length-0"),
    "phone.deals.next-line",
  ],
  open,
  rules: [listReply([deal(0, { next: step() })])],
  settle: dealTitle,
});

export const many = scene("deals-huge", {
  title: "A full pipeline with long deal titles in two currencies",
  covers: [...list("empty-empty.huge", "variant-board"), "phone.deals.many", "phone.deals.pinned"],
  open: {
    web: dealsRoute,
    phone: `${phoneDeals} → scroll the deal rows with Mine / Everyone in view`,
  },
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

const identity = Schema.decodeUnknownSync(Schema.Struct({ personId: KinPersonId }));

export const teammate = scene("deals-teammate", {
  title: "A teammate starts on their own deals",
  covers: ["phone.deals.mine-switch"],
  as: "teammate",
  open,
  setup: async (sim) => {
    const { personId } = identity(await sim.rpc("teammate", "kin.access.me"));
    const owner = { _tag: "person", personId } as const;
    const rows = concerned.map((item) => ({
      ...item,
      owner,
      can: { ...item.can, give: false, mark: false },
    }));
    const result = dealList(rows);
    if (result.numbers === undefined) throw new Error("Expected deal numbers");
    const {
      winRate: _winRate,
      wonLastMonth: _wonLastMonth,
      lostLastMonth: _lostLastMonth,
      lostThisMonth: _lostThisMonth,
      ...numbers
    } = result.numbers;
    await sim.setRules([
      reply("kin.work.deals", {
        ...result,
        numbers: {
          ...numbers,
          people: [{ owner, open: result.open, wonThisMonth: numbers.wonThisMonth, late: 0 }],
        },
      }),
    ]);
  },
  settle: "Whose deals: Me",
});
