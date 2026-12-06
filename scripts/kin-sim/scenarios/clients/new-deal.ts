import { deal, listReply, pageReply, quote, date } from "./deal-fixtures.ts";
import {
  clientRoute,
  dealKey,
  dealRoute,
  dealsRoute,
  ids,
  phoneClient,
  phoneDeal,
  phoneDeals,
  reply,
  scene,
  tap,
} from "./shared.ts";

const open = { web: dealsRoute, phone: `${phoneDeals} → New deal` };
const start = tap("role:button:New deal");
const list = (...states: string[]) => ids("web.deals", ...states);
const editClientDeal = { web: clientRoute, phone: `${phoneClient} → Deals → New deal` };
const clientStart = [
  tap('css=button[aria-expanded=false]:has(:text-is("Deals"))'),
  tap(
    'css=section:has(> div > button[aria-expanded=true]:has(:text-is("Deals"))) button:text-is("New deal")',
  ),
];

export const ready = scene("deals-new", {
  title: "The New deal form with its client picker",
  covers: ["phone.deal-new.ready"],
  open,
  rules: [listReply([])],
  steps: [start],
  settle: "What",
});

export const stage = scene("deals-new-stage-picker", {
  title: "Pick a stage in the New deal form",
  covers: [...list("popover"), "phone.deal-picks.ready"],
  open,
  rules: [listReply([])],
  steps: [start, tap("role:combobox:Stage")],
  settle: "role:option:Proposal",
});

export const owner = scene("deals-new-owner-picker", {
  title: "Pick who looks after a new deal",
  covers: list("popover-you"),
  open,
  rules: [listReply([])],
  steps: [start, tap("role:combobox:Looked after by")],
  settle: "role:option:Meera Iyer",
});

export const fromClient = scene("deals-new-from-client", {
  title: "New deal opens with the client fixed",
  covers: list("variant-props-party-null"),
  open: editClientDeal,
  rules: [listReply([], { party: "C-1" })],
  steps: clientStart,
  settle: "For Lumen Grove Clinics",
});

const prospect = deal(0, {
  party: { ...deal().party, title: "Quill Health Centre", prospect: true },
  quote,
});
const won = deal(0, {
  party: { ...deal().party, title: prospect.party.title },
  quote,
  state: "won",
  closedAt: date,
  rev: 2,
});

export const wonClient = scene("deal-page-won-client", {
  title: "Winning a prospect's deal makes it a client",
  covers: ["phone.deal.became-client"],
  open: { web: dealRoute, phone: `${phoneDeal} → Won` },
  rules: [
    { ...pageReply({ deal: prospect }), times: 1 },
    { ...pageReply({ deal: won }), id: "deal-page.after-win" },
    reply("kin.work.moveDeal", { deal: won, becameClient: true }, { key: dealKey }),
  ],
  steps: [tap("role:button:Won")],
  settle:
    "Quill Health Centre was a prospect and is now a client. What comes next is yours to start:",
});
