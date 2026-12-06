import type { CatalogueEntry } from "../../types.ts";
import { A, O, LT, screen, loadFailedTable } from "./states.ts";

export default function (out: CatalogueEntry[]) {
  const C = "features/chats/connections/";
  const OLD = "old link only on the phone (connections are set up on the computer)";
  const miss = screen(
    out,
    "connections-missing",
    "Connections: bad link",
    `kin/:env/:org/connections…, ${OLD}`,
    O,
    `${C}kinConnectionTarget.tsx`,
  );
  miss("bad-link", "refused:bad-link", 47, "route without environment/org");

  const L = screen(
    out,
    "connections",
    "Connections",
    `kin/:env/:org/connections (${OLD})`,
    O,
    `${C}KinConnectionsScreen.tsx`,
  );
  L("stopped", "banner:stopped", 121, "a connection stopped (needs sign-in): notice naming it");
  L("failed", "failed:load", 147, "kin.connections.list fails: danger notice + Retry");
  L("loading", "loading", 153, "kin.connections.list loading");
  L("empty", "empty", 157, "no connections");
  L("many", "many", 160, "connections with status");
  L(
    "not-allowed",
    "refused:not-allowed",
    42,
    "lead / teammate following an old link: host refuses kin.connections.list",
    { roles: LT },
  );

  const CS = screen(
    out,
    "connection",
    "Connection",
    `kin/:env/:org/connections/:connectionId (${OLD})`,
    O,
    `${C}KinConnectionScreen.tsx`,
  );
  loadFailedTable(CS, "connection", 133, "kin.connections.get");
  CS("loading", "loading", 139, "kin.connections.get loading");
  CS("ready", "ready", 63, "connection detail: account, tools, reach, send-from, mailboxes, calls");
  CS("problem", "failed:action", 245, "update / setReach / setToolModes / refreshTools fails");
  CS("confirm", "dialog:confirm", 162, "tool changes accept confirm");
  CS("remove-confirm", "dialog:confirm", 184, "remove connection confirm");
  CS("move-mailbox", "dialog:confirm", 199, "move mailbox (kin.connections.moveMailbox) confirm");
  CS("calls-loading", "loading", 508, "kin.connections.calls loading");
  CS("can-move", "ready:move", 93, "mailbox move permitted");

  const SV = screen(
    out,
    "connection-service",
    "Connection service",
    `Connections → a service (${OLD})`,
    O,
    `${C}KinConnectionServiceScreen.tsx`,
  );
  SV(
    "ready",
    "ready",
    39,
    "a service's connections and sections (GitHub / social / pictures / others)",
  );
  SV("others", "many", 74, "other connections of the service");

  const F = `${C}KinConnectionFormScreens.tsx`;
  const add = screen(
    out,
    "connection-add",
    "Add connection (sheet)",
    `Connections → Add (${OLD})`,
    O,
    F,
  );
  loadFailedTable(add, "services", 148, "kin.connections.list");
  add("loading", "loading", 150, "loading services");
  add("ready", "ready", 49, "service picker, key field");
  add("problem", "failed:save", 157, "kin.connections.add / setKey / signInStart fails");
  const ed = screen(
    out,
    "connection-edit",
    "Edit connection (sheet)",
    `Connection → Edit (${OLD})`,
    O,
    F,
  );
  ed("problem", "failed:save", 443, "kin.connections.update fails");
  loadFailedTable(ed, "connection", 446, "kin.connections.get");
  ed("loading", "loading", 448, "loading");
  ed("ready", "ready", 372, "edit form");
  ed("problem-2", "failed:save", 533, "second section save fails");

  const MB = screen(
    out,
    "my-mailbox",
    "Your mailbox",
    "Settings → Your mailbox (kin/:env/:org/mailbox)",
    A,
    `${C}KinMyMailboxScreen.tsx`,
  );
  MB(
    "problem",
    "failed:action",
    137,
    "kin.connections.mineSignInStart / mineRemove / mineCalendar fails",
  );
  MB("failed", "failed:load", 140, "kin.connections.mine fails: notice + Retry");
  MB("loading", "loading", 146, "loading");
  MB("none", "empty", 148, "no mailbox connected: services to sign in with");
  MB("connected", "ready", 150, "mailbox connected with calendar and remove");
  MB("confirm", "dialog:confirm", 106, "remove mailbox confirm");
  MB("can-move", "ready:move", 57, "mailbox move permitted", { roles: O });

  const R = `${C}KinMailRules.tsx`;
  const rs = screen(out, "mail-rules.section", "Mail rules section", "Connection / Settings", O, R);
  rs("loading", "loading", 157, "kin.mailRules.list loading");
  rs("removed-loading", "loading", 178, "removed rules loading");
  rs("row", "one", 195, "Mail rules settings row");
  const rl = screen(
    out,
    "mail-rules",
    "Mail rules",
    "Settings → Mail rules (kin/:env/:org/mail-rules)",
    O,
    R,
  );
  rl("loading", "loading", 284, "loading");
  rl("empty", "empty", 297, "no mail rules");
  rl("many", "many", 210, "rules with status and limits");
  const r1 = screen(out, "mail-rule", "Mail rule", "Mail rules → a rule", O, R);
  r1("loading", "loading", 435, "kin.mailRules.history loading");
  r1("ready", "ready", 354, "rule detail: what it does, history, pause/resume, run now, limit");
  r1("pause-confirm", "dialog:confirm", 466, "pause / remove confirm");
  r1("run-confirm", "dialog:confirm", 474, "run now confirm");
  r1("problem", "failed:action", 550, "a rule action fails");
  r1("preview-loading", "loading", 631, "kin.mailRules.preview loading");

  const GH = `${C}KinGitHubConnect.tsx`;
  const g = screen(out, "github", "GitHub section", `Connection service: GitHub (${OLD})`, O, GH);
  g("notice", "banner:info", 105, "GitHub notice (signed in as / app)");
  g("disconnect", "dialog:confirm", 115, "disconnect confirm");
  g("problem", "failed:action", 129, "kin.github.disconnect fails");
  g("app-not-allowed", "refused:not-allowed", 291, "kin.github.app.look not permitted");
  g("said", "banner:changed", 311, "after a GitHub change");
  g("app-confirm", "dialog:confirm", 337, "app disconnect confirm");
  g("app-disconnected", "dialog:done", 346, "app disconnected");
  g("app-problem", "failed:action", 374, "app action fails");
  g("watch-problem", "failed:hook", 403, "webhook problem notice");
  g("loading", "loading", 456, "kin.github.app.look loading");
  g("guard-notice", "banner:info", 531, "guard set notice");
  g("repos-loading", "loading", 630, "kin.github.repos loading");
  g("repos-read-only", "refused:read-only", 604, "kin.github.repos.set not permitted");
  const gc = screen(
    out,
    "github-connect",
    "Connect GitHub (sheet)",
    `Connection service → GitHub → Connect (${OLD})`,
    O,
    GH,
  );
  gc("load-failed", "failed:load", 753, "kin.github.connect.status fails");
  gc("loading", "loading", 755, "loading");
  gc("problem", "failed:action", 762, "connect start / cancel fails");
  gc("step-failed", "failed:device-flow", 764, "device flow step failed");
  gc("waiting", "pending:device-flow", 790, "waiting for the code to be entered on GitHub");
  gc("done", "card:confirmed", 797, "connected: step detail");
  gc("ready", "ready", 685, "start connecting");

  const SC = `${C}KinSocialConnect.tsx`;
  const so = screen(
    out,
    "social",
    "Social accounts section",
    `Connection service: social (${OLD})`,
    O,
    SC,
  );
  so("notice", "banner:info", 98, "social account notice / broken connection says why");
  so("remove", "dialog:confirm", 107, "remove confirm");
  so("problem", "failed:action", 126, "kin.social.remove / refresh fails");
  const sc = screen(
    out,
    "social-connect",
    "Connect social (sheet)",
    `Social → Connect (${OLD})`,
    O,
    SC,
  );
  sc("load-failed", "failed:load", 263, "kin.social.list fails");
  sc("loading", "loading", 265, "loading");
  sc("connected", "card:confirmed", 268, "connected notice");
  sc("problem", "failed:save", 274, "kin.social.connect fails");
  sc("ready", "ready", 175, "key form");
  const sl = screen(
    out,
    "social-link",
    "Link social profile (sheet)",
    `Social → Link (${OLD})`,
    O,
    SC,
  );
  sl("loading", "loading", 406, "loading profiles");
  sl("problem", "failed:save", 412, "kin.social.link fails");
  sl("ready", "ready", 346, "profile picker");

  const PC = screen(
    out,
    "pictures",
    "Pictures service section",
    "Settings → Connections → Pictures",
    O,
    `${C}KinPicturesConnect.tsx`,
  );
  PC("notice", "banner:info", 47, "pictures service notice");
  PC("no-limit", "dialog:confirm", 69, "no spending limit confirm");
  PC("disconnect", "dialog:confirm", 81, "disconnect confirm");
  PC("problem", "failed:save", 92, "kin.pictures.set fails");
  PC("ready", "ready", 29, "pictures service on/off and limit");
}
