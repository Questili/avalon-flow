import { AVALON_ENGINE_ICONS } from "@t3tools/contracts/avalonEngineIcon";

/** Read by an agent that has never seen the language. `build.test.ts` compiles and plays the example. */
export const GUIDE_EXAMPLE = `space: loans
name: Equipment loans
icon: box
kinds:
  items:
    title: name
    words: {one: Item, many: Items}
    fields:
      name: {type: text, need: true}
      owned: {type: number, places: 0, need: true, start: "1"}
    unique: [name]
    values:
      lent: "sum(loans.how_many where stage = 'out')"
      free: "owned - lent"
    rules:
      enough: {say: "There aren't that many left.", is: "free >= 0"}
  loans:
    title: what_for
    words: {one: Loan, many: Loans}
    fields:
      what_for: {type: text, need: true}
      item: {type: link, to: items, need: true}
      holder: {type: person, need: true, start: "me"}
      how_many: {type: number, places: 0, need: true, start: "1"}
      back_by: {type: date, need: true}
      photos: {type: file, many: true}
    stages: {out: {}, returned: {locks: true}}
    moves:
      give_back: {from: [out], to: returned}
    values:
      late: "if(stage = 'out' and back_by < today, 'yes', 'no')"
    done: "stage = 'returned'"
    waits: {on: holder, by: back_by}
figures:
  lent_now: "sum(loans.how_many where stage = 'out')"
  late: "count(loans where late = 'yes')"
roles:
  team:
    items: {see: all}
    loans: {see: "holder = me", do: [add, edit, give_back]}
screens:
  home:
    now: {figures: [late, lent_now]}
    do: {buttons: [add loans, add items]}
    out: {list: loans, where: "stage = 'out'", show: [what_for, item, holder, back_by], sort: back_by}
    back: {list: loans, where: "stage = 'returned'", show: [what_for, item, holder, back_by], sort: -back_by}
examples:
  - say: We own two cameras and Zoya has both. One is late, one is due today, and nobody can borrow a third.
    today: 2026-12-22
    me: zoya
    people: {zoya: team, rhea: owner}
    steps:
      - {add: items, as: camera, with: {name: Camera, owned: 2}, who: rhea}
      - {add: loans, as: shoot, with: {what_for: Spring shoot, item: camera, back_by: 2026-12-20}}
      - {add: loans, as: trip, with: {what_for: Day trip, item: camera, back_by: 2026-12-22}}
      - {expect: {camera.free: 0, shoot.late: "yes", trip.late: "no", shoot.done: false, late: 1, lent_now: 2}}
      - {refuse: {add: loans, with: {what_for: Second shoot, item: camera, back_by: 2026-12-30}}, because: enough}
      - {move: shoot, by: give_back}
      - {expect: {camera.free: 1, shoot.late: "no", shoot.done: true, late: 0, lent_now: 1}}
`;

