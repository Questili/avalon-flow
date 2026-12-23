import { KIN_ENGINE_ICONS } from "@t3tools/contracts";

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
    loans: {see: "holder = me", do: [add, give_back]}
screens:
  home:
    now: {figures: [late, lent_now]}
    do: {buttons: [add loans, add items]}
    out: {list: loans, where: "stage = 'out'", show: [what_for, item, holder, back_by], sort: back_by}
examples:
  - say: We own two cameras and Zoya has both. One is late, one is due today, and nobody can borrow a third.
    today: 2026-12-22
    me: zoya
    steps:
      - {add: items, as: camera, with: {name: Camera, owned: 2}}
      - {add: loans, as: shoot, with: {what_for: Spring shoot, item: camera, back_by: 2026-12-20}}
      - {add: loans, as: trip, with: {what_for: Day trip, item: camera, back_by: 2026-12-22}}
      - {expect: {camera.free: 0, shoot.late: "yes", trip.late: "no", shoot.done: false, late: 1, lent_now: 2}}
      - {refuse: {add: loans, with: {what_for: Second shoot, item: camera, back_by: 2026-12-30}}, because: enough}
      - {move: shoot, by: give_back}
      - {expect: {camera.free: 1, shoot.late: "no", shoot.done: true, late: 0, lent_now: 1}}
`;

export const GUIDE = `A Space is one YAML definition. The app stores records, enforces rules and draws screens. Any unlisted key is refused.

