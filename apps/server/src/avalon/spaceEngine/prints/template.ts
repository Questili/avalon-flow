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

/// Room between a page's margins. Needs a context, as whatever measures does.
#let tallest() = page.height - 40mm
#let band-of(numbered) = numbered and of("table", "line") == "band"
#let pads(band, x, count) = if band {
  (left: if x == 0 { side } else { 8pt }, right: if x == count - 1 { side } else { 4pt })
} else { (left: 5pt, right: 5pt) }
// Made once: each takes longer to make than to use.
#let long-word = regex("^[\p{Latin}\p{Greek}\p{Cyrillic}\p{M}\p{N}\p{P}\p{S}]{30,}$")
#let separable = regex("^[\p{Latin}\p{Greek}\p{Cyrillic}\p{M}\p{N}\p{P}\p{S}\p{Han}\p{Hiragana}\p{Katakana}]+$")
// What a line can't break in: a word, or one letter where a script has no spaces.
#let unbroken = regex("[\p{Han}\p{Hiragana}\p{Katakana}\p{Thai}\p{Lao}\p{Khmer}\p{Myanmar}]|[^\s\p{Han}\p{Hiragana}\p{Katakana}\p{Thai}\p{Lao}\p{Khmer}\p{Myanmar}]+")
// A cell whose words are wider than its column: each breaks between any letters, or shrinks where its
// script joins them. Needs a context.
#let squeezed(body, room) = body.split(" ").map(word => {
  if measure(word).width <= room { word }
  else if word.match(separable) != none { word.clusters().join(box()) }
  else { fit(room, word) }
}).join(" ")

