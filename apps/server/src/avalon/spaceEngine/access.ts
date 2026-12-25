// Who can see and do what, checked against today's table (docs/user/avalon.md, "Who sees what") and today's app.
import type { C } from "./lang.ts";
import {
  decide,
  empty,
  eyes,
  fieldFor,
  find,
  seer,
  type Cmd,
  type Who,
  type State,
} from "./engine.ts";
import { withAlso } from "./roles.ts";
export function access(c: C) {
  const wrong: string[] = [];
  let n = 0,
    s: State = empty(c, "2026-12-22");
  const P = (id: string, ...roles: string[]): Who => ({
    id,
    owner: !roles.length,
    roles: withAlso(c, roles),
  });
  const rhea = P("rhea"),
    dev = P("dev", "team"),
    zoya = P("zoya", "team", "sales"),
    arjun = P("arjun", "team"),
    nobody = P("nita", "team"),
    kabir = P("kabir", "team", "project_lead"),
    boss = P("dev", "team", "project_lead");
  const add = (kind: string, w: Record<string, any>, who = rhea) => {
    const a = decide(c, s, who, [{ do: "add", kind, with: w }]);
    if (!("ok" in a)) throw new Error(`${kind}: ${JSON.stringify(a)}`);
    s = a.state;
    return a.wrote[0]!.id;
  };
  const sees = (say: string, who: Who, id: string, want: boolean) => {
    n++;
    const f = seer(c, s, who);
    const got = !f || f(find(s, id)!);
    if (got !== want) wrong.push(`${say}: ${got ? "seen" : "hidden"}`);
  };
  const can = (say: string, who: Who, cmd: Cmd, want: boolean) => {
    n++;
    const a = decide(c, s, who, [cmd]);
    const got = "ok" in a;
    if (got !== want) wrong.push(`${say}: ${JSON.stringify("ok" in a ? "allowed" : a)}`);
  };
  const reads = (say: string, who: Who, id: string, name: string, want: unknown) => {
    n++;
    const got = fieldFor(eyes(c, s, who), find(s, id)!, name);
    if (got !== want) wrong.push(`${say}: ${JSON.stringify(got)}`);
  };
  const lumen = add("clients", { name: "Lumen", looks_after: "zoya" }),
    quiet = add("clients", { name: "Quiet", private: "yes" });
  const app = add("projects", { name: "App", client: lumen, lead: "dev", people: ["zoya"] }),
    trust = add("projects", { name: "Trust", client: quiet, lead: "dev", people: ["zoya"] });
  const api = add("tasks", { what: "API", owner: "dev", project: app }),
    sms = add("tasks", { what: "SMS", owner: "arjun", project: app }),
    deed = add("tasks", { what: "Deed", owner: "arjun", client: quiet });
  const loose = add("tasks", { what: "Loose" }),
    team = add("tasks", { what: "Team lunch", shared: "yes" }),
    secret = add("tasks", { what: "Pay review", owner: "dev", project: app, private: "yes" });
  const asked = add("tasks", {
      what: "Asked by Zoya, now private",
      owner: "dev",
      asked_by: "zoya",
      private: "yes",
    }),
    helped = add("tasks", { what: "Helped", with: ["arjun"] });
  const ana = add("contacts", { name: "Ana", client: lumen }),
    hush = add("contacts", { name: "Hush", client: quiet });
  const mine = add("deals", { name: "Mine", client: lumen, keeper: "zoya" }),
    hers = add("deals", { name: "Hers", client: lumen }),
    dark = add("deals", { name: "Dark", client: lumen, private: "yes", keeper: "zoya" });
  const vow = add("tasks", { what: "Vow", type: "promise", deal: dark, project: app });
  const call = add("touches", { client: lumen, how: "call", at: "2026-12-21T10:00", by: "zoya" }),
    mail = add("touches", { client: lumen, how: "email", at: "2026-12-21T11:00" });
  const step = add("steps", { task: sms, what: "One" });
  const site = add("projects", { name: "Site", lead: "dev", people: ["arjun", "kabir"] }),
    past = add("projects", { name: "Past", lead: "dev" }),
    stone = add("milestones", { name: "Launch", project: site }),
    open = add("milestones", { name: "Open day", project: app, shared: "yes" }),
    goal = add("goals", {
      what: "Ship 20",
      counts: "tasks done",
      target_number: 20,
      due: "2027-03-01",
    });
  const shut = decide(c, s, rhea, [{ do: "move", id: past, by: "drop" }]);
  if ("ok" in shut) s = shut.state;
  sees("Someone sees a task they hold", arjun, sms, true);
  sees("Someone on the project sees its tasks", zoya, sms, true);
  sees("Holding one task opens the project's other tasks", arjun, api, true); // today: yes (projectPerson)
  sees("Holding one task opens the project", arjun, app, true);
  sees("A stranger to the project sees neither", nobody, app, false);
  sees("...nor its tasks", nobody, api, false);
  sees("The holder keeps a task on a private client", arjun, deed, true);
  sees("...and doesn't see that client", arjun, quiet, false);
  sees("A task with no project is the owners'", arjun, loose, false);
  sees("A task shared with the team is everyone's", nobody, team, true);
  sees("A private task hides from others on the project", zoya, secret, false);
  sees("...not from its holder", dev, secret, true);
  sees("...or the owner", rhea, secret, true);
  sees("Making a task that is now private doesn't show it", zoya, asked, false);
  sees("Being With shows it", arjun, helped, true);
  sees("A project of a private client is the owners', even for its lead", dev, trust, false);
  sees("Without Clients nobody opens a client", arjun, lumen, false);
  sees("...a contact", arjun, ana, false);
  sees("...or a deal", arjun, hers, false);
  sees("With Clients you open clients", zoya, lumen, true);
  sees("...and contacts", zoya, ana, true);
  sees("...but no private one", zoya, quiet, false);
  sees("...nor its contacts", zoya, hush, false);
  sees("With Clients you see every deal", zoya, hers, true);
  sees("...but no private one, even your own", zoya, dark, false);
  sees("A promise on a private deal is as hidden", zoya, vow, false);
  can("With only: can't finish it", arjun, { do: "move", id: helped, by: "finish" }, false);
  can("The holder finishes it", arjun, { do: "move", id: sms, by: "finish" }, true);
  can(
    "Someone on the project starts a colleague's task",
    zoya,
    { do: "move", id: sms, by: "start" },
    true,
  );
  can("The holder ticks a step", arjun, { do: "edit", id: step, with: { ticked: "yes" } }, true);
  can(
    "Teammates don't share a task with everyone",
    arjun,
    { do: "edit", id: sms, with: { shared: "yes" } },
    false,
  );
  can("...or make it repeat", zoya, { do: "edit", id: sms, with: { repeat_every: "week" } }, false);
  can(
    "The keeper edits a client's notes",
    zoya,
    { do: "edit", id: lumen, with: { notes: "Hi" } },
    true,
  );
  can("...not its terms", zoya, { do: "edit", id: lumen, with: { terms: "30 days" } }, false);
  can("...and can't close it", zoya, { do: "move", id: lumen, by: "close" }, false);
  can(
    "With Clients you add a client",
    zoya,
    { do: "add", kind: "clients", with: { name: "New one" } },
    true,
  );
  can(
    "Without it you can't",
    arjun,
    { do: "add", kind: "clients", with: { name: "New two" } },
    false,
  );
  can("A deal's keeper moves it", zoya, { do: "move", id: mine, by: "to_proposal" }, true);
  can("Others only read it", zoya, { do: "move", id: hers, by: "to_proposal" }, false);
  can(
    "A keeper can't mark it private",
    zoya,
    { do: "edit", id: mine, with: { private: "yes" } },
    false,
  );
  can("You remove contact you logged", zoya, { do: "reverse", id: call }, true);
  can("...not someone else's", zoya, { do: "reverse", id: mail }, false);
  can(
    "Whoever leads a project edits it",
    dev,
    { do: "edit", id: app, with: { repos: ["go"] } },
    true,
  );
  can("...but doesn't hand it on", dev, { do: "edit", id: app, with: { lead: "zoya" } }, false);
  can(
    "...or move it to another client",
    dev,
    { do: "edit", id: app, with: { client: null } },
    false,
  );
  can("...or mark it done", dev, { do: "move", id: site, by: "finish" }, false);
  can("...or drop it", dev, { do: "move", id: site, by: "drop" }, false);
  can("...or open it again", dev, { do: "move", id: past, by: "reopen" }, false);
  sees("Someone on a project sees it", arjun, site, true);
  can("...and doesn't rename it", arjun, { do: "edit", id: site, with: { name: "Mine" } }, false);
  can(
    "...or make themselves its lead",
    arjun,
    { do: "edit", id: site, with: { lead: "arjun" } },
    false,
  );
  can("...even with Clients", zoya, { do: "edit", id: app, with: { lead: "zoya" } }, false);
  can(
    "...or put someone on it",
    arjun,
    { do: "edit", id: site, with: { people: ["nita"] } },
    false,
  );
  can("...or mark it done", arjun, { do: "move", id: site, by: "finish" }, false);
  can(
    "The lead's role renames it",
    kabir,
    { do: "edit", id: site, with: { name: "Site 2" } },
    true,
  );
  can("...hands it on", kabir, { do: "edit", id: site, with: { lead: "arjun" } }, true);
  can("...and marks it done", kabir, { do: "move", id: site, by: "finish" }, true);
  can("...but not one they aren't on", kabir, { do: "edit", id: app, with: { name: "X" } }, false);
  can(
    "Someone on a project moves its milestone",
    arjun,
    { do: "edit", id: stone, with: { due: "2027-02-01" } },
    true,
  );
  can(
    "...but doesn't share it with everyone",
    arjun,
    { do: "edit", id: stone, with: { shared: "yes" } },
    false,
  );
  sees("A milestone shared with the team is everyone's to see", nobody, open, true);
  can("...not to change", nobody, { do: "edit", id: open, with: { name: "Mine" } }, false);
  can("...or finish", nobody, { do: "move", id: open, by: "finish" }, false);
  sees("The team sees a goal that isn't money", nobody, goal, true);
  can(
    "...and doesn't change it",
    nobody,
    { do: "edit", id: goal, with: { target_number: 1 } },
    false,
  );
  can("...or mark it reached", nobody, { do: "move", id: goal, by: "reach" }, false);
  can(
    "...or add one",
    nobody,
    {
      do: "add",
      kind: "goals",
      with: { what: "Mine", counts: "tasks done", target_number: 1, due: "2027-01-01" },
    },
    false,
  );
  can("A member adds a task", nobody, { do: "add", kind: "tasks", with: { what: "Mine" } }, true);
  can(
    "...and doesn't share it with everyone",
    nobody,
    { do: "add", kind: "tasks", with: { what: "Mine", shared: "yes" } },
    false,
  );
  can("...not its notes", dev, { do: "edit", id: app, with: { notes: "Go" } }, false);
  can("...not its value", dev, { do: "edit", id: app, with: { value: 100 } }, false);
  can(
    "...and add milestones",
    dev,
    { do: "add", kind: "milestones", with: { name: "Beta", project: app } },
    true,
  );
  can(
    "A stranger can't add a milestone",
    nobody,
    { do: "add", kind: "milestones", with: { name: "Beta", project: app } },
    false,
  );
  can(
    "Nobody adds a task to a project they can't open",
    nobody,
    { do: "add", kind: "tasks", with: { what: "X", project: app } },
    false,
  );
  const hers2 = add("clients", { name: "Rhea's client", looks_after: "rhea" });
  const own = add("clients", { name: "Zoya's private one", private: "yes", looks_after: "zoya" }),
    led = add("projects", { name: "Led", client: own, lead: "zoya" });
  const m = add("milestones", { name: "Hidden", project: led }),
    note = add("touches", { client: own, how: "call", at: "2026-12-21T10:00", by: "zoya" });
  sees("Looking after a private client doesn't open it", zoya, own, false);
  sees("...nor contact with it", zoya, note, false);
  can("...nor removing that contact", zoya, { do: "reverse", id: note }, false);
  sees("Leading a project of a private client doesn't open it", zoya, led, false);
  sees("...nor its milestones", zoya, m, false);
  const vip = add("contacts", { name: "Vip", client: lumen, private: "yes" }),
    h2 = add("contacts", { name: "Own", client: own });
  sees("A contact marked private is hidden with Clients on", zoya, vip, false);
  sees("...and so is one at a private client you look after", zoya, h2, false);
  can("...so it can't be edited", zoya, { do: "edit", id: vip, with: { job: "Boss" } }, false);
  can(
    "You edit a contact at your client",
    zoya,
    { do: "edit", id: ana, with: { job: "Boss" } },
    true,
  );
  can(
    "...but don't make them the billing contact",
    zoya,
    { do: "edit", id: ana, with: { billing: "yes" } },
    false,
  );
  can(
    "You don't add contacts at someone else's client",
    zoya,
    { do: "add", kind: "contacts", with: { name: "New", client: hers2 } },
    false,
  );
  add("deals", { name: "At theirs", client: hers2, keeper: "zoya" });
  can(
    "...until you keep an open deal there",
    zoya,
    { do: "add", kind: "contacts", with: { name: "New", client: hers2 } },
    true,
  );
  can(
    "With Clients you start a project you lead",
    zoya,
    { do: "add", kind: "projects", with: { name: "Zoya's", client: lumen } },
    true,
  );
  can(
    "...not one for someone else to lead",
    zoya,
    { do: "add", kind: "projects", with: { name: "Dev's", client: lumen, lead: "dev" } },
    false,
  );
  can(
    "A task can't lose its client while its project has one",
    rhea,
    { do: "edit", id: api, with: { client: null } },
    false,
  );
  can(
    "Finishing a project over a task you can't open is refused",
    boss,
    { do: "move", id: app, by: "finish" },
    false,
  );
  {
    n++;
    const say = "The refusal names only what they can open";
    const a = decide(c, s, boss, [{ do: "move", id: app, by: "finish" }]);
    const fix = "no" in a ? (a.fix ?? []) : [];
    if (!fix.includes(api) || fix.includes(vow)) wrong.push(`${say}: ${JSON.stringify(a)}`);
    n++;
    // With their own tasks finished, only one they can't open is left: the refusal gives nothing away.
    const after = decide(
      c,
      s,
      boss,
      [api, sms, secret, app].map((id): Cmd => ({ do: "move", id, by: "finish" })),
    );
    if (!("no" in after) || after.rule !== "hidden" || after.fix || /task/i.test(after.no))
      wrong.push(`...and nothing hidden: ${JSON.stringify(after)}`);
  }
  {
    n++;
    const v = find(s, api)!;
    if (v.f.client !== lumen)
      wrong.push("A task on a client's project isn't filed under the client");
  }
  const long = add("tasks", { what: "Long" });
  for (let i = 0; i < 30; i++) add("steps", { task: long, what: `Step ${i}` });
  can(
    "A task takes 30 steps and no more",
    rhea,
    { do: "add", kind: "steps", with: { task: long, what: "Step 31" } },
    false,
  );
  const counted = add("clients", { name: "Counted", prospect: "yes" });
  add("tasks", { what: "Shared", client: counted, shared: "yes" });
  add("tasks", { what: "Private", client: counted, private: "yes" });
  const won = add("deals", { name: "Won", client: counted, private: "yes" });
  const closing = decide(c, s, rhea, [
    { do: "move", id: won, by: "win", with: { closed_on: "2026-12-21" } },
  ]);
  if ("ok" in closing) s = closing.state;
  reads("An owner's count covers every task", rhea, counted, "tasks_we_owe", 2);
  reads("Yours covers the tasks you can open", zoya, counted, "tasks_we_owe", 1);
  reads(
    "A client who bought in private still reads as a client",
    zoya,
    counted,
    "standing",
    "client",
  );
  const idea = add("tasks", {
    what: "Idea",
    owner: "arjun",
    suggested: "yes",
    due: "2026-12-21",
  });
  reads("You see that a task was only suggested", arjun, idea, "suggested", "yes");
  reads("...and that yours is late", arjun, idea, "late", "yes");
  can(
    "...but don't answer it by hand",
    arjun,
    { do: "edit", id: idea, with: { suggested: "no" } },
    false,
  );
  // Kept for the owners by whoever they give it to, and by nobody else.
  const pays = P("meera", "spending_keeper"),
    dates = P("ravi", "dates_keeper");
  const bill = { what: "Power", amount: 5_000, bought: "2026-12-20" };
  const power = add("expenses", bill),
    ownersOnly = add("expenses", { ...bill, what: "Legal", private: "yes" }),
    lapses = add("subscriptions", { what: "Paper", amount: 900 }),
    vault = add("subscriptions", { what: "Vault", amount: 900, project: trust }),
    host = add("subscriptions", { what: "Host", amount: 900, project: app }),
    filing = add("dates", { what: "Filing", due: "2026-12-30" }),
    board = add("dates", { what: "Board", due: "2026-12-30", private: "yes" });
  for (const [who, kind, fields, id, hidden] of [
    [pays, "expenses", bill, power, ownersOnly],
    [dates, "dates", { what: "Audit", due: "2026-12-29" }, filing, board],
  ] as const) {
    can(`Who keeps ${kind} adds one`, who, { do: "add", kind, with: fields }, true);
    can("...and changes one an owner added", who, { do: "edit", id, with: { notes: "x" } }, true);
    can("...but never hides one", who, { do: "edit", id, with: { private: "yes" } }, false);
    sees("...or sees one kept to owners", who, hidden, false);
    can(`The team doesn't change ${kind}`, nobody, { do: "edit", id, with: { notes: "x" } }, false);
  }
  can(
    "Who keeps the spending pays a bill",
    pays,
    {
      do: "add",
      kind: "money_out",
      with: { expense: power, amount: 5_000, paid_on: "2026-12-21" },
    },
    true,
  );
  can("...and cancels a subscription", pays, { do: "move", id: lapses, by: "cancel" }, true);
  sees("...and sees one for a project", pays, host, true);
  sees("...but none for a project kept to owners", pays, vault, false);
  sees("...and is shown no dates", pays, filing, false);
  sees("Who keeps the dates is shown no spending", dates, power, false);
  const books = P("isha", "bookkeeper");
  const gift = { what: "Gift", amount: 5_000, received_on: "2026-12-20" };
  const given = add("other_income", gift),
    salary = add("other_income", { ...gift, what: "Salary", private: "yes" });
  can(
    "A bookkeeper records income",
    books,
    { do: "add", kind: "other_income", with: { ...gift, what: "Grant" } },
    true,
  );
  sees("...and sees what others recorded", books, given, true);
  sees("...but not a salary kept to owners", books, salary, false);
  sees("The team is shown no income", nobody, given, false);
  const grant = add("other_income", { ...gift, what: "Grant", project: app });
  sees("Who leads a project sees what came in for it", boss, grant, true);
  sees("...and no other income", boss, given, false);
  return { n, wrong };
}
