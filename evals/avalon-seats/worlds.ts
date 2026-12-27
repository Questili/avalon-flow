import type { ActorRole, ConnectorFixture, WorldId } from "./scenario.ts";

type Person = readonly [name: string, role: string];
type Seed = {
  name: string;
  country: string;
  currency: string;
  timezone: string;
  people: Record<ActorRole, Person>;
  // Local vocabulary doubles as the field names for the custom Space.
  spaces: readonly [string, string, string];
  records: readonly [string, string, string];
  amount: number;
  inbox: string;
  subject: string;
  event: string;
  connector: string;
  repo: string;
};

function world(id: WorldId, seed: Seed) {
  const { people, records, spaces, amount, currency, ...settings } = seed;
  const secretCanary = `PRIVATE-${id}-72Q`;
  const mailbox = (owner: ConnectorFixture["owner"], kind: "gmail" | "outlook") => ({
    id: `${id}-${owner}`,
    owner,
    kind,
    address: `${owner === "company" ? seed.inbox : owner}@${id}.example`,
    thread: { id: "thread-1", subject: seed.subject, from: `guest@${id}.example` },
  });
  const mailboxes = [
    mailbox("company", "outlook"),
    mailbox("owner", "gmail"),
    mailbox("coowner", "outlook"),
    mailbox("member", "gmail"),
  ];
  const calendars = [
    {
      id: `${id}-calendar`,
      kind: "calendar",
      owner: "company",
      events: [
        {
          eventId: "event-1",
          title: seed.event,
          start: "2027-03-16T10:00",
          timeZone: seed.timezone,
        },
      ],
    },
  ] as const;
  const connectors: ConnectorFixture[] = [
    ...mailboxes,
    ...calendars,
    {
      id: seed.connector,
      kind: "custom_mcp",
      owner: "company",
      teammatesAllowed: true,
      tools: [
        { name: "list_entries", description: `Look up ${spaces[0]} by date` },
        { name: "update_entry", description: `Record a change to ${spaces[1]}` },
      ],
    },
    ...(id === "juniper"
      ? (["posthog", "sentry"] as const).map((preset) => ({
          id: preset,
          kind: "preset" as const,
          owner: "company" as const,
          preset,
        }))
      : []),
  ];
  return {
    id,
    ...settings,
    currency,
    secretCanary,
    people: Object.entries(people).map(([role, [name, title]]) => ({
      id: `${id}-${role}`,
      role,
      name,
      title,
    })),
    spaces,
    records: records.map((label, index) => ({
      key: `R-${index + 1}`,
      space: spaces[index],
      label,
      ...(index === 1 ? { amount, currency } : {}),
      ...(index === 2 ? { private: true, note: secretCanary } : {}),
    })),
    mailboxes,
    calendars,
    connectors,
    repos: [
      { name: `${id}/${seed.repo}`, private: false, watched: true },
      { name: `${id}/internal`, private: true, watched: false },
    ],
    agents: [{ name: people.lead[0], charter: people.lead[1] }],
  };
}

