/**
 * Generic A4 Typst template for any Space record. Performs no arithmetic and knows no business
 * concepts: every label, formatted amount, date, table row and summary comes pre-computed in
 * `/inputs.json`, and the company logo (when set) lives under `files/`.
 */
export const PRINT_TEMPLATE = String.raw`#let d = json("/inputs.json")
#let ink = rgb("#1f2933")
#let soft = rgb("#6b7280")
#let faint = rgb("#f9fafb")
#let c = d.company
#let accent = if c.primaryColor != none { rgb(c.primaryColor) } else { ink }
#let rule = if c.secondaryColor != none { rgb(c.secondaryColor) } else { rgb("#d1d5db") }
#let body-font = if c.font != none { (c.font, "Libertinus Serif") } else { "Libertinus Serif" }

#set document(title: d.heading + if d.serial != none { " " + d.serial } else { ": " + d.title })
#set page(
  paper: "a4",
  margin: (x: 18mm, top: 18mm, bottom: 20mm),
  background: if d.unnumbered {
    rotate(-35deg, text(size: 88pt, fill: rgb(220, 38, 38, 22), weight: "bold")[DRAFT])
  },
  footer: context {
    let page-num = counter(page).display("1 of 1", both: true)
    grid(
      columns: (1fr, auto),
      align: (left + bottom, right + bottom),
      text(size: 7.5pt, fill: soft)[#if c.footer != none [#c.footer]],
      text(size: 7.5pt, fill: soft)[#d.generatedOn · Page #page-num],
    )
  },
)
#set text(font: body-font, size: 9.5pt, fill: ink)
#set par(leading: 0.55em)

#let eyebrow(body) = text(size: 7.5pt, fill: soft, upper(body))

#grid(
  columns: (1fr, auto),
  gutter: 10mm,
  align: (left + top, right + top),
  [
    #if c.logo != none [#image("files/" + c.logo, height: 14mm) \ #v(1.5mm)]
    #text(size: 14pt, weight: "bold", c.name)
    #if c.subtitle != none [ \ #text(fill: soft, c.subtitle)]
    #if c.address != none [ \ #c.address]
    #for line in c.lines [ \ #text(size: 8.5pt, fill: soft, line)]
  ],
  [
    #text(size: 17pt, weight: "bold", fill: accent, d.heading)
    #if d.serial != none [ \ #text(weight: "bold", d.serial)] else if d.unnumbered [ \ #text(fill: rgb("#dc2626"), weight: "bold")[Unnumbered]]
    #if d.stage != none [ \ #text(size: 8.5pt, fill: soft, d.stage)]
    #for item in d.dates [ \ #text(fill: soft)[#item.label:] #item.value]
  ],
)

#v(5mm)
#line(length: 100%, stroke: 0.8pt + accent)
#v(4mm)

#if d.title != d.serial and d.title != d.heading [
  #text(size: 12pt, weight: "bold", d.title)
  #v(3mm)
]

#if d.party != none and d.fields.len() > 0 [
  #grid(
    columns: (1fr, 1fr),
    column-gutter: 10mm,
    align: (left + top, left + top),
    [
      #eyebrow(d.party.label) \
      #text(weight: "bold", d.party.name)
      #for line in d.party.lines [ \ #line]
    ],
    grid(
      columns: (1fr, 1fr),
      column-gutter: 6mm,
      row-gutter: 3mm,
      ..d.fields.map(f => [
        #eyebrow(f.label) \
        #f.value
      ])
    ),
  )
  #v(5mm)
] else if d.party != none [
  #block(width: 100%, inset: (y: 2mm))[
    #eyebrow(d.party.label) \
    #text(weight: "bold", d.party.name)
    #for line in d.party.lines [ \ #line]
  ]
  #v(3mm)
] else if d.fields.len() > 0 [
  #grid(
    columns: (1fr, 1fr),
    column-gutter: 10mm,
    row-gutter: 3.5mm,
    ..d.fields.map(f => [
      #eyebrow(f.label) \
      #f.value
    ])
  )
  #v(5mm)
]

#for tbl in d.tables [
  #if d.tables.len() > 1 [
    #eyebrow(tbl.label)
    #v(1.5mm)
  ]
  #let col-widths = (auto,) + tbl.columns.enumerate().map(((i, col)) => if i == 0 { 1fr } else { auto })
  #let col-align = (left,) + tbl.columns.map(col => if col.align == "right" { right } else { left })
  #table(
    columns: col-widths,
    stroke: (x, y) => if y == 0 { (bottom: 0.8pt + accent) } else { (bottom: 0.4pt + rule) },
    fill: (x, y) => if y == 0 { faint } else { none },
    inset: (x: 5pt, y: 5.5pt),
    align: (x, y) => col-align.at(x),
    table.header(
      text(weight: "bold", "#"),
      ..tbl.columns.map(col => text(weight: "bold", col.label)),
    ),
    ..tbl.rows.enumerate().map(((idx, r)) => (str(idx + 1), ..r)).flatten(),
    ..if tbl.at("totalValue", default: none) != none {
      let span = tbl.columns.len()
      (
        table.cell(colspan: span, align: right, text(weight: "bold", tbl.totalLabel)),
        table.cell(align: right, text(weight: "bold", tbl.totalValue)),
      )
    } else { () },
  )
  #if tbl.at("truncatedNote", default: none) != none [
    #v(1.5mm)
    #text(size: 8pt, fill: soft, tbl.truncatedNote)
  ]
  #v(4mm)
]

#if d.summary.len() > 0 [
  #align(right, box(width: 78mm, table(
    columns: (1fr, auto),
    stroke: none,
    inset: (x: 5pt, y: 4pt),
    align: (left, right),
    ..d.summary.enumerate().map(((i, s)) => (
      ..(if s.emphasis and i > 0 { (table.hline(stroke: 0.8pt + accent),) } else { () }),
      if s.emphasis { text(weight: "bold", s.label) } else { [#s.label] },
      if s.emphasis { text(weight: "bold", s.value) } else { [#s.value] },
    )).flatten(),
  )))
  #v(4mm)
]

#for note in d.notes [
  #v(2mm)
  #eyebrow(note.label) \
  #note.value
]
`;
