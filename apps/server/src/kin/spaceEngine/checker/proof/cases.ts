// cases.ts: tiny invented businesses, some sound, some with one planted fault, each with bounds small enough to try everything.
import type { Bounds } from "./reference.ts";

export type Case = {
  readonly name: string;
  /** What is wrong with it, or why it is right. */
  readonly why: string;
  readonly spaces: ReadonlyArray<string>;
  /** The version that is live, with records in it. */
  readonly before?: ReadonlyArray<string>;
  /** Examples its author wrote because the checker asked for one. The rest are in examples.json, drafted by the checker's own drafter. */
  readonly stories?: string;
  readonly bounds: Bounds;
  /** Every fault there is, as "law place". None for a sound one. */
  readonly faults: ReadonlyArray<string>;
  /** A known gap, and the reason for it. Take the line out once the checker does better. */
  readonly gap?: {
    readonly is: "missed" | "unnamed" | "unfinished" | "false alarm" | "on the card";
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
      is: "unfinished",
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
      is: "unfinished",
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
      is: "unfinished",
      because:
        "Past 64 combinations of one new record only every pair of answers is tried, and none of them is all three.",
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
      is: "unfinished",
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
      is: "unfinished",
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
      is: "unfinished",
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
      is: "unfinished",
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
  {
    name: "three_tests",
    why: "Three separate posted tests together, one bad in each way, close the pool for good. Any two of them don't.",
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
    values:
      dirty: "count(tests where colour = 'd' and smell = 'a' and acid = 'a')"
      foul: "count(tests where colour = 'a' and smell = 'd' and acid = 'a')"
      sour: "count(tests where colour = 'a' and smell = 'a' and acid = 'd')"
    rules:
      safe: { say: "It failed in every way.", is: "stage = 'shut' or dirty = 0 or foul = 0 or sour = 0" }
    done: "stage = 'open'"
  tests:
    posted: true
    title: colour
    fields:
      pool: { type: link, to: pools, need: true }
      colour: { type: choice, of: [a, b, c, d], need: true }
      smell: { type: choice, of: [a, b, c, d], need: true }
      acid: { type: choice, of: [a, b, c, d], need: true }
    same: [pool, colour, smell, acid]`,
    ],
    stories: `
- say: Failing in every way keeps the pool shut.
  today: 2026-12-22
  steps:
    - { add: pools, as: p, with: { name: Lido } }
    - { add: tests, with: { pool: p, colour: d, smell: a, acid: a } }
    - { add: tests, with: { pool: p, colour: a, smell: d, acid: a } }
    - { expect: { p.dirty: 1, p.foul: 1, p.sour: 0 } }
    - { add: tests, with: { pool: p, colour: a, smell: a, acid: d } }
    - { expect: { p.sour: 1, p.done: false } }
    - { refuse: { move: p, by: start }, because: safe }`,
    bounds: {
      most: { pools: 1, tests: 3 },
      room: 0,
      values: { "tests.colour": ["a", "d"], "tests.smell": ["a", "d"], "tests.acid": ["a", "d"] },
    },
    faults: ["finish kinds.pools.stages.shut"],
  },
  {
    name: "minibus",
    why: "Two grown-ups and two children fill a minibus past what it may carry, and nobody can get off.",
    spaces: [
      `
space: bus
name: Bus
kinds:
  buses:
    title: name
    fields: { name: { type: text, need: true } }
    stages: { waiting: {}, back: {} }
    moves: { drive: { from: [waiting], to: back } }
    rules:
      mix: { say: "Two of each is one too many.", is: "stage = 'waiting' or count(adults) < 2 or count(children) < 2" }
    done: "stage = 'back'"
  adults:
    title: name
    fields: { bus: { type: link, to: buses, need: true, part: true }, name: { type: text, need: true } }
  children:
    title: name
    fields: { bus: { type: link, to: buses, need: true, part: true }, name: { type: text, need: true } }`,
    ],
    stories: `
- say: Two of each can't leave.
  today: 2026-12-22
  steps:
    - { add: buses, as: b, with: { name: Red } }
    - { add: adults, with: { bus: b, name: Ann } }
    - { add: adults, with: { bus: b, name: Bo } }
    - { add: children, with: { bus: b, name: Cy } }
    - { add: children, with: { bus: b, name: Di } }
    - { refuse: { move: b, by: drive }, because: mix }
- say: Two and one can.
  today: 2026-12-22
  steps:
    - { add: buses, as: b, with: { name: Red } }
    - { add: adults, with: { bus: b, name: Ann } }
    - { add: adults, with: { bus: b, name: Bo } }
    - { add: children, with: { bus: b, name: Cy } }
    - { move: b, by: drive }
- say: One and two can.
  today: 2026-12-22
  steps:
    - { add: buses, as: b, with: { name: Red } }
    - { add: adults, with: { bus: b, name: Ann } }
    - { add: children, with: { bus: b, name: Bo } }
    - { add: children, with: { bus: b, name: Cy } }
    - { move: b, by: drive }`,
    bounds: { most: { buses: 1, adults: 2, children: 2 }, room: 0 },
    faults: ["finish kinds.buses.stages.waiting"],
    gap: {
      is: "unfinished",
      because: "When two kinds may both be several, each is tried with only one of the other.",
    },
  },
  {
    name: "guest_house",
    why: "Two days pass: a guest arrives after the first day and, once the second is over, can never leave.",
    spaces: [
      `
space: house
name: House
kinds:
  guests:
    title: arrives
    fields: { arrives: { type: date, need: true }, leaves: { type: date, need: true } }
    stages: { booked: { locks: true }, here: { locks: true }, gone: { locks: true } }
    moves:
      arrive: { from: [booked], to: here, only_if: { say: "Not yet.", is: "today > arrives and today <= leaves" } }
      cancel: { from: [booked], to: gone }
      leave: { from: [here], to: gone, only_if: { say: "The stay was over.", is: "today <= leaves" } }
    done: "stage = 'gone'"`,
    ],
    bounds: { most: { guests: 1 }, days: 3 },
    faults: ["finish kinds.guests.stages.here"],
    gap: {
      is: "unnamed",
      because:
        "It asks for an example of leaving too late, and an example has one day only, so none can be written. The stuck guest isn't mentioned.",
    },
  },
  {
    name: "seed_order",
    why: "Two of three choices together, on a record that is locked from its first moment.",
    spaces: [
      `
space: seeds
name: Seeds
kinds:
  orders:
    title: plant
    fields:
      plant: { type: choice, of: [a, b, c, d, e], need: true }
      soil: { type: choice, of: [a, b, c, d, e], need: true }
      pot: { type: choice, of: [a, b, c], need: true }
    stages: { asked: { locks: true }, sent: { locks: true } }
    moves: { send: { from: [asked], to: sent } }
    rules:
      grows: { say: "That plant dies in that soil.", is: "stage = 'asked' or plant != 'e' or soil != 'e' or pot = 'a'" }
    done: "stage = 'sent'"`,
    ],
    stories: `
- say: What would die isn't sent.
  today: 2026-12-22
  steps:
    - { add: orders, as: o, with: { plant: e, soil: e, pot: b } }
    - { refuse: { move: o, by: send }, because: grows }`,
    bounds: { most: { orders: 1 } },
    faults: ["finish kinds.orders.stages.asked"],
    gap: {
      is: "unfinished",
      because:
        "Past 64 combinations a record that isn't posted is tried with one choice changed at a time. Edits make up the rest, and this one is locked.",
    },
  },
  {
    name: "quiet_room",
    why: "A refusal tells someone that a record they can't open is in the way. The card says it may.",
    spaces: [
      `
space: rooms
name: Rooms
kinds:
  bookings:
    title: "for"
    fields:
      for: { type: person, need: true, start: "me" }
      hour: { type: choice, of: [nine, ten], need: true }
    unique: [hour]
roles:
  guest:
    bookings: { see: "for = me", show: all, do: [add] }`,
    ],
    stories: `
- say: One booking an hour.
  today: 2026-12-22
  steps:
    - { add: bookings, as: b, with: { for: ana, hour: nine } }
    - { refuse: { add: bookings, with: { for: ben, hour: nine } }, because: unique }`,
    bounds: { most: { bookings: 2 } },
    faults: ["told roles.guest.bookings.unique"],
    gap: {
      is: "on the card",
      because:
        "Meant so: a unique hour has to be refused, and the owner reads that before publishing.",
    },
  },
  {
    name: "two_hats",
    why: "Sound: one person holds two roles, each with its own records.",
    spaces: [
      `
space: farm
name: Farm
kinds:
  fields:
    title: name
    fields: { name: { type: text, need: true }, keeper: { type: person, need: true } }
    values: { sacks: "count(loads)" }
  loads:
    title: driver
    fields: { field: { type: link, to: fields, need: true }, driver: { type: person, need: true } }
roles:
  grower:
    fields: { see: "keeper = me", show: all, do: [edit] }
  driver:
    fields: { see: all, show: [name] }
    loads: { see: "driver = me", show: all, do: [add] }`,
    ],
    stories: `
- say: A load is counted on its field.
  today: 2026-12-22
  steps:
    - { add: fields, as: north, with: { name: North, keeper: ana } }
    - { add: loads, with: { field: north, driver: ben } }
    - { expect: { north.sacks: 1 } }`,
    bounds: { most: { fields: 2, loads: 1 } },
    faults: [],
    gap: {
      is: "unfinished",
      because: "Sound, but two loads were never tried together, so it can't be called checked.",
    },
  },
  {
    name: "raffle",
    why: "The laws one at a time: a ticket entered twice counts twice, one with no day is in no month, and nobody is named to draw it.",
    spaces: [
      `
space: raffle
name: Raffle
kinds:
  draws:
    title: name
    fields: { name: { type: text, need: true }, drawer: { type: person } }
    stages: { ready: {}, drawn: {} }
    moves: { draw: { from: [ready], to: drawn } }
    done: "stage = 'drawn'"
    waits: { on: drawer }
  tickets:
    posted: true
    title: amount
    fields: { amount: { type: money, need: true }, sold_on: { type: date } }
figures: { sold: "sum(tickets.amount on sold_on)" }`,
    ],
    bounds: { most: { draws: 1, tickets: 1 }, values: { "tickets.amount": [100] } },
    faults: ["alike kinds.tickets.same", "holder kinds.draws.waits", "period figures.raffle__sold"],
  },
  {
    name: "new_question",
    why: "Sound: the next version needs a level on every class, and the live ones without it can be filled in.",
    before: [
      `
space: studio
name: Studio
kinds:
  classes:
    title: name
    fields: { name: { type: text, need: true } }
    stages: { open: {}, over: {} }
    moves: { end: { from: [open], to: over } }
    done: "stage = 'over'"`,
    ],
    spaces: [
      `
space: studio
name: Studio
kinds:
  classes:
    title: name
    fields: { name: { type: text, need: true }, level: { type: choice, of: [first, next], need: true } }
    stages: { open: {}, over: {} }
    moves: { end: { from: [open], to: over } }
    done: "stage = 'over'"`,
    ],
    bounds: { most: { classes: 1 } },
    faults: [],
  },
  {
    name: "guest_house_long_stay",
    why: "The same where the author can show both refusals: the last day passes while a guest is in the house.",
    spaces: [
      `
space: house
name: House
kinds:
  guests:
    title: arrives
    fields: { arrives: { type: date, need: true }, leaves: { type: date, need: true } }
    stages: { booked: { locks: true }, here: { locks: true }, gone: { locks: true } }
    moves:
      arrive: { from: [booked], to: here, only_if: { say: "Not yet.", is: "today > arrives" } }
      leave: { from: [here], to: gone, only_if: { say: "The stay was over.", is: "today <= leaves" } }
    rules:
      nights: { say: "Stay two nights or more.", is: "leaves > arrives + 1" }
    done: "stage = 'gone'"`,
    ],
    stories: `
- say: A guest who stayed on can't leave.
  today: 2026-12-22
  steps:
    - { add: guests, as: late, with: { arrives: 2026-12-10, leaves: 2026-12-21 } }
    - { move: late, by: arrive }
    - { refuse: { move: late, by: leave }, because: only_if }
- say: On the last day they can.
  today: 2026-12-22
  steps:
    - { add: guests, as: g, with: { arrives: 2026-12-10, leaves: 2026-12-22 } }
    - { move: g, by: arrive }
    - { move: g, by: leave }
- say: Nobody arrives before the day after.
  today: 2026-12-22
  steps:
    - { add: guests, as: g, with: { arrives: 2026-12-22, leaves: 2026-12-24 } }
    - { refuse: { move: g, by: arrive }, because: only_if }`,
    bounds: {
      most: { guests: 1 },
      days: 3,
      values: { "guests.arrives": ["2026-12-22"], "guests.leaves": ["2026-12-23", "2026-12-24"] },
    },
    faults: ["finish kinds.guests.stages.booked", "finish kinds.guests.stages.here"],
    gap: {
      is: "missed",
      because: "The day changes once in a world, never twice.",
    },
  },
  {
    name: "torn_books",
    why: "The next version lends no torn books and calls none finished. The torn ones out now can never be finished.",
    before: [
      `
space: library
name: Library
kinds:
  loans:
    title: state
    fields: { state: { type: choice, of: [fine, torn], need: true } }
    stages: { out: { locks: true }, back: { locks: true } }
    moves: { give_back: { from: [out], to: back } }
    done: "stage = 'back'"`,
    ],
    spaces: [
      `
space: library
name: Library
kinds:
  loans:
    title: state
    fields: { state: { type: choice, of: [fine, torn], need: true } }
    only_if: { say: "We lend no torn books.", is: "state = 'fine'" }
    stages: { out: { locks: true }, back: { locks: true } }
    moves: { give_back: { from: [out], to: back } }
    done: "stage = 'back' and state = 'fine'"`,
    ],
    bounds: { most: { loans: 1 } },
    faults: ["finish kinds.loans.stages.back", "finish kinds.loans.stages.out"],
    gap: {
      is: "missed",
      because:
        "Live records are made from what the old version reads, so a choice only the new version reads never varies.",
    },
  },
  {
    name: "garden",
    why: "Two choices together: every garden is finished after two visits, but nobody may visit a large one on clay.",
    spaces: [
      `
space: gardens
name: Gardens
kinds:
  gardens:
    title: soil
    fields:
      soil: { type: choice, of: [sand, loam, peat, chalk, clay], need: true }
      size: { type: choice, of: [small, middling, large], need: true }
    stages: { ours: { locks: true } }
    done: "count(visits) >= 2"
  visits:
    title: garden
    fields: { garden: { type: link, to: gardens, need: true } }
    rules:
      reach: { say: "We can't work there.", is: "garden.soil != 'clay' or garden.size != 'large'" }`,
    ],
    stories: `
- say: Nobody visits a large garden on clay.
  today: 2026-12-22
  steps:
    - { add: gardens, as: g, with: { soil: clay, size: large } }
    - { expect: { g.done: false } }
    - { refuse: { add: visits, with: { garden: g } }, because: reach }
- say: Two visits finish one.
  today: 2026-12-22
  steps:
    - { add: gardens, as: g, with: { soil: clay, size: small } }
    - { add: visits, with: { garden: g } }
    - { add: visits, with: { garden: g } }
    - { expect: { g.done: true } }`,
    bounds: { most: { gardens: 1, visits: 1 }, room: 1 },
    faults: ["finish kinds.gardens.stages.ours"],
  },
  {
    name: "same_rule_name",
    why: "Two linked Spaces each have a rule called in_time. The crew's can never refuse anything.",
    spaces: [
      `
space: ferry
name: Ferry
kinds:
  trips:
    title: name
    fields: { name: { type: text, need: true }, hours: { type: number, places: 0, need: true } }
    rules:
      in_time: { say: "It has to be back the same day.", is: "hours <= 9" }`,
      `
space: crew
name: Crew
uses: { trips: {} }
kinds:
  shifts:
    title: trip
    fields: { trip: { type: link, to: trips, need: true } }
    rules:
      in_time: { say: "That trip is too long for one shift.", is: "trip.hours <= 9" }`,
    ],
    stories: `
- say: A trip of ten hours isn't taken on.
  today: 2026-12-22
  steps:
    - { refuse: { add: trips, with: { name: Far, hours: 10 } }, because: in_time }`,
    bounds: { most: { trips: 1, shifts: 1 } },
    faults: ["dead kinds.shifts.rules.in_time"],
    gap: {
      is: "missed",
      because:
        "An example that shows one rule refusing counts for every rule of that name in the company.",
    },
  },
  {
    name: "empty_shelf",
    why: "Sound: a shelf is taken down once it is empty, and a jar can always be moved to a new shelf.",
    spaces: [
      `
space: larder
name: Larder
kinds:
  shelves:
    title: name
    fields: { name: { type: text, need: true } }
    stages: { up: {}, down: {} }
    moves: { take_down: { from: [up], to: down } }
    rules:
      empty: { say: "Move its jars first.", is: "stage = 'up' or count(jars) = 0" }
    done: "stage = 'down'"
  jars:
    title: name
    fields: { shelf: { type: link, to: shelves, need: true }, name: { type: text, need: true } }`,
    ],
    bounds: { most: { shelves: 2, jars: 1 } },
    faults: [],
    gap: {
      is: "false alarm",
      because:
        "Looking for a way to finish, it never adds a second record of a kind that links to nothing.",
    },
  },
  {
    name: "rowing_boat",
    why: "Two sailors in different seats fill a boat that may leave with one, and nobody can get out.",
    spaces: [
      `
space: rowing
name: Rowing
kinds:
  boats:
    title: name
    fields: { name: { type: text, need: true } }
    stages: { ashore: {}, back: {} }
    moves: { row: { from: [ashore], to: back } }
    rules:
      one: { say: "It takes one.", is: "stage = 'ashore' or count(sailors) <= 1" }
    done: "stage = 'back'"
  sailors:
    title: seat
    fields: { boat: { type: link, to: boats, need: true, part: true }, seat: { type: choice, of: [front, rear], need: true } }
    unique: [boat, seat]`,
    ],
    stories: `
- say: Two can't leave, and one seat is one sailor's.
  today: 2026-12-22
  steps:
    - { add: boats, as: b, with: { name: Wren } }
    - { add: sailors, with: { boat: b, seat: front } }
    - { refuse: { add: sailors, with: { boat: b, seat: front } }, because: unique }
    - { add: sailors, with: { boat: b, seat: rear } }
    - { refuse: { move: b, by: row }, because: one }
- say: One can.
  today: 2026-12-22
  steps:
    - { add: boats, as: b, with: { name: Wren } }
    - { add: sailors, with: { boat: b, seat: front } }
    - { move: b, by: row }`,
    bounds: { most: { boats: 1, sailors: 2 }, room: 0 },
    faults: ["finish kinds.boats.stages.ashore"],
    gap: {
      is: "unfinished",
      because:
        "A choice that only unique reads never varies, so the second sailor always clashes with the first.",
    },
  },
  {
    name: "phase_out",
    why: "Sound: the next version holds no more orders, and keeps the way out for those held now.",
    before: [
      `
space: orders
name: Orders
kinds:
  orders:
    title: what
    fields: { what: { type: text, need: true } }
    stages: { new: {}, held: {}, sent: {} }
    moves: { hold: { from: [new], to: held }, release: { from: [held], to: sent }, send: { from: [new], to: sent } }
    done: "stage = 'sent'"`,
    ],
    spaces: [
      `
space: orders
name: Orders
kinds:
  orders:
    title: what
    fields: { what: { type: text, need: true } }
    stages: { new: {}, held: {}, sent: {} }
    moves: { release: { from: [held], to: sent }, send: { from: [new], to: sent } }
    done: "stage = 'sent'"`,
    ],
    bounds: { most: { orders: 1 } },
    faults: [],
    gap: {
      is: "false alarm",
      because:
        "Whether a move is of use is judged from new records only. It also asks for an example at a stage no example can reach.",
    },
  },
  {
    name: "night_shift",
    why: "Sound: a shift is closed with the day it was worked, which has to be over.",
    spaces: [
      `
space: nights
name: Nights
kinds:
  shifts:
    title: place
    fields: { place: { type: text, need: true }, worked_on: { type: date } }
    stages: { planned: { locks: true }, closed: {} }
    moves: { close: { from: [planned], to: closed, asks: [worked_on], only_if: { say: "That night isn't over.", is: "worked_on < today" } } }
    done: "stage = 'closed'"`,
    ],
    bounds: { most: { shifts: 1 }, days: 1 },
    faults: [],
    gap: {
      is: "false alarm",
      because:
        "A move that asks for a day is given today or the first of next month, never a day that is over.",
    },
  },
];
