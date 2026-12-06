import type { CatalogueEntry } from "../../types.ts";
import { A, O, OL, screen } from "./states.ts";

export default function (out: CatalogueEntry[]) {
  const C = "features/chats/components/";
  const K = "features/chats/";
  const p = (
    key: string,
    name: string,
    reach: string,
    roles: Parameters<typeof screen>[4],
    file: string,
  ) => screen(out, key, name, reach, roles, file);

  const wb = p("waiting-banner", "Waiting banner", "Chats (top)", A, `${C}KinWaitingBanner.tsx`);
  wb("one", "banner:waiting", 7, "one thing waiting on the person");
  wb("many", "banner:waiting", 7, "many waiting: count");
  const dock = p("dock", "Dock (tab bar)", "Home", A, `${C}KinDock.ios.tsx`);
  dock("ios", "many:tabs", 37, "iOS native tab bar with badges");
  dock(
    "android",
    "many:tabs",
    "features/chats/components/KinDock.android.tsx:10",
    "Android tab bar (KinDock.android.tsx)",
  );
  dock(
    "section-names",
    "many:tabs",
    82,
    "company renamed sections: tab titles follow (kinSectionNamed)",
  );
  const lb = p("list-banner", "List banner", "Money list / Tasks", A, `${C}KinListBanner.tsx`);
  lb("shown", "banner:info", 7, "list banner line");
  const cf = p(
    "country-first",
    "Choose country",
    "Money / Intro / Company",
    O,
    `${C}KinCountryFirst.tsx`,
  );
  cf("button", "empty:first-run", 12, "Choose country button");
  cf("field", "ready", 33, "country field in a form");
  p(
    "clear-updates",
    "Clear updates section",
    "Settings",
    A,
    `${C}KinClearUpdatesSection.tsx`,
  )("ready", "ready", 19, "clear updates on this phone");
  p(
    "list-switch",
    "Lists on the dock",
    "Settings / Money",
    O,
    `${C}KinListSwitch.tsx`,
  )("ready", "ready", 22, "list on/off as a dock tab (kin.switchList)");
  const wf = p("waits-for", "Waits-for row", "Task", A, `${C}KinWaitsForRow.tsx`);
  wf("closed", "row:waits-for", 14, "waits for someone");
  wf("open", "row:waits-for-open", 53, "expanded: who and since when");
  p(
    "since-looked",
    "Since you looked line",
    "Task / Client",
    A,
    `${C}KinSinceLookedLine.tsx`,
  )("shown", "row:since-looked", 29, "changes since last look (kin.work.looked)");
  const il = p("invite-link", "Invite link", "Teammate → invite", O, `${C}KinInviteLink.tsx`);
  il("ready", "one:invite", 29, "invite link with QR and Share");
  il("dropped", "failed:link-dropped", 42, "invite link dropped: KIN_TEAM_ADD_COPY.linkDropped");
  p(
    "qr-code",
    "QR code",
    "Invite / devices",
    O,
    `${C}KinQrCode.tsx`,
  )("shown", "one", 9, "QR for a link");
  const ns = p("next-step", "Next step", "Task", A, `${C}KinNextStep.tsx`);
  ns("default", "ready", 33, "who holds it and due");
  ns("custom-head", "ready", 33, "custom head (record kinds)");
  const dr = p("doc-readers", "Doc readers row", "Doc", A, `${C}KinDocReadersRow.tsx`);
  dr("closed", "many:readers", 23, "readers summary");
  dr("open", "many:readers", 93, "readers expanded");
  const pp = p(
    "people-picker",
    "People picker",
    "Task new / Group form",
    A,
    `${C}KinPeoplePicker.tsx`,
  );
  pp("single", "ready", 64, "pick one person");
  pp("several", "ready", 64, "pick several");
  const vh = p(
    "visual-hosts",
    "Allowed page hosts",
    "Settings → Company → Visual hosts",
    O,
    `${K}KinVisualHosts.tsx`,
  );
  vh("empty", "empty", 67, "no allowed hosts (kin.visuals.hosts.list)");
  vh("many", "many", 67, "allowed hosts with Remove");
  vh("problem", "failed:action", 65, "kin.visuals.hosts.remove fails");
  const pn = p("project-note", "Project note", "Project", OL, `${C}KinProjectNote.tsx`);
  pn("read", "one:note", 82, "note shown");
  pn("editing", "editing", 82, "note being edited");
  pn("too-long", "failed:too-large", 103, "note too long");
  pn("problem", "failed:save", 103, "kin.work.projectNote fails");
  const tmn = p("task-menus", "Task status / side menus", "Task", A, `${C}KinWorkTaskMenus.tsx`);
  tmn("status", "menu:status", 52, "status picker");
  tmn("move-to", "menu:move", 64, "move to (deal step / list)");
  tmn("side", "menu:side", 131, "side picker");
  const sh = p(
    "share-row",
    "Who can see this",
    "Task / record → menu",
    OL,
    `${K}KinWorkShareRow.tsx`,
  );
  sh("share", "ready", 24, "share row (kin.work.share)");
  sh("audience", "menu:audience", 130, "audience choices (private / project / team)");
  const pl = p(
    "place-lists",
    "Lists under a client/project",
    "Client / Project",
    A,
    `${K}KinPlaceLists.tsx`,
  );
  pl("owed", "row:owing", 59, "party owes: owed row");
  pl("more", "many:more", 163, "more than shown: Show all");
  pl("owed-row", "row:owing", 105, "owed row");
  const mk = p(
    "marketing",
    "Marketing fields and results",
    "Client / Project",
    A,
    `${K}KinMarketing.tsx`,
  );
  mk("export", "ready", 94, "export list row");
  mk("tags", "ready", 108, "tag fields");
  mk("came-from", "ready", 178, "came-from fields");
  mk("campaign", "many:results", 236, "campaign results");
  const face = p("agent-face", "Agent face (avatar)", "Chat bar / rows", A, `${C}KinAgentFace.tsx`);
  for (const s of ["idle", "working", "failed", "landing"])
    face(
      s,
      `face:${s}`,
      84,
      `agent face state ${s} (kinAgentFaceState from presence and last turn)`,
    );
  face("reduced-motion", "face:still", 84, "reduce motion on: face does not move");
  p(
    "avatar",
    "Avatar",
    "everywhere",
    A,
    `${C}KinAvatar.tsx`,
  )("kinds", "row", 24, "agent / person / group avatar, mini to large");
  const at = p(
    "attention",
    "Needs attention",
    "Tasks → Needs attention (pulse) / Project",
    A,
    `${K}KinAttention.tsx`,
  );
  at("item", "row:attention", 84, "attention item from kin.pulse.read");
  at("item-no-open", "row:attention", 115, "attention item with nothing to open");
  at("undo-aside", "toast:undo", 254, "set aside with Undo (kin.pulse.aside lift)");
  at("section", "many", 282, "attention section");
  at("aside-note", "row:aside", 327, "aside note");
  at("aside-liftable", "row:aside", 337, "liftable aside: Bring back");
  const df = p("day-field", "Day field", "Task / forms", A, `${C}KinDayField.tsx`);
  df("none", "empty", 65, "no day set");
  df("set", "one", 65, "day set with due label");
  df(
    "month-grid",
    "sheet:calendar",
    "features/chats/components/KinMonthGrid.tsx:28",
    "calendar picker (KinMonthGrid)",
  );
  const pt = p(
    "person-tasks",
    "A person's tasks",
    "Teammate / Profile",
    O,
    `${C}KinPersonTasks.tsx`,
  );
  pt("failed", "failed:load", 42, "kin.work.list for the person fails");
  pt("loading", "loading", 46, "loading");
  pt("none", "empty", 48, "no tasks");
  pt("many", "many", 50, "their tasks");
  p(
    "time-zone",
    "Time zone picker",
    "Company / Check-ins",
    O,
    `${C}KinTimeZonePicker.tsx`,
  )("ready", "sheet:picker", 12, "time zone list (kin.triggers.setTimeZone)");
  p(
    "country-picker",
    "Country picker",
    "Company / country card",
    O,
    `${C}KinCountryPicker.tsx`,
  )("ready", "sheet:picker", 24, "country list with search");
  p(
    "deal-picks",
    "Deal picks",
    "Deal forms",
    A,
    `${C}KinDealPicks.tsx`,
  )("ready", "ready", 18, "stage / party picks");
  p(
    "task-with",
    "Task with row",
    "Task",
    A,
    `${C}KinTaskWithRow.tsx`,
  )("shown", "row:with", 18, "worked with someone");
  p(
    "sender-address",
    "Sender address",
    "Company senders",
    O,
    `${C}KinSenderAddress.tsx`,
  )("shown", "row", 10, "address with copy");
  p(
    "place-picker",
    "Client / project picker",
    "Task / Doc / List",
    A,
    `${C}KinWorkPlacePicker.tsx`,
  )("ready", "sheet:picker", 33, "pick client / project / none");
  p(
    "page-fold",
    "Page fold",
    "Task / Client",
    A,
    `${C}KinPageFold.tsx`,
  )("closed", "fold:closed", 10, "More fold closed / open");
  p(
    "doc-refs",
    "Doc reference chips",
    "Chat message",
    A,
    `${C}KinDocRefs.tsx`,
  )("chips", "message:refs", 10, "doc reference chips");
  p(
    "status-chip",
    "Status chip",
    "Rows",
    A,
    `${C}KinStatusChip.tsx`,
  )("tones", "row:chip", 13, "warning / neutral / danger chip");
  p(
    "work-state-symbol",
    "Work state symbol",
    "Rows",
    A,
    `${C}KinWorkStateSymbol.tsx`,
  )("states", "row:symbol", 16, "open / done / waiting symbol");
  p(
    "embed",
    "Visual embed",
    "Chat message",
    A,
    "features/chats/widgets/KinEmbedView.tsx",
  )("embed", "visual:embed", 9, "embed in a message (chart / visual / broken)");
  p(
    "plain-sheet",
    "Plain sheet frame",
    "Message actions / sheets",
    A,
    `${C}KinPlainSheet.tsx`,
  )("frame", "sheet", 7, "sheet frame (iOS / Android variants)");
  p(
    "tab",
    "Tab context",
    "Home",
    A,
    `${C}KinTab.tsx`,
  )("frame", "ready", 11, "tab with bottom clearance");
  p(
    "push-watch",
    "Chat push watch",
    "Chat",
    A,
    "features/chats/notifications/KinChatPushWatch.tsx",
  )("watching", "ready", 36, "open chat suppresses its own push (kin.push.watch)");
}
