// oxlint-disable effecttsgo/global-date -- writes an invented company into a dev instance.
import { acceptInvite, agentOf, database, ownerToken, originOf, runTurn } from "./actors.ts";
import { AMBERMILL_PROFILE } from "./ambermill.ts";
import {
  type Instance,
  ORG,
  OWNER_PERSON,
  type SeedState,
  sleep,
  writeSession,
} from "./instance.ts";
import { RpcConnection, VerifyError } from "./rpc.ts";
import { HOME, liveStarters, type SpaceRole, withStore } from "./spaces.ts";

export const SEEDS = ["lifecycle", "empty"] as const;
export type SeedName = (typeof SEEDS)[number];

/** Days from today, as YYYY-MM-DD. Every date is relative, so runs agree. */
const day = (offset: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return date.toLocaleDateString("en-CA");
};
const inr = (rupees: number) => ({ minor: rupees * 100, currency: HOME });

/**
 * Asia/Kolkata while it is day there; at night a whole-hour zone where it is day on the same date.
 * Dates stay the host's.
 */
const daytimeZone = (now = Date.now()) => {
  const today = new Date(now).toLocaleDateString("en-CA");
  const clock = (timeZone: string) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const part = (type: string) => parts.find((one) => one.type === type)!.value;
    return { date: `${part("year")}-${part("month")}-${part("day")}`, hour: Number(part("hour")) };
  };
  const daytime = (zone: string) => {
    const { date, hour } = clock(zone);
    return date === today && hour >= 8 && hour <= 18;
  };
  if (daytime("Asia/Kolkata")) return "Asia/Kolkata";
  const zones = Array.from({ length: 27 }, (_, at) => at - 12).map((offset) =>
    offset === 0 ? "Etc/GMT" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`,
  );
  return zones.find(daytime) ?? "Asia/Kolkata";
};

const SCRIPT_MODEL = { instanceId: "avalonVerifyScript", model: "script" };
const ALL_DAY = { days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59" };

/** Invented: Ambermill Studio, a small app studio. Every address is `.example`. */
const TEAM = [
  { key: "meera", name: "Meera Iyer", tags: ["design"], access: "co_owner" },
  { key: "dev", name: "Dev Malhotra", tags: ["engineering"] },
  { key: "zoya", name: "Zoya Sheikh", tags: ["design"], places: { clients: true } },
  { key: "arjun", name: "Arjun Rao", tags: ["engineering"] },
] as const;

const AGENTS = [
  {
    key: "chief",
    name: "Chief of staff",
    domain: "chief",
    charter: "Runs the studio's day with the owner: tasks, people, clients.",
  },
  {
    key: "finance",
    name: "Finance",
    domain: "finance",
    charter: "Keeps the books: quotes, invoices, payments and reminders.",
  },
] as const;

const add = (kind: string, given: Readonly<Record<string, unknown>>, as?: string) => ({
  do: "add" as const,
  kind,
  with: given,
  ...(as === undefined ? {} : { as }),
});

/** Ambermill's clients, projects, tasks, papers and goal, as `person` gives each one's id. */
const lifecycleRecords = (person: (key: string) => string) => [
  add("clients", { name: "Lumen Grove Clinics", place_of_supply: "Tamil Nadu" }, "lumen"),
  add(
    "clients",
    {
      name: "Orbit Dental Care",
      place_of_supply: "Karnataka",
      terms: "Monthly retainer, net 15, renews yearly",
    },
    "orbit",
  ),
  add("clients", { name: "Harbourline Logistics", place_of_supply: "Maharashtra" }, "harbour"),
  add(
    "projects",
    {
      name: "Lumen Grove patient booking app",
      client: "$lumen",
      lead: person("dev"),
      people: [person("zoya"), person("arjun")],
      target: day(91),
    },
    "booking",
  ),
  add(
    "projects",
    {
      name: "Orbit Dental care retainer",
      client: "$orbit",
      people: [person("dev")],
      billing: "retainer",
      renews: day(9),
    },
    "retainer",
  ),
  add("projects", { name: "Harbourline driver app redesign", client: "$harbour" }, "redesign"),
  { do: "move" as const, id: "$redesign", by: "finish" },
  ...(
    [
      ["Design the booking flow screens", 11, "zoya"],
      ["Patient onboarding copy and walkthrough", 18, "zoya"],
      ["Clinic staff training deck", 25, "zoya"],
      ["Set up the appointments API", 14, "dev"],
      ["SMS reminder integration", 23, "arjun"],
      ["Beta release to two pilot clinics", 32, "owner"],
    ] as const
  ).map(([what, due, owner]) =>
    add("tasks", {
      what,
      owner: person(owner),
      due: day(due),
      project: "$booking",
      client: "$lumen",
    }),
  ),
  add("milestones", { name: "Booking flow ready", project: "$booking", due: day(14) }),
  add(
    "invoices",
    {
      what: "Retainer, Orbit Dental Care",
      client: "$orbit",
      project: "$retainer",
      due: day(-12),
      typed_total: inr(47_200),
    },
    "invoice",
  ),
  { do: "move" as const, id: "$invoice", by: "issue", with: { issued: day(-27) } },
  add(
    "quotes",
    {
      what: "Lumen Grove booking app, fixed price",
      client: "$lumen",
      project: "$booking",
      dated: day(-17),
      typed_total: inr(1_062_000),
    },
    "won",
  ),
  { do: "move" as const, id: "$won", by: "accept" },
  add(
    "quotes",
    {
      what: "Orbit Dental recall dashboard",
      client: "$orbit",
      dated: day(-6),
      typed_total: inr(354_000),
    },
    "asked",
  ),
  { do: "move" as const, id: "$asked", by: "send", with: { dated: day(-6), valid_until: day(24) } },
  add("goals", {
    what: "Sign two new clinics this quarter",
    counts: "typed by hand",
    target_number: 2,
    so_far: 1,
    starts: day(-30),
    due: day(60),
  }),
];

/** Writes the named seed through the real entry points: RPCs as the owner, and invites. */
export async function seed(
  instance: Instance,
  name: SeedName,
  environmentId: string,
): Promise<SeedState> {
  const owner = await RpcConnection.open(originOf(instance), await ownerToken(instance));
  const people: Record<string, { personId: string; displayName: string }> = {
    owner: { personId: OWNER_PERSON, displayName: name === "empty" ? "Owner" : "Rhea Kapoor" },
  };
  const agents: Record<string, { agentId: string; name: string; ownerChatId: string }> = {};
  try {
    if (name === "empty")
      return { name, seededAt: new Date().toISOString(), people, agents, environmentId };
    await owner.call("avalon.people.setOwnerName", { orgId: ORG, displayName: "Rhea Kapoor" });
    const zone = daytimeZone();
    await owner.call("avalon.triggers.setTimeZone", { orgId: ORG, timeZone: zone, chosen: true });
    const profile = (await owner.call("avalon.work.companyProfile", { orgId: ORG })) as {
      rev: number;
    };
    await owner.call("avalon.work.setCompanyProfile", {
      orgId: ORG,
      rev: profile.rev,
      ...AMBERMILL_PROFILE,
    });
    for (const agent of AGENTS) {
      const created = (await owner.call("avalon.lead.create", {
        orgId: ORG,
        name: agent.name,
        domain: agent.domain,
        charter: agent.charter,
        model: SCRIPT_MODEL,
      })) as { agentId: string; ownerChatId: string };
      agents[agent.key] = {
        agentId: created.agentId,
        name: agent.name,
        ownerChatId: created.ownerChatId,
      };
    }
    await owner.call("avalon.org.setTeamAgent", { orgId: ORG, agentId: agents.chief!.agentId });
    for (const person of TEAM) {
      const invite = (await owner.call("avalon.people.createInvite", {
        orgId: ORG,
        displayName: person.name,
      })) as { secret: string };
      const accepted = await acceptInvite(instance, invite.secret, `avalon-verify ${person.key}`);
      writeSession(instance, person.key, accepted.accessToken);
      people[person.key] = { personId: accepted.person.personId, displayName: person.name };
      if ("access" in person)
        await owner.call("avalon.people.setAccess", {
          orgId: ORG,
          personId: accepted.person.personId,
          access: person.access,
        });
      if ("places" in person)
        await owner.call("avalon.people.setPlaces", {
          orgId: ORG,
          personId: accepted.person.personId,
          ...person.places,
        });
    }
    // Everyone works all day, so whether a message lands never depends on the hour a run starts.
    for (const [key, person] of Object.entries(people))
      await owner.call("avalon.people.updateProfile", {
        orgId: ORG,
        personId: person.personId,
        timeZone: zone,
        workHours: ALL_DAY,
        ...(key === "owner" ? {} : { roleTags: TEAM.find((one) => one.key === key)!.tags }),
      });

    const person = (key: string) => people[key]!.personId;
    await withStore(instance, `${day(0)}T10:00`, (store) =>
      liveStarters(store, OWNER_PERSON, [
        ...["dev", "zoya", "arjun"].flatMap((key): ReadonlyArray<SpaceRole> => [
          [person(key), "tasks", "team"],
          [person(key), "projects", "team"],
        ]),
        [person("zoya"), "clients", "sales"],
      ]),
    );
    const wrote = (await owner.call("avalon.engine.act", {
      orgId: ORG,
      requestId: "avalon-verify-lifecycle",
      commands: lifecycleRecords(person),
    })) as { _tag: string; say?: string; step?: number };
    if (wrote._tag !== "done")
      throw new VerifyError(
        `seed: records refused at step ${wrote.step}: ${wrote.say ?? wrote._tag}`,
      );
  } finally {
    owner.close();
  }
  return { name, seededAt: new Date().toISOString(), people, agents, environmentId };
}

// A check-in due at start-up answers in the owner's chat; an ask sent while it runs loses its turn to it.
async function leadIdle(instance: Instance, agent: string) {
  const { agentId } = agentOf(instance, agent);
  const db = database(instance);
  try {
    const busy = db.prepare(
      `SELECT (SELECT count(*) FROM avalon_events WHERE agent_id = ? AND state IN ('queued', 'claimed'))
        + (SELECT count(*) FROM avalon_wakeups WHERE agent_id = ? AND status = 'running') AS n`,
    );
    let quietMs = 0;
    for (let waitedMs = 0; waitedMs < 60_000 && quietMs < 2_000; waitedMs += 250) {
      quietMs = (busy.get(agentId, agentId) as { n: number }).n === 0 ? quietMs + 250 : 0;
      await sleep(250);
    }
  } finally {
    db.close();
  }
}

/** What needs a running lead loop: a doc written by an agent through its real tool. */
export async function seedTurns(instance: Instance, name: SeedName) {
  if (name === "empty") return;
  await leadIdle(instance, "chief");
  const [doc] = await runTurn(instance, {
    agent: "chief",
    person: "owner",
    calls: [
      {
        name: "doc_create",
        arguments: {
          title: "Lumen Grove booking app: brief",
          kind: "spec",
          client: "Lumen Grove Clinics",
          sourceEventId: "$event",
          body: "## Goal\nPatients book, move and cancel clinic appointments from their phone.\n\n## Scope\nBooking flow, reminders by SMS, a staff view.\n",
        },
      },
    ],
    reply: "Wrote the brief.",
  });
  const response = doc?.response as {
    result?: { isError?: boolean; content?: ReadonlyArray<{ text?: string }> };
  };
  if (response?.result === undefined || response.result.isError === true)
    throw new VerifyError(`seed: doc_create failed: ${JSON.stringify(doc).slice(0, 300)}`);
}