export const GUIDE = `A Space is one YAML definition. Any unlisted key is refused.

Flow
1. space_map first. Start from a \`ready\` one when it fits. Link to existing kinds with \`uses\`; never make a second one. Keep a Space to 2–4 kinds.
2. Draft at once; the publish card asks whether to build it. Ask first (at most 3) only what changes what gets built and can't be guessed. Build what they asked for and what it can't work without; offer extras in one line.
3. space_draft (body, or set/clear for edits) until ok: true -> space_check -> space_publish_ask, with give: [{role, person}] if they said who should have it. Only an owner's tap publishes. Discard drafts you only made to try something: version: 0. Never drop a live kind or stage. Once live, a list or file they already keep goes in with space_import; if its rows bring numbers of their own, give that serial their pattern before publishing.

icon (top-level, after name): always set the closest of
  ${AVALON_ENGINE_ICONS.join(" | ")}

Fields (under kinds.<k>.fields)
  name: {type: text, need: true, as: email} # as: phone | email | address | web | place | tax_number | bank_code | postcode; long: true
  qty: {type: number, places: 0, unit: hrs, start: "1"} # places: 0..6 (default 2); signed: true allows <0
  price: {type: money, tap: true} # >=0 unless signed: true; tap: true -> an agent's write waits for a tap
  due: {type: date, time: true, lasts: "minutes"} # time: true for timestamps; lasts with unique stops overlaps; minutes: {type: number, places: 0, unit: min}
  from: {type: date, until: to} # until: the last day of what starts here, for calendars
  place: {type: text, applies: {kind: [meeting]}} # shown only for those choices of another field; a rule still needs only_if
  kind: {type: choice, of: [a, b], start: "'a'"} # in formulas choices take single quotes
  who: {type: person, many: true, start: "me"} # many: text, person, link, file (not choice)
  client: {type: link, to: clients, part: true} # part: true = owned by its parent (leave it out of roles); else use follows
  paid: {type: money, suggest: "invoice.owed"} # suggest: what the form offers; use it, not start, for days and amounts people should look at
  code: {type: serial, pattern: "INV-{year}-{0000}", at: issue} # {company_year} = the financial year, as 26-27
  pdf: {type: file, print: invoice} # keeps the PDF each time that print is made
  ref: {type: text, auto: true, start: "'x'", need_at: [sent], words: Reference} # auto: never asked on forms
  rate: {type: money, auto: true, start: "who.rate"} # kept as it was then; taken again if who changes. A move's sets takes it at that step. Shown to its owner alone: see: "who.person = me" here, see: "person = me" on people
  hidden_by: {type: person, who_set: private} # the app writes who last changed that field
On the kind
  title: who # what people know one by; [product, branch] for two
  asks: [name, client, due] # 3-6 fields shown first on the form; need: true only on what is known when one is added
  tick: finish # to-dos only: the circle in a list. A move that asks nothing, or a ["yes", "no"] choice. Never one that cancels or closes
  values: {left: {is: "hours - used", unit: hrs}, late: {is: "if(due < today, 'yes', 'no')", words: Overdue, late: true}} # late: true shows in red on yes or above 0; late: [overdue] for some choices. Figures take the same

Printed pages (kinds.<k>.prints): [] for none, a list of names for the record's screen on paper, or a map when a page goes to someone outside
  prints:
    invoice:
      heading: document # a text value; or words: for a fixed name
      stamps: {void: Void} # written across the page at that stage
      to: {words: Billed to, name: billed_name, show: [billed_address]}
      dates: [{show: issued, words: Date}, due]
      facts: [{show: place, as: place}] # as: place adds a state's code
      lists: {items: {list: lines, show: [what, qty, rate, amount], none: {what: what, amount: total}}} # none: one row from the record when there are no lines
      totals: [net, {show: tax, called: company.tax_name, at: tax_rate}, {show: total, big: true}, {show: received, less: true}, {show: owed, big: true}]
      # tax by rate, in place of one total: {each: items, by: taxed_at, show: [{show: rate_tax, at: taxed_at}], none: [{show: tax, at: tax_rate}]}
      in_words: [total]
      notes: [notes]
      company: [address, tax_number, state, bank, upi, signature] # name and logo are always there
      foot: Thank you.
  Only names go here: work things out in values. Empty lines and zero amounts are left out.

Stages, posted facts, rules and overlaps (under kinds.<k>)
  stages: {draft: {}, sent: {}, chased: {like: sent}, paid: {locks: true}} # locks: true stops edits; like: sent counts as sent wherever a formula names sent
  moves:
    send: {from: [draft], to: sent, asks: [due], sets: {sent_on: "today"}, tap: true, only_if: {say: "Future only.", is: "due >= today"}}
    done: {from: [planned], to: done, offers: [photos]}   # asks must be filled in; offers may stay empty. With neither it is one tap, so add them only when needed
    refund: {from: [back], to: back, sets: {refunded_on: "today"}, only_if: {say: "Already refunded.", is: "blank(refunded_on)"}} # done once, then its button goes: only_if reads what the move sets or clears as it was before
    reopen: {from: [sent, paid], to: previous, clears: [sent_on]} # previous = the stage it had before
    bill: {from: [sent], to: sent, makes: {kind: invoices, link: order, once: true, with: {client: client}, parts: {from: order_lines, to: invoice_lines, with: {what: item, amount: amount}}}} # also copies its parts (parts takes a where); once: true refuses a second
    fees: {from: [open], to: open, makes: {kind: fees, link: month, once: true, each: {student: students}, where: "stage = 'active'", with: {amount: monthly_fee, due: this.due}}} # each: one for every such record this person opens, linked by that field; where and with read it, this. is the record the step is on. once: again makes only what is missing. Its own rows too, link = their part field
    # Who has NOT read, paid or handed in: make each a row this way, with waits; list and count those still open
  posted: true # add or reverse only, never edit; no stages or moves
  same: [client, amount, paid_on] # asks "is it this one?" and lets a real duplicate through; or {fields, where, say}. On posted kinds, NOT unique
  currency: own # or a link (currency: invoice); a record's currency goes in with, not in show
  rules: # ALWAYS true after every save; can't read today or now
    ok: {say: "Overpaid.", is: "paid <= total"}
  only_if: {say: "Not in the past.", is: "day >= today"} # checked ONCE, on add or on a move (as the move leaves it); may read today or now
  stages: {settled: {always: {say: "It isn't paid.", is: "owed = 0"}}} # true while at that stage. Like rules, no today, me or company
  stages: {closed: {locks: true, closes: {from: starts, to: ends, of: {payments: paid_on}, say: "That month is closed."}}} # on months: payments dated in a closed one can't be added, changed or removed, so its sum(payments.amount on paid_on from starts to ends) stays. Needs a move that reopens it. of: {hours: invoice}, with no from or to, closes what links to it. still: {payments: [check]} lets a move through. To count late ones in the open month instead: posted, closed by a date field with auto and start: "if(count(months where stage = 'closed' and starts <= this.paid_on and this.paid_on <= ends) = 0, paid_on, today)"
  # tell: true on any of these: everyone it stops reads its say, also over records they can't open. Without it those read only that a rule doesn't allow it
  unique: {fields: [name], where: "stage != 'closed'", say: "Already active."} # stored fields only (not values)
  # takes_over: {main: "'no'"} inside unique lets the new one in and changes the old one in the same save
  apart: {by: [doctor], from: starts, to: ends, where: "stage != 'cancelled'", say: "Slot overlaps."}  # no two overlap for one doctor; each: [doctor, room] instead of by: for any one of them. A plain end day stays free, as at a hotel; when used up too: to: "last_day + 1". By length: to: "starts + minutes". Never write an overlap as a count() rule. Lent or rented for days ahead: stages booked, out, back, so a booking never counts as out
  done: "stage = 'paid'" # every stage must be able to reach done
  waits: {on: holder, by: due, while: "stage = 'open'", say: "Return it"} # needs done, and a role whose move lets them answer; or a named map {pay: {...}, sign: {...}}. on: a person field; a role (everyone who holds it until one acts, or the owners when nobody can); or owners
  # Approval: waits: {on: approver, while: "stage = 'asked' and who != me", say: "Approve or refuse"} and only_if "who != me" on the move, so nobody approves their own
  repeats: {on: due, every: every, when: "owed = 0"} # makes the next one, once, when \`when\` comes true; "owed = 0 or due <= today" also brings it on its day. every: a choice of week, 2 weeks, month, quarter, year, or a number of days
  follows: client # or [client, project]; hidden from whoever can't open the linked one

Top-level
  holds: [invoices, spending] # those Spaces become tabs beside this one's pages, each with its own records, rules and roles
  uses: # declare before linking or reading
    clients: {fields: {tier: {type: text}}, values: {owed: "sum(invoices.owed)"}} # or just {}; never need: true; can't alter home rules or roles
  figures:
    paid: "sum(payments.amount on paid_on where stage = 'paid')" # "on <date>" BEFORE "where"; allows "in 2026-12" and "by month"
  roles: # for people; an agent reads and writes as whoever asked it. Unlisted kinds and fields are hidden; owners see and do all
    staff:
      orders: {see: "holder = me", show: [name, stage, total], in_full: [stock_left], fixed: [total], do: [add, edit, send]} # see: all, show: all; in_full: a total over every record, also ones they can't open; fixed: shown, never set by this role; hides: [cost] beside show: kept from them on purpose. The check refuses a field a show leaves out unsaid
    crew: # a list gives more on some records
      orders: [{see: all, show: [name, stage]}, {see: "holder = me", show: all, do: [edit, send]}]
    boss: {also: [staff], orders: {see: all, do: []}} # holds staff too, which then can't be given alone: if someone needs just that, repeat its lines instead. One role per kind of person
    # Leave out part: true kinds; to hide child fields from a role, use follows: instead of part: true
  screens:
    home:
      top: {figures: [paid in this_month, paid by month, paid by method]} # at most six
      do: {buttons: [add orders]} # include add <kind> for starting kinds
      open: {list: orders, where: "stage = 'open'", show: [name, due], as: [rows, board, calendar], by: stage, on: due, sort: due, total: amount} # as: only these three
      all: {list: orders, show: [name, stage], sort: -placed_on} # a screen's lists are tabs in one row, the first one open and the only one shown: put what people open most first, and give every step a tab that holds it. A role must be shown all its where reads; "-" newest or largest first
    order:
      of: orders # a record's own screen
      info: {record: [name, client, owed, status, due], lead: [owed, status]} # every field people fill in, or nobody finds it; lead: up to 3, shown large
      do: {buttons: [add payments, send]}
      lines: {list: order_lines, show: [item, qty, amount]}
  automations: # run as the owner who published
    chase: {when: {late: orders, by: 10}, agent: "Draft a short, polite reminder and show it to me.", needs: [mail]} # wakes the lead agent; what it changes or sends still waits for a tap
    soon: {when: {due: orders, within: 7}, tell: [me, staff, holder], say: "Keep it or cancel it?"} # me = that owner; a role; a person field
    yours: {when: {moved: orders, to: done}, tell: holder} # whoever waits for a step hears of it: approved, paid back, ready. Same when given something
  when is one of: {added: k} | {given: k, to: person field} | {moved: k, to: stage} | {late: k, by: 3} | {due: k, within: 7} | {figure: owed, above: 5000, in: this_month}
  late and due go by the kind's waits (wait: pay picks one). waits already reminds its own people the day before, on the day and once late: automate only to tell others, earlier, or have an agent act.
  needs: mail, calendar, or a connection's name; it waits until that is there.

Formulas
  Single quotes for text ('open'); + - * / = != < <= > >= and or not; stage in ('a', 'b'); people has me;
  if(test, a, b); round(x) (keeps money type; money that is divided, or multiplied by decimals, needs it); blank(x); days(a, b);
  workdays(first_day, last_day): both ends counted, without days off and holidays; add_workdays(asked_on, 2). In an example: company: {days_off: [sat, sun], holidays: [2026-12-25]};
  workhours(from, to), add_workhours(asked_at, 4): the same in open hours, on time: true fields; waits.by reads it through a value. In an example's company: hours: ["09:00", "18:00"];
  state_of(x): the state a place or tax number is in, blank for one abroad;
  sum(k.f on d where ...); count(k where ...); earliest(k.d); latest(k.d); max(k.f), min(k.f): blank with none; first(k.f on d), last(k.f on d): the oldest or newest record's; on a number, the smallest or largest: first(quotes.supplier on price) links to the cheapest.
  sum(expenses.amount on bought from starts to ends where category = this.category) # both days count; this.x = the record the formula is on
  sum(lines.amount by tax_rate as round(amount * tax_rate / 100)) # worked out once per tax_rate, then added
  "where currency = this.currency" keeps a sum in one currency. Different currencies never add.
  today, now, me, added_by, added_at, changed_at, stage_since.
  company.state, .country, .tax_registered, .tax_rate, .year_start, .year_end (its last day), .three_months_ago, .last_month_end, .home_currency, .name,
    .tax_number, .tax_id_name, .tax_name, .second_tax_name, .second_tax_rate, .tax_code, .invoice_name, .prices_include_tax (yes or no). Any may be blank. words: company.tax_name shows it.
  One hop through a link (item.name). Blank != 0, and a test on a blank is neither yes nor no: put not blank(x) and ... first.
  Money formulas use only 0 or another money field: keep thresholds and fees as a money field on a record.

Examples (space_check fails any rule, value or stage no example settles, and returns ready-to-paste ones)
  steps: {add: k, as: a, with: {...}}, {edit: a, with: {...}}, {move: a, by: m, with: {...}, as: b}, {reverse: a}, # as on a move names the record it makes. A time is "2026-12-24T09:30"
    {together: [{add: ...}, {add: ...}]}, {day: 2026-12-25},
    {expect: {a.val: 10, a.done: false, paid: 500, "paid in 2026-12": 500}},
    {refuse: {add: k, with: {...}}, because: rule_name} # or the stage of an unnamed always, only_if, unique, apart, closed, locked, needs, from, type
  people: {ravi: technician, zoya: [sales, clients/sales], rhea: owner} # on an example: what each holds
  who: ravi # on a step: who takes it, else me. Each role that does anything needs an example of its whole job, taken by someone with only that role; a step they can't take fails the check
  Cover: every value and figure (an "on" money figure both bare AND "in YYYY-MM"; several currencies as "47200 + 200 USD"),
    record.done at every stage, 1 refusal per rule, only_if, unique and apart, and just inside and outside each test.

A complete Space that passes space_check:
`;
