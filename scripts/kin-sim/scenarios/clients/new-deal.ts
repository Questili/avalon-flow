import { deal, listReply, pageReply, quote, date } from "./deal-fixtures.ts";
import {
  clientRoute,
  dealKey,
  dealRoute,
  dealsRoute,
  fail,
  fill,
  ids,
  phoneClient,
  phoneDeal,
  phoneDeals,
  reply,
  scene,
  tap,
} from "./shared.ts";

const open = { web: dealsRoute, phone: `${phoneDeals} → New deal` };
const start = tap('role=button[name="New deal"]');
const list = (...states: string[]) => ids("web.deals", ...states);
const editClientDeal = { web: clientRoute, phone: `${phoneClient} → Deals → New deal` };
const clientStart = [tap("role=button[name=/^Deals .+/]"), start];
const saveProblem = "A deal with this title already exists for the clinic.";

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
  steps: [start, tap('role=combobox[name="Stage"]')],
  settle: 'role=option[name="Proposal"]',
});

export const owner = scene("deals-new-owner-picker", {
  title: "Pick who looks after a new deal",
  covers: list("popover-you"),
  open,
  rules: [listReply([])],
  steps: [start, tap('role=combobox[name="Looked after by"]')],
  settle: 'role=option[name="Meera Iyer"]',
});

export const fromClient = scene("deals-new-from-client", {
  title: "New deal opens with the client fixed",
  covers: list("variant-props-party-null"),
  open: editClientDeal,
  rules: [listReply([], { party: "C-1" })],
  steps: clientStart,
  settle: "For Lumen Grove Clinics",
});

export const refused = scene("deals-new-refused", {
  title: "Adding a new deal for the client is refused",
  covers: ["phone.deal-new.problem"],
  open: editClientDeal,
  rules: [
    listReply([], { party: "C-1" }),
    fail("kin.work.createDeal", "invalid_state", saveProblem),
  ],
  steps: [...clientStart, fill("What", "Clinic print packs"), tap("None yet"), tap("Add deal")],
  settle: saveProblem,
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
  steps: [tap('role=button[name="Won"]')],
  settle:
    "Quill Health Centre was a prospect and is now a client. What comes next is yours to start:",
});
