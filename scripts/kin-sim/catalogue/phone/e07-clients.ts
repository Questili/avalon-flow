import type { CatalogueEntry } from "../../types.ts";
import { A, O, OL, LT, screen, loadFailedTable, gateTable, missingLinkTable } from "./states.ts";

export default function (out: CatalogueEntry[]) {
  const WL = "features/chats/KinWorkLists.tsx";
  const c = screen(out, "clients", "Clients", "Home → dock → Clients", A, WL);
  c("offline", "offline", 312, "kin.work.parties not loaded and offline: kinWorkOffline(clients)");
  c("loading", "loading", 314, "kin.work.parties first page loading");
  loadFailedTable(c, "list", 316, "kin.work.parties");
  c("stale", "offline:stale", 299, "rows from cache while stale: stale notice");
  c("nothing", "empty", 762, "no clients: kinClientsNothing (owner wording) with Add client");
  c(
    "nothing-scoped",
    "empty:scoped",
    762,
    "teammate sees no clients: kinNothingShown(clients) with Add prospect when allowed",
    { roles: LT },
  );
  c("one", "one", 113, "one client row (KinWorkNamedRow)");
  c("many", "many", 113, "many clients with health words");
  c("huge", "huge", 113, "hundreds of clients, long names, paging");
  c("health", "row:health", 86, "client row health word (quiet, owes, at risk)");
  c("mine-switch", "filter:mine", 730, "Mine / Everyone switch with counts");
  c(
    "tabs-deals",
    "filter:tabs",
    580,
    "company runs deals and viewer sees clients: Clients / Projects / Deals segment",
  );
  c(
    "projects",
    "many:projects",
    802,
    "Projects segment: projects list with Add project when kin.work.createProject permitted",
  );
  c("import", "ready:import", 719, "kin.import.apply permitted: Import a file", { roles: O });
  c("add-prospect", "ready:add", 704, "scope not all: Add prospect label", { roles: LT });
  c("end-line", "paging:end", 327, "last page reached: end line");

  const DL = "features/chats/KinDealsList.tsx";
  const d = screen(out, "deals", "Deals", "Clients → Deals segment", A, DL);
  d("loading", "loading", 464, "kin.work.deals loading");
  d("not-read", "refused:not-allowed", 466, "deals not readable by this person: notRead copy", {
    roles: LT,
  });
  loadFailedTable(d, "list", 468, "kin.work.deals");
  d("search-none", "empty:no-match", 474, "search typed with no deals");
  d("nothing", "empty", 480, "no deals for the filter, with New deal when open and allowed");
  d("many", "many", 231, "deals by stage with next lines");
  d("pinned", "many:pinned", 205, "pinned deals on top");
  d("next-line", "row:next", 87, "deal next step line (or none)");
  d("mine-switch", "filter:mine", 215, "Mine / Everyone");
  d("concerns", "many:concerns", 512, "What we hear section (concerns)");
  const cd = screen(out, "client.deals", "Client: deals section", "Client", A, DL);
  cd("many", "many", 718, "the client's deals");

  const CS = "features/chats/KinClientScreen.tsx";
  const cl = screen(
    out,
    "client",
    "Client",
    "Clients → a client (kin/:env/:org/clients/:party)",
    A,
    CS,
  );
  missingLinkTable(cl, "", 132, "client");
  cl(
    "refused-gate",
    "refused:not-allowed",
    155,
    "kin.work.party not permitted: KIN_CLIENT_REFUSED",
    { roles: LT },
  );
  cl("loading", "loading", 173, "kin.work.party loading");
  cl("gone-after-load", "failed:not-found", 175, "client gone: KIN_CLIENT_GONE");
  cl(
    "refused",
    "refused:private",
    177,
    "private client this person can't see: KIN_CLIENT_REFUSED",
    { roles: LT },
  );
  cl("failed", "failed:load", 179, "kin.work.party fails: load failed + Retry");
  cl("people-empty", "empty", 465, "a people side with no rows");
  cl("watch", "row:watch", 582, "a watch on this client");
  cl("next-empty", "empty", 639, "nothing next");
  cl("next", "many", 638, "next items");
  cl("projects-empty", "empty", 684, "no projects");
  cl("projects", "many", 676, "projects");
  cl("unopened-notice", "banner:info", 714, "a link that can't open here: notice");
  cl("refused-notice", "banner:refused", 715, "a refused action: notice");
  cl("contacts", "many:contacts", 734, "contacts fold");
  cl("deals", "many:deals", 776, "deals section");
  cl("touches-empty", "empty", 804, "no logged contacts");
  cl("touches", "many", 800, "logged contacts");
  cl("credit", "many:credit", 836, "client credit");
  cl("tags", "many:tags", 872, "tags");
  cl("history-loading", "loading", 970, "kin.work.history loading");
  cl("history-empty", "empty", 983, "no history");
  cl("history", "many:history", 967, "history");
  cl(
    "actions-owner",
    "ready:edit",
    220,
    "kin.work.updateParty permitted: Edit, Add task, New invoice",
    { roles: O },
  );
  cl("read-only", "refused:read-only", 220, "no update permission: read only", { roles: LT });

  const PS = "features/chats/KinProjectScreen.tsx";
  const p = screen(
    out,
    "project",
    "Project",
    "Clients → a project (kin/:env/:org/projects/:project)",
    A,
    PS,
  );
  missingLinkTable(p, "", 121, "project");
  gateTable(p, "", 145, LT);
  p("gone-after-load", "failed:not-found", 178, "KIN_PROJECT_GONE");
  p("refused", "refused:private", 180, "private project: KIN_PROJECT_REFUSED", { roles: LT });
  p("only-owner", "refused:not-allowed", 182, "clients refused: kinWorkOnlyOwner(clients)", {
    roles: LT,
  });
  p("offline", "offline", 184, "kinWorkOffline(clients)");
  p("failed", "failed:load", 186, "KIN_PROJECT_FAILED + Retry");
  p("loading", "loading", 192, "kin.work.project loading");
  p("summary", "one", 371, "project summary");
  p("tasks", "many", 649, "project tasks with open count");
  p("tasks-none", "empty", 649, "project without tasks");
  p("people", "many", 439, "project people section");
  p("campaign", "many:results", 466, "marketing campaign results");
  p("docs-under", "many:docs", 491, "docs under the project");
  p("aside", "one:note", 501, "aside note");
  p("attention", "many:attention", 507, "needs attention section");
  p("place-lists", "many:lists", 519, "money lists filed under this project");
  p("note", "one:note", 529, "project note (kin.work.projectNote)");
  p("history-loading", "loading", 588, "history loading");
  p("history-empty", "empty", 601, "no history");
  p("history", "many:history", 606, "history lines");
  p("pin-sheet", "sheet:pin-to-chat", 557, "Pin to chat");
  p("edit", "ready:edit", 211, "kin.work.updateProject permitted", { roles: OL });
  p("problem", "failed:action", 216, "a project change fails");

  const PL = screen(
    out,
    "project-lead",
    "Project lead (sheet)",
    "Project → Lead",
    O,
    "features/chats/KinProjectLeadScreen.tsx",
  );
  missingLinkTable(PL, "", 58, "project");
  PL("cant-change", "refused:not-allowed", 87, '"You can\'t change the project lead"', {
    roles: ["lead", "teammate"],
  });
  PL("loading", "loading", 96, "loading");
  loadFailedTable(PL, "project", 99, "kin.work.project");
  PL("pick", "ready", 43, "people to pick as lead");

  const PP = screen(
    out,
    "project-people",
    "Project people (sheet)",
    "Project → People",
    OL,
    "features/chats/KinProjectPeopleScreen.tsx",
  );
  missingLinkTable(PP, "", 233, "project");
  PP("loading", "loading", 262, "loading");
  loadFailedTable(PP, "project", 265, "kin.work.projectPeople");
  PP("picker", "ready", 170, "people picker");
  PP("section", "many", 61, "project people section");

  const DS = "features/chats/KinDealScreen.tsx";
  const dl = screen(
    out,
    "deal",
    "Deal",
    "Clients → Deals → a deal (kin/:env/:org/deals/:deal)",
    A,
    DS,
  );
  dl("bad-link", "refused:bad-link", 95, "route without a deal");
  dl("loading", "loading", 113, "kin.work.deal loading");
  loadFailedTable(dl, "deal", 115, "kin.work.deal");
  dl("gone", "failed:not-found", 117, "deal gone");
  dl("open", "one", 213, "open deal with stage, next step, value");
  dl("problem", "failed:action", 319, "kin.work.dealStep / moveDeal fails");
  dl("became-client", "banner:changed", 396, "deal won and party became a client");
  dl("actions", "ready", 149, "make project / invoice from quote / add task by permission");

  const DN = screen(
    out,
    "deal-new",
    "New deal (sheet)",
    "Clients → Deals → New",
    A,
    "features/chats/KinDealNewScreen.tsx",
  );
  gateTable(DN, "", 70, ["teammate"]);
  DN("ready", "ready", 51, "deal form");
  DN("problem", "failed:save", 245, "kin.work.createDeal / createPartyWithDeal fails");
  const DE = screen(
    out,
    "deal-edit",
    "Edit deal (sheet)",
    "Deal → Edit",
    A,
    "features/chats/KinDealEditScreen.tsx",
  );
  DE("loading", "loading", 64, "loading");
  loadFailedTable(DE, "deal", 66, "kin.work.deal");
  DE("gone", "failed:not-found", 68, "deal gone");
  DE("ready", "ready", 46, "edit form (kin.work.updateDeal)");
  const DC = screen(
    out,
    "deals-concern",
    "Deals with a concern (sheet)",
    "Deals → What we hear → a concern",
    A,
    "features/chats/KinDealsConcernScreen.tsx",
  );
  DC("loading", "loading", 80, "loading");
  DC("refused", "refused:not-allowed", 82, "not readable", { roles: LT });
  loadFailedTable(DC, "deals", 84, "kin.work.deals");
  DC("many", "many", 29, "deals hearing that concern");

  const ST = screen(
    out,
    "deal-stages",
    "Deal stages (old link only)",
    "deep link kin/:env/:org/settings/deals",
    O,
    "features/chats/KinDealsSettings.tsx",
  );
  ST("loading", "loading", 59, "kin.work.dealStages loading");
  loadFailedTable(ST, "stages", 61, "kin.work.dealStages");
  ST("refused", "refused:not-allowed", 63, "stages not readable", { roles: LT });
  ST("problem", "failed:save", 204, "kin.work.setDealStages fails");
  ST("invalid", "failed:invalid", 206, "edited stages invalid (empty name, duplicate)");
  ST("quiet-problem", "failed:save", 313, "kin.work.setDealQuietDays fails");

  const IM = "features/chats/KinImportScreen.tsx";
  const im = screen(out, "import", "Import a file", "Clients → Import a file", O, IM);
  im("pick", "empty", 83, "no file picked: pick a CSV");
  im("checked", "ready", 280, "kin.import.check answered: preview notice");
  im("applied", "card:confirmed", 288, "kin.import.apply done: notice with Undo");
  im("problem", "failed:import", 294, "check / apply / undo fails");
  im("runs-loading", "loading", 345, "kin.import.runs loading");
  loadFailedTable(im, "runs", 347, "kin.import.runs");

  const MK = "features/chats/KinMarketingListScreen.tsx";
  const mk = screen(
    out,
    "marketing-list",
    "Marketing list (sheet)",
    "Project → Marketing list",
    A,
    MK,
  );
  mk("bad-link", "refused:bad-link", 89, "route without a project");
  mk("empty-source", "empty", 139, "no list source");
  mk("loading", "loading", 146, "kin.work.marketing loading");
  mk("none", "empty", 160, "no contacts on the list");
  mk("deals-loading", "loading", 196, "deals loading");
  mk("refused", "refused:not-allowed", 202, "not readable", { roles: LT });
  loadFailedTable(mk, "deals", 204, "kin.work.deals");
  mk("export-loading", "loading", 247, "kin.work.exportContacts in flight");
  mk("export-none", "empty", 260, "nothing to export");

  const WF = "features/chats/KinWorkFormScreens.tsx";
  const fm = screen(
    out,
    "work-form",
    "Client / contact / project / milestone forms (sheets)",
    "Clients → + / Client → Add / Project → More",
    O,
    WF,
  );
  fm("no-link", "refused:bad-link", 153, "form opened without a company: NO_LINK");
  fm("loading", "loading", 165, "the record to edit loading");
  fm("gone", "failed:not-found", 167, "record gone");
  fm("only-owner", "refused:not-allowed", 169, "kinWorkOnlyOwner(clients)", { roles: LT });
  fm("failed", "failed:load", 171, "record read failed");
  const cf = screen(out, "client-form", "Client form (sheet)", "Clients → +", O, WF);
  missingLinkTable(cf, "", 228, "client");
  gateTable(cf, "", 303, LT);
  cf("ready", "ready", 220, "client form");
  cf("tax-id-note", "banner:info", 579, "tax id note under the field");
  const ctf = screen(out, "contact-form", "Contact form (sheet)", "Client → Add → Contact", O, WF);
  missingLinkTable(ctf, "", 798, "contact");
  gateTable(ctf, "", 829, LT);
  ctf("contact-gone", "failed:not-found", 846, '"This contact isn\'t here any more"');
  const pf = screen(out, "project-form", "Project form (sheet)", "Clients → Projects → +", O, WF);
  missingLinkTable(pf, "", 1078, "project");
  gateTable(pf, "", 1146, LT);
  pf("only-owner", "refused:not-allowed", 1156, "kinWorkOnlyOwner(clients)", { roles: LT });
  const msf = screen(
    out,
    "milestone-form",
    "Milestone form (sheet)",
    "Project → More → Milestone",
    OL,
    WF,
  );
  missingLinkTable(msf, "", 1465, "milestone");
  msf("ready", "ready", 1459, "milestone form");
  fm("shell", "ready", 179, "FormShell: fields, Save, Cancel");

  const TF = screen(
    out,
    "touch-form",
    "Log contact (sheet)",
    "Client → Add → Log contact",
    O,
    "features/chats/KinTouchFormScreen.tsx",
  );
  TF("bad-link", "refused:bad-link", 70, "route without a client");
  TF("ready", "ready", 49, "log contact form (kin.work.logTouch)");
  TF("failed", "failed:save", 116, "kin.work.logTouch fails: notice");
}
