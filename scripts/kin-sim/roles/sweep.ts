import { KinPartyPage } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { cashProjectionMethod } from "../catalogue/causes.ts";
import type { ScenarioModule } from "../core/scenarios.ts";
import type { Role, SimScenario, WebAction, WebAnchor } from "../types.ts";
import { expectRefusal, projectTitle } from "./reverse.ts";
import { assertPersona } from "./seed.ts";

const personName = {
  owner: "Rhea Kapoor",
  "co-owner": "Meera Iyer",
  lead: "Dev Malhotra",
  teammate: "Zoya Sheikh",
};
const tasks = [
  "Design the booking flow screens",
  "Patient onboarding copy and walkthrough",
  "Clinic staff training deck",
  "Set up the appointments API",
  "SMS reminder integration",
  "Beta release to two pilot clinics",
];
const party = Schema.decodeUnknownSync(KinPartyPage);
const cashProjection = cashProjectionMethod.split(".").at(-1)!;
const projectionRoute = `money?money=${cashProjection}`;

const text = (label: string): WebAnchor => ({ target: `text:${label}` });
const contains = (label: string): WebAnchor => ({ target: `contains:${label}` });
const heading = (label: string): WebAnchor => ({ target: `role:heading:${label}` });
const button = (label: string, hidden = false): WebAnchor => ({
  target: `role:button:${label}`,
  hidden,
});
const hidden = (anchor: WebAnchor): WebAnchor => ({ ...anchor, hidden: true });

type Subject = {
  id: string;
  route: string;
  witness: readonly WebAnchor[];
  steps?: readonly WebAction[];
  setup?: SimScenario["setup"];
  ownerControl?: { witness: readonly WebAnchor[]; reject: WebAnchor };
};