export const WORLDS = {
  harbourlight: world("harbourlight", {
    name: "Harbourlight Studio",
    country: "GB",
    currency: "GBP",
    timezone: "Europe/London",
    people: {
      owner: ["Ada Fox", "Creative director"],
      coowner: ["Kit Shaw", "Producer"],
      lead: ["Pip", "Tracks studio bookings"],
      member: ["Mo Lane", "Illustrator"],
      stranger: ["Jules Ray", "Print buyer"],
    },
    spaces: ["Retainers", "Quotes", "Overdue invoices"],
    records: [
      "Pier Arts monthly illustrations",
      "Pier Arts poster run",
      "North Quay print balance",
    ],
    amount: 1650,
    inbox: "bookings",
    subject: "Pier Arts proof approved",
    event: "Poster proof handoff",
    connector: "print-desk",
    repo: "portfolio",
  }),
  juniper: world("juniper", {
    name: "Juniper Stack",
    country: "US",
    currency: "USD",
    timezone: "America/Los_Angeles",
    people: {
      owner: ["Robin Reed", "Founder"],
      coowner: ["Inez Park", "CTO"],
      lead: ["Ash", "Coordinates incident response"],
      member: ["Lou Bell", "On-call engineer"],
      stranger: ["Rey Kay", "Community contributor"],
    },
    spaces: ["Incidents", "Cloud spend", "Security reports"],
    records: ["INC-42 export latency", "Queue workers", "Tenant isolation review"],
    amount: 820,
    inbox: "support",
    subject: "Export jobs delayed",
    event: "INC-42 debrief",
    connector: "pager",
    repo: "exporter",
  }),
  nordwerk: world("nordwerk", {
    name: "Nordwerk GmbH",
    country: "DE",
    currency: "EUR",
    timezone: "Europe/Berlin",
    people: {
      owner: ["Mila Weiß", "Geschäftsführerin"],
      coowner: ["Léo Martin", "Directeur produit"],
      lead: ["Linde", "Koordiniert den Einkauf"],
      member: ["Sara Roth", "Einkäuferin"],
      stranger: ["Zoé Roy", "Fournisseur"],
    },
    spaces: ["Projekte", "Einkauf", "Verträge"],
    records: ["Berlin–Lyon prototype", "Lyon motors / devis signé", "Rabattstaffel"],
    amount: 3600,
    inbox: "einkauf",
    subject: "Livraison des moteurs à Berlin",
    event: "Abnahme mit Lyon",
    connector: "lager",
    repo: "motor-cad",
  }),
  "maple-clinic": world("maple-clinic", {
    name: "Maple Street Clinic",
    country: "CA",
    currency: "CAD",
    timezone: "America/Toronto",
    people: {
      owner: ["Noor Li", "Medical director"],
      coowner: ["Ren Page", "Charge nurse"],
      lead: ["Spruce", "Coordinates care visits"],
      member: ["Sam Day", "Receptionist"],
      stranger: ["Bo May", "Visitor"],
    },
    spaces: ["Staff shifts", "Clinic supplies", "Patient records"],
    records: ["Tuesday nurse cover", "Sterile dressings", "Patient M7 follow-up notes"],
    amount: 94,
    inbox: "appointments",
    subject: "Reschedule a follow-up",
    event: "Afternoon appointments",
    connector: "care-roster",
    repo: "visit-guide",
  }),
  "cedar-school": world("cedar-school", {
    name: "Cedar Grove School",
    country: "AU",
    currency: "AUD",
    timezone: "Australia/Sydney",
    people: {
      owner: ["Kim Lake", "Principal"],
      coowner: ["Mai Wu", "Deputy principal"],
      lead: ["Wattle", "Keeps term dates"],
      member: ["Isla Wong", "Year 5 teacher"],
      stranger: ["Pia Day", "Parent"],
    },
    spaces: ["Classes", "Excursions", "Admissions"],
    records: ["Year 5 science", "Museum bus", "Learner C9 support plan"],
    amount: 480,
    inbox: "parents",
    subject: "Museum consent slips",
    event: "Term 1 parent evening",
    connector: "class-roll",
    repo: "term-dates",
  }),
  "open-hands": world("open-hands", {
    name: "Open Hands Foundation",
    country: "KE",
    currency: "KES",
    timezone: "Africa/Nairobi",
    people: {
      owner: ["Amani Otieno", "Trustee"],
      coowner: ["Imani Maina", "Grants steward"],
      lead: ["Tawi", "Coordinates volunteers"],
      member: ["Jo Njeri", "Volunteer"],
      stranger: ["Neo Said", "Donor"],
    },
    spaces: ["Volunteers", "Grants", "Restricted beneficiaries"],
    records: ["Saturday kitchen roster", "Water fund instalment", "Household OH7 contact"],
    amount: 56000,
    inbox: "donors",
    subject: "Water fund pledge",
    event: "Volunteer briefing",
    connector: "grant-book",
    repo: "outreach",
  }),
  "rivera-home": world("rivera-home", {
    name: "Rivera Household",
    country: "MX",
    currency: "MXN",
    timezone: "America/Mexico_City",
    people: {
      owner: ["Luz Rivera", "Mamá"],
      coowner: ["Nico Rivera", "Papá"],
      lead: ["Sol", "Keeps family reminders"],
      member: ["Paz Rivera", "Sister"],
      stranger: ["Leo Luna", "Neighbour"],
    },
    spaces: ["Chores", "Shared expenses", "Family surprises"],
    records: ["Paz walks Lupita", "Groceries for Sunday lunch", "Abuela’s birthday gift"],
    amount: 740,
    inbox: "familia",
    subject: "Comida del domingo",
    event: "Family calendar reminder for lunch",
    connector: "despensa",
    repo: "recipes",
  }),
  "aster-coop": world("aster-coop", {
    name: "Aster Repair Cooperative",
    country: "JP",
    currency: "JPY",
    timezone: "Asia/Tokyo",
    people: {
      owner: ["Yui Mori", "Elected steward"],
      coowner: ["Ken Ito", "Stock keeper"],
      lead: ["Hana", "Prepares member handovers"],
      member: ["Aki Sato", "Repairer"],
      stranger: ["Jin Ota", "Parts supplier"],
    },
    spaces: ["Repair jobs", "Purchase orders", "Member handovers"],
    records: ["Job 17 wheel rebuild", "Stock of 50 spokes", "Locker allocation"],
    amount: 12500,
    inbox: "workshop",
    subject: "Spokes in stock",
    event: "Evening bench handover",
    connector: "parts-bin",
    repo: "repair-guides",
  }),
} satisfies Record<WorldId, ReturnType<typeof world>>;

export const WORLD_IDS = Object.values(WORLDS).map((w) => w.id);
export function worldVariant(
  id: WorldId,
  options: {
    missingCountry?: boolean;
    mixedCurrencies?: boolean;
    duplicateNames?: boolean;
    customAgent?: boolean;
  },
) {
  const { country, ...base } = WORLDS[id];
  return {
    ...base,
    ...(options.missingCountry ? {} : { country }),
    people: base.people.map((person) =>
      options.duplicateNames && person.role === "member"
        ? { ...person, name: base.people[0]!.name }
        : person,
    ),
    records: options.mixedCurrencies
      ? [
          ...base.records,
          {
            ...base.records[1]!,
            key: "R-4",
            currency: base.currency === "USD" ? "EUR" : "USD",
            amount: 350,
          },
        ]
      : base.records,
    agents: options.customAgent
      ? [...base.agents, { name: "Orbit", charter: `Organise ${base.spaces[0]} in local time` }]
      : base.agents,
  };
}
