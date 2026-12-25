// Four invented companies as an agent would write them from the guide, each used over two months: who
// hasn't done it, a month that closes, a share kept as it was, and the best of several as a link.
/** Who has not paid this month or read a notice: a list, a count, and who is reminded. */
export const SOCIETY = `space: society
name: Housing society
icon: home
kinds:
  flats:
    title: number
    words: {one: Flat, many: Flats}
    fields:
      number: {type: text, need: true}
      owner: {type: person, need: true}
      dues: {type: money, need: true}
    unique: [number]
    values:
      paid: {is: "sum(payments.amount on paid_on from company.last_month_end + 1 to today)", words: Paid this month}
      unpaid: {is: "if(paid < dues, 'yes', 'no')", late: true}
      pay_by: "company.last_month_end + 10"
    done: "unpaid = 'no'"
    waits: {on: owner, by: pay_by, say: Pay this month's dues}
  payments:
    title: flat
    words: {one: Payment, many: Payments}
    posted: true
    same: [flat, amount, paid_on]
    fields:
      flat: {type: link, to: flats, need: true}
      amount: {type: money, need: true}
      paid_on: {type: date, need: true, start: today}
  notices:
    title: name
    words: {one: Notice, many: Notices}
    fields:
      name: {type: text, need: true}
      read_by: {type: date, need: true}
    stages: {draft: {}, sent: {}}
    moves:
      send: {from: [draft, sent], to: sent, makes: {kind: receipts, link: notice, once: true, each: {flat: flats}}}
    values:
      not_read: "count(receipts where stage = 'unread')"
    done: "stage = 'sent'"
  receipts:
    title: [flat, notice]
    words: {one: Receipt, many: Receipts}
    fields:
      notice: {type: link, to: notices, need: true}
      flat: {type: link, to: flats, need: true}
    stages: {unread: {}, read: {locks: true}}
    moves:
      mark_read: {from: [unread], to: read}
    done: "stage = 'read'"
    waits: {on: flat.owner, by: notice.read_by, say: Read the notice}
figures:
  flats_not_paid: "count(flats where unpaid = 'yes')"
roles:
  resident:
    flats: {see: "owner = me"}
    payments: {see: "flat.owner = me"}
    notices: {see: all, show: [name, read_by]}
    receipts: {see: "flat.owner = me", do: [mark_read]}
screens:
  home:
    now: {figures: [flats_not_paid]}
    do: {buttons: [add payments, add notices, add flats]}
    not_paid: {list: flats, where: "unpaid = 'yes'", show: [number, owner, dues, unpaid]}
    not_read: {list: receipts, where: "stage = 'unread'", show: [notice, flat]}
    notices: {list: notices, show: [name, not_read]}
examples:
  - say: Two flats over two months. One reads and pays, the other is on both lists.
    today: 2026-11-05
    me: zoya
    steps:
      - {add: flats, as: a, with: {number: "1", owner: ana, dues: 100}}
      - {add: flats, as: b, with: {number: "2", owner: ben, dues: 100}}
      - {add: notices, as: water, with: {name: Water, read_by: 2026-11-08}}
      - {expect: {water.done: false}}
      - {move: water, by: send}
      - {expect: {water.not_read: 2, water.done: true}}
      - {add: payments, with: {flat: a, amount: 100, paid_on: 2026-11-01}}
      - {expect: {a.paid: 100, a.unpaid: "no", a.done: true, b.unpaid: "yes", b.done: false, flats_not_paid: 1, a.pay_by: 2026-11-10}}
      - {day: 2026-12-02}
      - {expect: {a.paid: 0, a.unpaid: "yes", flats_not_paid: 2}}
      - {add: payments, with: {flat: b, amount: 100, paid_on: 2026-12-03}}
      - {expect: {b.paid: 0}}
  - say: Whoever moves in later is asked when it is sent again, and nobody is asked twice.
    today: 2026-12-02
    me: zoya
    people: {ana: resident}
    steps:
      - {add: flats, as: a, with: {number: "1", owner: ana, dues: 100}}
      - {add: notices, as: n, with: {name: Lift, read_by: 2026-12-08}}
      - {add: receipts, as: r, with: {notice: n, flat: a}}
      - {expect: {r.done: false, n.not_read: 1}}
      - {move: r, by: mark_read, who: ana}
      - {expect: {r.done: true, n.not_read: 0}}
      - {add: flats, as: b, with: {number: "2", owner: ben, dues: 0}}
      - {move: n, by: send}
      - {expect: {n.not_read: 1, b.unpaid: "no"}}
`;
/** A closed month refuses hours dated in it, and a raise changes nothing that was worked before it. */
export const STUDIO = `space: studio
name: Studio hours
icon: book
kinds:
  people:
    title: name
    words: {one: Person, many: People}
    fields:
      name: {type: text, need: true}
      rate: {type: money, need: true}
  months:
    title: name
    words: {one: Month, many: Months}
    fields:
      name: {type: text, need: true}
      starts: {type: date, need: true}
      ends: {type: date, need: true}
    stages:
      open: {}
      closed: {locks: true, closes: {from: starts, to: ends, of: {hours: day}, say: That month is closed., tell: true, still: {hours: [bill]}}}
    moves:
      close: {from: [open], to: closed}
      reopen: {from: [closed], to: open}
    values:
      worked: "sum(hours.spent on day from starts to ends)"
      worth: "sum(hours.amount on day from starts to ends)"
    done: "stage = 'closed'"
  hours:
    title: what
    words: {one: Entry, many: Hours}
    fields:
      what: {type: text, need: true}
      who: {type: link, to: people, need: true}
      day: {type: date, need: true, start: today}
      spent: {type: number, unit: hrs, need: true}
      rate: {type: money, auto: true, start: "who.rate"}
    stages: {logged: {}, billed: {}}
    moves:
      bill: {from: [logged], to: billed}
    values:
      amount: "round(spent * rate)"
roles:
  team:
    people: {see: all, show: [name]}
    hours: {see: all, show: [what, who, day, spent, stage], do: [add, edit]}
  books:
    people: {see: all}
    months: {see: all, do: [add, close, reopen]}
    hours: {see: all, do: [bill]}
screens:
  home:
    do: {buttons: [add hours, add months, add people]}
    all: {list: hours, show: [what, who, day, spent, stage]}
    months: {list: months, show: [name, worked, worth, stage]}
examples:
  - say: November is closed. A raise, a late entry and a correction leave it as it was, until it is opened again.
    today: 2026-11-30
    me: zoya
    people: {dev: books, rhea: team}
    steps:
      - {add: people, as: ana, with: {name: Ana, rate: 10}}
      - {add: people, as: ben, with: {name: Ben, rate: 20}}
      - {add: months, as: nov, with: {name: November, starts: 2026-11-01, ends: 2026-11-30}, who: dev}
      - {add: hours, as: logo, with: {what: Logo, who: ana, spent: 3}, who: rhea}
      - {add: hours, as: site, with: {what: Site, who: ana, spent: 1}, who: rhea}
      - {edit: site, with: {who: ben}, who: rhea}
      - {expect: {nov.worked: 4, nov.worth: 50, nov.done: false, site.amount: 20}}
      - {day: 2026-12-03}
      - {move: nov, by: close, who: dev}
      - {edit: ana, with: {rate: 15}}
      - {refuse: {add: hours, with: {what: Late, who: ana, day: 2026-11-01, spent: 1}}, because: closed}
      - {refuse: {edit: logo, with: {spent: 2}}, because: closed}
      - {refuse: {reverse: logo}, because: closed}
      - {move: logo, by: bill, who: dev}
      - {add: hours, as: dec, with: {what: Call, who: ana, day: 2026-12-01, spent: 2}, who: rhea}
      - {refuse: {edit: dec, with: {day: 2026-11-30}}, because: closed}
      - {expect: {nov.worked: 4, nov.worth: 50, nov.done: true, dec.amount: 30, logo.amount: 30}}
      - {move: nov, by: reopen, who: dev}
      - {edit: logo, with: {spent: 2}, who: rhea}
      - {expect: {nov.worked: 3, nov.worth: 40}}
`;
/** What a stylist earned is kept at the share of that day. The desk finishes visits and never sees it. */
export const SALON = `space: salon
name: Salon
icon: calendar
kinds:
  stylists:
    title: name
    words: {one: Stylist, many: Stylists}
    fields:
      name: {type: text, need: true}
      person: {type: person, need: true}
      share: {type: number, places: 0, unit: percent, need: true}
  visits:
    title: client
    words: {one: Visit, many: Visits}
    fields:
      client: {type: text, need: true}
      stylist: {type: link, to: stylists, need: true}
      starts: {type: date, time: true, need: true}
      minutes: {type: number, places: 0, unit: min, need: true}
      price: {type: money, need: true}
      share_then: {type: number, places: 0, unit: percent, auto: true, words: Share then}
    apart: {by: [stylist], from: starts, to: "starts + minutes", say: That stylist is busy then.}
    stages: {booked: {}, finished: {locks: true}}
    moves:
      finish: {from: [booked], to: finished, sets: {share_then: "stylist.share"}}
    values:
      earned: "round(price * share_then / 100)"
    done: "stage = 'finished'"
figures:
  earned: "sum(visits.earned on starts where stage = 'finished')"
roles:
  desk:
    stylists: {see: all, show: [name]}
    visits: {see: all, show: [client, stylist, starts, minutes, price, stage], do: [add, edit, finish]}
  stylist:
    stylists: {see: "person = me"}
    visits: {see: "stylist.person = me"}
screens:
  home:
    now: {figures: [earned]}
    do: {buttons: [add visits, add stylists]}
    all: {list: visits, show: [client, stylist, starts, stage, earned], sort: starts}
examples:
  - say: Ana's share goes up in December. What she earned in November stays.
    today: 2026-11-20
    me: zoya
    people: {dev: desk}
    steps:
      - {add: stylists, as: ana, with: {name: Ana, person: ana, share: 40}}
      - {add: visits, as: bea, with: {client: Bea, stylist: ana, starts: "2026-11-20T10:00", minutes: 30, price: 100}, who: dev}
      - {refuse: {add: visits, with: {client: Cy, stylist: ana, starts: "2026-11-20T10:29", minutes: 30, price: 100}}, because: apart}
      - {add: visits, as: cy, with: {client: Cy, stylist: ana, starts: "2026-11-20T10:30", minutes: 30, price: 100}, who: dev}
      - {expect: {bea.done: false, earned: 0}}
      - {move: bea, by: finish, who: dev}
      - {day: 2026-12-01}
      - {edit: ana, with: {share: 50}}
      - {add: visits, as: di, with: {client: Di, stylist: ana, starts: "2026-12-01T10:00", minutes: 30, price: 100}, who: dev}
      - {move: di, by: finish, who: dev}
      - {expect: {bea.earned: 40, di.earned: 50, bea.done: true, earned: 90, "earned in 2026-11": 40}}
`;
/** The cheapest supplier as a link, and a correction to a closed month that goes into the open one. */
export const FACTORY = `space: factory
name: Factory
icon: box
kinds:
  suppliers:
    title: name
    words: {one: Supplier, many: Suppliers}
    fields: {name: {type: text, need: true}}
  items:
    title: name
    words: {one: Item, many: Items}
    fields: {name: {type: text, need: true}}
    values:
      cheapest: "first(quotes.supplier on price where stage = 'open')"
      best_price: "min(quotes.price where stage = 'open')"
  quotes:
    title: supplier
    words: {one: Quote, many: Quotes}
    fields:
      item: {type: link, to: items, need: true}
      supplier: {type: link, to: suppliers, need: true}
      price: {type: money, need: true}
    stages: {open: {}, over: {locks: true}}
    moves:
      end: {from: [open], to: over}
  months:
    title: name
    words: {one: Month, many: Months}
    fields:
      name: {type: text, need: true}
      starts: {type: date, need: true}
      ends: {type: date, need: true}
    stages:
      open: {}
      closed: {locks: true, closes: {from: starts, to: ends, of: {output: counts_on}, say: That month is closed.}}
    moves:
      close: {from: [open], to: closed}
      reopen: {from: [closed], to: open}
    values:
      made: "sum(output.pieces on counts_on from starts to ends)"
    done: "stage = 'closed'"
  output:
    title: made_on
    words: {one: Output, many: Output}
    posted: true
    same: [item, made_on, pieces]
    fields:
      item: {type: link, to: items, need: true}
      made_on: {type: date, need: true, start: today}
      pieces: {type: number, places: 0, signed: true, need: true}
      counts_on: {type: date, auto: true, start: "if(count(months where stage = 'closed' and starts <= this.made_on and this.made_on <= ends) = 0, made_on, today)"}
screens:
  home:
    do: {buttons: [add output, add quotes, add items, add suppliers, add months]}
    items: {list: items, show: [name, cheapest, best_price]}
    months: {list: months, show: [name, made, stage]}
examples:
  - say: Ace is cheapest in November and Bolt once that quote is over.
    today: 2026-11-10
    me: zoya
    steps:
      - {add: suppliers, as: ace, with: {name: Ace}}
      - {add: suppliers, as: bolt, with: {name: Bolt}}
      - {add: items, as: nail, with: {name: Nail}}
      - {expect: {nail.cheapest: null, nail.best_price: null}}
      - {add: quotes, with: {item: nail, supplier: bolt, price: 12}}
      - {add: quotes, as: q, with: {item: nail, supplier: ace, price: 10}}
      - {expect: {nail.cheapest: ace, nail.best_price: 10}}
      - {day: 2026-12-10}
      - {move: q, by: end}
      - {expect: {nail.cheapest: bolt, nail.best_price: 12}}
  - say: Five pieces too many were counted in November. The correction goes into December.
    today: 2026-11-10
    me: zoya
    steps:
      - {add: items, as: nail, with: {name: Nail}}
      - {add: months, as: nov, with: {name: November, starts: 2026-11-01, ends: 2026-11-30}}
      - {add: months, as: dec, with: {name: December, starts: 2026-12-01, ends: 2026-12-31}}
      - {add: output, as: first, with: {item: nail, made_on: 2026-11-30, pieces: 100}}
      - {expect: {nov.made: 100, nov.done: false}}
      - {day: 2026-12-10}
      - {move: nov, by: close}
      - {refuse: {reverse: first}, because: closed}
      - {add: output, as: fix, with: {item: nail, made_on: 2026-11-30, pieces: -5}}
      - {add: output, with: {item: nail, made_on: 2026-12-01, pieces: 50}}
      - {expect: {fix.counts_on: 2026-12-10, nov.made: 100, nov.done: true, dec.made: 45}}
`;
/** Sending a bill shuts the hours on it, with their notes, and leaves room for one step. */
export const BILLS = `space: bills
name: Bills
icon: book
kinds:
  people:
    title: name
    fields: {name: {type: text, need: true}, rate: {type: money, need: true}}
  bills:
    title: name
    fields: {name: {type: text, need: true}}
    stages:
      draft: {}
      sent: {locks: true, closes: {of: {hours: bill}, say: These hours are billed., still: {hours: [praise]}}}
    moves:
      send: {from: [draft], to: sent}
      take_back: {from: [sent], to: draft}
    values:
      total: "sum(hours.amount)"
  hours:
    title: what
    fields:
      what: {type: text, need: true}
      who: {type: link, to: people, need: true}
      bill: {type: link, to: bills}
      spent: {type: number, unit: hrs, need: true}
      rate: {type: money, auto: true, start: "who.rate"}
      praised: {type: date, auto: true}
    stages: {logged: {}, agreed: {}}
    moves:
      agree: {from: [logged], to: agreed}
      praise: {from: [logged, agreed], to: agreed, sets: {praised: "today"}}
    values:
      amount: "round(spent * rate)"
  notes:
    fields:
      hour: {type: link, to: hours, part: true, need: true}
      text: {type: text, need: true}
roles:
  team:
    people: {see: all, show: [name]}
    hours: {see: all, show: [what, who, bill, spent, stage], do: [add, edit, agree, praise]}
  books:
    bills: {see: all, do: [add, edit, send, take_back]}
    hours: {see: all, show: [what, amount]}
`;
