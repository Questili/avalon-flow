/**
 * Generic Typst template for any Space record. Performs no arithmetic and knows no business
 * concepts: every label, formatted amount, date and row comes ready in `/inputs.json`, and the
 * company logo (when set) lives under `files/`.
 */
export const PRINT_TEMPLATE = String.raw`#let d = json("/inputs.json")
#let ink = rgb("#1f2933")
#let soft = rgb("#6b7280")
#let c = d.company
#let accent = if c.primaryColor != none { rgb(c.primaryColor) } else { ink }
#let rule = if c.secondaryColor != none { rgb(c.secondaryColor) } else { rgb("#d1d5db") }
#let body-font = if c.font != none { (c.font, "Libertinus Serif") } else { "Libertinus Serif" }
#let name = if d.serial != none { d.serial } else if d.title != none { d.title } else { d.heading }
#let across = if d.stamp != none { d.stamp } else if d.unnumbered { "Draft" } else { none }

#set document(title: if name == d.heading { name } else { d.heading + " " + name })
#set page(
  paper: d.paper,
  margin: (x: 18mm, top: 18mm, bottom: 22mm),
  background: if across != none {
    rotate(-35deg, text(size: 88pt, fill: rgb(220, 38, 38, 28), weight: "bold", upper(across)))
  },
  footer: context {
    let pages = counter(page).final().first()
    set text(size: 7.5pt, fill: soft)
    set align(center)
    let foot = (c.footer, d.foot).filter(x => x != none)
    foot.join(linebreak())
    let last = (
      if d.printedOn != none [Printed #d.printedOn],
      if pages > 1 [#name · Page #counter(page).display() of #pages],
    ).filter(x => x != none)
    if foot.len() > 0 and last.len() > 0 { linebreak() }
    last.join([ · ])
  },
)
#set text(font: body-font, size: 9.5pt, fill: ink, number-width: "tabular")
#set par(leading: 0.55em)
// A very long word breaks anywhere, or it runs over what is beside it. Between its letters stands an empty
// box, as a zero-width space garbles the text somebody copies out of the PDF. Not in scripts whose
// letters join, or that have no spaces and break by themselves.
#show regex("[\p{Latin}\p{Greek}\p{Cyrillic}\p{M}\p{N}\p{P}\p{S}]{30,}"): it => it.text.clusters().join(box())
// No font here draws a digit in a key, so it is the digit.
#show regex("[0-9#*]\u{FE0F}?\u{20E3}"): it => it.text.codepoints().first()

#let label(body) = text(size: 7.5pt, fill: soft, upper(body))
#let stacked(lines) = lines.join(linebreak())
#let said(item) = [#label(item.label) \ #item.value]

#grid(
  columns: (1fr, auto),
  gutter: 10mm,
  align: (left + top, right + top),
  {
    if c.logo != none { block(below: 3mm, image("files/" + c.logo, height: 14mm)) }
    block(below: 2.5mm, text(size: 15pt, weight: "bold", c.name))
    stacked((
      if c.subtitle != none { text(fill: soft, c.subtitle) },
      ..c.address,
      ..c.lines,
    ).filter(x => x != none))
  },
  {
    block(below: 3mm, text(size: 17pt, weight: "bold", fill: accent, d.heading))
    stacked((
      if d.serial != none [No. #text(weight: "bold", d.serial)]
      else if d.unnumbered { text(fill: rgb("#dc2626"), weight: "bold")[Draft, not numbered] },
      ..d.dates.map(item => [#text(fill: soft)[#item.label:] #item.value]),
    ).filter(x => x != none))
  },
)

#v(4mm)
#line(length: 100%, stroke: 0.8pt + accent)
#v(3mm)

#if d.title != none [
  #text(size: 12pt, weight: "bold", d.title)
  #v(2mm)
]

#let party = if d.party != none {
  stacked((label(d.party.label), text(weight: "bold", d.party.name), ..d.party.lines))
}
#let facts(columns) = grid(columns: columns, column-gutter: 8mm, row-gutter: 3.5mm, ..d.facts.map(said))
#if party != none and d.facts.len() > 0 {
  grid(columns: (1fr, 1fr), gutter: 8mm, party, facts(if d.facts.len() > 3 { (1fr, 1fr) } else { (1fr,) }))
  v(5mm)
} else if party != none {
  party
  v(5mm)
} else if d.facts.len() > 0 {
  facts((1fr, 1fr))
  v(5mm)
}

#let sheet(tbl, numbered) = {
  let first = if numbered { (auto,) } else { () }
  table(
    columns: first + tbl.columns.enumerate().map(((i, _)) => if i == tbl.wide { 1fr } else { auto }),
    stroke: (x, y) => if y == 0 { (bottom: 0.8pt + accent) } else { (bottom: 0.4pt + rule) },
    inset: (x: 5pt, y: 6pt),
    align: first.map(_ => left) + tbl.columns.map(col => if col.align == "right" { right } else { left }),
    table.header(
      ..first.map(_ => text(weight: "bold")[\#]),
      ..tbl.columns.map(col => text(weight: "bold", col.label)),
    ),
    ..tbl.rows.enumerate().map(((i, row)) => first.map(_ => str(i + 1)) + row).flatten(),
    ..if tbl.at("total", default: none) != none {
      (
        table.cell(colspan: first.len() + tbl.columns.len() - 1, align: right, text(weight: "bold", tbl.total.label)),
        table.cell(align: right, text(weight: "bold", tbl.total.value)),
      )
    },
  )
}

#for tbl in d.tables {
  if d.tables.len() > 1 { block(below: 1.5mm, sticky: true, label(tbl.label)) }
  sheet(tbl, true)
  v(2mm)
}

#if d.totals.len() > 0 {
  align(right, block(width: 78mm, breakable: false, table(
    columns: (1fr, auto),
    stroke: none,
    inset: (x: 5pt, y: 4pt),
    align: (left, right),
    ..d.totals.enumerate().map(((i, one)) => {
      let shown(body) = if one.big { text(weight: "bold", body) } else { body }
      (
        ..if one.big and i > 0 { (table.hline(stroke: 0.8pt + accent),) },
        shown(one.label),
        shown(one.value),
      )
    }).flatten(),
  )))
  v(2mm)
}

#if d.inWords != none {
  block(breakable: false)[#said(d.inWords)]
  v(3mm)
}

#for note in d.notes {
  block(above: 4mm, stacked((label(note.label), ..note.value.split("\n"))))
}

#for tbl in d.below {
  v(4mm)
  block(below: 1.5mm, sticky: true, label(tbl.label))
  sheet(tbl, false)
}

#if d.pay.len() > 0 {
  v(5mm)
  block(breakable: false, stacked((label[Pay to], ..d.pay)))
}

#if d.sign != none {
  v(8mm)
  align(right, block(breakable: false)[For #text(weight: "bold", d.sign) #v(14mm) Authorised signatory])
}
`;