/// rows: each with what numbers it. cut: the last row is the end of the one before it.
/// tie: the last rows stay on one sheet, with room under them for what comes next.
#let drawn(tbl, numbered, rows, plan: none, cut: false, tie: 0, keep: 0pt) = {
  let band = band-of(numbered)
  let first = if numbered { (auto,) } else { () }
  let count = first.len() + tbl.columns.len()
  let total = tbl.at("total", default: none)
  let gap = if band { 7pt } else { 6pt }
  let cell(x, body, bold: false) = {
    let own = if bold { it => text(weight: "bold", it) } else { it => it }
    if plan == none or not plan.loose or type(body) != str { own(body) }
    else { own(context squeezed(body, plan.rooms.at(x))) }
  }
  let on = if band { rgb(look.onAccent) } else { ink }
  let inset = if plan == none { (x: 5pt, y: 6pt) } else {
    (x, y) => pads(band, x, count) + (
      top: if y == 0 and band { 8pt } else if cut and y == rows.len() { 0.55em } else { gap },
      bottom: if y == 0 and band { 8pt } else if cut and y == rows.len() - 1 { 0pt } else { gap },
    )
  }
  let heads = first.map(_ => text(weight: "bold", fill: on)[\#]) + tbl.columns.enumerate().map(((x, col)) => text(fill: on, cell(first.len() + x, col.label, bold: true)))
  // One piece behind the headings: cells filled each by itself show a hairline where they meet.
  if band {
    let tall = measure({ set text(size: plan.size); table(columns: plan.widths, stroke: none, inset: inset, ..heads) }).height
    heads.at(0) = place(top + left, dx: -side, dy: -8pt, rect(width: page.width, height: tall, fill: accent)) + heads.at(0)
  }
  let made = table(
    columns: if plan != none { plan.widths } else {
      first + tbl.columns.enumerate().map(((i, _)) => if i == tbl.wide { 1fr } else { auto })
    } + if tie > 0 { (0pt,) },
    stroke: (x, y) => if y == 0 {
      if not band { (bottom: 0.8pt + hue("mark", accent)) }
    } else if of("rowLines", true) and not (cut and y == rows.len() - 1) { (bottom: 0.4pt + rule) },
    inset: inset,
    align: first.map(_ => left) + tbl.columns.map(col => if col.align == "right" { right } else { left }) + if tie > 0 { (left,) },
    table.header(
      ..heads,
      ..if tie > 0 { (table.cell(inset: 0pt)[],) },
    ),
    ..rows.enumerate().map(((i, (number, row))) => {
      first.map(_ => number) + if plan == none { row } else { row.enumerate().map(((x, it)) => cell(first.len() + x, it)) }
      if tie > 0 and i < rows.len() - tie { (table.cell(inset: 0pt)[],) }
      if tie > 0 and i == rows.len() - tie {
        (table.cell(
          rowspan: tie + if total == none { 1 } else { 2 },
          breakable: false, inset: 0pt, stroke: none,
        )[],)
      }
    }).flatten(),
    ..if total != none {
      (
        table.cell(colspan: count - 1, align: right, text(weight: "bold", total.label)),
        table.cell(align: right, cell(count - 1, total.value, bold: true)),
      )
    },
    ..if tie > 0 { (table.cell(colspan: count, inset: 0pt, stroke: none, block(height: keep)),) },
  )
  if plan == none { return made }
  set text(size: plan.size)
  if band { pad(x: -side, made) } else { made }
}

/// Widths and a text size that hold every amount and word of a table whole. Past the smallest size that
/// reads, words break anywhere instead.
#let fitted(tbl, numbered) = {
  let band = band-of(numbered)
  let count = tbl.columns.len() + if numbered { 1 } else { 0 }
  let wide = tbl.wide + if numbered { 1 } else { 0 }
  let edges = range(count).map(x => { let p = pads(band, x, count); p.left + p.right })
  let room = page.width - if band { 0pt } else { 2 * side } - edges.sum()
  let widest(all) = measure(grid(columns: 1, ..all)).width + 0.2pt
  let bold(it) = text(weight: "bold", it)
  let words(texts) = {
    let seen = (:)
    for one in texts {
      for it in one.matches(unbroken) {
        if it.text.match(long-word) == none { seen.insert(it.text, none) }
      }
    }
    seen.keys()
  }
  let total = tbl.at("total", default: none)
  let needs = tbl.columns.enumerate().map(((i, col)) => {
    let cells = tbl.rows.map(row => row.at(i))
    let sum = if total != none and i == tbl.columns.len() - 1 { (bold(total.value),) } else { () }
    let whole = widest((..cells, ..sum))
    let least = if col.align == "right" { whole } else { widest((..words(cells), ..sum)) }
    (
      full: calc.max(whole, widest((bold(col.label),))),
      least: calc.max(least, widest(words((col.label,)).map(bold))),
      amount: col.align == "right",
    )
  })
  if numbered {
    let own = widest((bold[\#], str(tbl.rows.len())))
    needs.insert(0, (full: own, least: own, amount: true))
  }
  let usual = text.size
  let least(size, loose: false) = needs.enumerate().map(((x, one)) => {
    let it = one.least * (size / usual)
    if x == wide { calc.max(if loose and not one.amount { calc.min(it, 24pt) } else { it }, calc.min(one.full * (size / usual), room * 20%)) }
    else if loose and not one.amount { calc.min(it, 24pt) }
    else { it }
  })
  let size = range(8).map(step => usual - step * 0.5pt).find(size => least(size).sum() <= room)
  let loose = size == none
  if loose { size = 6pt }
  let widths = least(size, loose: loose)
  if widths.sum() > room { widths = widths.map(it => it * (room / widths.sum())) }
  // What is over goes to the widest column up to a share, then to the others until nothing in them breaks.
  let spare = room - widths.sum()
  let wants = needs.enumerate().map(((x, one)) => if x == wide { 0pt } else { calc.max(0pt, one.full * (size / usual) - widths.at(x)) })
  let own = calc.max(0pt, calc.min(needs.at(wide).full * (size / usual), room * 40%) - widths.at(wide))
  let given = calc.max(0pt, calc.min(spare - own, wants.sum()))
  widths = widths.enumerate().map(((x, it)) => {
    if x == wide { it + spare - given } else if given > 0pt { it + given * (wants.at(x) / wants.sum()) } else { it }
  })
  (size: size, loose: loose, rooms: widths, widths: widths.zip(edges).map(((it, edge)) => it + edge), room: widths.at(wide))
}

/// Where a tall cell's last three lines start, to be a row of their own; none when it has no such place.
#let last-lines(body, plan) = {
  let words = body.split(" ")
  let tall(n) = measure(block(width: plan.room, { set text(size: plan.size); words.slice(0, n).join(" ") })).height
  let goal = tall(words.len()) - 3 * (tall(1) + 0.55 * plan.size) + 1pt
  if words.len() < 9 or goal < 3 * tall(1) { return none }
  let (low, high) = (1, words.len())
  while low < high {
    let middle = calc.quo(low + high, 2)
    if tall(middle) > goal { high = middle } else { low = middle + 1 }
  }
  if low < 2 { return none }
  (words.slice(0, low - 1).join(" "), words.slice(low - 1).join(" "))
}

// keep: room held under the last rows, so what comes next is not alone on a page. Rows too tall to stay
// on one with it give it only their last lines, and break wherever a page ends.
#let sheet(tbl, numbered, keep: 0pt) = {
  let rows = tbl.rows.enumerate().map(((i, row)) => (str(i + 1), row))
  if look == none { return drawn(tbl, numbered, rows) }
  context {
    let rows = rows
    let plan = fitted(tbl, numbered)
    let show-with(rows, ..how) = drawn(tbl, numbered, rows, plan: plan, ..how)
    let height(rows, tie, ..how) = measure(show-with(rows.slice(rows.len() - tie), ..how)).height + keep + 2mm
    let (tie, cut) = (0, false)
    if keep > 0pt and rows.len() > 0 {
      // Rows that would take half a sheet with them are not moved together, nor is the whole table.
      let one = height(rows, 1)
      let few = tallest() * 55%
      if rows.len() > 1 and height(rows, 2) <= few { tie = 2 }
      else if one <= few or (rows.len() > 1 and one <= tallest()) { tie = 1 }
      else {
        let (number, row) = rows.last()
        let parts = last-lines(row.at(tbl.wide), plan)
        if parts != none {
          let part(at, others) = row.enumerate().map(((i, it)) => if i == tbl.wide { parts.at(at) } else if others { it } else { "" })
          let split = rows.slice(0, rows.len() - 1) + ((number, part(0, true)), ("", part(1, false)))
          if height(split, 1) <= tallest() { (rows, tie, cut) = (split, 1, true) }
        }
        if tie == 0 and one <= tallest() { tie = 1 }
      }
    }
    show-with(rows, cut: cut, tie: tie, keep: keep)
    if tie > 0 { v(-keep, weak: false) }
  }
}

#let main = d.totals.rev().find(one => one.big)
/// Where a total ends: with the page's margin, or with the column of amounts above it.
#let edge = if of("foot", "table") == "page" or of("table", "line") == "band" { 0pt } else { 5pt }
/// whole: on one page, which it is unless it is taller than one.
#let lined(rows, width, whole: true) = block(width: width, breakable: not whole, table(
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
#let totals(width, whole: true) = if of("bigTotal", false) and main != none {
  let rest = d.totals.filter(one => one != main)
  block(width: width, breakable: not whole, {
    if rest.len() > 0 { lined(rest, 100%, whole: whole); v(2mm) }
    set align(right)
    pad(right: edge, {
      block(below: 2.5mm, label(main.label))
      block(fit(width - edge, text(font: (look.heading, ..body-font), size: 30pt, main.value)))
    })
  })
} else { lined(d.totals, width, whole: whole) }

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
    let footed(whole) = if d.totals.len() == 0 and paid == none { none } else {
      block(width: 100%, breakable: not whole, {
        line(length: 100%, stroke: 0.6pt + hue("mark", accent))
        grid(
          columns: (1fr, if paid == none { 78mm } else { half - 5mm }),
          inset: (y: 4mm),
          align: (left + top, right + top),
          paid,
          if d.totals.len() > 0 { totals(calc.min(half - 5mm, 78mm), whole: whole) },
        )
        line(length: 100%, stroke: 0.6pt + hue("mark", accent))
      })
    }
    let tail = (written, ..noted, under, signed).filter(x => x != none)
    let tall(it) = measure(block(width: room, it)).height
    let whole = tall(footed(true)) <= tallest()
    let foot = footed(whole)
    let after = tail.map(it => tall(it) + 5mm).sum(default: 0mm)
    let short = after < 45mm
    listed(if foot == none or not whole { 0pt } else { tall(foot) + 10mm + if short { after } else { 0mm } })
    for (at, it) in tail.enumerate() {
      // What stands last goes with the foot, so that is never on a page by itself.
      block(above: 5mm, width: 100%, sticky: foot != none and (short or (at == tail.len() - 1 and tall(it) < 80mm)), it)
    }
    if foot != none { v(1fr); block(above: 5mm, foot) }
  }
} else {
  if look == none {
    listed(0pt)
    if d.totals.len() > 0 { align(right, totals(78mm)); v(2mm) }
  } else {
    context {
      let height = if d.totals.len() > 0 { measure(totals(78mm)).height } else { 0pt }
      let whole = height <= tallest()
      listed(if height > 0pt and whole { height + 12mm } else { 0pt })
      if d.totals.len() > 0 { align(right, totals(78mm, whole: whole)); v(2mm) }
    }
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