Flow
1. Call space_map first. Link to existing kinds via \`uses\`; never duplicate one. Keep each Space focused (2–4 kinds) and link Spaces with \`uses:\` rather than cramming a whole company into one Space.
2. Ask at most 3 questions that change rules or access, plus confirm 1 short numbered story (becomes an example).
3. space_draft (body, or set/clear for edits) until ok: true -> space_check -> space_publish_ask. Only an owner's tap publishes. Never drop a live kind or stage.

Icon (top-level, after name): always set icon to the one closest to what the Space is about.
  icon: ${KIN_ENGINE_ICONS.join(" | ")}

Fields (under kinds.<k>.fields)
  name: {type: text, need: true, as: email}             # as: phone | email | address | web | place | tax_number | bank_code | postcode; long: true
                                                        # place: picked from the company country's states and other countries. The last three are checked where we know how that country writes them
  qty: {type: number, places: 0, unit: hrs, start: "1"} # places: 0..6 (default 2); signed: true allows <0
  price: {type: money, tap: true}                       # >=0 unless signed: true; tap: true -> agent writes wait for tap
  due: {type: date, time: true, lasts: "minutes"}       # time: true for timestamps; lasts with unique stops overlaps
  from: {type: date, until: to}                         # until: the last day of what starts here (leave, a booking, a shift). Lists read "Dec 28 – Dec 30" and a calendar shows it on each of its days. An \`apart\` with both days needs no until
  place: {type: text, applies: {kind: [meeting]}}       # goes with those choices of another field only: forms and pages leave it out for others. For looks; a rule still needs only_if
  kind: {type: choice, of: [a, b], start: "'a'"}        # choice values in formulas use single quotes: 'a'
  who: {type: person, many: true, start: "me"}          # many: true works on text, person, link, file (not choice)
  client: {type: link, to: clients, part: true}         # part: true = owned by parent (omit from roles); else use follows
  paid: {type: money, suggest: "invoice.owed"}          # suggest: what the form offers when opened on that record; also today, now, me, a company detail or a set answer. Prefer it to start for days and amounts people should look at
  code: {type: serial, pattern: "INV-{year}-{0000}", at: issue} # {company_year} = the financial year, as 26-27, counted afresh each year
  pdf: {type: file, print: invoice}                     # keeps the PDF each time that print (one of the kind's prints) is made
  ref: {type: text, auto: true, start: "'x'", need_at: [sent], words: Reference} # auto: never asked on forms
  hidden_by: {type: person, who_set: private}           # the app writes who last changed that field, so a role can say "hidden_by = me"
  title: who                                            # on kind: the field people know one by. A text, or a person, link or date when no text names it; [product, branch] for one people know by two
  asks: [name, client, due]                             # on kind: 3-6 fields shown first on form; rest under More
  tick: finish                                          # on kind, only for to-dos: the circle a list shows beside each one. A move that asks nothing, or a choice of ["yes", "no"]. Never a move that cancels, voids or closes

How it looks
  values: {left: {is: "hours - used", unit: hrs}, late: {is: "if(due < today, 'yes', 'no')", words: Overdue, late: true}} # words: names it when its key would not read well. late: true shows it in red when it says yes, or when a number is above 0; late: [overdue] for some choices. Figures take the same.

Printed pages (kinds.<k>.prints): [] for none, a list of names to lay a page out from the record's screen, or a map when a page goes to someone outside
  prints:
    invoice:
      heading: document                                 # a text value, when the page isn't always called the same. words: gives a fixed name
      stamps: {void: Void}                              # written across the page at that stage
      to: {words: Billed to, name: billed_name, show: [billed_address]}
      dates: [{show: issued, words: Date}, due]
      facts: [{show: place, as: place}]                 # as: place adds a state's code, as in Karnataka (29)
      lists: {items: {list: lines, show: [what, qty, rate, amount], none: {what: what, amount: total}}} # the first is above the totals. none: one row from the record when there are no lines
      totals: [net, {show: tax, called: company.tax_name, at: tax_rate}, {show: total, big: true}, {show: received, less: true}, {show: owed, big: true}] # in this order. at: the rate beside the name; big: stands out
      # one of totals may be a set for each answer the records of a list above give: {each: items, by: taxed_at, show: [{show: rate_tax, at: taxed_at}], none: [{show: tax, at: tax_rate}]}. show names values of those records; none: values of the record, for when there are no lines
      in_words: [total]
      notes: [notes]
      company: [address, tax_number, state, bank, upi, signature] # from Company details; name and logo are always there
      foot: Thank you.
  Only names go here: work anything out in values. Empty lines and zero amounts are left out. Only someone who may read everything a page names is offered it.

Stages, posted facts, rules and overlaps (under kinds.<k>)
  stages: {draft: {}, sent: {}, paid: {locks: true}}    # locks: true stops edits
  moves:
    send: {from: [draft], to: sent, asks: [due], sets: {sent_on: "today"}, tap: true, only_if: {say: "Future only.", is: "due >= today"}}
    done: {from: [planned], to: done, offers: [notes, photos]} # asks must be filled in; offers may be left empty
    # sets only writes valid values of a field's type; clears empties fields.
    reopen: {from: [sent, paid], to: previous, clears: [sent_on]} # previous = the stage it had before
    bill: {from: [sent], to: sent, makes: {kind: invoices, link: order, once: true, with: {client: client}, parts: {from: order_lines, to: invoice_lines, with: {what: item, amount: amount}}}}
    # makes: one save makes that record and copies its parts; once: true refuses a second.
  posted: true                                          # add or reverse only, never edit; no stages/moves
  same: [client, amount, paid_on]                       # asks "is it this one?" and lets a real duplicate through; or {fields: [...], where, say}. On posted kinds use this, NOT unique
  currency: own                                         # or a link (currency: invoice); records take currency in with (not a list by/show field)
  rules:                                                # ALWAYS true after every save; CANNOT read today or now
    ok: {say: "Overpaid.", is: "paid <= total"}
  only_if: {say: "Not in the past.", is: "day >= today"} # checked ONCE on add (not edit) or on a move, on the record as the move leaves it (already at its new stage); MAY read today/now
  stages: {settled: {always: {say: "It isn't paid.", is: "owed = 0"}}} # true for as long as it is at that stage: any save that would break it is refused, on this record or another (a payment reversed). Move the record back first. Like rules, no today, me or company
  # tell: true on a rule, only_if, always, unique or apart: everyone it stops reads its say, even when it rests on records they can't open. Only when say gives nothing away
  unique: {fields: [name], where: "stage != 'closed'", say: "Already active."} # stored fields only (not values); where ignores excluded stages; "Tea towel" and " tea TOWEL" are the same, accents too
  # takes_over: {main: "'no'"} inside unique lets the new one in and changes the old one in the same save, instead of refusing.
  apart: {by: [doctor], from: starts, to: ends, where: "stage != 'cancelled'", say: "Slot overlaps."}  # A plain day at the end stays free for the next one, as at a hotel. When the last day is used up too (time off, a hire by the day): to: "last_day + 1"
  # each: [doctor, room, patient] instead of by: no two that share any ONE of them overlap. Never write an overlap as a count() rule.
  done: "stage = 'paid'"                                # every stage must be able to reach done
  waits: {on: holder, by: due, while: "stage = 'open'", say: "Return it"} # needs done; or named map {pay: {...}, sign: {...}}. on: a person field, or a role here: everyone who holds it until one of them acts, or the owners when nobody can
  # Approval: waits: {on: approver, while: "stage = 'asked' and who != me", say: "Approve or refuse"} and on the move only_if "who != me". me = whoever is asked, so nobody is asked about their own. No by: it shows at once.
  repeats: {on: due, every: every, when: "stage = 'paid'"} # makes the next one; every: a choice of week, 2 weeks, month, quarter, year, or a number of days. The 31st stays the 31st after February
  follows: client                                       # or [client, project]; hides record if viewer can't open linked one. A role that doesn't open clients too then shows none of these: say so to the owner, who gives both in one tap

One place for several Spaces (top-level holds)
  holds: [invoices, spending]                           # they become tabs beside this Space's own pages; each keeps its own records, rules and roles. One holder each, one level.

Cross-Space links (top-level uses)
  uses:
    clients: {}                                         # declare before linking or reading
    clients: {fields: {tier: {type: text}}, values: {owed: "sum(invoices.owed)"}} # never need: true; can't alter home rules/roles

Figures, roles and screens (top-level)
  figures:
    paid: "sum(payments.amount on paid_on where stage = 'paid')" # "on <date>" goes BEFORE "where"; enables "in 2026-12" & "by month"
  roles:
    staff:                                              # unlisted kinds/fields are hidden; owners see and do all
      orders: {see: "holder = me", show: [name, stage, total], in_full: [stock_left], fixed: [total], do: [add, edit, send]} # see: all opens every one; show: all shows every field; in_full: a total over every record, also ones they can't open; fixed: shown, but this role never sets it. An add or edit has to leave a record this role still opens; a step may lead anywhere
    crew:                                               # a list gives more on some records: here everyone's by name, and all of one's own. Each stands by itself, as if two roles
      orders: [{see: all, show: [name, stage]}, {see: "holder = me", show: all, do: [edit, send]}]
    boss: {also: [staff], orders: {see: all, do: []}}     # whoever holds boss holds staff too, and only boss is offered to people. One role per kind of person, each enough by itself
      # Omit part: true child kinds from roles; if a role must hide child fields, use follows: instead of part: true.
  screens:
    home:
      top: {figures: [paid in this_month, paid by month, paid by method]} # by a choice, text, person, link or date field, or stage
      do: {buttons: [add orders]}                       # include add <kind> for starting kinds
      open: {list: orders, where: "stage = 'open'", show: [name, due], as: [rows, board, calendar], by: stage, on: due, sort: due, total: amount}
      all: {instead_of: open, list: orders, show: [name, stage], sort: -placed_on} # tab beside open; "-" puts the newest or largest first
    order:
      of: orders                                        # record detail screen: record takes a LIST of field names
      info: {record: [name, client, owed, status, due], lead: [owed, status]} # lead: up to 3 of them, large under the name: what someone opens it to find out
      do: {buttons: [add payments, send]}
      lines: {list: order_lines, show: [item, qty, amount]}

Automations (top-level): what the Space does by itself from the moment it is published, as the owner who published it
  automations:
    chase: {when: {late: orders, by: 10}, agent: "Draft a short, polite reminder and show it to me.", needs: [mail]} # asks the company's lead agent; anything it changes or sends still waits for a tap
    soon: {when: {due: orders, within: 7}, tell: [me, staff, holder], say: "Keep it or cancel it?"} # me = the owner it acts as; a role here; a person field on the record
    yours: {when: {given: orders, to: holder}, tell: holder} # added with someone there, or changed to them: "Rhea gave you order X"
    asked: {when: {added: requests}, tell: approver} # and the answer: {when: {moved: requests, to: approved}, tell: who}. Whoever did it isn't told
  when is one of: {added: k} | {given: k, to: person field} | {moved: k, to: stage} | {late: k, by: 3} | {due: k, within: 7} | {figure: owed, above: 5000, in: this_month}
  late and due go by the kind's waits (wait: pay picks one). waits already reminds its own people the day before, on the day and once late. tell goes to each one's bell: use it only to tell others, or earlier.
  needs: mail, calendar, or what a connection is called. Until it is connected the automation waits; the owner sees Connect on the card.

People outside the company (top-level outside): what a link lets someone with no account see and do. Say to the owner exactly what they will see. Only a person makes a link, by a tap on the record (or on the Space, for a form); you never can
  outside:
    apply: {words: Work with us, add: applications, asks: [name, email, cv], by: [hiring]} # a form: adds one record, shows nothing back. asks must cover every needed field; text, number, money, date, choice and file only. by: roles that may make links beside owners
    approval:                                           # one record to look at and answer
      words: Your quote
      of: quotes
      where: "stage != 'draft'"                         # opens only while this holds, by what is on the record itself
      show: [number, client_name, total, stage]         # these and nothing else. Values come out as an owner reads them. stage tells them later what they answered. Never a link field: add a value such as client_name: "client.name"
      lists: {quote_lines: {show: [what, amount]}}      # its parts, or a kind linked to it: {invoices: {show: [number, owed, pdf], where: "stage != 'draft'", sort: -due}}
      do: [accept, decline]                             # moves of this Space that make no other record; what they ask and offer is the form, so ask a name there
      days: 14                                          # how long a link lives; 30 when left out
  me is nobody there. A rule that can stop them and goes by anything the link doesn't show fails the check until it says tell: true, or is left out: unique: [email] on a form tells a stranger who applied.

Formulas
  Single quotes for text ('open'); operators: + - * / = != < <= > >= and or not; stage in ('a', 'b'); people has me;
  if(test, a, b); round(x) (keeps money type; a money value or figure that divides, or multiplies by decimals, needs it); blank(x); not blank(x); days(a, b);
  workdays(first_day, last_day): days worked, both ends counted, without days off and holidays (Company details; past the last holiday listed, only days off): time off from Friday to Monday is 2. add_workdays(asked_on, 2): the day 2 working days later. In an example: company: {days_off: [sat, sun], holidays: [2026-12-25]};
  state_of(x): the state a place or tax number is in, blank for one abroad or that names none;
  sum(k.f on d where ...); count(k where ...); earliest(k.d); latest(k.d); ("on" ALWAYS before "where").
  first(k.f on d) and last(k.f on d): the value on the oldest or newest record by d.
  sum(expenses.amount on bought from starts to ends where category = this.category) # both days count; this.x = the record the formula is on; no link needed
  sum(lines.amount by tax_rate as round(amount * tax_rate / 100)) # worked out once per tax_rate, then added
  currency = the record's code: "where currency = this.currency" keeps a sum in one currency; "currency = advance.currency and amount <= advance.amount" compares two.
  today, now (due < now fits dates and timestamps), me, added_by, added_at, changed_at, stage_since.
  company.state, .country, .tax_registered, .tax_rate, .year_start, .year_end (its last day), .three_months_ago, .last_month_end, .home_currency, .name,
    .tax_number, .tax_id_name (GSTIN, VAT number), .tax_name (GST, VAT), .state_tax_name (SGST; blank where a tax isn't split by state), .tax_code (its usual HSN or SAC), .export_undertaking, .prices_include_tax (yes or no). Any may be blank.
  One hop through a link (item.name). Blank != 0, and a test on a blank is neither yes nor no: put not blank(x) and ... first. Different currencies never add.
  Money formulas only use 0 or another money field (no non-zero money literals; store thresholds/fees as a money field on a record).

Examples (space_check fails any rule/value/stage no example settles, and returns ready-to-paste examples)
  steps: {add: k, as: a, with: {...}}, {edit: a, with: {...}}, {move: a, by: m, with: {...}, as: b}, {reverse: a}, # as on a move names the record it makes. A time is "2026-12-24T09:30"
    {together: [{add: ...}, {add: ...}]}, {day: 2026-12-25},
    {expect: {a.val: 10, a.done: false, paid: 500, "paid in 2026-12": 500}},
    {refuse: {add: k, with: {...}}, because: rule_name} # because: rule/only_if name, the stage of an unnamed always, only_if, unique, apart, locked, needs, from, type.
  Cover: every value & figure (for "on" money figures expect BOTH bare figure AND one "in YYYY-MM"; multi-currency as "47200 + 200 USD"),
    record.done at every stage, 1 refusal per rule/only_if/unique/apart, boundary just inside & outside each test.

A complete Space that passes space_check:
`;
