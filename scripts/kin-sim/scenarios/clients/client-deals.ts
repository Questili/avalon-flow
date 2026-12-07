import { clientRoute, hold, ids, phoneClient, scene, scrollTo, tap } from "./shared.ts";
import { concerned, deal, dealTitle, listReply } from "./deal-fixtures.ts";

const open = { web: clientRoute, phone: `${phoneClient} → Deals` };
const showDeals = tap('css=button[aria-expanded=false]:has(:text-is("Deals"))');
const scope = { party: "C-1" };
const section = (...states: string[]) => ids("web.deals", ...states);
const rows = "empty-section-rows-length-0";
const add = "first-run-state-value-cancreate-props-closed-props-onnew-nul";

export const loading = scene("client-deals-loading", {
  title: "Client page with a Deals section waiting on its first read",
  covers: section("variant-state-tag-ready-2"),
  open,
  rules: [hold("kin.work.deals", scope)],
  settle: "Contacts",
  webProof: {
    witness: [
      { target: 'css=button:has(:text-is("Contacts"))', scroll: true },
      { target: 'css=button[aria-expanded]:has(:text-is("Deals"))', hidden: true },
    ],
    expectedRules: [hold("kin.work.deals", scope).id],
  },
});

export const empty = scene("client-deals-empty", {
  title: "A client with no deals and a way to add the first one",
  covers: section(rows, add),
  open,
  rules: [listReply([], scope)],
  steps: [showDeals],
  settle: [
    {
      target: "text:No deals with them yet.",
      within: 'css=section:has(> div > button[aria-expanded=true]:has(:text-is("Deals")))',
      scroll: true,
    },
    {
      target:
        'css=section:has(> div > button[aria-expanded=true]:has(:text-is("Deals"))) button:text-is("New deal")',
      scroll: true,
    },
  ],
});

export const one = scene("client-deals-one", {
  title: "One deal on the client page",
  covers: [...section(`${rows}.one`), "phone.client.deals"],
  open,
  rules: [listReply(concerned.slice(0, 1), scope)],
  steps: [showDeals],
  settle: dealTitle,
  webProof: {
    witness: [{ target: 'css=button[data-kin-row="DL-501"]', scroll: true }],
    expectedRules: [listReply(concerned.slice(0, 1), scope).id],
  },
});

export const huge = scene("client-deals-huge", {
  title: "The first deals of a client's 180-deal history",
  covers: [...section(`${rows}.huge`), "phone.client.deals.many"],
  open,
  rules: [
    listReply(
      Array.from({ length: 180 }, (_, index) =>
        deal(index, {
          title: `Edition ${index + 1}: ${"Recycled paper and patient information artwork ".repeat(4).trim()}`,
        }),
      ),
      scope,
    ),
  ],
  steps: [showDeals, scrollTo("175 more")],
  settle: "175 more",
});
