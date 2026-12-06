import type { CatalogueEntry } from "../../types.ts";
import { A, O, OW, LT, NT, screen, loadFailedTable, gateTable } from "./states.ts";

export default function (out: CatalogueEntry[]) {
  const KS = "features/chats/KinSettings.tsx";
  const s = screen(
    out,
    "settings",
    "Avalon Flow settings",
    "Home → Chats → gear (settings/kin)",
    A,
    KS,
  );
  s("no-host", "empty", 166, "no host / no org yet: You section without the profile row");
  s("you", "ready", 162, "You: profile, notifications (opens OS settings), mailbox, appearance");
  s("profile-row", "one", 171, "kin.people.profiles answered: own name row");
  s("mailbox-row", "one", 200, "own mailbox row");
  s(
    "appearance-hidden-coding",
    "refused:coding-app",
    210,
    "inside the coding app: Appearance row hidden (T3 settings own it)",
    { roles: O },
  );
  s(
    "company-owner",
    "many",
    225,
    "owner level: Company section (details, team, agents, connections note, mail rules, rules, sections, host, watches, developer)",
    { roles: O },
  );
  s("company-hidden", "refused:not-allowed", 224, "not owner level: no Company section", {
    roles: LT,
  });
  s("stop-rows", "ready:stop", 245, "Stop all agents rows (kin.org.pause / resume)", { roles: O });
  s("quiet-hours", "ready", 256, "quiet hours rows");
  s("settle-rows", "ready", 262, "chats settle-after rows");
  s("briefs", "many", 271, "briefs and check-ins section");
  s("developer", "ready", 277, "Developer settings row (kin.blocks.top permitted)", { roles: O });
  s("this-phone", "ready", 282, "This phone row");

  const st = screen(
    out,
    "settings.stop",
    "Settings: Stop all agents",
    "Settings",
    O,
    "features/chats/KinStopRows.tsx",
  );
  st("running", "ready", 12, "agents running: Stop all");
  st("stopped", "held:stopped", 12, "company paused (kin.org.get paused): Resume");
  st("problem", "failed:stop", 57, "kin.org.pause / resume fails");
  screen(
    out,
    "settings.quiet",
    "Settings: Quiet hours",
    "Settings",
    A,
    "features/chats/KinQuietHoursRows.tsx",
  )("rows", "ready", 29, "kin.quiet answered: quiet hours on/off and times");
  const settle = screen(
    out,
    "settings.settle",
    "Settings: Settle chats after",
    "Settings",
    A,
    "features/chats/KinChatsSettleRows.tsx",
  );
  settle("menu", "menu:settle", 64, "settle-after options");
  settle("problem", "failed:save", 100, "saving settle-after fails");

  const BR = "features/chats/KinBriefs.tsx";
  const br = screen(out, "briefs", "Briefs section", "Settings → Briefs", OW, BR);
  br("section", "many", 54, "kin.briefs.list: weekly brief rows and check-ins");
  const bf = screen(out, "brief-form", "Brief (sheet)", "Settings → Briefs → a brief", OW, BR);
  bf("loading", "loading", 142, "kin.briefs.list loading");
  bf("ready", "ready", 131, "brief form (kin.briefs.save)");
  const CI = "features/chats/KinCheckIns.tsx";
  const ci = screen(out, "check-ins", "Check-ins rows", "Settings → Briefs", O, CI);
  ci("rows", "many", 63, "check-in rows");
  ci("act-failed", "failed:action", 80, "kin.checkIns.act fails: alert");
  ci("clock", "ready", 135, "clock row");
  const cf = screen(
    out,
    "check-in-form",
    "Check-in (sheet)",
    "Settings → Briefs → a check-in",
    O,
    CI,
  );
  cf("loading", "loading", 181, "kin.checkIns.list loading");
  cf("ready", "ready", 165, "check-in form (kin.checkIns.save)");

  const CO = "features/chats/KinCompanyScreen.tsx";
  const co = screen(
    out,
    "company",
    "Company details",
    "Settings → Company details (kin/:env/:org/company)",
    O,
    CO,
  );
  co("no-kin", "refused:no-host", 59, "no Kin on this route: KIN_COMPANY.noKin");
  gateTable(co, "", 78, LT);
  co("loading", "loading", 90, "kin.work.companyProfile loading");
  loadFailedTable(co, "profile", 92, "kin.work.companyProfile");
  co("empty", "empty", 193, "company details not filled in");
  co("ready", "ready", 109, "details with edit when kin.work.setCompanyProfile permitted");
  co("read-only", "refused:read-only", 109, "co-owner without edit: read only", {
    roles: ["co-owner"],
  });
  co("country-problem", "failed:save", 177, "country change fails");
  loadFailedTable(co, "timezone", 251, "kin.triggers.getTimeZone");
  const bs = screen(
    out,
    "bank-senders",
    "Company: bank alert addresses",
    "Company details",
    O,
    "features/chats/KinBankSenders.tsx",
  );
  loadFailedTable(bs, "list", 94, "kin.bankSenders.list");
  bs("loading", "loading", 105, "loading");
  bs("many", "many", 56, "addresses with Remove");
  bs("remove-confirm", "dialog:confirm", 133, "remove confirm");
  bs("problem", "failed:action", 158, "remove fails");
  const bsa = screen(
    out,
    "bank-sender-add",
    "Add bank alert address (sheet)",
    "Company → Add",
    O,
    "features/chats/KinBankSenders.tsx",
  );
  gateTable(bsa, "", 307, LT);
  bsa("ready", "ready", 274, "address field");
  bsa("problem", "failed:save", 406, "kin.bankSenders.add fails");
  const bi = screen(
    out,
    "bill-senders",
    "Company: billing senders",
    "Company details",
    O,
    "features/chats/KinBillSenders.tsx",
  );
  loadFailedTable(bi, "list", 115, "kin.billSenders.list");
  bi("loading", "loading", 122, "loading");
  bi("many", "many", 66, "senders pending approval and approved");
  bi("confirm", "dialog:confirm", 159, "decline / remove confirm");
  bi("problem", "failed:action", 185, "approve / decline / remove fails");
  bi("said", "banner:changed", 187, "after an action: notice");
  const bia = screen(
    out,
    "bill-sender-add",
    "Add billing sender (sheet)",
    "Company → Add sender",
    O,
    "features/chats/KinBillSenders.tsx",
  );
  gateTable(bia, "", 434, LT);
  bia("ready", "ready", 412, "sender field");
  bia("added", "dialog:done", 464, "added: alert");
  bia("confirm", "dialog:confirm", 473, "read since confirm");
  bia("problem", "failed:save", 501, "kin.billSenders.add fails");

  const TM = "features/chats/KinTeamScreen.tsx";
  const tm = screen(out, "team", "Team", "Settings → Team (kin/:env/:org/team)", O, TM);
  tm("entry", "one", 49, "Team entry row", { screen: "Team entry row" });
  tm("bad-link", "refused:bad-link", 85, "route without company");
  gateTable(tm, "", 162, LT);
  loadFailedTable(tm, "people", 165, "kin.people.list");
  tm("loading", "loading", 173, "kin.people.list loading");
  tm("only-owner", "empty", 177, "only the owner: invite pitch");
  tm("many", "many", 195, "people with roles and invites");
  tm("problem", "failed:action", 192, "a team change fails: ErrorBanner");
  const rs = screen(
    out,
    "reach",
    "Who can message whom",
    "Team / Teammate / Agent details",
    O,
    "features/chats/KinReachSections.tsx",
  );
  rs("people", "many", 233, "people section");
  rs("agents", "many", 255, "agents section");
  rs("note", "banner:info", 308, "people with a note footer");
  rs("confirm", "dialog:confirm", 54, "widening reach confirm");
  rs("agent-section", "ready", 123, "agent reach");
  rs("list", "many", 356, "reach list (kin.reach.list)");

  const IV = "features/chats/KinInviteScreen.tsx";
  const iv = screen(out, "invite", "Invite (sheet)", "Team → Add teammate", O, IV);
  iv("bad-link", "refused:bad-link", 63, "route without company");
  gateTable(iv, "", 146, LT);
  iv("ready", "ready", 158, "name / role / places");
  iv("match", "banner:info", 184, "name matches someone already: notice");
  iv("problem", "failed:save", 158, "kin.people.createInvite fails");
  iv("refused", "dialog:refused", 114, "invite refused (limit / role): alert");

  const TT = "features/chats/KinTeammateScreen.tsx";
  const tt = screen(out, "teammate", "Teammate (sheet)", "Team → a person", O, TT);
  tt("bad-link", "refused:bad-link", 97, "route without person");
  tt("invite-link", "one:invite", 139, "a pending invite: Invite link frame");
  tt("loading", "loading", 155, "kin.people.list loading");
  tt("gone", "failed:not-found", 158, '"This person isn\'t here any more"');
  tt("ready", "ready", 168, "role, places, agents, devices, remove");
  tt("invite-section", "one:invite", 255, "invite link with hint and Revoke");
  tt("revoke-confirm", "dialog:confirm", 275, "revoke invite confirm");
  tt("remove-confirm", "dialog:confirm", 223, "remove access confirm");
  tt("role-confirm", "dialog:confirm", 239, "change role confirm");
  tt("problem", "failed:action", 317, "kin.people.setAccess / setPlaces / removeAccess fails");
  tt("agents", "many", 339, "their agents");
  tt("projects-loading", "loading", 607, "project people loading");
  tt("projects-read-only", "refused:read-only", 581, "kin.work.projectPeople not permitted");

  const PR = "features/chats/KinProfileScreen.tsx";
  const pr = screen(
    out,
    "profile",
    "Profile (sheet)",
    "Settings → your name, or a person's name in chat (kin/:env/:org/people/:personId)",
    A,
    PR,
  );
  pr("loading", "loading", 140, "kin.people.profiles loading");
  pr("failed", "failed:load", 143, "profiles read failed");
  pr("ready", "ready", 180, "profile: name, about, GitHub username, away");
  pr("problem", "failed:action", 174, "a profile change fails");
  pr("github", "ready", 301, "kin.people.setGithubLogin permitted: GitHub username row");
  pr("github-problem", "failed:save", 342, "GitHub username save fails");
  pr("github-remove", "dialog:confirm", 369, "remove GitHub username confirm");
  const pe = screen(out, "profile-edit", "Edit profile (sheet)", "Profile → Edit", A, PR);
  pe("ready", "ready", 467, "edit form (kin.people.updateProfile)");
  pe("discard", "dialog:confirm", 514, '"Discard changes?"');
  pe("problem", "failed:save", 575, "save fails");
  pe("teammate", "ready", 467, "owner editing a teammate's profile", { roles: O });
  const aw = screen(
    out,
    "away",
    "Away and hand-over",
    "Profile",
    A,
    "features/chats/components/KinAway.tsx",
  );
  aw("section", "ready", 45, "away section");
  aw("problem", "failed:save", 159, "setting away fails");
  aw("hand-over", "ready", 178, "hand over row");
  aw("notice", "banner:info", 231, "hand-over notice");
  aw("said", "banner:changed", 240, "after hand-over");
  aw("loading", "loading", 323, "loading tasks to hand over");
  aw("hand-problem", "failed:action", 320, "kin.work.handOver fails");
  aw("confirm", "dialog:confirm", 337, "hand over confirm");

  const DV = "features/chats/KinDevicesScreen.tsx";
  const dv = screen(
    out,
    "devices",
    "Your devices",
    "Settings → This phone → Your devices (kin/:env/:org/people/:personId/devices)",
    NT,
    DV,
  );
  dv("bad-link", "refused:bad-link", 111, "route without person");
  dv("problem", "failed:action", 127, "link / revoke fails");
  loadFailedTable(dv, "list", 199, "kin.people.listDevices");
  dv("loading", "loading", 206, "loading");
  dv("many", "many", 149, "linked devices with Revoke");
  dv("revoke-confirm", "dialog:confirm", 165, "revoke confirm");
  dv("dropped", "failed:dropped", 271, "this device's own link dropped: KIN_DEVICES_COPY.dropped");
  dv("none", "empty", 284, "no other devices");
  dv("link-new", "ready:link", 294, "link a new device (kin.people.linkDevice): QR / code");

  const TP = "features/chats/KinThisPhoneScreen.tsx";
  const tp = screen(out, "this-phone", "This phone", "Settings → This phone", A, TP);
  tp("devices-row", "one", 201, "teammate session on this host: Your devices row", { roles: NT });
  tp("your-kin", "many", 218, "saved Kin computers this phone owns");
  tp("other-teams", "many", 226, "other teams this phone joined");
  tp("about", "one", 231, "About row (not in coding app)");
  tp("sign-out", "ready", 246, "Sign out of a team");
  tp("connected", "ready", 273, "an environment connected");
  tp("connecting", "reconnecting", 273, "an environment connecting (KIN_CONNECTION_LABEL)");
  tp("offline", "offline", 273, "an environment offline: Reconnect");
  tp("reconnecting", "reconnecting", 278, "Reconnect tapped: Reconnecting… disabled");
  tp(
    "reconnect-failed",
    "offline:reconnect-failed",
    273,
    'reconnect failed: "Couldn\'t reconnect"',
  );
  tp("forget", "dialog:confirm", 142, "forget a computer confirm");
  tp("sign-out-confirm", "dialog:confirm", 160, "sign out confirm");
  tp("notice", "dialog:done", 138, "after forget / sign out: notice alert");

  screen(
    out,
    "appearance",
    "Appearance",
    "Settings → Appearance",
    A,
    "features/chats/KinAppearanceScreen.tsx",
  )("ready", "ready", 13, "theme and text size (wraps T3 appearance rows, Kin-only themes)");

  const HS = "features/chats/KinHostScreen.tsx";
  const h = screen(
    out,
    "host",
    "Avalon Flow's computer",
    "Settings → Avalon Flow's computer (kin/:env/:org/host)",
    O,
    HS,
  );
  h("unreadable", "refused:no-host", 49, "no host: KIN_HOST_COPY.unreadable");
  gateTable(h, "", 82, LT);
  loadFailedTable(h, "status", 91, "kin.host.statusList");
  h("loading", "loading", 93, "kin.host.statusList loading");
  const hst = screen(
    out,
    "host.status",
    "Host status rows",
    "Avalon Flow's computer",
    O,
    "features/chats/KinHostStatus.tsx",
  );
  hst("healthy", "ready", 44, "all checks fine");
  hst("trouble", "card:trouble", 84, "a check needs attention: Open connections / Mark handled");
  hst("mark-handled", "pending:action", 93, "kin.host.restartHandled");
  hst("disconnected", "offline", 54, "host not connected: rows muted");
  hst("failed-retry", "failed:no-answer", 144, "a host action failed and can retry");
  hst("row-mark-handled", "row:control", 198, "row with Mark handled control");

  const WL = "features/chats/KinWatchLogScreen.tsx";
  const wl = screen(
    out,
    "watches",
    "What Avalon Flow checked",
    "Settings → What Avalon Flow checked (kin/:env/:org/watches)",
    A,
    WL,
  );
  loadFailedTable(wl, "log", 125, "kin.watches.log");
  loadFailedTable(wl, "list", 265, "kin.watches.list");
  wl("loading", "loading", 272, "kin.watches.list loading");
  wl("detail-loading", "loading", 312, "a watch's log loading");
  loadFailedTable(wl, "detail", 305, "kin.watches.look");
  wl("stop", "ready", 116, "kin.watches.stopFollowUp permitted: Stop following");
  wl("many", "many", 64, "watches and their checks");
  const wline = screen(
    out,
    "watch-line",
    "Watch line on a record",
    "Task / Client / List",
    A,
    "features/chats/KinWatchLine.tsx",
  );
  wline("shown", "row:watch", 34, "a watch on this record (kin.watches.look)");

  const DP = "features/chats/KinDeveloperScreen.tsx";
  const dp = screen(
    out,
    "developer",
    "Developer",
    "Settings → Developer (kin/:env/:org/developer)",
    O,
    DP,
  );
  dp("page", "ready", 135, "developer panel: blocks, turns, held, push, triggers");
  dp("not-permitted", "refused:not-allowed", 143, "kin.blocks.top not permitted", { roles: LT });
  dp("reconnecting", "reconnecting", 198, "not connected: reconnecting notice");
  loadFailedTable(dp, "panel", 542, "kin.why.* / kin.blocks.top");
  dp("loading", "loading", 549, "panel loading");
  dp("settings-row", "ready", 226, "Developer settings row");
  const dr = screen(
    out,
    "developer.rows",
    "Developer rows / message sheet row",
    "Developer, message actions",
    O,
    "features/chats/components/KinDeveloperRows.tsx",
  );
  dr("rows", "many", 42, "why rows (turns, held, push)");

  const SC = screen(
    out,
    "sections",
    "Sections",
    "Settings → Sections (kin/:env/:org/settings/sections)",
    O,
    "features/chats/KinSectionsScreen.tsx",
  );
  gateTable(SC, "", 36, LT);
  SC("ready", "ready", 17, "sections switches (KinSectionSwitch, kin.shell.set)");
  const sw = screen(
    out,
    "section-switch",
    "Section switch",
    "Sections",
    O,
    "features/chats/components/KinSectionSwitch.tsx",
  );
  sw("on", "ready", 162, "section on");
  sw("off", "held:off", 162, "section off");

  const JN = "features/chats/KinJoinScreen.tsx";
  const j = screen(
    out,
    "join",
    "Join your team (sheet)",
    "Welcome → I have a join link, or kin/join?link=",
    ["co-owner", "lead", "teammate"],
    JN,
  );
  j("empty", "empty:first-run", 209, "nothing pasted: Paste / Scan");
  j("typed", "ready", 229, "link pasted in the field");
  j("joining", "pending:join", 207, "joining (pairing with the host, kin.access.me)");
  j(
    "bad-read",
    "failed:invalid-link",
    62,
    "pasted text / scanned code isn't a join link: kinJoinReadProblem",
  );
  j("problem", "failed:join", 211, "join fails: ErrorBanner (KIN_JOIN_FAILED)");
  j(
    "problem-update-app",
    "refused:app-too-old",
    211,
    "host refuses with ConnectionBlockedError reason unsupported: KIN_JOIN_UPDATE_APP",
  );
  j(
    "problem-used-expired",
    "refused:link-used",
    213,
    "link used or expired (authentication): New link offered",
  );
  j(
    "standing-member",
    "one:already-member",
    174,
    "this phone already belongs to this team: Open chats / Sign in with this link instead",
  );
  j("standing-other", "one:already-joined", 174, "this phone already joined another way");
  j("scan", "recording:camera", 258, "Scan tapped with camera permission: camera live");
  j("camera-denied", "refused:camera", 102, "camera permission denied: alert to open settings");
  j("scan-not-link", "failed:invalid-link", 132, "scanned a code that is not a join link: alert");
  j("target", "one:target", 252, "link names a team: target line");
}
