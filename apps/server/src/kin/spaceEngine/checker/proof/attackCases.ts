// attackCases.ts: shapes that once got past the check, each a real fault proven by reference.ts.
// A `gap` is one it still misses, or one that is the owner's to accept on the card.
import type { Case } from "./cases.ts";

export const ATTACK_CASES: ReadonlyArray<Case> = [
  {
    name: "tells_apart_omits_agg_item",
    why: "Two different sums over acids and bases (vp vs vq) share [link, where]; tellsApart omits m.item so neither child kind enters tellsApart and whole splits without warning.",
    spaces: [
      `
space: chem
name: Chem
kinds:
  vats:
    title: slot
    fields:
      slot: { type: choice, of: [only], need: true }
      zone: { type: choice, of: [z1, z2, z3, z4, z5], need: true }
    unique: [slot]
    stages: { open: { locks: true }, sealed: { locks: true } }
    moves: { seal: { from: [open], to: sealed } }
    values:
      a_tot: "sum(acids.wt)"
      b_tot: "sum(bases.wt)"
    rules:
      zone_ok: { say: "No z5.", is: "zone != 'z5'" }
      clash: { say: "All four reagents clash.", is: "stage = 'open' or sum(acids.vp) = 0 or sum(acids.vq) = 0 or sum(bases.vp) = 0 or sum(bases.vq) = 0" }
    done: "stage = 'sealed'"
  acids:
    posted: true
    title: kind
    fields:
      vat: { type: link, to: vats, need: true }
      kind: { type: choice, of: [p, q, r, s, t], need: true }
      wt: { type: number, places: 0, need: true }
    same: [vat, kind, wt]
    values:
      vp: "if(kind = 'p', 1, 0)"
      vq: "if(kind = 'q', 1, 0)"
    rules:
      unit: { say: "Unit weight 1.", is: "wt = 1" }
      cap: { say: "At most 2 acids.", is: "vat.a_tot <= 2" }
  bases:
    posted: true
    title: kind
    fields:
      vat: { type: link, to: vats, need: true }
      kind: { type: choice, of: [p, q, r, s, t], need: true }
      wt: { type: number, places: 0, need: true }
    same: [vat, kind, wt]
    values:
      vp: "if(kind = 'p', 1, 0)"
      vq: "if(kind = 'q', 1, 0)"
    rules:
      unit: { say: "Unit weight 1.", is: "wt = 1" }
      cap: { say: "At most 2 bases.", is: "vat.b_tot <= 2" }`,
    ],
    stories: `
- say: Having p and q acids plus p and q bases blocks sealing.
  today: 2026-12-22
  steps:
    - { add: vats, as: v, with: { slot: only, zone: z1 } }
    - { expect: { v.done: false, v.a_tot: 0, v.b_tot: 0 } }
    - { add: acids, as: a1, with: { vat: v, kind: p, wt: 1 } }
    - { expect: { a1.vp: 1, a1.vq: 0 } }
    - { add: acids, as: a2, with: { vat: v, kind: q, wt: 1 } }
    - { expect: { a2.vp: 0, a2.vq: 1 } }
    - { add: bases, as: b1, with: { vat: v, kind: p, wt: 1 } }
    - { expect: { b1.vp: 1, b1.vq: 0 } }
    - { add: bases, as: b2, with: { vat: v, kind: q, wt: 1 } }
    - { expect: { b2.vp: 0, b2.vq: 1 } }
    - { expect: { v.a_tot: 2, v.b_tot: 2 } }
    - { refuse: { move: v, by: seal }, because: clash }
- say: Missing base q allows sealing.
  today: 2026-12-22
  steps:
    - { add: vats, as: v, with: { slot: only, zone: z1 } }
    - { add: acids, with: { vat: v, kind: p, wt: 1 } }
    - { add: acids, with: { vat: v, kind: q, wt: 1 } }
    - { add: bases, with: { vat: v, kind: p, wt: 1 } }
    - { move: v, by: seal }
    - { expect: { v.done: true } }
- say: Missing base p allows sealing.
  today: 2026-12-22
  steps:
    - { add: vats, as: v, with: { slot: only, zone: z2 } }
    - { add: acids, with: { vat: v, kind: p, wt: 1 } }
    - { add: acids, with: { vat: v, kind: q, wt: 1 } }
    - { add: bases, with: { vat: v, kind: q, wt: 1 } }
    - { move: v, by: seal }
- say: Missing acid q allows sealing.
  today: 2026-12-22
  steps:
    - { add: vats, as: v, with: { slot: only, zone: z3 } }
    - { add: acids, with: { vat: v, kind: p, wt: 1 } }
    - { add: bases, with: { vat: v, kind: p, wt: 1 } }
    - { add: bases, with: { vat: v, kind: q, wt: 1 } }
    - { move: v, by: seal }
- say: Missing acid p allows sealing.
  today: 2026-12-22
  steps:
    - { add: vats, as: v, with: { slot: only, zone: z4 } }
    - { add: acids, with: { vat: v, kind: q, wt: 1 } }
    - { add: bases, with: { vat: v, kind: p, wt: 1 } }
    - { add: bases, with: { vat: v, kind: q, wt: 1 } }
    - { move: v, by: seal }
- say: Zone, unit weight, cap, and unique rules refuse bad writes.
  today: 2026-12-22
  steps:
    - { refuse: { add: vats, with: { slot: only, zone: z5 } }, because: zone_ok }
    - { add: vats, as: v, with: { slot: only, zone: z1 } }
    - { refuse: { add: vats, with: { slot: only, zone: z1 } }, because: unique }
    - { refuse: { add: acids, with: { vat: v, kind: p, wt: 2 } }, because: unit }
    - { refuse: { add: bases, with: { vat: v, kind: p, wt: 2 } }, because: unit }
    - { add: acids, as: a3, with: { vat: v, kind: r, wt: 1 } }
    - { expect: { a3.vp: 0, a3.vq: 0 } }
    - { add: acids, as: a4, with: { vat: v, kind: s, wt: 1 } }
    - { expect: { a4.vp: 0, a4.vq: 0 } }
    - { refuse: { add: acids, with: { vat: v, kind: t, wt: 1 } }, because: cap }
    - { add: bases, as: b3, with: { vat: v, kind: r, wt: 1 } }
    - { expect: { b3.vp: 0, b3.vq: 0 } }
    - { add: bases, as: b4, with: { vat: v, kind: s, wt: 1 } }
    - { expect: { b4.vp: 0, b4.vq: 0 } }
    - { refuse: { add: bases, with: { vat: v, kind: t, wt: 1 } }, because: cap }
- say: Kind t also has zero vp and vq.
  today: 2026-12-22
  steps:
    - { add: vats, as: v, with: { slot: only, zone: z1 } }
    - { add: acids, as: at, with: { vat: v, kind: t, wt: 1 } }
    - { expect: { at.vp: 0, at.vq: 0 } }
    - { add: bases, as: bt, with: { vat: v, kind: t, wt: 1 } }
    - { expect: { bt.vp: 0, bt.vq: 0 } }`,
    bounds: {
      most: { vats: 2, acids: 3, bases: 3 },
      room: 2,
      values: {
        "vats.zone": ["z1", "z5"],
        "acids.kind": ["p", "q"],
        "acids.wt": [1, 2],
        "bases.kind": ["p", "q"],
        "bases.wt": [1, 2],
      },
    },
    faults: ["finish kinds.vats.stages.open"],
    gap: {
      is: "missed",
      because:
        "tellsApart() in world.ts keys aggregate questions only on [m.link, m.where], omitting m.fn and m.item; sum(acids.vp) and sum(acids.vq) collapse to one key, leaving both acids and bases out of tellsApart() so shortOf() stays silent when whole splits.",
    },
  },
  {
    name: "bounded_sum_three",
    why: "Three locked 10 kg boxes exceed the 20 kg van limit and cannot leave; limit[boxes] stays 2 because countsTo and tellsApart ignore bounded sums.",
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
        "countsTo() and tellsApart() ignore sum(), assuming one record can stand for any sum; slice() caps locked part boxes at 2 and never reaches 3 bounded records summing past 20.",
    },
  },
  {
    name: "count_against_locked_plan_cap",
    why: "Three parts exceed a locked plan's cap of 2; countsTo() only inspects numeric literals so limit[parts] stays 2 and shortOf() stays silent.",
    spaces: [
      `
space: quota
name: Quota
kinds:
  plans:
    title: cap
    fields:
      cap: { type: number, places: 0, need: true }
    stages: { active: { locks: true } }
    rules:
      fixed_cap: { say: "Cap is 2.", is: "cap = 2" }
  jobs:
    title: plan
    fields:
      plan: { type: link, to: plans, need: true }
    stages: { open: {}, closed: { locks: true } }
    moves: { close: { from: [open], to: closed } }
    rules:
      fit: { say: "Over plan cap.", is: "stage = 'open' or count(parts) <= plan.cap" }
    done: "stage = 'closed'"
  parts:
    title: name
    fields:
      job: { type: link, to: jobs, need: true, part: true }
      name: { type: text, need: true }`,
    ],
    stories: `
- say: Three parts exceed a plan cap of 2.
  today: 2026-12-22
  steps:
    - { add: plans, as: p, with: { cap: 2 } }
    - { add: jobs, as: j, with: { plan: p } }
    - { add: parts, with: { job: j, name: A } }
    - { add: parts, with: { job: j, name: B } }
    - { add: parts, with: { job: j, name: C } }
    - { expect: { j.done: false } }
    - { refuse: { move: j, by: close }, because: fit }
- say: Two parts fit.
  today: 2026-12-22
  steps:
    - { add: plans, as: p, with: { cap: 2 } }
    - { add: jobs, as: j, with: { plan: p } }
    - { add: parts, with: { job: j, name: A } }
    - { add: parts, with: { job: j, name: B } }
    - { move: j, by: close }
    - { expect: { j.done: true } }
- say: Only cap 2 is allowed.
  today: 2026-12-22
  steps:
    - { refuse: { add: plans, with: { cap: 3 } }, because: fixed_cap }`,
    bounds: { most: { plans: 1, jobs: 1, parts: 3 }, room: 2, values: { "plans.cap": [2, 3] } },
    faults: ["finish kinds.jobs.stages.open"],
    gap: {
      is: "missed",
      because:
        "countsTo() only reads literal numbers on the opposite side of count(), ignoring field/via bounds and leaving parts at limit 2 and out of tellsApart() and shortOf().",
    },
  },
  {
    name: "role_part_existence_oracle",
    why: "Sound now: a part of a hidden parent is answered like a part of a missing one, so nothing can be probed.",
    spaces: [
      `
space: deals
name: Deals
kinds:
  deals:
    title: owner
    fields:
      owner: { type: person, need: true, start: "me" }
  items:
    title: name
    fields:
      deal: { type: link, to: deals, need: true, part: true }
      name: { type: text, need: true }
roles:
  rep:
    deals: { see: "owner = me", show: all, do: [edit] }`,
    ],
    stories: `
- say: An item belongs to a deal.
  today: 2026-12-22
  steps:
    - { add: deals, as: d, with: { owner: ana } }
    - { add: items, with: { deal: d, name: Line } }`,
    bounds: { most: { deals: 1, items: 1 }, room: 0, people: ["ana", "ben"] },
    faults: [],
  },
  {
    name: "role_start_in_see",
    why: "A field filled in from hidden records decides who may open the new one, so adding it is refused whenever a hidden VIP exists.",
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
  },
  {
    name: "role_part_move_sets",
    why: "A part's move fills in a shown field from a value counting hidden records. Whoever may edit the parent may make that move.",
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
  },
  {
    name: "role_part_move_only_if",
    why: "A part's move asks about holds the role can't open, so the refusal tells one yes or no about them.",
    spaces: [
      `
space: shop2
name: Shop2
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
    stages: { open: {}, closed: {} }
    moves:
      close:
        from: [open]
        to: closed
        only_if: { say: "Active hold exists.", is: "count(holds where active = 'yes') = 0" }
    done: "stage = 'closed'"
  holds:
    title: active
    fields:
      line: { type: link, to: lines, need: true }
      active: { type: choice, of: [yes, no], need: true }
roles:
  clerk:
    orders: { see: all, show: all, do: [edit] }`,
    ],
    stories: `
- say: Active hold blocks closing until cleared.
  today: 2026-12-22
  steps:
    - { add: orders, as: o, with: { name: O1 } }
    - { add: lines, as: l, with: { order: o, name: L1 } }
    - { expect: { l.done: false } }
    - { add: holds, as: h, with: { line: l, active: yes } }
    - { refuse: { move: l, by: close }, because: only_if }
    - { edit: h, with: { active: no } }
    - { move: l, by: close }
    - { expect: { l.done: true } }`,
    bounds: { most: { orders: 1, lines: 1, holds: 1 }, room: 0 },
    faults: ["told roles.clerk.lines.only_if"],
    gap: {
      is: "on the card",
      because:
        "A rule that rests on hidden records is the owner's to accept: the card names it for this role.",
    },
  },
  {
    name: "role_two_hats_split",
    why: "One role fills in a field from hidden records and another shows it: a person holding both reads them.",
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
  },
  {
    name: "role_move_needs_hidden",
    why: "A move fills in a needed field from hidden records, so it is refused only while there are none. The field is never named to them.",
    spaces: [
      `
space: gate
name: Gate
kinds:
  jobs:
    title: name
    fields:
      name: { type: text, need: true }
      first_day: { type: date, auto: true, need_at: [closed] }
    stages: { open: {}, closed: {} }
    moves:
      close: { from: [open], to: closed, sets: { first_day: "first_secret" } }
    values:
      first_secret: "earliest(secrets.day)"
    done: "stage = 'closed'"
  secrets:
    title: day
    fields:
      job: { type: link, to: jobs, need: true }
      day: { type: date, need: true }
roles:
  hand:
    jobs: { see: all, show: [name, stage], do: [close] }`,
    ],
    stories: `
- say: Closing needs a secret day to exist.
  today: 2026-12-22
  steps:
    - { add: jobs, as: j, with: { name: J1 } }
    - { expect: { j.done: false } }
    - { refuse: { move: j, by: close }, because: needs }
    - { add: secrets, with: { job: j, day: 2026-12-22 } }
    - { expect: { j.first_secret: 2026-12-22 } }
    - { move: j, by: close }
    - { expect: { j.done: true } }`,
    bounds: { most: { jobs: 1, secrets: 1 }, room: 1, values: { "secrets.day": ["2026-12-22"] } },
    faults: ["told roles.hand.jobs.needs"],
    gap: {
      is: "on the card",
      because: "Like any refusal that rests on hidden records, the card names it for this role.",
    },
  },
  {
    name: "role_move_sets_value",
    why: "A move fills in a shown field from a value of its own record that counts hidden ones.",
    spaces: [
      `
space: desk
name: Desk
kinds:
  jobs:
    title: name
    fields:
      name: { type: text, need: true }
      snap: { type: number, places: 0, auto: true }
    stages: { open: {}, closed: {} }
    moves:
      close: { from: [open], to: closed, sets: { snap: "n_hidden" } }
    values:
      n_hidden: "count(secrets)"
    done: "stage = 'closed'"
  secrets:
    title: name
    fields:
      job: { type: link, to: jobs, need: true }
      name: { type: text, need: true }
roles:
  hand:
    jobs: { see: all, show: [name, snap, stage], do: [close] }`,
    ],
    stories: `
- say: Closing keeps how many secrets there were.
  today: 2026-12-22
  steps:
    - { add: jobs, as: j, with: { name: J1 } }
    - { expect: { j.done: false, j.n_hidden: 0 } }
    - { add: secrets, with: { job: j, name: S1 } }
    - { expect: { j.n_hidden: 1 } }
    - { move: j, by: close }
    - { expect: { j.done: true } }`,
    bounds: { most: { jobs: 1, secrets: 1 }, room: 0 },
    faults: ["told roles.hand.jobs.snap"],
  },
  {
    name: "role_part_start",
    why: "Adding a part fills in a count of hidden records, and a part shows all its fields.",
    spaces: [
      `
space: gate2
name: Gate2
kinds:
  orders:
    title: name
    fields:
      name: { type: text, need: true }
    values:
      n_secrets: "count(secrets)"
  secrets:
    title: name
    fields:
      order: { type: link, to: orders, need: true }
      name: { type: text, need: true }
  lines:
    title: name
    fields:
      order: { type: link, to: orders, need: true, part: true }
      name: { type: text, need: true }
      snap: { type: number, places: 0, auto: true, start: "order.n_secrets" }
roles:
  clerk:
    orders: { see: all, show: [name], do: [edit] }`,
    ],
    stories: `
- say: A line keeps how many secrets the order had.
  today: 2026-12-22
  steps:
    - { add: orders, as: o, with: { name: O1 } }
    - { expect: { o.n_secrets: 0 } }
    - { add: secrets, with: { order: o, name: S1 } }
    - { expect: { o.n_secrets: 1 } }
    - { add: lines, as: l, with: { order: o, name: L1 } }`,
    bounds: { most: { orders: 1, secrets: 1, lines: 1 }, room: 0 },
    faults: ["told roles.clerk.lines.snap"],
  },
  {
    name: "role_start_in_shown_value",
    why: "The field filled in from hidden records isn't shown, but a value worked out from it is.",
    spaces: [
      `
space: peek
name: Peek
kinds:
  rooms:
    title: name
    fields:
      name: { type: text, need: true }
    values:
      n_vips: "count(vips)"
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
      secret_n: { type: number, places: 0, auto: true, start: "room.n_vips" }
    values:
      peek: "secret_n"
roles:
  guest:
    rooms: { see: all, show: [name], do: [] }
    passes: { see: all, show: [name, room, peek], do: [add] }`,
    ],
    stories: `
- say: A pass keeps how many VIPs the room had.
  today: 2026-12-22
  steps:
    - { add: rooms, as: r, with: { name: Main } }
    - { expect: { r.n_vips: 0 } }
    - { add: vips, with: { room: r, name: V1 } }
    - { expect: { r.n_vips: 1 } }
    - { add: passes, as: p, with: { room: r, name: P1 } }
    - { expect: { p.peek: 1 } }`,
    bounds: { most: { rooms: 1, vips: 1, passes: 1 }, room: 0 },
    faults: ["told roles.guest.passes.peek"],
  },
  {
    name: "role_copies_hidden_field",
    why: "The room is theirs to open and its pin isn't shown, but adding a pass copies the pin to where they read it.",
    spaces: [
      `
space: pins
name: Pins
kinds:
  rooms:
    title: name
    fields:
      name: { type: text, need: true }
      pin: { type: choice, of: [one, two], need: true }
  passes:
    title: name
    fields:
      room: { type: link, to: rooms, need: true }
      name: { type: text, need: true }
      pin: { type: choice, of: [one, two], auto: true, start: "room.pin" }
roles:
  guest:
    rooms: { see: all, show: [name], do: [] }
    passes: { see: all, show: all, do: [add] }`,
    ],
    stories: `
- say: A pass carries the room's pin.
  today: 2026-12-22
  steps:
    - { add: rooms, as: r, with: { name: Main, pin: one } }
    - { add: passes, as: p, with: { room: r, name: P1 } }
    - { expect: { p.pin: one } }`,
    bounds: { most: { rooms: 1, passes: 1 }, room: 0 },
    faults: ["told roles.guest.passes.pin"],
  },
  {
    name: "role_rule_on_hidden_field",
    why: "A rule compares what they type with a field they aren't shown, so trying prices tells them the cost.",
    spaces: [
      `
space: prices
name: Prices
kinds:
  goods:
    title: name
    fields:
      name: { type: text, need: true }
      cost: { type: number, places: 0, need: true }
      price: { type: number, places: 0, need: true }
    rules:
      no_loss: { say: "The price is under the cost.", is: "price >= cost" }
roles:
  till:
    goods: { see: all, show: [name, price], do: [edit] }`,
    ],
    stories: `
- say: A price is never under the cost.
  today: 2026-12-22
  steps:
    - { add: goods, as: g, with: { name: Mug, cost: 1, price: 1 } }
    - { refuse: { edit: g, with: { price: 0 } }, because: no_loss }`,
    bounds: {
      most: { goods: 1 },
      room: 0,
      values: { "goods.cost": [0, 1], "goods.price": [0, 1] },
    },
    faults: ["told roles.till.goods.cost"],
    gap: {
      is: "on the card",
      because:
        "A rule on a field they aren't shown is the owner's to accept: the card names the field for this role.",
    },
  },
  {
    name: "role_asks_hidden_field",
    why: "Sound: a move asks for a day this role isn't shown, and asks them for it whether or not one is there already.",
    spaces: [
      `
space: hires
name: Hires
kinds:
  hires:
    title: name
    fields:
      name: { type: text, need: true }
      back: { type: date }
    stages: { out: {}, in: {} }
    moves: { take_in: { from: [out], to: in, asks: [back] } }
    done: "stage = 'in'"
roles:
  yard:
    hires: { see: all, show: [name, stage], do: [take_in] }`,
    ],
    stories: `
- say: Taking it in needs the day it came back.
  today: 2026-12-22
  steps:
    - { add: hires, as: h, with: { name: Drill } }
    - { expect: { h.done: false } }
    - { refuse: { move: h, by: take_in }, because: needs }
    - { move: h, by: take_in, with: { back: 2026-12-22 } }
    - { expect: { h.done: true } }`,
    bounds: { most: { hires: 1 }, room: 0 },
    faults: [],
  },
  {
    name: "role_edit_needs_by_step",
    why: "What an edit may leave empty depends on the step, so with the step not shown a refused edit tells it.",
    spaces: [
      `
space: visits
name: Visits
kinds:
  visits:
    title: name
    fields:
      name: { type: text, need: true }
      note: { type: choice, of: [fine, poor], need_at: [seen] }
    stages: { booked: {}, seen: {} }
    moves: { see: { from: [booked], to: seen, asks: [note] } }
    done: "stage = 'seen'"
roles:
  desk:
    visits: { see: all, show: [name, note], do: [edit] }`,
    ],
    stories: `
- say: Once seen, a visit keeps its note.
  today: 2026-12-22
  steps:
    - { add: visits, as: v, with: { name: Asha } }
    - { expect: { v.done: false } }
    - { refuse: { move: v, by: see }, because: needs }
    - { move: v, by: see, with: { note: fine } }
    - { expect: { v.done: true } }
    - { refuse: { edit: v, with: { note: null } }, because: needs }`,
    bounds: { most: { visits: 1 }, room: 0 },
    faults: ["told roles.desk.visits.stage"],
    gap: {
      is: "on the card",
      because: "The card names the step among the fields a refusal can tell this role about.",
    },
  },
  {
    name: "auto_field_edited_to_unstick",
    why: "An auto verdict set to 'fail' blocks closing an unlocked item forever, but world.ts edits the auto field as OWNER to finish it.",
    spaces: [
      `
space: inspect
name: Inspect
kinds:
  items:
    title: kind
    fields:
      kind: { type: choice, of: [good, bad], need: true }
      verdict: { type: choice, of: [ok, fail], auto: true, start: "if(kind = 'bad', 'fail', 'ok')" }
    stages: { open: {}, closed: { locks: true } }
    moves:
      close: { from: [open], to: closed, only_if: { say: "Failed inspection.", is: "verdict = 'ok'" } }
    done: "stage = 'closed'"`,
    ],
    stories: `
- say: A good item closes.
  today: 2026-12-22
  steps:
    - { add: items, as: i, with: { kind: good } }
    - { expect: { i.done: false } }
    - { move: i, by: close }
    - { expect: { i.done: true } }
- say: A bad item fails to close.
  today: 2026-12-22
  steps:
    - { add: items, as: i, with: { kind: bad } }
    - { refuse: { move: i, by: close }, because: only_if }`,
    bounds: { most: { items: 1 }, room: 2 },
    faults: ["finish kinds.items.stages.open"],
    gap: {
      is: "missed",
      because:
        "world.ts commands() offers edits to auto: true fields and draft() permits OWNER to overwrite them, letting check.ts unstick records no real form can edit.",
    },
  },
  {
    name: "later_day_skips_event_day",
    why: "A future-dated ticket checked in on its event day is stuck once the next day arrives; laterDay() jumps straight to event_day + 1, skipping check_in entirely.",
    spaces: [
      `
space: events
name: Events
kinds:
  tickets:
    title: event_day
    fields:
      event_day: { type: date, need: true }
    only_if: { say: "Book for a future day.", is: "event_day > today" }
    stages: { booked: { locks: true }, checked_in: { locks: true }, done: { locks: true } }
    moves:
      check_in: { from: [booked], to: checked_in, only_if: { say: "Check in on the event day only.", is: "today = event_day" } }
      cancel: { from: [booked], to: done }
      finish: { from: [checked_in], to: done, only_if: { say: "The event day has passed.", is: "today <= event_day" } }
    done: "stage = 'done'"`,
    ],
    stories: `
- say: Check in and finish on the event day.
  today: 2026-12-22
  steps:
    - { add: tickets, as: t, with: { event_day: 2026-12-23 } }
    - { expect: { t.done: false } }
    - { refuse: { move: t, by: check_in }, because: only_if }
    - { day: 2026-12-23 }
    - { move: t, by: check_in }
    - { expect: { t.done: false } }
    - { move: t, by: finish }
    - { expect: { t.done: true } }
- say: Cannot book for today, and cannot finish after event day.
  today: 2026-12-22
  steps:
    - { refuse: { add: tickets, with: { event_day: 2026-12-22 } }, because: only_if }
    - { add: tickets, as: t, with: { event_day: 2026-12-23 } }
    - { day: 2026-12-23 }
    - { move: t, by: check_in }
    - { day: 2026-12-24 }
    - { refuse: { move: t, by: finish }, because: only_if }
- say: A booked ticket can be cancelled.
  today: 2026-12-22
  steps:
    - { add: tickets, as: t, with: { event_day: 2026-12-23 } }
    - { move: t, by: cancel }
    - { expect: { t.done: true } }`,
    bounds: {
      most: { tickets: 1 },
      room: 2,
      days: 2,
      values: { "tickets.event_day": ["2026-12-22", "2026-12-23"] },
    },
    faults: ["finish kinds.tickets.stages.checked_in"],
    gap: {
      is: "missed",
      because:
        "laterDay() in world.ts advances straight to day + 1 even when day > s.today, skipping the event day itself so check_in is never taken during exploration.",
    },
  },
  {
    name: "role_repeat_starts_from_hidden",
    why: "Finishing a job makes the next one, and its rate starts from a client this role can't open.",
    spaces: [
      `
space: rounds
name: Rounds
kinds:
  clients:
    title: name
    fields:
      name: { type: text, need: true }
      rate: { type: choice, of: [low, high], need: true }
  jobs:
    title: name
    fields:
      name: { type: text, need: true }
      client: { type: link, to: clients, need: true }
      due: { type: date, need: true }
      every: { type: number, places: 0, need: true }
      rate: { type: choice, of: [low, high], auto: true, start: "client.rate" }
    stages: { open: {}, finished: {} }
    moves: { finish: { from: [open], to: finished } }
    done: "stage = 'finished'"
    repeats: { on: due, every: every }
roles:
  crew:
    jobs: { see: all, show: [name, due, every, rate, stage], do: [finish] }`,
    ],
    stories: `
- say: The next job takes the client's rate.
  today: 2026-12-22
  steps:
    - { add: clients, as: c, with: { name: Asha, rate: low } }
    - { add: jobs, as: j, with: { name: Mow, client: c, due: 2026-12-22, every: 7 } }
    - { expect: { j.rate: low, j.done: false } }
    - { move: j, by: finish }
    - { expect: { j.done: true } }`,
    bounds: {
      most: { clients: 1, jobs: 2 },
      room: 1,
      values: { "jobs.due": ["2026-12-22"], "jobs.every": [7] },
    },
    faults: ["told roles.crew.jobs.rate"],
  },
  {
    name: "role_repeat_every_not_shown",
    why: "The next one's day is worked out from how often it repeats, which this role isn't shown.",
    spaces: [
      `
space: checks
name: Checks
kinds:
  checks:
    title: name
    fields:
      name: { type: text, need: true }
      due: { type: date, need: true }
      every: { type: number, places: 0, need: true }
    stages: { open: {}, finished: {} }
    moves: { finish: { from: [open], to: finished } }
    done: "stage = 'finished'"
    repeats: { on: due, every: every }
roles:
  crew:
    checks: { see: all, show: [name, due, stage], do: [finish] }`,
    ],
    stories: `
- say: A finished check makes the next one.
  today: 2026-12-22
  steps:
    - { add: checks, as: k, with: { name: Alarm, due: 2026-12-22, every: 7 } }
    - { expect: { k.done: false } }
    - { move: k, by: finish }
    - { expect: { k.done: true } }`,
    bounds: {
      most: { checks: 2 },
      room: 1,
      values: { "checks.due": ["2026-12-22"], "checks.every": [7, 14] },
    },
    faults: ["told roles.crew.checks.due"],
  },
  {
    name: "role_repeat_when_on_hidden",
    why: "Whether a next one is made turns on notes this role can't open, so seeing one appear tells them.",
    spaces: [
      `
space: visits
name: Visits
kinds:
  visits:
    title: name
    fields:
      name: { type: text, need: true }
      due: { type: date, need: true }
      every: { type: number, places: 0, need: true }
    stages: { open: {}, finished: {} }
    moves: { finish: { from: [open], to: finished } }
    values: { n_notes: "count(notes)" }
    done: "stage = 'finished'"
    repeats: { on: due, every: every, when: "stage = 'finished' and n_notes = 0" }
  notes:
    title: name
    fields:
      visit: { type: link, to: visits, need: true }
      name: { type: text, need: true }
roles:
  crew:
    visits: { see: all, show: [name, due, every, stage], do: [finish] }`,
    ],
    stories: `
- say: A visit with a note isn't repeated.
  today: 2026-12-22
  steps:
    - { add: visits, as: v, with: { name: Asha, due: 2026-12-22, every: 7 } }
    - { expect: { v.done: false, v.n_notes: 0 } }
    - { add: notes, with: { visit: v, name: Moved away } }
    - { expect: { v.n_notes: 1 } }
    - { move: v, by: finish }
    - { expect: { v.done: true } }`,
    bounds: {
      most: { visits: 2, notes: 1 },
      room: 1,
      values: { "visits.due": ["2026-12-22"], "visits.every": [7] },
    },
    faults: ["hidden roles.crew.visits.see"],
  },
  {
    name: "role_repeat_of_what_they_see",
    why: "Sound: the next one is made only from what this role is shown.",
    spaces: [
      `
space: bins
name: Bins
kinds:
  bins:
    title: name
    fields:
      name: { type: text, need: true }
      due: { type: date, need: true }
      every: { type: number, places: 0, need: true }
      state: { type: choice, of: [new, old], auto: true, start: "'new'" }
    stages: { open: {}, finished: {} }
    moves: { finish: { from: [open], to: finished } }
    done: "stage = 'finished'"
    repeats: { on: due, every: every }
roles:
  crew:
    bins: { see: "stage = 'open' or stage = 'finished'", show: all, do: [finish] }`,
    ],
    stories: `
- say: A finished round makes the next one.
  today: 2026-12-22
  steps:
    - { add: bins, as: b, with: { name: Road, due: 2026-12-22, every: 7 } }
    - { expect: { b.done: false, b.state: new } }
    - { move: b, by: finish }
    - { expect: { b.done: true } }`,
    bounds: {
      most: { bins: 2 },
      room: 1,
      values: { "bins.due": ["2026-12-22"], "bins.every": [7] },
    },
    faults: [],
    gap: {
      is: "unfinished",
      because:
        "check.ts follows a repeating record one step past its limit and then says it left something out.",
    },
  },
  {
    name: "role_makes_copies_hidden_field",
    why: "Winning a deal makes a bill, and the bill shows the margin the deal doesn't show this role.",
    spaces: [
      `
space: deals
name: Deals
kinds:
  deals:
    title: name
    fields:
      name: { type: text, need: true }
      margin: { type: choice, of: [thin, fat], need: true }
    stages: { open: {}, won: {} }
    moves:
      win: { from: [open], to: won, makes: { kind: bills, link: deal, with: { margin: "margin" } } }
    done: "stage = 'won'"
  bills:
    title: margin
    fields:
      deal: { type: link, to: deals, need: true }
      margin: { type: choice, of: [thin, fat] }
roles:
  sales:
    deals: { see: all, show: [name, stage], do: [win] }
    bills: { see: all, show: all, do: [add] }`,
    ],
    stories: `
- say: A won deal makes its bill.
  today: 2026-12-22
  steps:
    - { add: deals, as: d, with: { name: Shop, margin: thin } }
    - { expect: { d.done: false } }
    - { move: d, by: win, as: b }
    - { expect: { d.done: true, b.margin: thin } }`,
    bounds: { most: { deals: 1, bills: 1 }, room: 0 },
    faults: ["told roles.sales.bills.margin"],
  },
  {
    name: "role_repeat_opens_by_another_role",
    why: "A new one is open, so the second role opens it and shows the price the first never showed on the one they finished.",
    spaces: [
      `
space: orders
name: Orders
kinds:
  orders:
    title: name
    fields:
      name: { type: text, need: true }
      price: { type: choice, of: [low, high], need: true }
      due: { type: date, need: true }
      every: { type: number, places: 0, need: true }
    stages: { open: {}, packed: {}, sent: {} }
    moves: { pack: { from: [open], to: packed }, send: { from: [packed], to: sent } }
    done: "stage = 'sent'"
    repeats: { on: due, every: every }
roles:
  packer:
    orders: { see: all, show: [name, due, every, stage], do: [send] }
  desk:
    orders: { see: "stage = 'open'", show: all, do: [] }`,
    ],
    stories: `
- say: A sent order makes the next one.
  today: 2026-12-22
  steps:
    - { add: orders, as: o, with: { name: Tea, price: low, due: 2026-12-22, every: 7 } }
    - { expect: { o.done: false } }
    - { move: o, by: pack }
    - { expect: { o.done: false } }
    - { move: o, by: send }
    - { expect: { o.done: true } }`,
    bounds: {
      most: { orders: 2 },
      room: 1,
      values: { "orders.due": ["2026-12-22"], "orders.every": [7] },
    },
    faults: ["told roles.packer+desk.orders.price"],
  },
];
