/**
 * Generic Typst template for any Space record. Performs no arithmetic and knows no business
 * concepts: every label, formatted amount, date and row comes ready in `/inputs.json`, and the
 * company logo (when set) lives under `files/`. A company's own look (`look.ts`) is options read here:
 * every word stays this template's, so no look can change or lose one.
 */
export const PRINT_TEMPLATE = String.raw`#let d = json("/inputs.json")
#let look = d.at("look", default: none)
#let of(name, plain) = if look == none { plain } else { look.at(name) }
#let hue(name, plain) = if look == none { plain } else { rgb(look.at(name)) }
#let ink = hue("text", rgb("#1f2933"))
#let soft = hue("soft", rgb("#6b7280"))
#let c = d.company
#let accent = if look != none { rgb(look.accent) } else if c.primaryColor != none { rgb(c.primaryColor) } else { ink }
#let rule = if look != none { rgb(look.line) } else if c.secondaryColor != none { rgb(c.secondaryColor) } else { rgb("#d1d5db") }
#let body-font = if look != none { (look.body, "Libertinus Serif") } else if c.font != none { (c.font, "Libertinus Serif") } else { "Libertinus Serif" }
#let name = if d.serial != none { d.serial } else if d.title != none { d.title } else { d.heading }
#let across = if d.stamp != none { d.stamp } else if d.unnumbered { "Draft" } else { none }

#let named = of("top", "company") == "heading"
#let warn = hue("warn", rgb("#dc2626"))
#let side = 18mm

#set document(title: if name == d.heading { name } else { d.heading + " " + name })
#set page(
  paper: d.paper,
  fill: hue("page", auto),
  margin: (x: side, top: 18mm, bottom: 22mm),
  background: if across != none {
    rotate(-35deg, text(size: 88pt, fill: hue("stamp", rgb(220, 38, 38, 28)), weight: "bold", upper(across)))
  },
  footer: context {
    let pages = counter(page).final().first()
    set text(size: 7.5pt, fill: soft)
    set align(center)
    let foot = (c.footer, d.foot).filter(x => x != none)
    if of("footer", "lines") == "logo" and c.logo != none and foot.len() > 0 {
      box(grid(
        columns: 2, gutter: 2.5mm, align: horizon,
        image("files/" + c.logo, height: 6mm), align(left, foot.join(linebreak())),
      ))
    } else { foot.join(linebreak()) }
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

/// Smaller when it is wider than there is room for. Needs a context.
#let fit(room, body) = {
  let wide = measure(body).width
  if wide <= room { body } else { scale(room / wide * 100%, reflow: true, body) }
}
#let logo = if c.logo != none {
  let drawn = image("files/" + c.logo, height: of("logoHeight", 14) * 1mm)
  if of("logoRound", false) { box(clip: true, radius: look.logoHeight * 0.2mm, drawn) } else { drawn }
}
#let company = {
  block(below: 2.5mm, text(size: 15pt, weight: "bold", c.name))
  stacked((
    if c.subtitle != none { text(fill: soft, c.subtitle) },
    ..c.address,
    ..c.lines,
  ).filter(x => x != none))
}
#let numbered = stacked((
  if d.serial != none [No. #text(weight: "bold", d.serial)]
  else if d.unnumbered { text(fill: warn, weight: "bold")[Draft, not numbered] },
  ..d.dates.map(item => [#text(fill: soft)[#item.label:] #item.value]),
).filter(x => x != none))

#if named {
  context {
    let room = page.width - 2 * side
    let mark = if logo != none { fit(room * 45%, logo) }
    let rest = room - if mark == none { 0mm } else { measure(mark).width + 10mm }
    grid(
      columns: (1fr, auto),
      align: (left + horizon, right + horizon),
      fit(rest, text(font: (look.heading, ..body-font), size: 50pt, d.heading)),
      mark,
    )
  }
  v(7mm)
  grid(columns: (1fr, auto), gutter: 10mm, align: (left + top, right + top), company, numbered)
} else {
  grid(
    columns: (1fr, auto),
    gutter: 10mm,
    align: (left + top, right + top),
    {
      if logo != none { block(below: 3mm, logo) }
      company
    },
    {
      let fonts = if look == none { body-font } else { (look.heading, ..body-font) }
      block(below: 3mm, text(font: fonts, size: 17pt, weight: "bold", fill: hue("mark", accent), d.heading))
      numbered
    },
  )
}

#v(4mm)
#line(length: 100%, stroke: 0.8pt + hue("mark", accent))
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

// keep: room held under the last rows, so what comes next is never alone on a page.
#let sheet(tbl, numbered, keep: 0pt) = {
  let band = numbered and of("table", "line") == "band"
  let first = if numbered { (auto,) } else { () }
  let count = first.len() + tbl.columns.len()
  let held = keep > 0pt and tbl.rows.len() > 0
  let loose = tbl.rows.len() - 2
  let total = tbl.at("total", default: none)
  let made = table(
    columns: first + tbl.columns.enumerate().map(((i, _)) => if i == tbl.wide { 1fr } else { auto }) + if held { (0pt,) },
    stroke: (x, y) => if y == 0 {
      // The band's own colour, or a hairline shows where two cells meet.
      if band { 1.5pt + accent } else { (bottom: 0.8pt + hue("mark", accent)) }
    } else if of("rowLines", true) { (bottom: 0.4pt + rule) },
    fill: if band { (x, y) => if y == 0 { accent } },
    inset: if band {
      (x, y) => (left: if x == 0 { side } else { 8pt }, right: if x == count - 1 { side } else { 4pt }, y: if y == 0 { 8pt } else { 7pt })
    } else { (x: 5pt, y: 6pt) },
    align: first.map(_ => left) + tbl.columns.map(col => if col.align == "right" { right } else { left }) + if held { (left,) },
    table.header(
      ..first.map(_ => text(weight: "bold", fill: if band { rgb(look.onAccent) } else { ink })[\#]),
      ..tbl.columns.map(col => text(weight: "bold", fill: if band { rgb(look.onAccent) } else { ink }, col.label)),
      ..if held { (table.cell(inset: 0pt)[],) },
    ),
    ..tbl.rows.enumerate().map(((i, row)) => {
      first.map(_ => str(i + 1)) + row
      if held and i < loose { (table.cell(inset: 0pt)[],) }
      if held and i == calc.max(0, loose) {
        (table.cell(
          rowspan: tbl.rows.len() - i + if total == none { 1 } else { 2 },
          breakable: false, inset: 0pt, stroke: none,
        )[],)
      }
    }).flatten(),
    ..if total != none {
      (
        table.cell(colspan: count - 1, align: right, text(weight: "bold", total.label)),
        table.cell(align: right, text(weight: "bold", total.value)),
      )
    },
    ..if held { (table.cell(colspan: count, inset: 0pt, stroke: none, block(height: keep)),) },
  )
  if band { pad(x: -side, made) } else { made }
  if held { v(-keep, weak: false) }
}

#let main = d.totals.rev().find(one => one.big)
/// Where a total ends: with the page's margin, or with the column of amounts above it.
#let edge = if of("foot", "table") == "page" or of("table", "line") == "band" { 0pt } else { 5pt }
#let lined(rows, width) = block(width: width, breakable: false, table(
  columns: (1fr, auto),
  stroke: none,
  inset: (x: edge, y: 4pt),
  align: (left, right),
  ..rows.enumerate().map(((i, one)) => {
    let shown(body) = if one.big { text(weight: "bold", body) } else { body }
    (
      ..if one.big and i > 0 { (table.hline(stroke: 0.8pt + hue("mark", accent)),) },
      shown(one.label),
      shown(one.value),
    )
  }).flatten(),
))
/// The totals; the main one can stand large under a small label. Needs a context when it does.
#let totals(width) = if of("bigTotal", false) and main != none {
  let rest = d.totals.filter(one => one != main)
  block(width: width, breakable: false, {
    if rest.len() > 0 { lined(rest, 100%); v(2mm) }
    set align(right)
    pad(right: edge, {
      block(below: 2.5mm, label(main.label))
      block(fit(width - edge, text(font: (look.heading, ..body-font), size: 30pt, main.value)))
    })
  })
} else { lined(d.totals, width) }

#let paid = if d.pay.len() > 0 { stacked((label[Pay to], ..d.pay)) }
#let signed = if d.sign != none {
  align(right, block(breakable: false)[For #text(weight: "bold", d.sign) #v(14mm) Authorised signatory])
}
#let written = if d.inWords != none { block(breakable: false)[#said(d.inWords)] }
#let noted = d.notes.map(note => block(above: 4mm, stacked((label(note.label), ..note.value.split("\n")))))

#let listed(keep) = for (at, tbl) in d.tables.enumerate() {
  if d.tables.len() > 1 { block(below: 1.5mm, sticky: true, label(tbl.label)) }
  sheet(tbl, true, keep: if at == d.tables.len() - 1 { keep } else { 0pt })
  v(2mm)
}
#let under = for tbl in d.below {
  v(4mm)
  block(below: 1.5mm, sticky: true, label(tbl.label))
  sheet(tbl, false)
}

#if of("foot", "table") == "page" {
  context {
    let room = page.width - 2 * side
    let half = if paid == none { room } else { room / 2 }
    let foot = if d.totals.len() == 0 and paid == none { none } else {
      block(width: 100%, breakable: false, {
        line(length: 100%, stroke: 0.6pt + hue("mark", accent))
        grid(
          columns: (1fr, if paid == none { 78mm } else { half - 5mm }),
          inset: (y: 4mm),
          align: (left + top, right + top),
          paid,
          if d.totals.len() > 0 { totals(calc.min(half - 5mm, 78mm)) },
        )
        line(length: 100%, stroke: 0.6pt + hue("mark", accent))
      })
    }
    let tail = (written, ..noted, under, signed).filter(x => x != none)
    let tall(it) = measure(block(width: room, it)).height
    let after = tail.map(it => tall(it) + 5mm).sum(default: 0mm)
    let short = after < 45mm
    listed(if foot == none { 0pt } else { tall(foot) + 10mm + if short { after } else { 0mm } })
    for (at, it) in tail.enumerate() {
      // What stands last goes with the foot, so that is never on a page by itself.
      block(above: 5mm, width: 100%, sticky: foot != none and (short or (at == tail.len() - 1 and tall(it) < 80mm)), it)
    }
    if foot != none { v(1fr); block(above: 5mm, foot) }
  }
} else {
  if look == none { listed(0pt) } else {
    context listed(if d.totals.len() > 0 { measure(totals(78mm)).height + 12mm } else { 0pt })
  }
  if d.totals.len() > 0 {
    if of("bigTotal", false) { context align(right, totals(78mm)) } else { align(right, totals(78mm)) }
    v(2mm)
  }
  if written != none {
    written
    v(3mm)
  }
  noted.join()
  under
  if paid != none {
    v(5mm)
    block(breakable: false, paid)
  }
  if signed != none {
    v(8mm)
    signed
  }
}
`;
