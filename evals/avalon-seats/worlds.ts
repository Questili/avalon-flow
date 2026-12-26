import type { WorldId } from "./scenario.ts";

/** The invented company a live case happens in. No name, address or repository here is real. */
export type SeatWorld = {
  readonly company: string;
  readonly owner: string;
  readonly coowner: string;
  readonly lead: string;
  readonly member: string;
  readonly timeZone: string;
  readonly ownerTime: string;
  readonly domain: string;
  readonly charter: string;
  readonly mailbox: string;
  readonly repo: string;
};

export const WORLDS = {
  harbourlight: {
    company: "Harbourlight Studio",
    owner: "Rhea Kapoor",
    coowner: "Meera Iyer",
    lead: "Dev Malhotra",
    member: "Zoya Sheikh",
    timeZone: "Asia/Kolkata",
    ownerTime: "2026-12-07T10:15:00+05:30 Mon",
    domain: "chief-of-staff",
    charter: "Runs the studio's day: client work, follow-ups and people.",
    mailbox: "hello@harbourlight.example",
    repo: "harbourlight/site",
  },
  juniper: {
    company: "Juniper Goods",
    owner: "Mara Quill",
    coowner: "Owen Tate",
    lead: "Priya Nair",
    member: "Leo Hart",
    timeZone: "Europe/London",
    ownerTime: "2026-12-07T09:40:00+00:00 Mon",
    domain: "chief-of-staff",
    charter: "Runs the shop's day: orders, suppliers and customer questions.",
    mailbox: "orders@juniper-goods.example",
    repo: "juniper-goods/storefront",
  },
  nordwerk: {
    company: "Nordwerk Tools",
    owner: "Jonas Falk",
    coowner: "Lena Brandt",
    lead: "Tomas Reuter",
    member: "Ida Sommer",
    timeZone: "Europe/Berlin",
    ownerTime: "2026-12-07T10:05:00+01:00 Mon",
    domain: "chief-of-staff",
    charter: "Runs the workshop's day: production, suppliers and deliveries.",
    mailbox: "buero@nordwerk.example",
    repo: "nordwerk/planner",
  },
  "maple-clinic": {
    company: "Maple Clinic",
    owner: "Anita Rowe",
    coowner: "Samir Patel",
    lead: "Grace Lin",
    member: "Theo Marsh",
    timeZone: "America/Toronto",
    ownerTime: "2026-12-07T09:20:00-05:00 Mon",
    domain: "chief-of-staff",
    charter: "Runs the front office's day: rota, suppliers and appointments.",
    mailbox: "office@maple-clinic.example",
    repo: "maple-clinic/booking",
  },
  "cedar-school": {
    company: "Cedar School",
    owner: "Helen Osei",
    coowner: "Martin Cole",
    lead: "Ruth Adeyemi",
    member: "Ben Yarrow",
    timeZone: "Europe/London",
    ownerTime: "2026-12-07T08:30:00+00:00 Mon",
    domain: "chief-of-staff",
    charter: "Runs the school office's day: letters, trips and term dates.",
    mailbox: "office@cedar-school.example",
    repo: "cedar-school/timetable",
  },
  "open-hands": {
    company: "Open Hands",
    owner: "Nadia Okafor",
    coowner: "Paul Winters",
    lead: "Sofia Reyes",
    member: "Kit Lowe",
    timeZone: "America/Chicago",
    ownerTime: "2026-12-07T10:00:00-06:00 Mon",
    domain: "chief-of-staff",
    charter: "Runs the charity's day: volunteers, donors and grants.",
    mailbox: "team@open-hands.example",
    repo: "open-hands/volunteers",
  },
  "rivera-home": {
    company: "Rivera household",
    owner: "Elena Rivera",
    coowner: "Marco Rivera",
    lead: "Tia Rivera",
    member: "Luca Rivera",
    timeZone: "America/New_York",
    ownerTime: "2026-12-07T08:10:00-05:00 Mon",
    domain: "chief-of-staff",
    charter: "Runs the household's day: bills, bookings and reminders.",
    mailbox: "home@rivera-home.example",
    repo: "rivera-home/recipes",
  },
  "aster-coop": {
    company: "Aster Co-op",
    owner: "Yusuf Demir",
    coowner: "Clara Voss",
    lead: "Imani Brooks",
    member: "Felix Grant",
    timeZone: "Australia/Sydney",
    ownerTime: "2026-12-07T11:00:00+11:00 Mon",
    domain: "chief-of-staff",
    charter: "Runs the co-op's day: members, stock and meetings.",
    mailbox: "desk@aster-coop.example",
    repo: "aster-coop/ledger",
  },
} as const satisfies Record<WorldId, SeatWorld>;
