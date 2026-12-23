/** Three invented Spaces people outside take part in: a form, one record to answer, and their own few things. */
export const JOBS = `space: jobs
name: Applications
kinds:
  applications:
    title: name
    words: {one: Application, many: Applications}
    fields:
      name: {type: text, need: true}
      email: {type: text, as: email, need: true}
      field: {type: choice, of: [workshop, office], need: true}
      cv: {type: file, need: true}
      photos: {type: file, many: true}
      why: {type: text, long: true}
      score: {type: number, places: 0}
      handled_by: {type: person}
    stages: {new: {}, invited: {}, closed: {locks: true}}
    moves:
      invite: {from: [new], to: invited}
      close: {from: [new, invited], to: closed}
    done: "stage = 'closed'"
roles:
  hiring:
    applications: {see: all, do: [edit, invite, close]}
screens:
  home:
    all: {list: applications, show: [name, field, stage]}
outside:
  apply:
    words: Work with us
    add: applications
    asks: [name, email, field, cv, photos, why]
    by: [hiring]
examples:
  - say: Asha applies for the workshop and is closed after being invited.
    today: 2026-12-22
    steps:
      - {add: applications, as: asha, with: {name: Asha, email: asha@example.com, field: workshop, cv: cv.pdf}}
      - {expect: {asha.done: false}}
      - {move: asha, by: invite}
      - {expect: {asha.done: false}}
      - {move: asha, by: close}
      - {expect: {asha.done: true}}
`;
export const QUOTES = `space: offers
name: Quotes
kinds:
  quotes:
    title: number
    words: {one: Quote, many: Quotes}
    fields:
      number: {type: serial, pattern: "Q-{000}"}
      client_name: {type: text, need: true}
      valid_until: {type: date, need: true}
      margin: {type: money}
      answered_by: {type: text, need_at: [accepted, declined], words: Your name}
      note: {type: text, long: true}
      answered_on: {type: date, auto: true}
    stages: {draft: {}, sent: {}, accepted: {locks: true}, declined: {locks: true}}
    moves:
      send: {from: [draft], to: sent}
      accept: {from: [sent], to: accepted, asks: [answered_by], offers: [note], sets: {answered_on: "today"}, only_if: {say: "This quote has run out.", is: "valid_until >= today", tell: true}}
      decline: {from: [sent], to: declined, asks: [answered_by], offers: [note], sets: {answered_on: "today"}}
    values:
      total: "sum(quote_lines.amount)"
    done: "stage in ('accepted', 'declined')"
  quote_lines:
    title: what
    words: {one: Line, many: Lines}
    fields:
      quote: {type: link, to: quotes, part: true, need: true}
      what: {type: text, need: true}
      amount: {type: money, need: true}
      cost: {type: money}
roles:
  sales:
    quotes: {see: all, show: [number, client_name, valid_until, total, stage, answered_by, note], do: [add, edit, send]}
screens:
  home:
    all: {list: quotes, show: [number, client_name, total, stage]}
outside:
  approval:
    words: Your quote
    of: quotes
    where: "stage != 'draft'"
    show: [number, client_name, valid_until, total]
    lists:
      quote_lines: {show: [what, amount]}
    do: [accept, decline]
    by: [sales]
    days: 14
examples:
  - say: A quote of two lines comes to 500, is sent and accepted.
    today: 2026-12-22
    steps:
      - {add: quotes, as: q, with: {client_name: Lumen, valid_until: 2026-12-30}}
      - {add: quote_lines, with: {quote: q, what: Shelf, amount: 300}}
      - {add: quote_lines, with: {quote: q, what: Desk, amount: 200}}
      - {expect: {q.total: 500, q.done: false}}
      - {move: q, by: send}
      - {expect: {q.done: false}}
      - {move: q, by: accept, with: {answered_by: Asha}}
      - {expect: {q.done: true}}
  - say: One that ran out yesterday can only be declined.
    today: 2026-12-22
    steps:
      - {add: quotes, as: late, with: {client_name: Lumen, valid_until: 2026-12-21}}
      - {move: late, by: send}
      - {refuse: {move: late, by: accept, with: {answered_by: Asha}}, because: only_if}
      - {move: late, by: decline, with: {answered_by: Asha}}
      - {expect: {late.done: true}}
  - say: One that runs out today can be accepted.
    today: 2026-12-22
    steps:
      - {add: quotes, as: last, with: {client_name: Lumen, valid_until: 2026-12-22}}
      - {move: last, by: send}
      - {move: last, by: accept, with: {answered_by: Asha}}
      - {expect: {last.done: true}}
`;
export const CUSTOMERS = `space: customers
name: Clients
kinds:
  customers:
    title: name
    words: {one: Client, many: Clients}
    fields:
      name: {type: text, need: true}
      notes: {type: text, long: true}
roles:
  desk:
    customers: {see: all, do: [add, edit]}
screens:
  home:
    all: {list: customers, show: [name]}
examples:
  - say: Lumen is a client.
    today: 2026-12-22
    steps:
      - {add: customers, as: lumen, with: {name: Lumen}}
      - {expect: {lumen.name: Lumen}}
`;
export const BILLS = `space: billing
name: Invoices
uses:
  customers: {values: {owed: "sum(bills.owed where stage = 'sent')"}}
kinds:
  bills:
    title: number
    words: {one: Invoice, many: Invoices}
    follows: customer
    fields:
      number: {type: serial, pattern: "B-{000}", at: send}
      customer: {type: link, to: customers, need: true}
      total: {type: money, need: true}
      due: {type: date, need: true}
      remark: {type: text}
      pdf: {type: file}
    stages: {draft: {}, sent: {}, settled: {locks: true}}
    moves:
      send: {from: [draft], to: sent}
      settle: {from: [sent], to: settled}
      drop: {from: [draft], to: settled}
    values:
      owed: "total - sum(receipts.amount)"
    done: "stage = 'settled'"
  receipts:
    posted: true
    words: {one: Payment, many: Payments}
    same: [bill, amount, on_day]
    fields:
      bill: {type: link, to: bills, need: true}
      amount: {type: money, need: true}
      on_day: {type: date, need: true, start: "today"}
roles:
  desk:
    bills: {see: all, do: [add, edit, send, settle, drop]}
    receipts: {see: all, do: [add]}
screens:
  home:
    all: {list: bills, show: [number, customer, total, owed, stage]}
outside:
  account:
    words: Your invoices
    of: customers
    show: [name, owed]
    lists:
      bills: {show: [number, due, total, owed, stage, pdf], where: "stage != 'draft'", sort: -due}
    by: [desk]
examples:
  - say: Lumen was sent one bill of 500 and paid 200. A second is still a draft, so 300 is owed.
    today: 2026-12-22
    steps:
      - {add: customers, as: lumen, with: {name: Lumen}}
      - {add: bills, as: first, with: {customer: lumen, total: 500, due: 2026-12-30}}
      - {add: bills, as: second, with: {customer: lumen, total: 900, due: 2026-12-31}}
      - {expect: {first.owed: 500, lumen.owed: 0, first.done: false}}
      - {move: first, by: send}
      - {expect: {first.done: false}}
      - {add: receipts, with: {bill: first, amount: 200}}
      - {expect: {first.owed: 300, second.owed: 900, lumen.owed: 300}}
      - {move: first, by: settle}
      - {expect: {first.done: true, first.owed: 300, lumen.owed: 0}}
      - {move: second, by: drop}
      - {expect: {second.done: true}}
`;
export const OUTSIDE_SOURCES = [
  { space: "jobs", version: 1, body: JOBS },
  { space: "offers", version: 1, body: QUOTES },
  { space: "customers", version: 1, body: CUSTOMERS },
  { space: "billing", version: 1, body: BILLS },
];
