import type { CatalogueEntry } from "../../types.ts";
import { A, O, screen, screenStateTable, loadFailedTable } from "./states.ts";

export default function (out: CatalogueEntry[]) {
  const W = screen(
    out,
    "waiting",
    "Waiting on you",
    "Home → Chats → waiting banner (kin/waiting)",
    A,
    "features/chats/KinWaitingScreen.tsx",
  );
  screenStateTable(W, 51, "kin.orgs.list / kin.chats.subscribe (waiting list)");
  W("empty", "empty", 76, 'inbox waiting list empty: "Nothing is waiting on you."');
  W(
    "approvals",
    "card:approval",
    111,
    "waiting items that are approvals (widget approval action ids): KinApprovalCard + Open in chat",
    { roles: O },
  );
  W(
    "asks-open-chat",
    "many",
    126,
    "asks whose row opens the chat: row with label · chat title, excerpt",
  );
  W(
    "asks-inline",
    "card:pending",
    152,
    "asks answerable in place (kin.asks.get): KinWaitingAsk under the row",
  );
  W(
    "asks-asking",
    "pending:answer",
    147,
    "an ask being answered from this screen (row.asking): pending line",
  );
  W("plain", "many", 162, "plain waiting items (no ask): list rows");
  W("huge", "huge", 162, "dozens of waiting items with long excerpts");

  const G = "features/chats/KinGroupScreen.tsx";
  const g = screen(
    out,
    "group",
    "Group details (sheet)",
    "Chat → bar → Group details (kin/:env/:org/groups/:chatId)",
    A,
    G,
  );
  g(
    "bad-link",
    "refused:bad-link",
    101,
    'route params missing a group: "This link doesn\'t name a group"',
  );
  g("loading", "loading", 149, "kin.chat.members not yet answered");
  g("failed", "failed:load", 151, 'kin.chat.members fails: "Couldn\'t load this group"');
  g("members", "many", 335, "kin.chat.members: members list with agents and people");
  g("no-agent", "empty:no-agent", 335, "group with no agent: footer KIN_GROUP_FORM.noAgent");
  g(
    "manage",
    "ready:manage",
    354,
    "viewer manages the group and kin.groups.rename permitted: Remove per member, Add members, Rename, Clear, Delete",
    { roles: O },
  );
  g(
    "read-only",
    "refused:read-only",
    192,
    "viewer may not change the group: no management actions",
    { roles: ["lead", "teammate"] },
  );
  g("add-members", "ready:add", 367, "group takes adds: Add members row", { roles: O });
  g(
    "answerer",
    "menu:answerer",
    378,
    "group with several agents: Who answers picker (kin.groups.setLead)",
    { roles: O },
  );
  g(
    "busy",
    "pending:action",
    358,
    "a group action in flight: rows disabled, spinner on the running one",
  );
  g(
    "problem",
    "failed:action",
    334,
    "kin.groups.rename / setLead / removeMember / delete fails: ErrorBanner with kinFailureText",
  );
  g("confirm-remove", "dialog:confirm", 258, "Remove member: confirm dialog");
  g(
    "confirm-clear",
    "dialog:confirm",
    275,
    "Clear chat: confirm naming kept files (kin.chats.clear preview)",
  );
  g("clear-done", "dialog:done", 295, "chat cleared with kept files: done alert");
  g("confirm-delete", "dialog:confirm", 303, "Delete group: destructive confirm");
  g("mute", "ready", 410, "Notifications section: Mute notifications switch (kin.chats.mute)");
  g(
    "company-room",
    "ready:company",
    486,
    "company/team room: who answers for teammates (kin.groups.setCompany), Off or an agent",
    { roles: O },
  );
  g("company-room-failed", "failed:set-company", 517, "kin.groups.setCompany fails: alert");
  g(
    "company-room-loading",
    "loading",
    528,
    'company room choices not yet loaded: value "…", disabled',
  );

  const GF = "features/chats/KinGroupFormScreen.tsx";
  const gf = screen(
    out,
    "group-form",
    "New group / Add members (sheet)",
    "Chats → + → New group, or Group details → Add members",
    O,
    GF,
  );
  gf("bad-link", "refused:bad-link", 83, "add-members route without a group: bad link");
  gf(
    "loading",
    "loading",
    302,
    "kin.leads.list / kin.people.list / kin.chat.members not yet answered",
  );
  gf("load-failed", "failed:load", 186, "a read fails: problem banner");
  gf("empty", "empty", 365, "no agents and no people to add");
  gf("agents-and-people", "many", 306, "agents section and people section with toggles");
  gf(
    "not-permitted",
    "disabled",
    323,
    "kin.groups.create / addMember not permitted: toggles disabled",
  );
  gf("name-field", "ready", 265, "creating: Name field");
  gf(
    "field-error",
    "failed:invalid",
    256,
    "save fails with a field problem: message under the field",
  );
  gf("problem", "failed:save", 256, "save fails (kin.groups.create / addMember): ErrorBanner");
  gf("saving", "pending:save", 356, "save in flight: toggles disabled");
  gf(
    "discard",
    "dialog:confirm",
    142,
    "close with changes: Discard this group? / Discard your picks?",
  );

  const P = screen(
    out,
    "people-pick",
    "New chat with a teammate (sheet)",
    "Chats → + → New chat",
    A,
    "features/chats/KinPeoplePickScreen.tsx",
  );
  P("loading", "loading", 160, "kin.people.list / kin.leads.list not yet answered");
  P("failed", "failed:load", 153, 'read fails: "Couldn\'t load the team"');
  P("empty", "empty", 164, "nobody this person may message (kin.reach.list empty)");
  P("only-agents", "one:agents-only", 134, "no people, agents only");
  P("people", "many", 171, "people this person may message");
  P("agents", "many", 194, "agents section");
  P(
    "opening",
    "pending:open",
    183,
    "tap a person: kin.chats.withPerson in flight (spinner on row, others disabled)",
  );
  P("problem", "failed:open", 150, "kin.chats.withPerson / createDirect fails: ErrorBanner");

  const L = "features/chats/KinLeadScreen.tsx";
  const l = screen(
    out,
    "agent",
    "Agent details (sheet)",
    "Chat → bar → agent (kin/:env/:org/leads/:agentId)",
    A,
    L,
  );
  l("bad-link", "refused:bad-link", 106, "route params missing an agent");
  l("loading", "loading", 281, "kin.lead.page not yet answered and nothing cached");
  l(
    "failed",
    "failed:load",
    284,
    "kin.lead.page fails with nothing cached: KIN_AGENT_PAGE.loadFailed + Retry",
  );
  l(
    "not-yours",
    "refused:not-owner",
    297,
    'agent belongs to someone else and not shared: "Not one of your agents"',
    { roles: ["lead", "teammate"] },
  );
  l(
    "contact",
    "one:contact",
    258,
    "agent reachable as a contact (someone else's agent): About section with owner line",
    { roles: A },
  );
  l("own", "ready", 174, "viewer's own agent: profile, sections, settings");
  l("editable", "ready:edit", 156, "kin.lead.update permitted and not retired: Edit in the bar", {
    roles: O,
  });
  l(
    "retired-restore",
    "refused:retired-restorable",
    183,
    "agent retired and kin.lead.restore permitted: Restore agent",
    { roles: O },
  );
  l("retired", "refused:retired", 182, "agent retired, cannot restore");
  l("restoring", "pending:restore", 187, "kin.lead.restore in flight");
  l("retire-offer", "ready:retire", 216, "kin.lead.retire permitted and offered: Retire agent", {
    roles: O,
  });
  l(
    "retire-next-team-agent",
    "menu:next-team-agent",
    228,
    "retiring the team agent: choose next team agent first",
    { roles: O },
  );
  l("retire-no-choices", "disabled", 243, "no other agent to take over: Retire disabled", {
    roles: O,
  });
  l("responsible-empty", "empty", 500, "Responsible for: nothing in hand");
  l("responsible-many", "many", 510, "Responsible for: items in hand");
  l("mute", "ready", 339, "Notifications: Mute switch");
  l("clear-confirm", "dialog:confirm", 397, "Clear chat: confirm with kept files");
  l("clear-done", "dialog:done", 412, "cleared with kept files: done alert");
  l(
    "clear-failed",
    "failed:clear",
    374,
    'kin.chats.clear fails: "Clearing this chat" failure toast',
  );

  const S = "features/chats/KinAgentSections.tsx";
  const s = screen(out, "agent.sections", "Agent details: sections", "Agent details", O, S);
  s("loading", "loading", 78, "kin.lead.page sections not yet loaded");
  loadFailedTable(s, "sections", 65, "kin.lead.page");
  s("check-ins-empty", "empty", 159, "agent with no check-ins");
  s("connections-empty", "empty", 187, "agent with no connections");
  s("playbooks-empty", "empty", 220, "agent with no playbooks");
  s("many", "many", 159, "agent with check-ins, connections and playbooks");
  s("pause", "ready", 263, "kin.lead.pause permitted: Pause / Resume row");
  s("pausing", "pending:pause", 263, "kin.lead.pause / resume in flight");
  s("pause-failed", "failed:pause", 272, "kin.lead.pause / resume fails: alert");

  const ch = screen(
    out,
    "agent.changed",
    "Agent details: what changed",
    "Agent details",
    O,
    "features/chats/KinAgentChanged.tsx",
  );
  ch("empty", "empty", 72, "agent with no recent changes");
  ch("many", "many", 72, "recent changes with Undo");
  ch("undoing", "pending:undo", 94, "kin.lead.undoChange in flight");
  ch("undo-failed", "failed:undo", 62, "kin.lead.undoChange fails: failure line");
  ch("cant-undo", "disabled", 38, "kin.lead.undoChange not permitted: no Undo");

  const mr = screen(
    out,
    "agent.model",
    "Agent model and effort rows",
    "Agent form / Agent details",
    O,
    "features/chats/KinAgentModelRow.tsx",
  );
  mr("model", "ready", 120, "model picker from provider options");
  mr("model-disabled", "disabled", 158, "saving or not permitted: model row disabled");
  mr("effort", "ready", 64, "effort picker");
  mr("effort-advice", "banner:advice", 46, "effort advice line under the row");

  const LF = "features/chats/KinLeadFormScreen.tsx";
  const lf = screen(
    out,
    "agent-form",
    "New agent / Edit agent (sheet)",
    "Settings → Agents → + (or Chats → + → New agent; first-agent pitch)",
    O,
    LF,
  );
  lf("bad-link", "refused:bad-link", 96, "edit route without an agent");
  lf("edit-loading", "loading", 157, "kin.lead.page not yet answered");
  lf("edit-failed", "failed:load", 162, "kin.lead.page fails: close and open again");
  lf(
    "first-agent",
    "empty:first-run",
    342,
    "creating the first agent (suggest chief): set-up question section",
  );
  lf("create", "ready", 391, "creating: Name, Area, charter, intro");
  lf("edit", "ready:edit", 371, "editing an agent");
  lf("models", "ready", 427, "first agent: model and effort section");
  lf("not-permitted", "disabled", 434, "kin.lead.create / update not permitted: fields disabled");
  lf("saving", "pending:save", 441, "save in flight");
  lf(
    "field-error",
    "failed:invalid",
    278,
    "kin.lead.create fails with a field problem: message at the field",
  );
  lf("problem", "failed:save", 341, "save fails: ErrorBanner");
  lf(
    "what-we-sell-failed",
    "failed:start-doc",
    306,
    "kin.docs.startWhatWeSell fails after create: problem",
  );
  lf("discard", "dialog:confirm", 235, "close with changes: discard dialog");

  const AG = "features/chats/KinAgentsScreen.tsx";
  const ag = screen(out, "agents", "Agents", "Settings → Agents (kin/:env/:org/agents)", O, AG);
  ag("bad-link", "refused:bad-link", 63, "route without environment/org");
  ag("loading", "loading", 148, "kin.leads.list not yet answered");
  loadFailedTable(ag, "list", 136, "kin.leads.list");
  ag("empty", "empty", 152, "no agents and none retired");
  ag("one", "one", 160, "one agent");
  ag("many", "many", 160, "many agents");
  ag("retired", "many:retired", 182, "retired agents section with Restore");
  ag("restoring", "pending:restore", 194, "kin.lead.restore in flight: rows disabled");
  ag("add", "ready:add", 111, "kin.lead.create permitted: + in the bar");
  ag("team-agent", "menu:team-agent", 266, "team agent picker (kin.org.setTeamAgent)");
  ag("team-agent-failed", "failed:set-team-agent", 253, "kin.org.setTeamAgent fails: alert");
  ag("team-agent-disabled", "disabled", 266, "not permitted or list not loaded: picker disabled");
}
