import { concerned, deal, dealList, date, listReply, loss } from "./deal-fixtures.ts";
import { dealsRoute, ids, phoneDeals, reply, scene, see, tap } from "./shared.ts";

const open = { web: dealsRoute, phone: phoneDeals };
const web = (...states: string[]) => ids("web.deals", ...states);
const group = "empty-filter-null-row-opencount-0";
const one = dealList(concerned.slice(0, 1));
const closed = deal(0, { state: "lost", lostReason: loss, closedAt: date });
const byPerson = tap("role:button:By person");
const heading = "Clinic welcome packs";

const olderList = (rows: Parameters<typeof dealList>[0]) => {
  const { numbers: _, ...list } = dealList(rows);
  return list;
};

export const withoutFigures = scene("deals-without-figures", {
  title: "A deal from an older host that omits figures",
  covers: web("loading-figures-null"),
  open,
  rules: [reply("kin.work.deals", olderList([deal()]))],
  settle: heading,
});

export const personZero = scene("deals-by-person-zero", {
  title: "A person's closed deal with zero open deals",
  covers: web(group, "loading-props-next-null"),
  open,
  rules: [{ ...listReply([closed], { state: "lost" }), id: "deals-list.lost" }, listReply([])],
  steps: [tap("Which deals: Open"), tap("role:menuitemradio:Lost"), byPerson],
  settle: "role:row:You 0 0 0",
});

export const personOne = scene("deals-by-person-one", {
  title: "Open a person's one deal from the count",
  covers: web(`${group}.one`),
  open,
  rules: [reply("kin.work.deals", one)],
  steps: [byPerson],
  settle: "role:button:Open deals looked after by You",
});

const moneyRows = Intl.supportedValuesOf("currency")
  .slice(0, 160)
  .map((currency, index) => deal(index, { value: { minor: 2_700_000 + index * 100, currency } }));
export const hugeHeader = scene("deals-currency-totals-huge", {
  title: "Headers show each currency separately across 160 deals",
  covers: web("empty-header-values-length-0.huge"),
  open,
  rules: [reply("kin.work.deals", olderList(moneyRows))],
  settle: "160 deals",
});

const manyConcerns = Array.from({ length: 160 }, (_, index) => ({
  label: `Paper specification concern ${index + 1}`,
  deals: 1,
  open: 1,
  lost: 0,
  won: 0,
}));
export const hugeConcerns = scene("deals-concerns-huge", {
  title: "The concerns list has 160 distinct labels",
  covers: web("empty-rows-length-0.huge"),
  open,
  rules: [reply("kin.work.deals", dealList(concerned, { concerns: manyConcerns }))],
  steps: [see("What we hear")],
  settle: manyConcerns[0]!.label,
});
