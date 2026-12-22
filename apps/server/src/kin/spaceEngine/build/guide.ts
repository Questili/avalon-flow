/** Read by an agent that has never seen the language. `build.test.ts` compiles and plays the example. */
export const GUIDE_EXAMPLE = `space: loans
name: Equipment loans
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

export const GUIDE = `A Space is one YAML definition: the records people keep, what is worked out from them, what is refused, who sees what, and the pages. The app draws it. You never write code or choose a look. A key this page doesn't name is refused.

Before you draft
1. space_map shows what the company has, and with space: name that Space's whole definition. Link to a kind that exists; never make a second one.
2. Ask the person at most three questions, only ones that change the result: who may see it, can it happen in parts, when is it finished.
3. Tell them one short story with real numbers and ask if the answer is right. That story becomes an example.

Parts
kinds: records. Ids are small letters and _, and are unique in the whole company. title names the field that names a record. words: {one, many, add} is what people call it.
fields: type is text (as: phone, email, address or web), number (unit; places: decimals kept, 2 unless you say), money (neither goes below zero unless signed: true), date (time: true for a time), choice (of: [a, b]), person, link (to: kind), file, or serial (pattern: "S-{0000}", at: the move that gives the number). many: true holds several, on text, person, link and file. need: true must be filled; need_at: [stages] only while it is at one of those. start is a formula. auto: true is filled only by its start, a move or the app: no form asks it and no role changes it. words is its label. part: true on a link makes the record belong to its parent: whoever may edit the parent adds and changes its parts, so no role lists them. If a role may only add them, such as payments, use follows instead.
stages and moves: where a record can be and the only ways between. locks: true stops edits. asks: [field] must be filled to move. sets: {field: formula} is what the move fills in by itself. tap: true needs a person.
asks: [fields] on a kind is what its form asks first, in order; the rest wait under More. Three to six is right.
posted: true: facts that are added or reversed, never edited, such as a payment or a stock count. No stages. Refunds are their own record.
values: a formula for each record. figures: a formula for the whole Space, given a date with "on" to split by period, as in "sum(payments.amount on paid_on)".
rules: {name: {say, is}}. True after every save; say is what people read when it isn't. A rule can't read today or now. What must stay true is a rule, even if it is about one stage: "stage != 'handed_back' or owed <= 0" also stops a later refund. An only_if on the move would not.
only_if: {say, is}, or several named ones, on a kind or on a move. Asked once, when adding or making that move, so it may read today or now.
unique: [fields] refuses a second one. same: [fields] on a posted kind asks if it is the one already there.
done: when nothing more is needed. waits: {on: person field, by: date field, while: test, say: words} reminds that person until it is done, so it needs done. For several, name each: waits: {approve: {on: checker}, pay: {on: payer, by: due}}.
follows: a link, or a list of them. Whoever can't open the linked record can't open this one.
uses: name another Space's kind here before you link to it or read it: uses: {clients: {}}. uses: {clients: {fields: {...}, values: {...}}} adds to it, never needed ones. Only its own Space sets its roles, rules and stages.
roles: for each kind, see (all, or a test), show ([fields], or all), do ([add, edit, reverse, or a move]). What isn't listed isn't seen. Owners see and do everything. A figure is shown only to a role that may read everything it reads. Every count and sum a role is shown covers only records it may open; in_full: [value] gives that one value worked out over all of them, so name it only when the owner agrees.
screens: home, and one for a kind with of: kind. Give a button to add every kind people start from, or an empty Space has no way in. Blocks: figures, list (where, show, by, on, sort, total; as: rows, board, calendar), record, buttons. instead_of: mine on a list makes it a tab beside the list called mine, for two ways in to the same records. "late in this_month" and "paid by month" split a figure that has "on". On a screen of a kind, list: payments shows that record's own.
examples: say, today (a day, or a time such as "2026-12-22T09:31"), me, steps: add, edit, move, reverse, together (a list of steps saved at once), day (the story goes on from that later day, as in {day: 2027-03-20}), expect, refuse with because (the rule's or only_if's name; only_if when it has none; or unique, locked, needs, from, or type when a field can't hold it, such as an amount below zero).
space_check fails what no example settles, so the stories together must: expect each value and figure, a month of one as in "paid in 2026-12": 300; expect record.done, true or false, at every stage; refuse once for each rule and only_if; and for each test have one record just inside it and one just outside, as with the loan due today below. Every stage needs a way on to done.

Formulas: names, one step through a link (item.name), + - * /, = != < <= > >=, and or not, in ('a', 'b'), people has me for a field that holds several, if(test, a, b), round(x), blank(price) and not blank(price), sum(kind.field where ...), count(kind where ...), earliest(kind.date), latest(kind.date), first(kind.field on date) and last(kind.field on date) for the oldest or newest record's value, days(a, b) for the days from a to b, today, now, me, and on any record added_by, added_at, changed_at and, with stages, stage_since. A sum or count can name its days inclusively with "on day from start to end", and inside its where/from/to "this.field" reads the record the formula is on (even without a link, as in sum(expenses.amount on bought from this.month to this.month_ends where category = this.category)). A sum can also round or calculate once per group before adding with "by field as formula", as in sum(lines.amount by tax_rate as round(amount * tax_rate / 100)). added_at, changed_at and stage_since are moments with a time, so to keep the day something happened, have the move fill a date: sets: {collected_on: "today"}. Text is in single quotes. Many linked records are only read with sum, count, earliest or latest. A date with a time is late against now; a day alone is late once it is over, so due < now fits both. Blank is not zero. Amounts in different currencies don't add. Money is in the company's own currency; currency: own on a kind lets each record have its own, and currency: a link takes the linked record's. In a formula, "currency" reads a record's currency code: checking "where currency = this.currency" keeps a sum in one currency, and "currency = advance.currency and amount = advance.amount" lets amounts on two links be compared.

Then: space_draft until it answers with no problems, space_check, and space_publish_ask. Only an owner's own tap publishes. To change a live Space, send set and clear for just those parts. Its kinds and stages stay: the check refuses a version that drops one, as records may be in it.

A whole Space that works:
`;
