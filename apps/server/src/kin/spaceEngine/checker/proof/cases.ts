// cases.ts: tiny invented businesses, some sound, some with one planted fault, each with bounds small enough to try everything.
import type { Bounds } from "./reference.ts";

export type Case = {
  readonly name: string;
  /** What is wrong with it, or why it is right. */
  readonly why: string;
  readonly spaces: ReadonlyArray<string>;
  /** Examples its author wrote because the checker asked for one. The rest are in examples.json, drafted by the checker's own drafter. */
  readonly stories?: string;
  readonly bounds: Bounds;
  /** Every fault there is, as "law place". None for a sound one. */
  readonly faults: ReadonlyArray<string>;
  /** A known gap, and the reason for it. Take the line out once the checker does better. */
  readonly gap?: {
    readonly is: "missed" | "false alarm";
    readonly because: string;
  };
};

const TRIP = `
  trips:
    title: name
    fields:
      name: { type: text, need: true }
      slot: { type: choice, of: [early, late], need: true }
    stages: { planned: {}, sailed: {} }
    moves: { sail: { from: [planned], to: sailed } }
    done: "stage = 'sailed'"`;
const bound = (kind: string, slot: string) => `
  ${kind}:
    title: trip
    fields: { trip: { type: link, to: trips, need: true } }
    stages: { set: { locks: true } }
    rules:
      ${kind}_time: { say: "It is booked for the ${slot} trip.", is: "trip.stage = 'planned' or trip.slot = '${slot}'" }`;