function subjects(role: Role): Subject[] {
  const runsCompany = role === "owner" || role === "co-owner";
  const make = (id: string, route: string, witness: WebAnchor, ...also: WebAnchor[]): Subject => ({
    id,
    route,
    witness: [witness, ...also],
  });
  const setting = (id: string, witness: WebAnchor, ...also: WebAnchor[]) =>
    make(`settings-${id}`, `/kin?settings=${id}`, witness, ...also);
  const toolbar = (id: string, route: string, click: string, anchor: WebAnchor): Subject => ({
    ...make(id, route, anchor),
    steps: [{ do: "tap", target: click }],
  });
  const person = personName[role];
  const edit = button("Edit", !runsCompany);
  const ownerMoney = role !== "teammate";
  return [
    make(
      "inbox",
      "home",
      text(runsCompany ? "Needs attention" : "Nothing on you needs action today."),
    ),
    make("chief-chat", "chat:chief", heading("Chief of staff")),
    make("finance-chat", "chat:finance", text("Say hello to Finance")),
    ...(runsCompany ? [make("team-room", "chat:team", heading("Team room"))] : []),
    make(
      "chat-arjun",
      "chat:person/arjun",
      text("Only you two can read this."),
      heading("Arjun Rao"),
    ),
    make(
      "chat-peer",
      `chat:person/${role === "co-owner" ? "zoya" : "meera"}`,
      text("Only you two can read this."),
      heading(role === "co-owner" ? "Zoya Sheikh" : "Meera Iyer"),
    ),
    make("tasks", "tasks", text("Waiting on you"), button("New task")),
    toolbar("new-task", "tasks", "New task", heading("New task")),
    ...tasks.map((title, index) =>
      make(`task-${index + 1}`, `tasks?task=W-${index + 1}`, heading(title)),
    ),
    make(
      "missing-task",
      "tasks?task=W-999",
      text("This task doesn't exist or isn't shared with you."),
    ),
    make(
      "clients",
      "clients",
      text(runsCompany ? "Harbourline Logistics" : "You don't look after any yet"),
    ),
    {
      ...make("client-access", "clients?client=C-1", heading("Lumen Grove Clinics"), edit),
      setup: async (sim) => {
        const page = party(await sim.rpc(role, "kin.work.party", { key: "C-1" }));
        if (page.can?.edit !== runsCompany || page.can?.owner !== runsCompany)
          throw new Error("Seeded C-1 has different client edit/owner capabilities");
      },
      ...(!runsCompany
        ? {
            ownerControl: {
              witness: [heading("Lumen Grove Clinics"), button("Edit")],
              reject: edit,
            },
          }
        : {}),
    },
    make("client-retainer", "clients?client=C-2", heading("Orbit Dental Care")),
    make("client-done", "clients?client=C-3", heading("Harbourline Logistics")),
    make(
      "missing-client",
      "clients?client=C-999",
      text("This client doesn't exist or isn't shared with you."),
      text(role === "lead" ? "You don't look after any yet" : "Harbourline Logistics"),
    ),
    make("projects", "clients?tab=projects", text(projectTitle), text("Projects")),
    make("deals", "clients?tab=deals", text(runsCompany ? "No deals yet" : "No open deals here")),
    make(
      "project-live",
      "clients?project=P-1",
      heading(projectTitle),
      button("Edit", role === "teammate"),
    ),
    make(
      "project-retainer",
      "clients?project=P-2",
      role === "teammate"
        ? text("This project isn't here any more")
        : heading("Orbit Dental care retainer"),
    ),
    ...(runsCompany
      ? [make("project-closed", "clients?project=P-3", heading("Harbourline driver app redesign"))]
      : []),
    ...(role !== "teammate"
      ? [make("missing-project", "clients?project=P-999", text("This project isn't here any more"))]
      : []),
    make("docs", "docs", text("Lumen Grove booking app: brief"), text("Company")),
    make("docs-map", "docs?view=map", text("In progress"), contains(projectTitle)),
    make("doc", "docs?doc=D-7", text("When this applies"), text("Winning customers")),
    make("missing-doc", "docs?doc=D-999", text("This doc doesn't exist or isn't shared with you.")),
    make("files", "files", text("Files isn't on here")),
    make(
      "scheduled",
      "scheduled",
      text("Nothing scheduled yet"),
      button("Everyone's", !runsCompany),
    ),
    {
      ...make(
        "money",
        "money",
        role === "co-owner"
          ? text("Not read yet")
          : role === "lead"
            ? text("Nothing owed either way")
            : text("Money isn't open to you"),
        ...(role === "lead" ? [contains("Only figures shared with the team")] : []),
      ),
      setup: async (sim) => {
        const live = sim.rpc(role, "kin.work.money");
        if (ownerMoney) await live;
        else await expectRefusal(live, "reason", "not_allowed");
      },
      ...(!runsCompany
        ? {
            ownerControl: {
              witness: [text("Not read yet")],
              reject:
                role === "lead"
                  ? contains("Only figures shared with the team")
                  : text("Money isn't open to you"),
            },
          }
        : {}),
    },
    ...(ownerMoney ? [make("money-month", "money?money=month", text("Nothing last month"))] : []),
    ...(runsCompany
      ? [
          make("money-bank", "money?money=bank", text("Send a statement")),
          make(`money-${cashProjection}`, projectionRoute, text("Coming in"), text("Going out")),
        ]
      : [
          make(`money-${cashProjection}-refused`, projectionRoute, text("Money isn't open to you")),
        ]),
    {
      ...setting(
        "profile",
        text(person),
        text("How your teammates and agents see you, and when Avalon Flow can reach you."),
        ...(role === "co-owner" ? [hidden(text("This computer"))] : []),
      ),
      ...(role === "co-owner"
        ? {
            ownerControl: {
              witness: [text("This computer")],
              reject: hidden(text("This computer")),
            },
          }
        : {}),
    },
    setting("notifications", text("Move read chats to Settled")),
    setting(
      "appearance",
      text("How Avalon Flow looks on this browser. Your other devices keep their own."),
    ),
    setting("connections", text(runsCompany ? "Your GitHub account" : "Your mailboxes")),
    setting(
      "watches",
      text("Avalon Flow checks unfinished work every 45 minutes, day and night."),
      ...(runsCompany ? [] : [contains("isn't checking anything of yours yet.")]),
    ),
    setting("deals", text("Closing stages"), button("Add stage", !runsCompany)),
    {
      ...(runsCompany
        ? setting("company", { ...text("Download everything"), scroll: true }, text("Receipt"))
        : setting("company", text(person), hidden(text("Download everything")))),
      setup: async (sim) => {
        const profile = sim.rpc(role, "kin.work.companyProfile");
        if (runsCompany) await profile;
        else await expectRefusal(profile, "_tag", "EnvironmentAuthorizationError");
      },
      ...(!runsCompany
        ? {
            ownerControl: {
              witness: [{ ...text("Download everything"), scroll: true }],
              reject: text(person),
            },
          }
        : {}),
    },
    ...(runsCompany
      ? [
          setting("team", button("Add teammate")),
          setting("agents", button("New agent")),
          setting("check-ins", button("Add check-in")),
          setting("sections", contains("Turning one off hides it for everyone")),
          setting("memory", text("Use team memory in teammates' chats")),
          setting("rules", button("Add rule")),
          setting(
            "recommendations",
            text("No recommendations yet. A new one shows in Needs you first, then here."),
          ),
        ]
      : []),
    toolbar("tasks-filter", "tasks", "Filter", text("Who has it")),
    toolbar("docs-filter", "docs", "Filter", text("Playbooks")),
    toolbar("new-deal", "clients?tab=deals", "New deal", heading("New deal")),
    make("doc-second", "docs?doc=D-1", text("Taking on a client")),
    make("doc-project", "docs?doc=D-10", text("Lumen Grove booking app: brief")),
    toolbar("profile-devices", "/kin?settings=profile", "Link a device", heading("Link a device")),
  ];
}

export function sweepSubjects(role: Role) {
  return subjects(role);
}

export function sweepModules(role: Role, count = 40): ScenarioModule[] {
  const all = subjects(role);
  const company = all.find((entry) => entry.id === "settings-company")!;
  return [company, ...all.filter((entry) => entry !== company)].slice(0, count).map((entry) => ({
    path: import.meta.filename,
    scenario: {
      id: `roles.sweep-${entry.id}.as-${role}`,
      as: role,
      title: entry.id,
      covers: [],
      open: { web: entry.route },
      settle: "idle",
      setup: async (sim) => {
        await assertPersona(sim, role);
        return await entry.setup?.(sim);
      },
      webProof: {
        witness: entry.witness,
        exactPath: true,
        ...(entry.steps ? { steps: entry.steps } : {}),
      },
    },
  }));
}
