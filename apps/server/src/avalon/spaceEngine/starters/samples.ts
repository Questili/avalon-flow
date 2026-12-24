import { addDays } from "../../dayText.ts";
import type { Def } from "../lang.ts";

/** The invented people of the sample company. */
export const SAMPLE_PEOPLE: ReadonlyMap<string, string> = new Map([
  ["amara", "Amara Nwosu"],
  ["tomas", "Tomás Herrera"],
  ["yuki", "Yuki Tanabe"],
  ["leila", "Leila Haddad"],
]);
export const SAMPLE_OWNER = "amara";

/**
 * One invented company as it stands on `today`, for looking at a ready-made Space before adding it.
 * Every ready-made Space shows the part of it that it keeps. The definitions' own examples are the
 * checker's cases and read like it; this never reaches the checker or a company's records.
 */
export const sampleStory = (today: string): NonNullable<Def["examples"]>[number] => {
  const on = (days: number) => addDays(today, days);
  const at = (days: number, time: string) => `${on(days)}T${time}`;
  const month = today.slice(0, 7);
  const monthStarts = `${month}-01`;
  const monthEnds = addDays(`${addDays(monthStarts, 31).slice(0, 7)}-01`, -1);
  return {
    say: "A design studio and the people it works with.",
    today,
    me: SAMPLE_OWNER,
    steps: [
      { add: "clients", as: "kestrel", with: { name: "Kestrel Coffee", looks_after: "amara" } },
      { add: "clients", as: "moana", with: { name: "Moana Surf School", looks_after: "tomas" } },
      { add: "clients", as: "baobab", with: { name: "Baobab Logistics", looks_after: "leila" } },
      { add: "clients", as: "zielinska", with: { name: "Zielińska Prints" } },
      {
        add: "clients",
        as: "fjordlys",
        with: { name: "Fjordlys Hotel", prospect: "yes", looks_after: "tomas" },
      },
      { add: "clients", as: "paperbark", with: { name: "Paperbark Supplies", type: "vendor" } },
      {
        add: "contacts",
        as: "ruben",
        with: { name: "Rubén Salas", client: "kestrel", job: "Founder", billing: "yes" },
      },
      {
        add: "contacts",
        as: "hana",
        with: { name: "Hana Kealoha", client: "moana", job: "Manager" },
      },
      {
        add: "contacts",
        as: "kofi",
        with: { name: "Kofi Mensah", client: "baobab", job: "Operations" },
      },
      {
        add: "touches",
        with: {
          client: "kestrel",
          contact: "ruben",
          how: "call",
          at: at(-2, "10:30"),
          note: "Happy with the new labels",
        },
      },
      {
        add: "touches",
        with: { client: "moana", contact: "hana", how: "meeting", at: at(-6, "15:00") },
      },
      {
        add: "touches",
        with: { client: "baobab", contact: "kofi", how: "email", at: at(-33, "09:15") },
      },
      { add: "touches", with: { client: "fjordlys", how: "call", at: at(-1, "11:00") } },
      {
        add: "projects",
        as: "labels",
        with: {
          name: "Coffee bag labels",
          client: "kestrel",
          lead: "yuki",
          people: ["amara", "yuki"],
          target: on(12),
        },
      },
      {
        add: "projects",
        as: "booking",
        with: {
          name: "Lesson booking site",
          client: "moana",
          lead: "tomas",
          people: ["tomas", "leila"],
          target: on(40),
        },
      },
      {
        add: "projects",
        as: "vans",
        with: { name: "Van lettering", client: "baobab", lead: "leila", target: on(25) },
      },
      {
        add: "milestones",
        as: "proofs",
        with: { name: "Print proofs", project: "labels", due: on(3), looks_after: "yuki" },
      },
      {
        add: "milestones",
        with: { name: "First pages to try", project: "booking", due: on(14), looks_after: "tomas" },
      },
      {
        add: "tasks",
        as: "colours",
        with: {
          what: "Send the label colours to print",
          owner: "yuki",
          due: today,
          project: "labels",
        },
      },
      {
        add: "tasks",
        as: "photos",
        with: {
          what: "Choose photos for the lesson pages",
          owner: "amara",
          due: on(2),
          project: "booking",
        },
      },
      {
        add: "tasks",
        as: "van_sizes",
        with: { what: "Measure the new vans", owner: "leila", due: on(4), project: "vans" },
      },
      {
        add: "tasks",
        with: { what: "Book the studio for the team day", owner: "amara", due: on(6) },
      },
      { move: "photos", by: "start" },
      {
        add: "deals",
        as: "rooms",
        with: {
          name: "Room signs and menus",
          client: "fjordlys",
          value: 6400,
          expected: on(18),
          keeper: "tomas",
        },
      },
      {
        add: "deals",
        as: "refresh",
        with: {
          name: "Yearly calendar",
          client: "zielinska",
          value: 1800,
          expected: on(30),
          keeper: "amara",
        },
      },
      { move: "rooms", by: "to_proposal" },
      {
        add: "invoices",
        as: "first",
        with: { what: "Label design", client: "kestrel", typed_total: 2400, due: on(-5) },
      },
      { move: "first", by: "issue", with: { issued: on(-20) } },
      {
        add: "invoices",
        as: "second",
        with: { what: "Booking site, first half", client: "moana", typed_total: 3200, due: on(9) },
      },
      { move: "second", by: "issue", with: { issued: on(-5) } },
      {
        add: "payments",
        as: "part",
        with: { invoice: "second", how: "money received", amount: 1000, paid_on: on(-1) },
      },
      {
        add: "invoices",
        as: "third",
        with: { what: "Van lettering", client: "baobab", typed_total: 1500, due: on(20) },
      },
      {
        add: "quotes",
        as: "signs",
        with: { what: "Room signs and menus", client: "fjordlys", typed_total: 6400 },
      },
      { move: "signs", by: "send", with: { dated: on(-1), valid_until: on(29) } },
      {
        add: "expenses",
        as: "paper",
        with: {
          what: "Sample paper",
          supplier: "paperbark",
          category: "office",
          amount: 180,
          bought: on(-4),
          due: on(10),
        },
      },
      {
        add: "expenses",
        as: "train",
        with: {
          what: "Train to the harbour",
          category: "travel",
          amount: 64,
          bought: on(-6),
          funded_by: "tomas",
          payback: "owed",
        },
      },
      {
        add: "expenses",
        as: "rent",
        with: { what: "Studio rent", category: "rent", amount: 900, bought: on(-3), due: on(-3) },
      },
      {
        add: "money_out",
        as: "rent_paid",
        with: { expense: "rent", how: "company paid", amount: 900, paid_on: on(-3) },
      },
      {
        add: "subscriptions",
        with: { what: "Design software", amount: 55, cycle: "monthly", renews: on(8) },
      },
      {
        add: "accounts",
        as: "main",
        with: {
          name: "Everyday account",
          last_digits: "4417",
          opening: 5000,
          opened_on: on(-31),
        },
      },
      {
        add: "statements",
        as: "latest",
        with: { account: "main", starts: on(-30), ends: today, opening: 5000, closing: 5100 },
      },
      {
        add: "bank_lines",
        as: "rent_line",
        with: {
          statement: "latest",
          day: on(-3),
          what: "Studio rent",
          direction: "out",
          amount: 900,
        },
      },
      {
        add: "bank_lines",
        as: "moana_line",
        with: {
          statement: "latest",
          day: on(-1),
          what: "Moana Surf School",
          direction: "in",
          amount: 1000,
        },
      },
      { move: "latest", by: "confirm" },
      { add: "explanations", with: { line: "rent_line", money_out: "rent_paid" } },
      {
        add: "budgets",
        with: { category: "travel", limit: 400, month: monthStarts, month_ends: monthEnds },
      },
      {
        add: "goals",
        with: {
          what: "Finish four projects",
          counts: "projects done",
          target_number: 4,
          starts: on(-45),
          due: on(45),
          looks_after: "amara",
        },
      },
      {
        add: "dates",
        with: {
          what: "Renew the studio insurance",
          sort: "renewal",
          due: on(16),
          looks_after: "leila",
        },
      },
      {
        add: "numbers",
        as: "newsletter",
        with: {
          name: "Newsletter readers",
          unit: "people",
          check_every: "week",
          looks_after: "yuki",
        },
      },
      { add: "readings", with: { number: "newsletter", at: at(-9, "09:00"), value: 1240 } },
      { add: "readings", with: { number: "newsletter", at: at(-2, "09:00"), value: 1310 } },
    ],
  };
};
