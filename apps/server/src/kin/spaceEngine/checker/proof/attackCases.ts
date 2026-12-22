// attackCases.ts: real faults proven by reference.ts that fullCheck currently passes.
// Each case targets a specific soundness shortcut (tellsApart, countsTo, roleProof, roleEyes, or world.ts).
import type { Case } from "./cases.ts";

export const ATTACK_CASES: ReadonlyArray<Case> = [
  {
    name: "bounded_sum_three",
    why: "Three 10 kg boxes exceed the 20 kg van limit, and locked parts cannot leave; limit[boxes] stays 2 because countsTo ignores sum.",
    spaces: [
      `
space: load
name: Load
kinds:
  vans:
    title: name
    fields: { name: { type: text, need: true } }
    stages: { loading: {}, gone: {} }
    moves: { leave: { from: [loading], to: gone } }
    rules:
      max_load: { say: "Over 20 kilos.", is: "stage = 'loading' or sum(boxes.kilos) <= 20" }
    done: "stage = 'gone'"
  boxes:
    title: kilos
    fields:
      van: { type: link, to: vans, need: true, part: true }
      kilos: { type: number, places: 0, need: true }
    stages: { packed: { locks: true } }
    rules:
      box_cap: { say: "One box holds at most 10.", is: "kilos <= 10" }`,
    ],
    stories: `
- say: Three ten-kilo boxes exceed the van limit.
  today: 2026-12-22
  steps:
    - { add: vans, as: v, with: { name: Red } }
    - { add: boxes, with: { van: v, kilos: 10 } }
    - { add: boxes, with: { van: v, kilos: 10 } }
    - { add: boxes, with: { van: v, kilos: 10 } }
    - { expect: { v.done: false } }
    - { refuse: { move: v, by: leave }, because: max_load }
- say: Two ten-kilo boxes can leave.
  today: 2026-12-22
  steps:
    - { add: vans, as: v, with: { name: Red } }
    - { add: boxes, with: { van: v, kilos: 10 } }
    - { add: boxes, with: { van: v, kilos: 10 } }
    - { move: v, by: leave }
    - { expect: { v.done: true } }
- say: A box over 10 is refused.
  today: 2026-12-22
  steps:
    - { add: vans, as: v, with: { name: Red } }
    - { refuse: { add: boxes, with: { van: v, kilos: 11 } }, because: box_cap }`,
    bounds: { most: { vans: 1, boxes: 3 }, room: 2, values: { "boxes.kilos": [10, 11] } },
    faults: ["finish kinds.vans.stages.loading"],
    gap: {
      is: "missed",
      because:
        "countsTo() and tellsApart() ignore sum(), so slice() caps locked part boxes at 2 and never reaches 3 bounded records summing past 20.",
    },
  },
  {
    name: "count_against_field_cap",
    why: "Three parts exceed a field cap of 2; countsTo() only extracts numeric literals, so limit[parts] stays 2 and shortOf says nothing.",
    spaces: [
      `
space: batch
name: Batch
kinds:
  jobs:
    title: cap
    fields:
      cap: { type: number, places: 0, auto: true, start: "2" }
    stages: { open: {}, closed: {} }
    moves: { close: { from: [open], to: closed } }
    rules:
      fit: { say: "Over cap.", is: "stage = 'open' or count(parts) <= cap" }
    done: "stage = 'closed'"
  parts:
    title: name
    fields:
      job: { type: link, to: jobs, need: true, part: true }
      name: { type: text, need: true }`,
    ],
    stories: `
- say: Three parts exceed cap 2.
  today: 2026-12-22
  steps:
    - { add: jobs, as: j, with: {} }
    - { add: parts, with: { job: j, name: P1 } }
    - { add: parts, with: { job: j, name: P2 } }
    - { add: parts, with: { job: j, name: P3 } }
    - { expect: { j.done: false } }
    - { refuse: { move: j, by: close }, because: fit }
- say: Two parts fit.
  today: 2026-12-22
  steps:
    - { add: jobs, as: j, with: {} }
    - { add: parts, with: { job: j, name: P1 } }
    - { add: parts, with: { job: j, name: P2 } }
    - { move: j, by: close }
    - { expect: { j.done: true } }`,
    bounds: { most: { jobs: 1, parts: 3 }, room: 2 },
    faults: ["finish kinds.jobs.stages.open"],
    gap: {
      is: "missed",
      because:
        "countsTo() only inspects literal numbers on the opposite side of count(), ignoring field/start bounds and leaving parts out of tellsApart() and shortOf().",
    },
  },
  {
    name: "two_links_field_cmp",
    why: "A locked transfer between two accounts in different zones can never be sent; slice() keeps limit[accounts] = 1 because the rule compares fields, not links.",
    spaces: [
      `
space: wire
name: Wire
kinds:
  accounts:
    title: zone
    fields:
      zone: { type: choice, of: [north, south], need: true }
    stages: { active: { locks: true } }
  transfers:
    title: from_acc
    fields:
      from_acc: { type: link, to: accounts, need: true }
      to_acc: { type: link, to: accounts, need: true }
    stages: { draft: { locks: true }, sent: { locks: true } }
    moves: { send: { from: [draft], to: sent } }
    rules:
      same_zone: { say: "Accounts must be in the same zone.", is: "stage = 'draft' or from_acc.zone = to_acc.zone" }
    done: "stage = 'sent'"`,
    ],
    stories: `
- say: Cross-zone transfer cannot be sent.
  today: 2026-12-22
  steps:
    - { add: accounts, as: a, with: { zone: north } }
    - { add: accounts, as: b, with: { zone: south } }
    - { add: transfers, as: t, with: { from_acc: a, to_acc: b } }
    - { expect: { t.done: false } }
    - { refuse: { move: t, by: send }, because: same_zone }
- say: Same-zone transfer can be sent.
  today: 2026-12-22
  steps:
    - { add: accounts, as: a, with: { zone: north } }
    - { add: transfers, as: t, with: { from_acc: a, to_acc: a } }
    - { move: t, by: send }
    - { expect: { t.done: true } }`,
    bounds: { most: { accounts: 2, transfers: 1 }, room: 2 },
    faults: ["finish kinds.transfers.stages.draft"],
    gap: {
      is: "missed",
      because:
        "slice() and tellsApart() only bump a linked kind's limit to 2 when comparing link values directly, not when comparing fields reached through two links to the same kind.",
    },
  },
  {
    name: "move_sets_unvaried",
    why: "A large locked sample gets verdict 'bad' on inspect and can never close; governing() omits k.sets so size is never varied.",
    spaces: [
      `
space: lab
name: Lab
kinds:
  samples:
    title: size
    fields:
      size: { type: choice, of: [small, large], need: true }
      verdict: { type: choice, of: [ok, bad], auto: true }
    stages: { open: { locks: true }, checked: { locks: true }, done: { locks: true } }
    moves:
      inspect: { from: [open], to: checked, sets: { verdict: "if(size = 'large', 'bad', 'ok')" } }
      close: { from: [checked], to: done, only_if: { say: "Failed inspection.", is: "verdict = 'ok'" } }
    done: "stage = 'done'"`,
    ],
    stories: `
- say: Small sample closes.
  today: 2026-12-22
  steps:
    - { add: samples, as: s, with: { size: small } }
    - { expect: { s.done: false } }
    - { move: s, by: inspect }
    - { expect: { s.done: false } }
    - { move: s, by: close }
    - { expect: { s.done: true } }
- say: Large sample fails close.
  today: 2026-12-22
  steps:
    - { add: samples, as: s, with: { size: large } }
    - { move: s, by: inspect }
    - { refuse: { move: s, by: close }, because: only_if }`,
    bounds: { most: { samples: 1 }, room: 2 },
    faults: ["finish kinds.samples.stages.checked", "finish kinds.samples.stages.open"],
    gap: {
      is: "missed",
      because:
        "governing() and formulasOf() in world.ts omit k.sets, so fields read only inside move sets are never added to sl.live and only get plainValue.",
    },
  },
  {
    name: "apart_where_unvaried",
    why: "Two overlapping private bookings lock at held and the second can never finish; governing() omits apart.where so tier is never varied.",
    spaces: [
      `
space: desk
name: Desk
kinds:
  bookings:
    title: room
    fields:
      room: { type: choice, of: [r1], need: true }
      tier: { type: choice, of: [shared, private], need: true }
      start: { type: date, need: true }
    stages: { draft: {}, held: { locks: true }, done: { locks: true } }
    moves:
      confirm: { from: [draft], to: held }
      finish: { from: [held], to: done }
    apart:
      by: [room]
      from: start
      to: "start + 1"
      where: "tier = 'private' and stage = 'done'"
      say: "Private slot already finished."
    done: "stage = 'done'"`,
    ],
    stories: `
- say: Overlapping private bookings collide at finish.
  today: 2026-12-22
  steps:
    - { add: bookings, as: a, with: { room: r1, tier: private, start: 2026-12-22 } }
    - { expect: { a.done: false } }
    - { add: bookings, as: b, with: { room: r1, tier: private, start: 2026-12-22 } }
    - { move: a, by: confirm }
    - { move: b, by: confirm }
    - { move: a, by: finish }
    - { expect: { a.done: true, b.done: false } }
    - { refuse: { move: b, by: finish }, because: apart }
- say: Shared bookings do not collide.
  today: 2026-12-22
  steps:
    - { add: bookings, as: a, with: { room: r1, tier: shared, start: 2026-12-22 } }
    - { add: bookings, as: b, with: { room: r1, tier: shared, start: 2026-12-22 } }
    - { move: a, by: confirm }
    - { move: b, by: confirm }
    - { move: a, by: finish }
    - { move: b, by: finish }`,
    bounds: {
      most: { bookings: 2 },
      room: 2,
      values: { "bookings.start": ["2026-12-22"] },
    },
    faults: ["finish kinds.bookings.stages.held"],
    gap: {
      is: "missed",
      because:
        "governing() in world.ts includes apart.from and apart.to but omits apart.where, so tier is never added to sl.live and private bookings are never explored.",
    },
  },
  {
    name: "role_start_in_see",
    why: "A hidden start field read by see causes guest's add to fail whenever a hidden VIP exists; roleProof claims safe and roleEyes skips rule === 'role'.",
    spaces: [
      `
space: club
name: Club
kinds:
  rooms:
    title: name
    fields:
      name: { type: text, need: true }
    values:
      secret_count: "count(vips)"
  vips:
    title: name
    fields:
      room: { type: link, to: rooms, need: true }
      name: { type: text, need: true }
  passes:
    title: name
    fields:
      room: { type: link, to: rooms, need: true }
      name: { type: text, need: true }
      seen_vips: { type: number, places: 0, auto: true, start: "room.secret_count" }
roles:
  guest:
    rooms: { see: all, show: [name], do: [] }
    passes: { see: "seen_vips = 0", show: [name, room], do: [add] }`,
    ],
    stories: `
- say: A pass records how many VIPs are in the room.
  today: 2026-12-22
  steps:
    - { add: rooms, as: r, with: { name: Main } }
    - { expect: { r.secret_count: 0 } }
    - { add: vips, with: { room: r, name: Boss } }
    - { expect: { r.secret_count: 1 } }
    - { add: passes, as: p, with: { room: r, name: P1 } }`,
    bounds: { most: { rooms: 1, vips: 1, passes: 1 }, room: 0 },
    faults: ["told roles.guest.passes"],
    gap: {
      is: "missed",
      because:
        "roleProof does not check whether see reads a field in filled (populated from hidden records on add), and roleEyes skips commands refused with rule === 'role'.",
    },
  },
  {
    name: "role_part_move_sets",
    why: "A part kind's move sets a visible field from a value counting hidden records; roleProof skips part moves and check.ts closure omits parts and sets.",
    spaces: [
      `
space: shop
name: Shop
kinds:
  orders:
    title: name
    fields:
      name: { type: text, need: true }
  lines:
    title: name
    fields:
      order: { type: link, to: orders, need: true, part: true }
      name: { type: text, need: true }
      leaked: { type: number, places: 0, auto: true }
    stages: { open: {}, closed: {} }
    moves:
      close: { from: [open], to: closed, sets: { leaked: "n_notes" } }
    values:
      n_notes: "count(notes)"
    done: "stage = 'closed'"
  notes:
    title: text
    fields:
      line: { type: link, to: lines, need: true }
      text: { type: text, need: true }
roles:
  clerk:
    orders: { see: all, show: all, do: [edit] }`,
    ],
    stories: `
- say: Closing a line copies its note count.
  today: 2026-12-22
  steps:
    - { add: orders, as: o, with: { name: O1 } }
    - { add: lines, as: l, with: { order: o, name: L1 } }
    - { expect: { l.done: false, l.n_notes: 0 } }
    - { add: notes, with: { line: l, text: Secret } }
    - { expect: { l.n_notes: 1 } }
    - { move: l, by: close }
    - { expect: { l.done: true } }`,
    bounds: { most: { orders: 1, lines: 1, notes: 1 }, room: 0 },
    faults: ["told roles.clerk.lines.leaked"],
    gap: {
      is: "missed",
      because:
        "roleProof checks grant.do.has(move), which is false for part kinds whose access comes from parent edit; lang.ts walk() does not expand values in move sets; check.ts role closure omits part kinds and move sets.",
    },
  },
  {
    name: "role_two_hats_split",
    why: "One role adds records filling a hidden start field from secret records, a second role views that field; holding both leaks the secret count.",
    spaces: [
      `
space: vault
name: Vault
kinds:
  rooms:
    title: name
    fields:
      name: { type: text, need: true }
    values:
      secret_n: "count(secrets)"
  secrets:
    title: name
    fields:
      room: { type: link, to: rooms, need: true }
      name: { type: text, need: true }
  logs:
    title: name
    fields:
      room: { type: link, to: rooms, need: true }
      name: { type: text, need: true }
      snap: { type: number, places: 0, auto: true, start: "room.secret_n" }
roles:
  writer:
    rooms: { see: all, show: [name], do: [] }
    logs: { see: all, show: [name, room], do: [add] }
  reader:
    rooms: { see: all, show: [name], do: [] }
    logs: { see: all, show: [name, snap], do: [] }`,
    ],
    stories: `
- say: A log snapshots the room's secret count.
  today: 2026-12-22
  steps:
    - { add: rooms, as: r, with: { name: Main } }
    - { expect: { r.secret_n: 0 } }
    - { add: secrets, with: { room: r, name: S1 } }
    - { expect: { r.secret_n: 1 } }
    - { add: logs, as: l, with: { room: r, name: L1 } }`,
    bounds: { most: { rooms: 1, secrets: 1, logs: 1 }, room: 0 },
    faults: ["told roles.writer+reader.logs.snap"],
    gap: {
      is: "missed",
      because:
        "roleProof and check.ts check one role at a time; neither checks combinations of roles held together, where writer fills snap and reader exposes it.",
    },
  },
];
