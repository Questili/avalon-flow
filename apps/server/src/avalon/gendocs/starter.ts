/** The files a new workspace starts with, as they are copied into it: its README and its recipes. */
export const STARTER_FILES: Readonly<Record<string, string>> = {
  "README.md": String.raw`# Avalon Flow workspace

This repository holds the company's recipes: how its documents are made. Avalon Flow keeps it on the
host and never pushes it anywhere. Avalon Flow renders every document itself, from the recipe as it is
committed here, with no worker and no model.

## A recipe

A folder recipes/<name>/ with RECIPE.md, and for a PDF a Typst template.typ plus anything it
shows (a logo, a font). <name> is lowercase letters, digits and dashes.

RECIPE.md starts with front matter between --- lines:

- name: the folder's name.
- kind: typst (template.typ makes each PDF in outputs; the default) or table (Avalon Flow writes the
  sheets below as CSVs and a workbook).
- title: what the document is called, such as Quote. Shown in chats others can read, so never a
  client's name or an amount.
- description: one line on what it makes and when to use it.
- sensitive (optional): Avalon Flow labels a document confidential by where its inputs come from; true
  labels it so anyway.
- inputs: each input's type (text, integer, decimal, money, date, month, boolean, code for an
  item code of 4 to 8 digits, or table with columns), whether it is required, a
  description, and from:
  - nothing, for a value the agent gives;
  - company.legalName, company.tradeName, company.address,
    company.taxNumber, company.sac, company.bank.<accountName|accountNumber|code|swift|bankName|branch>;
    company.paper, the paper size its country uses, as Typst names it;
    in India also company.pan, placeOfSupply, lutNumber, lutDate and company.bank.<ifsc|upi>;
  - company.logo: the logo's path in the render folder, such as /brand/logo.png, or null;
    company.brand.<primaryColor|secondaryColor|font|footer>: the company's look, each may be null;
  - system.today.
  A recipe reads no record: a record's own document, such as an invoice, is printed from its Space.
- computed (typst): fields Avalon Flow works out, in order, each one function: times [amount, factor],
  percent [amount, rate] (round: half-up, half-even, down or up), sum [amounts or table.column],
  minus [a, b], first [values], each { rows, set: { column: field } } (one value per row in
  each column it sets, never a table), words amount,
  date [day, format], gst { taxable, total, recordedTax, rate, lines (a table with amount and taxRate: one tax line per rate), supplierGstin, supplierPlace,
  clientGstin, clientPlace, exportUnderLut } and markdown text.
- sheets and workbook (table): each sheet's name, the table input it shows, its CSV file name,
  its columns (header and field), the states left out of totals, and totalsBy, a field to
  total per value of.
- outputs: the file names it makes, {month} for an input's value.

The body is notes for the agent.

## How a document is made

Avalon Flow reads the declared inputs, works out the computed fields in exact integers, and writes them
to /inputs.json beside a copy of the recipe: money as { "minor": 118000, "currency": "USD",
"text": "$1,180.00" }, days as 2026-11-12. template.typ reads json("/inputs.json") and lays
it out; sys.inputs.output names the PDF being made. It never adds up money itself.

Typst 0.15 runs with only this recipe's files, the inputs and the company logo when an input
reads it, no packages and no network, for at most 20 seconds. Fonts: Typst's own (Libertinus
Serif, New Computer Modern, DejaVu Sans Mono), Poppins and Mukta (fetched by Avalon Flow, SIL OFL), and
any font in the folder. sample.json holds invented inputs: Avalon Flow renders it before it keeps a
change to the recipe.
`,
  "recipes/report/RECIPE.md": String.raw`---
name: report
title: Report
description: A report as a PDF from Markdown the agent writes, with tables and bar or line charts drawn from figures the agent gives.
kind: typst
inputs:
  title: { type: text }
  subtitle: { type: text, required: false }
  organisation: { type: text, required: false }
  date: { type: text, required: false, description: "As it should read, such as 12 Nov 2026" }
  body: { type: text, required: true, description: "Markdown: headings, paragraphs, lists, tables, and a line [chart: name] where a chart goes. Only figures the owner gave or Avalon Flow showed you; never work one out." }
  logo: { type: text, from: company.logo, required: false }
  brandPrimary: { type: text, from: company.brand.primaryColor, required: false }
  brandFont: { type: text, from: company.brand.font, required: false }
  paper: { type: text, from: company.paper, required: false }
  charts:
    type: table
    required: false
    description: "One row per bar or point: chart (its name), kind (bar or line), label, value, and series to compare"
    columns: { chart: text, kind: text, label: text, value: decimal, series: text }
computed:
  blocks: { markdown: body }
outputs: [report.pdf]
---

A report PDF, with the company logo and brand colour when they are set. Write the body as Markdown with headings, short paragraphs, lists and tables, and
a line [chart: name] for each chart in charts. Values are drawn as given, never summed.
`,
  "recipes/report/template.typ": String.raw`// Lays out the body Avalon parsed and draws the charts from their rows; text is data, never markup.
#let d = json("/inputs.json")
#let accent = if d.brandPrimary != none { rgb(d.brandPrimary) } else { rgb("#2563eb") }
#let palette = (accent, rgb("#f59e0b"), rgb("#10b981"), rgb("#ef4444"), rgb("#8b5cf6"), rgb("#0891b2"))

#set document(title: d.title)
#set page(paper: if d.paper != none { d.paper } else { "a4" }, margin: (x: 20mm, y: 20mm), footer: context align(center, text(size: 8pt, fill: luma(120), counter(page).display("1"))))
#set text(font: if d.brandFont != none { (d.brandFont, "Libertinus Serif") } else { "Libertinus Serif" }, size: 10.5pt)
#set par(justify: true, leading: 0.6em)
#show heading.where(level: 1): set text(size: 15pt)

#let spans(parts) = parts.map(s => {
  if s.style == "strong" { strong(s.text) }
  else if s.style == "emph" { emph(s.text) }
  else if s.style == "code" { raw(s.text) }
  else if s.style == "link" { link(s.url, s.text) }
  else { s.text }
}).join()

#let rows-of(name) = if d.charts == none { () } else { d.charts.filter(r => r.chart != none and lower(r.chart) == name) }

// Layout only: positions come from the values as given; no figure is added up.
#let chart(name) = {
  let rows = rows-of(name)
  if rows.len() == 0 { panic("the body asks for chart " + name + ", which charts doesn't have") }
  let kind = if rows.first().kind == "line" { "line" } else { "bar" }
  let labels = ()
  for r in rows { if r.label not in labels { labels.push(r.label) } }
  let series = ()
  for r in rows {
    let s = if r.series == none { "" } else { r.series }
    if s not in series { series.push(s) }
  }
  let values = rows.map(r => float(r.value))
  let hi = calc.max(0, ..values)
  let lo = calc.min(0, ..values)
  let span = if hi - lo == 0 { 1 } else { hi - lo }
  let w = 150mm
  let h = 60mm
  let band = w / labels.len()
  let pad = 5mm
  let y(v) = pad + h - (v - lo) / span * h
  let row(label, s) = {
    let found = rows.filter(r => r.label == label and (if r.series == none { "" } else { r.series }) == s)
    if found.len() == 0 { none } else { found.first() }
  }
  let value(label, s) = { let r = row(label, s); if r == none { none } else { float(r.value) } }
  // Each value as the agent gave it, beside its bar or point.
  let tag(x, width, at, label, s) = place(top + left, dx: x, dy: at, box(width: width, align(center, text(size: 7pt, fill: luma(80), str(row(label, s).value)))))
  figure(box(width: w, height: pad + h + 22mm, {
    place(top + left, line(start: (0pt, y(0)), end: (w, y(0)), stroke: 0.5pt + luma(160)))
    for (i, label) in labels.enumerate() {
      place(top + left, dx: band * i, dy: pad + h + 2mm, box(width: band, align(center, text(size: 8pt, label))))
    }
    for (s, name) in series.enumerate() {
      let color = palette.at(calc.rem(s, palette.len()))
      if kind == "bar" {
        let bw = band * 0.7 / series.len()
        for (i, label) in labels.enumerate() {
          let v = value(label, name)
          if v != none {
            let y0 = y(calc.max(0, v))
            let y1 = y(calc.min(0, v))
            place(top + left, dx: band * i + band * 0.15 + bw * s, dy: y0, rect(width: bw, height: calc.max(0.5pt, y1 - y0), fill: color))
            tag(band * i + band * 0.15 + bw * s, bw, if v >= 0 { y0 - 3.5mm } else { y1 + 1mm }, label, name)
          }
        }
      } else {
        let points = labels.enumerate().map(((i, label)) => (i, value(label, name))).filter(p => p.at(1) != none).map(((i, v)) => (band * i + band / 2, y(v)))
        if points.len() > 1 { place(top + left, path(stroke: 1.5pt + color, ..points)) }
        for p in points { place(top + left, dx: p.at(0) - 2pt, dy: p.at(1) - 2pt, circle(radius: 2pt, fill: color)) }
        for (i, label) in labels.enumerate() {
          let v = value(label, name)
          if v != none { tag(band * i, band, y(v) - 4.5mm, label, name) }
        }
      }
      if name != "" {
        place(top + left, dx: s * 40mm, dy: pad + h + 10mm, box[#box(width: 3mm, height: 3mm, fill: color) #text(size: 8pt, name)])
      }
    }
  }))
}

#if d.logo != none { place(top + right, image(d.logo, height: 12mm)) }
#text(size: 22pt, weight: "bold", fill: accent, d.title)
#if d.subtitle != none [ \ #text(size: 12pt, fill: luma(90), d.subtitle)]
#let byline = (d.organisation, d.date).filter(x => x != none)
#if byline.len() > 0 [ \ #text(size: 9pt, fill: luma(120), byline.join(" · "))]
#v(6mm)

#for b in d.blocks {
  if b.kind == "heading" { heading(level: b.level, spans(b.spans)) }
  else if b.kind == "paragraph" { par(spans(b.spans)) }
  else if b.kind == "quote" { quote(block: true, spans(b.spans)) }
  else if b.kind == "list" {
    if b.ordered { enum(..b.items.map(spans)) } else { list(..b.items.map(spans)) }
  }
  else if b.kind == "table" {
    table(
      columns: b.header.len(),
      align: b.numeric.map(n => if n { right } else { left }),
      stroke: (x, y) => if y == 0 { (bottom: 0.8pt) } else { (bottom: 0.3pt + luma(200)) },
      ..b.header.map(h => strong(h)),
      ..b.rows.map(row => row.map(spans)).flatten(),
    )
  }
  else if b.kind == "chart" { chart(b.name) }
}
`,
  "recipes/report/sample.json": String.raw`{
  "title": "Quarterly review",
  "subtitle": "July to September 2026",
  "organisation": "Sample Studio Pvt Ltd",
  "date": "2 Oct 2026",
  "body": "# Summary\n\nRevenue grew across the quarter. **Two** new clients signed.\n\n- Steady retainers\n- One _large_ project\n\n| Month | Revenue |\n| --- | --- |\n| July | ₹4,00,000 |\n| August | ₹5,50,000 |\n\n[chart: revenue]\n",
  "charts": [
    { "chart": "revenue", "kind": "bar", "label": "Jul", "value": "4", "series": null },
    { "chart": "revenue", "kind": "bar", "label": "Aug", "value": "5.5", "series": null },
    { "chart": "revenue", "kind": "bar", "label": "Sep", "value": "6", "series": null }
  ],
  "logo": "logo",
  "brandPrimary": null,
  "brandFont": null
}
`,
};
