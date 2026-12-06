import { cashProjectionMethod } from "../causes.ts";
import type { CatalogueEntry } from "../../types.ts";
import { A, O, OL, LT, screen, loadFailedTable, gateTable, missingLinkTable } from "./states.ts";

export default function (out: CatalogueEntry[]) {
  const WM = "features/chats/KinWorkMoney.tsx";
  const m = screen(out, "money", "Money (home)", "Home → dock → Money", A, WM);
  m(
    "country-first-owner",
    "empty:first-run",
    417,
    "kin.work.companyProfile has no country (countryNeeded) and viewer is owner level: KIN_MONEY.countryFirst + Choose country",
    { roles: O },
  );
  m(
    "country-first-member",
    "empty:first-run",
    423,
    "country not set, teammate with money reach: KIN_MONEY.countryFirstMember",
    { roles: LT },
  );
  m(
    "offline",
    "offline",
    436,
    "kin.work.money not ready and link unreachable: kinWorkOffline(money)",
  );
  m("only-owner", "refused:not-allowed", 436, "kin.work.money refused: KIN_MONEY.onlyOwner", {
    roles: LT,
  });
  m(
    "loading-layout",
    "loading",
    449,
    "kin.work.money loading: each block says loading in its own place (owed row spinner)",
  );
  loadFailedTable(m, "owed", 454, "kin.work.money");
  m(
    "scope-note",
    "banner:scope",
    499,
    "teammate or lead: kinScopeNote(money) line under the title",
    { roles: LT },
  );
  m("empty", "empty", 508, "no figures: KIN_MONEY.none (owner level)", { roles: O });
  m("empty-scoped", "empty:scoped", 510, "teammate sees nothing shared: kinNothingShown(money)", {
    roles: LT,
  });
  m(
    "create-chief",
    "empty:first-agent",
    490,
    "empty money, no money agent and kin.lead.create permitted: Create Chief",
    { roles: O },
  );
  m(
    "upcoming-dates",
    "many:upcoming",
    388,
    "upcomingTotal > 0 and kin.work.dates permitted: Upcoming fold with date rows",
    { roles: OL },
  );
  m(
    "upcoming-no-dates",
    "many:upcoming",
    396,
    "upcoming items but dates not permitted: plain fold",
  );
  m("stale", "offline:stale", 436, "money shown from cache while stale: stale frame");
  m(
    "blocks",
    "many",
    467,
    "money blocks in the company's order: bank, recent, owed, partners, folds, setup",
  );
  m("goals", "many:goals", 427, "KinGoals beside the country-first state");

  const MH = "features/chats/KinMoneyHome.tsx";
  const b = screen(out, "money.bank", "Money: In the bank block", "Money", O, MH);
  b("loading", "loading", 219, "kin.work.cash not yet answered");
  loadFailedTable(b, "cash", 222, "kin.work.cash");
  b("figure", "one", 153, "bank figure from kin.work.cash");
  b("estimate", "banner:estimate", 211, "figure is an estimate: warning chip");
  b("no-figure", "empty", 245, "no bank figure: muted title");
  b(
    "turn-on-alerts",
    "empty:setup",
    256,
    "kin.bankSenders.add permitted and no alerts: Turn on alerts",
  );
  b("upload", "empty:setup", 264, "no bank alerts: Upload statement / Send statement");
  const ow = screen(out, "money.owed", "Money: Owed block", "Money", A, MH);
  ow("none", "empty", 347, "nobody owes: KIN_MONEY_HOME.nothingOwed");
  ow("many", "many", 354, "parties owing with amounts");
  const pa = screen(out, "money.partners", "Money: Partners block", "Money", O, MH);
  pa("many", "many", 384, "partners to name / named");
  const fo = screen(out, "money.folds", "Money: month / next 30 days / to look at", "Money", A, MH);
  fo("month", "one", 448, "month row");
  fo("next-loading", "loading", 456, `${cashProjectionMethod} loading: "Loading…" line`);
  fo("next", "one", 451, "next 30 days row");
  fo("look", "one", 463, "To look at row");
  fo("setup", "one", 474, "Set-up row");
  const mr = screen(out, "money.row", "Money: amount row", "Money", A, MH);
  mr("tappable", "row", 75, "row that opens a page");
  mr("disabled", "disabled", 96, "row with nowhere to open: disabled");
  mr("no-amounts", "row:empty", 123, "row with no amounts");

  const MP = "features/chats/KinMoneyPages.tsx";
  const mp = screen(
    out,
    "money-page",
    "Money page (bank / month / next 30 days / to look at / set-up)",
    "Money → a block (KinMoneyPage)",
    A,
    MP,
  );
  mp("loading", "loading", 114, "kin.work.money / kin.work.cash not yet answered");
  loadFailedTable(mp, "page", 117, "kin.work.money");
  mp("not-counted", "many:not-counted", 168, "figures not counted: list");
  mp("month-loading", "loading", 231, "month page loading");
  loadFailedTable(mp, "month", 234, "kin.work.summary");
  mp("categories", "many", 267, "month categories");
  mp("suggested", "many:suggested", 319, "suggested entries to keep (KinMoneySuggested)", {
    roles: O,
  });
  mp("upcoming-dates", "many", 379, "next 30 days with dates permitted");
  mp("rates-allowed", "ready", 343, "company read permitted: rates row", { roles: O });
  mp("behind-loading", "loading", 522, "to-look-at page loading");
  mp("nothing-behind", "empty", 562, "nothing behind: KIN_MONEY_HOME.nothingBehind");

  const MS = screen(
    out,
    "money.suggested",
    "Money: suggested entries",
    "Money page",
    O,
    "features/chats/KinMoneySuggested.tsx",
  );
  MS("list", "many", 52, "suggested entries with Keep");
  MS("keep", "pending:keep", 129, "Keep in flight / kept");

  const LS = "features/chats/KinListScreen.tsx";
  const l = screen(
    out,
    "list",
    "List (money list: invoices, expenses, quotes, …)",
    "Money → a list, or a dock list tab (kin/:env/:org/lists/:list)",
    OL,
    LS,
  );
  missingLinkTable(l, "", 171, "list");
  l(
    "only-owner",
    "refused:not-allowed",
    214,
    "kin.work.subscribe or kin.work.lists refused: KIN_LISTS.onlyOwner",
    { roles: ["teammate"] },
  );
  l(
    "work-failed",
    "failed:load",
    222,
    "kin.work.subscribe failed or offline: KIN_LISTS.entriesFailed",
  );
  l("loading", "loading", 228, "kin.work.lists not yet answered");
  l(
    "list-gone",
    "failed:not-found",
    243,
    "kin.work.lists answered without this list: KIN_LISTS.listGone",
  );
  l(
    "lists-failed",
    "failed:load",
    243,
    "kin.work.lists failed: failure text, Retry when retryable",
  );
  l("entries-loading", "loading", 817, "kin.work.list (entries) first page loading");
  loadFailedTable(l, "entries", 819, "kin.work.list");
  l("nothing", "empty", 825, "list with no entries for the filter: kinListNothing");
  l("one", "one", 853, "one entry");
  l("many", "many", 853, "many entries with header figures");
  l("huge", "huge", 853, "hundreds of entries with paging footer");
  l("table", "many:table", 809, "list drawn as a table (wide columns)");
  l("archived", "held:archived", 555, "list archived (def.archivedAt): archived notice");
  l("search", "filter:search", 599, "search typed");
  l("tabs", "filter:tabs", 692, "worded list: tab strip (month / status) with counts");
  l("narrowed", "filter:narrowed", 701, "narrowed chip with Clear");
  l("header-figures", "many:figures", 712, "header figures and count");
  l("groups", "many:groups", 743, "grouped by party with totals and billed line");
  l("stale", "offline:stale", 662, "stale list: KinWorkStaleNotice");
  l("bills-added-row", "row:bills", 666, "expenses list: Bills added row", { roles: O });
  l(
    "client-picker",
    "filter:client",
    667,
    "clients on and entries with parties: client picker incl. No client",
  );
  l("watch-controls", "ready:watch", 645, "watch controls for this list (owner level)", {
    roles: O,
  });
  l("invoice-client-line", "row:owing", 873, "invoice list owing line per client");
  l("money-line", "row:money", 860, "money list line");
  l("show-more", "paging:available", 836, "more entries: Show more");
  l(
    "edit-permitted",
    "ready:edit",
    472,
    "kin.work.updateList permitted: list settings in the menu",
    { roles: O },
  );
  l("new-invoice", "menu:add", 474, "kin.work.newInvoice / newExpense permitted: Add in the bar", {
    roles: O,
  });

  const D = screen(
    out,
    "dates",
    "All dates",
    "Money → Upcoming → All dates (kin/:env/:org/dates)",
    OL,
    LS,
  );
  missingLinkTable(D, "", 1172, "dates");
  D("lists-only-owner", "refused:not-allowed", 1295, "lists refused: KIN_LISTS.onlyOwner", {
    roles: ["teammate"],
  });
  D("money-only-owner", "refused:not-allowed", 1302, "money refused: KIN_MONEY.onlyOwner", {
    roles: ["teammate"],
  });
  D("loading", "loading", 1348, "kin.work.dates not yet answered");
  loadFailedTable(D, "dates", 1371, "kin.work.dates");
  D("none", "empty", 1385, "no dates: KIN_DATES.none");
  D("many", "many", 1390, "dates grouped by month");
  D("problem", "failed:action", 1487, "a date change fails: danger notice");

  const LE = "features/chats/KinListEntry.tsx";
  const e = screen(
    out,
    "entry",
    "Money entry (record page body)",
    "Money → list → an entry (KinWorkItem)",
    OL,
    LE,
  );
  e("body", "one", 275, "entry body: figures, party, dates, files");
  e("can-pay", "ready:pay", 319, "kin.work.recordPayment permitted: Record payment", { roles: O });
  e("can-give", "menu:give", 320, "kin.work.assign permitted");
  e("read-only", "refused:read-only", 309, "kin.work.update not permitted: no edit", {
    roles: ["lead"],
  });
  e("confirm", "dialog:confirm", 774, "void / delete confirm");
  e("problem", "failed:action", 1010, "an entry change fails: danger notice");
  const INV = "features/chats/KinInvoice.tsx";
  const inv = screen(
    out,
    "invoice",
    "Invoice / quote / credit note record",
    "Money → Invoices → an invoice",
    O,
    INV,
  );
  inv(
    "action-notice",
    "banner:changed",
    118,
    "after an action (issued, receipt made): KinMoneyActionNotice",
  );
  inv("actions", "ready", 135, "render / issue / receipt / credit note actions by permission");
  inv("issue-confirm", "dialog:confirm", 164, "Issue: confirm");
  inv("void-confirm", "dialog:confirm", 234, "Void: confirm");
  inv("sent", "card:sent", 263, "invoice sent line");
  inv("figures", "one", 276, "invoice figures (lines, tax, total)");
  inv("credit-offer", "card:pending", 343, "client has credit: apply offer");
  inv("credit-confirm", "dialog:confirm", 364, "apply credit confirm");
  inv("payments", "many:payments", 382, "payments and credits applied with Unapply / Undo split");
  inv("payments-confirm", "dialog:confirm", 478, "unapply / undo split confirm");
  inv("documents", "many:files", 528, "documents (PDFs) made for it");
  inv("doc-file-problem", "failed:render", 627, "kin.docs.render fails: danger notice");
  inv(
    "make-doc-gate",
    "refused:not-allowed",
    722,
    "Make its PDF without permission: KIN_LISTS.onlyOwner",
  );
  inv("templates-loading", "loading", 771, "kin.docs.recipes loading");
  loadFailedTable(inv, "templates", 773, "kin.docs.recipes");
  inv("templates-none", "empty", 779, "no templates");
  inv("lines-loading", "loading", 814, "kin.work.entryLines loading");
  inv("lines-problem", "failed:lines", 828, "kin.work.entryLines fails");
  inv("make-failed", "failed:render", 842, "making the document fails");
  const qa = screen(
    out,
    "quote",
    "Quote actions",
    "Money → Quotes → a quote",
    O,
    "features/chats/KinMoneyAnswers.tsx",
  );
  qa("actions", "ready", 728, "render / issue / invoice from quote");
  qa("confirm", "dialog:confirm", 793, "invoice from quote confirm");
  qa("notice", "banner:changed", 860, "after an action: notice");
  const cn = screen(
    out,
    "credit-note",
    "Credit note",
    "Invoice → Credit note",
    O,
    "features/chats/KinCreditNote.tsx",
  );
  cn("actions", "ready", 35, "issue / render credit note");
  cn("confirm", "dialog:confirm", 57, "issue confirm");
  cn("draft-form", "editing", 120, "draft credit note form");
  cn("problem", "failed:save", 165, "kin.work.draftCreditNote fails");

  const rcs = screen(out, "receipts", "Money: Receipts section", "Money", O, INV);
  rcs("hidden", "refused:not-allowed", 887, "kin.work.receipts not permitted: section hidden", {
    roles: LT,
  });
  rcs("loading", "loading", 914, "kin.work.receipts loading");
  loadFailedTable(rcs, "receipts", 916, "kin.work.receipts");
  rcs("many", "many", 930, "receipts with Apply");

  const sheetForm = (
    key: string,
    name: string,
    reach: string,
    file: string,
    lines: Partial<
      Record<"gone" | "gate" | "loading" | "ready" | "problem" | "field" | "discard", number>
    >,
    roles = O,
  ) => {
    const f = screen(out, key, name, reach, roles, file);
    if (lines.gone)
      f("gone", "failed:not-found", lines.gone, "the route's entry / list is gone: gone copy");
    if (lines.gate) gateTable(f, "", lines.gate, ["lead", "teammate"]);
    if (lines.loading) f("loading", "loading", lines.loading, "its read not yet answered");
    if (lines.ready) f("ready", "ready", lines.ready, "form ready");
    if (lines.problem)
      f("problem", "failed:save", lines.problem, "save fails: danger notice with kinFailureText");
    if (lines.field)
      f(
        "field-error",
        "failed:invalid",
        lines.field,
        "save refused with a field problem: notice at the field",
      );
    if (lines.discard)
      f("discard", "dialog:confirm", lines.discard, "close with changes: discard dialog");
    return f;
  };
  const MF = "features/chats/KinMoneyForms.tsx";
  const ni = sheetForm("invoice-new", "New invoice (sheet)", "Money → Add → Invoice", MF, {
    gone: 303,
    ready: 320,
    problem: 427,
    discard: 131,
  });
  ni(
    "currency",
    "ready:currency",
    429,
    "invoice currency notice / set currency (KinInvoiceCurrency)",
  );
  sheetForm("expense-new", "New expense (sheet)", "Money → Add → Expense", MF, {
    gone: 582,
    ready: 600,
    problem: 658,
    discard: 131,
  });
  sheetForm("bill-fix", "Fix a bill (sheet)", "Money → Expenses → Bills added → a bill", MF, {
    gone: 783,
    ready: 800,
    problem: 885,
    field: 861,
    discard: 813,
  });
  sheetForm("receipt-new", "New receipt (sheet)", "Money → Add → Receipt", INV, {
    gone: 990,
    ready: 1000,
    problem: 1040,
  });
  const ra = sheetForm(
    "receipt-apply",
    "Apply a receipt (sheet)",
    "Money → Receipts → Apply",
    INV,
    { gone: 1145, loading: 1204 },
  );
  loadFailedTable(ra, "invoices", 1206, "kin.work.list (open invoices)");
  ra("none", "empty", 1212, "no open invoice to apply to");
  const ee = sheetForm(
    "entry-edit",
    "Edit entry (sheet)",
    "Entry → Edit",
    "features/chats/KinListEntryEdit.tsx",
    { gone: 88, gate: 122, loading: 134, problem: 256, discard: 230 },
    OL,
  );
  ee("gone-after-load", "failed:not-found", 174, "entry read answers gone");
  ee("files-none", "empty", 372, "entry with no files");
  ee("files-loading", "loading", 378, "kin.work.files loading");
  loadFailedTable(ee, "files", 380, "kin.work.files");
  ee("change-problem", "failed:action", 320, "a field change fails");
  const pay = sheetForm("payment", "Record payment (sheet)", "Entry → Record payment", LE, {
    gone: 1152,
    gate: 1198,
    loading: 1206,
  });
  pay("gone-after-load", "failed:not-found", 1208, "entry gone after load");
  pay("nothing-to-receive", "empty", 1219, 'entry fully paid: "Nothing to receive"');
  pay("problem", "failed:save", 1267, "kin.work.recordPayment fails");
  const lset = sheetForm("list-settings", "List settings (sheet)", "List → menu → Settings", LE, {
    gate: 1390,
    loading: 1402,
  });
  lset("bad-link", "refused:bad-link", 1366, "route without a list");
  lset("gone", "failed:not-found", 1404, "list gone");
  lset("problem", "failed:save", 1442, "kin.work.updateList fails");

  const BL = "features/chats/KinBills.tsx";
  const ba = screen(out, "bills-add", "Add bills (sheet)", "Money → Add → Bills", O, BL);
  ba("gone", "failed:not-found", 114, "route without company: KIN_BILLS.gone");
  ba("opening", "loading", 183, "opening the bills chat (kin.chats.createDirect)");
  ba("problem", "failed:open", 185, "opening the chat fails");
  const bl = screen(
    out,
    "bills",
    "Bills added",
    "Money → Expenses → Bills added (kin/:env/:org/bills)",
    O,
    BL,
  );
  bl("gone", "failed:not-found", 198, "route without company");
  bl("only-owner", "refused:not-allowed", 284, "kin.bills.list refused", { roles: LT });
  bl("loading", "loading", 288, "kin.bills.list loading");
  bl("none", "empty", 296, "no bills: KIN_BILLS.none + Scan bills");
  bl("scan-problem", "failed:scan", 260, "scan fails: alert");
  bl("many", "many", 450, "bills with Keep / Dismiss / Read again");
  bl("all-dismissed", "empty:all-dismissed", 465, "every bill dismissed");
  bl("action-problem", "failed:action", 499, "kin.bills.* action fails: danger notice");
  bl("picture", "attachment:image", 553, "bill picture");
  bl("empty-legacy", "empty", 238, "older empty state");

  const BU = screen(
    out,
    "budget",
    "Budget (sheet)",
    "Money → Add → Budget",
    O,
    "features/chats/KinMoneyAnswers.tsx",
  );
  BU("ready", "ready", 603, "kin.budget.get answered: budget form");
  BU("confirm", "dialog:confirm", 646, "remove budget confirm");
  BU("problem", "failed:save", 713, "kin.budget.set fails");
  const bs = screen(
    out,
    "money.budgets",
    "Money: Budgets section",
    "Money",
    O,
    "features/chats/KinMoneyAnswers.tsx",
  );
  loadFailedTable(bs, "budgets", 567, "kin.work.budgets");
  bs("many", "many", 539, "budgets with progress");
  bs("read-only", "refused:read-only", 544, "kin.work.setBudget not permitted");
  const projection = cashProjectionMethod.split(".").at(-1)!;
  const ol = screen(
    out,
    `money.${projection}`,
    "Money: Next 30 days",
    "Money",
    O,
    "features/chats/KinMoneyAnswers.tsx",
  );
  loadFailedTable(ol, projection, 339, cashProjectionMethod);
  ol("shown", "one", 311, "incoming and outgoing cash figures");
  screen(
    out,
    "money.quotes",
    "Money: Quotes section",
    "Money",
    O,
    "features/chats/KinMoneyAnswers.tsx",
  )("many", "many", 417, "open quotes");
  screen(
    out,
    "money.partners-to-name",
    "Money: Partners to name",
    "Money",
    O,
    "features/chats/KinMoneyAnswers.tsx",
  )("many", "many", 200, "unnamed partners from bank lines (kin.work.matchPartner)");

  const RT = screen(
    out,
    "rates",
    "Rates (sheet)",
    "Money → Rates",
    O,
    "features/chats/KinMoneyEstimate.tsx",
  );
  RT("bad-link", "refused:bad-link", 143, "route without company");
  RT("loading", "loading", 156, "kin.work.companyProfile loading");
  RT("failed", "failed:load", 159, '"Couldn\'t load the rates"');
  RT("ready", "ready", 189, "rates form");
  RT("read-only", "refused:read-only", 189, "kin.work.setCompanyProfile not permitted");
  RT("problem", "failed:save", 226, "save fails: ErrorBanner");
  RT("estimate-text", "banner:estimate", 50, "estimate text and Set rate link");

  const SU = "features/chats/KinSubscriptions.tsx";
  const su = screen(
    out,
    "subscriptions",
    "Subscriptions",
    "Money → Subscriptions (kin/:env/:org/subscriptions)",
    O,
    SU,
  );
  su("bad-link", "refused:bad-link", 228, "route without company");
  su("only-owner", "refused:not-allowed", 298, "money refused", { roles: LT });
  su("failed", "failed:load", 305, "subscriptions read failed");
  su("loading", "loading", 312, "loading");
  su("none", "empty", 319, "no subscriptions");
  su("many", "many", 330, "subscriptions with cancel/keep");
  su("problem", "failed:action", 400, "a change fails: danger notice");
  su("notice", "banner:changed", 403, "after a change: notice");
  su("read-only", "refused:read-only", 353, "kin.work.update not permitted");
  const ss = screen(out, "money.subscriptions", "Money: Subscriptions section", "Money", O, SU);
  ss("loading", "loading", 413, "loading");
  ss("none", "empty", 415, "none");
  ss("many", "many", 165, "subscriptions summary");

  const GO = "features/chats/KinGoals.tsx";
  const go = screen(out, "goals", "Money: Goals", "Money", O, GO);
  go("section", "many", 57, "kin.goals.list goals with progress");
  const gf = screen(out, "goal-form", "Goal (sheet)", "Money → Add → Goal", O, GO);
  gf("ready", "ready", 166, "goal form (kin.goals.save)");
}