export const CASES: ReadonlyArray<Case> = [
  {
    name: "kennel",
    why: "Sound: a stay is paid in parts and ends when the dog goes home.",
    spaces: [
      `
space: kennel
name: Kennel
kinds:
  stays:
    title: dog
    fields: { dog: { type: text, need: true } }
    stages: { booked: {}, here: {}, home: {} }
    moves: { arrive: { from: [booked], to: here }, leave: { from: [here], to: home } }
    done: "stage = 'home'"
  payments:
    posted: true
    title: amount
    fields: { stay: { type: link, to: stays, need: true }, amount: { type: money, need: true } }
    same: [stay, amount]
figures: { taken: "sum(payments.amount)" }`,
    ],
    bounds: { most: { stays: 1, payments: 2 }, values: { "payments.amount": [100, 200] } },
    faults: [],
  },
  {
    name: "ferry_sound",
    why: "Sound: another Space books a crew that works early only, and the trip can still be moved to early.",
    spaces: [
      `
space: ferry
name: Ferry
kinds:${TRIP}`,
      `
space: crew
name: Crew
uses: { trips: {} }
kinds:${bound("shifts", "early")}`,
    ],
    bounds: { most: { trips: 1, shifts: 1 } },
    faults: [],
  },
  {
    name: "lost_parcel",
    why: "A plain dead end: nothing leaves the lost stage, and lost isn't finished.",
    spaces: [
      `
space: parcels
name: Parcels
kinds:
  parcels:
    title: to
    fields: { to: { type: text, need: true } }
    stages: { sent: {}, lost: {}, arrived: {} }
    moves: { lose: { from: [sent], to: lost }, arrive: { from: [sent], to: arrived } }
    done: "stage = 'arrived'"`,
    ],
    bounds: { most: { parcels: 1 } },
    faults: ["finish kinds.parcels.stages.lost"],
  },
  {
    name: "wedding_cake",
    why: "Three choices together: a large cream cake under fondant can be ordered and never baked.",
    spaces: [
      `
space: cakes
name: Cakes
kinds:
  cakes:
    title: "for"
    fields:
      for: { type: text, need: true }
      size: { type: choice, of: [small, large], need: true }
      filling: { type: choice, of: [jam, cream], need: true }
      icing: { type: choice, of: [butter, fondant], need: true }
    stages: { asked: {}, ordered: { locks: true }, baked: { locks: true } }
    moves: { order: { from: [asked], to: ordered }, bake: { from: [ordered], to: baked } }
    rules:
      melts: { say: "Cream under fondant melts in a large cake.", is: "stage != 'baked' or size = 'small' or filling = 'jam' or icing = 'butter'" }
    done: "stage = 'baked'"`,
    ],
    bounds: { most: { cakes: 1 } },
    faults: ["finish kinds.cakes.stages.ordered"],
  },
  {
    name: "ferry_two_bookings",
    why: "Three records together: a crew booked for the early trip and fuel booked for the late one, on one trip.",
    spaces: [
      `
space: ferry
name: Ferry
kinds:${TRIP}${bound("shifts", "early")}${bound("refuels", "late")}`,
    ],
    bounds: { most: { trips: 1, shifts: 1, refuels: 1 }, room: 0 },
    faults: ["finish kinds.trips.stages.planned"],
    gap: {
      is: "missed",
      because:
        "Each kind is tried with what its own rules read, so two kinds whose rules read a third never meet.",
    },
  },
  {
    name: "ferry_two_spaces",
    why: "The same, with crew and fuel each in a Space that is right on its own.",
    spaces: [
      `
space: ferry
name: Ferry
kinds:${TRIP}`,
      `
space: crew
name: Crew
uses: { trips: {} }
kinds:${bound("shifts", "early")}`,
      `
space: fuel
name: Fuel
uses: { trips: {} }
kinds:${bound("refuels", "late")}`,
    ],
    bounds: { most: { trips: 1, shifts: 1, refuels: 1 }, room: 0 },
    faults: ["finish kinds.trips.stages.planned"],
    gap: {
      is: "missed",
      because: "The same: the crew's Space and the fuel's Space are never tried in one world.",
    },
  },
  {
    name: "one_space_blocks_another",
    why: "Two linked Spaces: the crew's Space lets nobody sail at all once a shift is booked.",
    spaces: [
      `
space: ferry
name: Ferry
kinds:${TRIP}`,
      `
space: crew
name: Crew
uses: { trips: {} }
kinds:
  shifts:
    title: trip
    fields: { trip: { type: link, to: trips, need: true } }
    stages: { set: { locks: true } }
    rules:
      ashore: { say: "The crew is still ashore.", is: "trip.stage = 'planned'" }`,
    ],
    bounds: { most: { trips: 1, shifts: 1 }, room: 0 },
    faults: ["finish kinds.trips.stages.planned"],
  },
  {
    name: "water_test",
    why: "Three answers together on one posted test close the pool for good.",
    spaces: [
      `
space: pool
name: Pool
kinds:
  pools:
    title: name
    fields: { name: { type: text, need: true } }
    stages: { shut: {}, open: {} }
    moves: { start: { from: [shut], to: open } }
    rules:
      safe: { say: "A test failed on everything.", is: "stage = 'shut' or count(tests where colour = 'e' and smell = 'e' and acid = 'e') = 0" }
    done: "stage = 'open'"
  tests:
    posted: true
    title: colour
    fields:
      pool: { type: link, to: pools, need: true }
      colour: { type: choice, of: [a, b, c, d, e], need: true }
      smell: { type: choice, of: [a, b, c, d, e], need: true }
      acid: { type: choice, of: [a, b, c, d, e], need: true }
    same: [pool, colour, smell, acid]`,
    ],
    stories: `
- say: A test that failed on everything keeps the pool shut.
  today: 2026-12-22
  steps:
    - { add: pools, as: p, with: { name: Lido } }
    - { expect: { p.done: false } }
    - { add: tests, with: { pool: p, colour: e, smell: e, acid: e } }
    - { refuse: { move: p, by: start }, because: safe }`,
    bounds: { most: { pools: 1, tests: 1 }, room: 0 },
    faults: ["finish kinds.pools.stages.shut"],
    gap: {
      is: "missed",
      because:
        "Past 64 combinations of one new record only every pair of answers is tried, and the report doesn't say so.",
    },
  },
  {
    name: "raft",
    why: "Four riders may board a raft that carries three, and nobody can get off.",
    spaces: [
      `
space: rafts
name: Rafts
kinds:
  rafts:
    title: name
    fields: { name: { type: text, need: true } }
    stages: { ashore: {}, back: {} }
    moves: { ride: { from: [ashore], to: back } }
    rules:
      room: { say: "It carries three.", is: "stage = 'ashore' or count(riders) <= 3" }
    done: "stage = 'back'"
  riders:
    title: name
    fields: { raft: { type: link, to: rafts, need: true, part: true }, name: { type: text, need: true } }`,
    ],
    stories: `
- say: A raft with four on it doesn't leave.
  today: 2026-12-22
  steps:
    - { add: rafts, as: r, with: { name: Otter } }
    - { add: riders, with: { raft: r, name: Ann } }
    - { add: riders, with: { raft: r, name: Bo } }
    - { add: riders, with: { raft: r, name: Cy } }
    - { add: riders, with: { raft: r, name: Di } }
    - { refuse: { move: r, by: ride }, because: room }
- say: Three may go.
  today: 2026-12-22
  steps:
    - { add: rafts, as: r, with: { name: Otter } }
    - { add: riders, with: { raft: r, name: Ann } }
    - { add: riders, with: { raft: r, name: Bo } }
    - { add: riders, with: { raft: r, name: Cy } }
    - { move: r, by: ride }`,
    bounds: { most: { rafts: 1, riders: 4 }, room: 0 },
    faults: ["finish kinds.rafts.stages.ashore"],
    gap: {
      is: "missed",
      because: "No world holds more than two of a kind, whatever number a rule names.",
    },
  },
  {
    name: "locker",
    why: "Two people: a locker one person took and another pays for can never be given back.",
    spaces: [
      `
space: lockers
name: Lockers
kinds:
  lockers:
    title: holder
    fields: { holder: { type: person, need: true }, payer: { type: person, need: true } }
    stages: { taken: { locks: true }, given_back: { locks: true } }
    moves: { give_back: { from: [taken], to: given_back } }
    rules:
      own: { say: "Only its holder can have paid.", is: "stage = 'taken' or holder = payer" }
    done: "stage = 'given_back'"`,
    ],
    stories: `
- say: Someone else's payment doesn't give a locker back.
  today: 2026-12-22
  steps:
    - { add: lockers, as: l, with: { holder: ana, payer: ben } }
    - { refuse: { move: l, by: give_back }, because: own }`,
    bounds: { most: { lockers: 1 } },
    faults: ["finish kinds.lockers.stages.taken"],
    gap: {
      is: "missed",
      because: "Outside the look at roles, every record is given to one and the same person.",
    },
  },
  {
    name: "freight",
    why: "The third of three weight limits: over 50 kilos is taken in and can never leave.",
    spaces: [
      `
space: freight
name: Freight
kinds:
  crates:
    title: kilos
    fields: { kilos: { type: number, places: 0, need: true } }
    stages: { held: { locks: true }, left: { locks: true } }
    moves: { leave: { from: [held], to: left } }
    values: { by: "if(kilos <= 5, 'bike', if(kilos <= 20, 'van', if(kilos <= 50, 'truck', 'nothing')))" }
    rules:
      carried: { say: "Nothing we have carries this.", is: "stage = 'held' or by != 'nothing'" }
    done: "stage = 'left'"`,
    ],
    stories: `
- say: Nothing carries 51 kilos.
  today: 2026-12-22
  steps:
    - { add: crates, as: big, with: { kilos: 51 } }
    - { expect: { big.by: nothing } }
    - { refuse: { move: big, by: leave }, because: carried }
- say: A truck carries 50.
  today: 2026-12-22
  steps:
    - { add: crates, as: big, with: { kilos: 50 } }
    - { expect: { big.by: truck } }
    - { move: big, by: leave }`,
    bounds: { most: { crates: 1 } },
    faults: ["finish kinds.crates.stages.held"],
    gap: {
      is: "missed",
      because:
        "Only the four smallest edges of an amount are tried, so a third limit is never reached.",
    },
  },
  {
    name: "waiting_list",
    why: "A role that opens only its own guests is told how many others there are, by the number the app fills in.",
    spaces: [
      `
space: tables
name: Tables
kinds:
  evenings:
    title: name
    fields: { name: { type: text, need: true } }
    values: { waiting: "count(guests)" }
  guests:
    title: host
    fields:
      evening: { type: link, to: evenings, need: true }
      host: { type: person, need: true, start: "me" }
      before_them: { type: number, places: 0, auto: true, start: "evening.waiting" }
roles:
  host:
    evenings: { see: all, show: [name], do: [] }
    guests: { see: "host = me", show: all, do: [add] }`,
    ],
    stories: `
- say: The second guest is told one is before them.
  today: 2026-12-22
  steps:
    - { add: evenings, as: friday, with: { name: Friday } }
    - { expect: { friday.waiting: 0 } }
    - { add: guests, as: first, with: { evening: friday, host: ana } }
    - { add: guests, as: second, with: { evening: friday, host: ben } }
    - { expect: { second.before_them: 1, friday.waiting: 2 } }`,
    bounds: { most: { evenings: 1, guests: 2 } },
    faults: ["told roles.host.guests.before_them"],
    gap: {
      is: "missed",
      because:
        "Only yes or no is compared for a role, not what the app fills in on the record it adds.",
    },
  },
  {
    name: "market_stall",
    why: "Posted takings leave a figure when the stall shuts.",
    spaces: [
      `
space: market
name: Market
kinds:
  stalls:
    title: name
    fields: { name: { type: text, need: true } }
    stages: { trading: {}, shut: {} }
    moves: { shut: { from: [trading], to: shut } }
    done: "stage = 'shut'"
  sales:
    posted: true
    title: amount
    fields: { stall: { type: link, to: stalls, need: true }, amount: { type: money, need: true } }
    same: [stall, amount]
figures: { takings: "sum(sales.amount where stall.stage = 'trading')" }`,
    ],
    bounds: { most: { stalls: 1, sales: 1 }, values: { "sales.amount": [100] } },
    faults: ["posted figures.market__takings"],
  },
  {
    name: "two_signatures",
    why: "Sound: a second person signs, which needs two people to be tried.",
    spaces: [
      `
space: safe
name: Safe
kinds:
  openings:
    title: asked_by
    fields: { asked_by: { type: person, need: true }, signed_by: { type: person } }
    stages: { asked: {}, opened: {} }
    moves: { open: { from: [asked], to: opened } }
    rules:
      two: { say: "Someone else has to sign.", is: "stage = 'asked' or (not blank(signed_by) and signed_by != asked_by)" }
    done: "stage = 'opened'"`,
    ],
    bounds: { most: { openings: 1 } },
    faults: [],
    gap: {
      is: "false alarm",
      because: "Outside the look at roles there is only one person, so nobody else can sign.",
    },
  },
  {
    name: "matching_pair",
    why: "Sound: two choices that must match are changed in one edit.",
    spaces: [
      `
space: frames
name: Frames
kinds:
  frames:
    title: wood
    fields:
      wood: { type: choice, of: [oak, pine], need: true }
      stain: { type: choice, of: [oak, pine], need: true }
    stages: { cut: {}, hung: {} }
    moves: { hang: { from: [cut], to: hung } }
    rules:
      match: { say: "The stain matches the wood.", is: "(wood = 'oak' and stain = 'oak') or (wood = 'pine' and stain = 'pine')" }
      oak_only: { say: "We hang oak only.", is: "stage = 'cut' or wood = 'oak'" }
    done: "stage = 'hung'"`,
    ],
    bounds: { most: { frames: 1 } },
    faults: [],
    gap: {
      is: "false alarm",
      because:
        "An edit changes one field at a time, so two that must match can never be changed together.",
    },
  },
  {
    name: "needed_later",
    why: "Sound: a field is needed at the last stage, no formula reads it, and anybody can fill it in first.",
    spaces: [
      `
space: repairs
name: Repairs
kinds:
  repairs:
    title: what
    fields: { what: { type: text, need: true }, found: { type: text, need_at: [fixed] } }
    stages: { broken: {}, fixed: {} }
    moves: { fix: { from: [broken], to: fixed } }
    done: "stage = 'fixed'"`,
    ],
    bounds: { most: { repairs: 1 } },
    faults: [],
    gap: {
      is: "false alarm",
      because: "A field no formula reads is never filled in, even when a stage needs it.",
    },
  },
];
