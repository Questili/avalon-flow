import type { CatalogueEntry } from "../../types.ts";
import { A, O, NT, screen, screenStateTable } from "./states.ts";

export default function (out: CatalogueEntry[]) {
  const H = "features/chats/KinHomeScreen.tsx";
  const home = screen(out, "home", "Home (Avalon Flow app shell)", "launch the app", A, H);
  home(
    "route-loading",
    "loading",
    "features/layout/workspace/AppHomeScreen.tsx:14",
    'useKinHome() is "loading": saved hosts / remembered chat-only answers / kin.host probe not yet read (blank bg-screen)',
  );
  home(
    "catalog-not-ready",
    "loading",
    87,
    "Kin-only build, environment catalog not yet read from secure storage: blank screen",
  );
  home(
    "welcome-first-run",
    "empty:first-run",
    88,
    'Kin-only build with no saved environment: Welcome to Avalon Flow with "I have a join link" and "Set up Avalon Flow for my team"',
    { screen: "Welcome", roles: A },
  );
  home(
    "chats-only-no-dock",
    "one:tab",
    94,
    "kin.orgs.list not yet ready (no orgId) or session grants only Chats (teammate without places): Chats alone, no dock",
  );
  home(
    "docked",
    "many:tabs",
    97,
    "session grants places (kin.access.me / kinDockTabs): Chats + Tasks/Money/Clients/Docs dock, owner up to five tabs",
  );
  home(
    "dock-cached-cold-start",
    "offline:cached-dock",
    102,
    "cold start offline before kin.orgs.list answers: dock last drawn on this device stands in (kinCachedDockAtom)",
  );
  home(
    "dock-place-taken-away",
    "refused:place-removed",
    186,
    "host removes the open place (kin.people.setPlaces / kin.shell.set) while it is shown: tab falls back to Chats",
  );
  home(
    "dock-badge-chats",
    "badge:unread",
    271,
    "kin.chats.subscribe items with unread > 0: count badge on the Chats tab",
  );
  home(
    "dock-badge-tasks",
    "badge:needs-you",
    300,
    "kin.pulse.read / kin.work.summary Needs-you count > 0: badge on Tasks tab",
    { roles: A },
  );
  home(
    "access-ended",
    "refused:access-ended",
    215,
    'teammate session blocked: connection phase blocked with ConnectionBlockedError reason authentication (kinAccessEnded): "Join again" message replaces chats',
    { roles: NT },
  );
  home(
    "host-older-notice",
    "banner:older-server",
    252,
    "kin.app.requirement unavailable on host (host predates the phone requirement): floating dismissible notice KIN_APP_COPY.hostOlder",
  );
  home(
    "host-older-dismissed",
    "banner:dismissed",
    192,
    "the older-host notice after Dismiss (local state), until relaunch",
  );

  const U = "features/chats/KinUpdateScreen.tsx";
  const upd = screen(
    out,
    "update",
    "App update needed",
    "launch the app against a host that requires a newer app",
    A,
    U,
  );
  upd(
    "updating",
    "loading:updating",
    92,
    'kin.app.requirement says this app level is below the host\'s minimum and an over-the-air update may exist: spinner + "Updating"',
  );
  upd(
    "store",
    "refused:app-too-old",
    102,
    "kin.app.requirement below minimum, over-the-air finished without restart, store link known: Update button",
  );
  upd(
    "store-open-failed",
    "failed:open-store",
    130,
    "Update tapped and Linking.openURL rejected: danger line under the button",
  );
  upd(
    "no-link",
    "refused:app-too-old-no-link",
    110,
    "requirement below minimum and no store link for this platform: update copy with the no-link line",
  );

  const C = "features/chats/KinChatsScreen.tsx";
  const list = screen(
    out,
    "chats",
    "Chats (chat list)",
    "Home, Chats tab (Kin-only); KinChats route otherwise",
    A,
    C,
  );
  screenStateTable(list, 459, "kin.orgs.list / kin.chats.subscribe");
  list(
    "skeleton",
    "loading:skeleton",
    459,
    "kin.chats.subscribe has not emitted its first item: KinChatRowSkeletons in place of the spinner",
  );
  list(
    "empty",
    "empty",
    469,
    "kin.chats.subscribe emits an inbox with no chats, viewer cannot create agents: KIN_CHATS_EMPTY",
  );
  list(
    "empty-teammate",
    "empty:first-run",
    229,
    "teammate shell, inbox with no chats: KIN_TEAMMATE_WELCOME copy",
    { roles: ["lead", "teammate"] },
  );
  list(
    "empty-first-agent",
    "empty:first-agent",
    474,
    'inbox empty and kin.lead.create permitted: "first agent" pitch with Create Chief button',
    { roles: O },
  );
  list(
    "empty-with-agent-rows",
    "empty:agents-listed",
    486,
    "inbox empty but kin.leads.list returns agents with no chat yet: agent rows under the empty state",
  );
  list("one", "one", 494, "inbox with one chat");
  list("many", "many", 494, "inbox with many chats: folded list, a few on top");
  list(
    "huge",
    "huge",
    494,
    "inbox with hundreds of chats (FlashList), long titles and last lines truncated",
  );
  list(
    "settled-shelf-closed",
    "many:settled-closed",
    "features/chats/KinChatsScreen.tsx:589",
    "chats idle longer than settleAfterHours fold under the Settled shelf header (closed)",
  );
  list(
    "settled-shelf-open",
    "many:settled-open",
    "features/chats/KinChatsScreen.tsx:590",
    "Settled shelf opened (kinChatsSettledOpenAtom true): settled chats listed",
  );
  list(
    "company-row",
    "row:company",
    "features/chats/KinChatsScreen.tsx:622",
    "inbox includes the company/team room: row with members line (kin.chat.members)",
    { roles: A },
  );
  list(
    "waiting-banner",
    "banner:waiting",
    462,
    "messages held in this phone's outbox or asks waiting (kin.asks.get, kinWaitingBannerView non-null): KinWaitingBanner on top",
  );
  list(
    "waiting-banner-in-list",
    "banner:waiting",
    "features/chats/KinChatsScreen.tsx:648",
    "waiting banner as first item of the folded list",
  );
  list(
    "joined-name-banner",
    "banner:first-run",
    302,
    'right after joining on this computer (kinJoinedNameAtom): "You\'re X here" with Keep / Change',
    { roles: NT },
  );
  list(
    "intro-line",
    "banner:first-run",
    336,
    "first Chats screen for this person until dismissed: KIN_CHATS_INTRO notice",
  );
  list(
    "out-of-dock",
    "many:out-of-dock",
    282,
    "company took places out of the phone's dock (kin.shell.set) but the person has them: rows to those places",
    { roles: A },
  );
  list(
    "entry-rows-coding-home",
    "many:entries",
    236,
    "non-Kin-only build without dock: Work / Memory / Team entry rows above the chats",
    { roles: O, reach: "KinChats page over the coding app" },
  );
  list(
    "scheduled-entry",
    "row:scheduled",
    249,
    "kin.scheduled.list has items: Scheduled entry row",
  );
  list(
    "open-agent-failed",
    "failed:open-agent",
    214,
    "tapping an agent row: kin.chats.createDirect fails: Dialog.alert with the problem",
  );
  list(
    "pin-failed",
    "failed:pin",
    "features/chats/KinChatsScreen.tsx:566",
    "kin.chats.pin fails: KIN_CHATS_PIN.failed toast",
  );
  list(
    "new-menu-person-only",
    "menu:limited",
    "features/chats/KinChatsScreen.tsx:366",
    "+ menu for someone without group/lead/invite grants: New chat with a teammate only",
    { roles: ["lead", "teammate"] },
  );
  list(
    "new-menu-full",
    "menu:full",
    "features/chats/KinChatsScreen.tsx:375",
    "+ menu with New group, New agent, Add teammate (kin.groups.create / kin.lead.create / kin.people.createInvite permitted)",
    { roles: O },
  );

  const R = "features/chats/components/KinChatRow.tsx";
  const row = screen(out, "chats.row", "Chats: chat row", "Home → Chats", A, R);
  row("untitled", "row:untitled", 45, "chat with title null: row built from member names");
  row("read", "row:read", 107, "chat with unread 0: muted last line, medium weight");
  row("unread", "row:unread", 133, "chat with unread > 0: bold title, count pill");
  row("unread-huge", "row:unread-huge", 136, "unread count in the hundreds/thousands");
  row("pinned", "row:pinned", 62, "chat pinned (pinnedAt set by kin.chats.pin)");
  row(
    "retired-agent",
    "row:retired",
    78,
    "chat with an agent retired by kin.lead.retire: muted title, kept-to-read line",
  );
  row(
    "waiting",
    "row:waiting",
    87,
    'messages held in this phone\'s outbox for the chat: "2 waiting" / "2 held"',
  );
  row(
    "working",
    "streaming:working",
    95,
    "chat whose agent turn is running (kin.chats.subscribe row.working): working line",
  );
  row("author-prefix", "row:group", 109, 'group chat last message from another person: "Name: …"');
  row("muted", "row:muted", 113, "chat muted (kin.chats.mute): bell-slash icon");
  row(
    "needs-you",
    "row:needs-you",
    121,
    "chat holding a card waiting on this person: needs-you marker",
  );
  row("quiet-new", "row:quiet-new", 126, "new activity in a muted chat: grey dot");
  row("no-time", "row:no-time", 71, "chat with no last message time");
  row("room-line", "row:company", 141, "company chat with members line under the last line");
  row("swipe-pin", "menu:row-actions", 201, "long-press / swipe on a row: Pin / Unpin action");
  row("skeleton", "loading:skeleton", 216, "first load: skeleton rows");
}
