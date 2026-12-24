import type { PrintDocumentData } from "../layout.ts";

/** An invented look: dark page, light serif, logo right, a band behind the table's head, bank left, total right. */
export const DARK_LOOK = String.raw`#let d = json("/inputs.json")
#let c = d.company
#let night = rgb("#14181f")
#let paper = rgb("#f3eee3")
#let quiet = rgb("#a9a491")
#let band = if c.primaryColor != none { rgb(c.primaryColor) } else { rgb("#9c5b34") }
#let side = 18mm
#let short(s) = s.replace(regex("[.]00([^\d.,]|$)"), m => m.captures.at(0))
#let stamp = if d.stamp != none { d.stamp } else if d.unnumbered { "Draft" } else { none }
#let small(body) = text(size: 8pt, fill: quiet, body)
#let there(..all) = all.pos().filter(x => x != none)
#let stacked(all) = all.join(linebreak())

#set page(
  paper: d.paper, fill: night, margin: (x: side, top: 16mm, bottom: 20mm),
  background: if stamp != none { rotate(-35deg, text(size: 80pt, fill: rgb("#f3eee330"), weight: "bold", stamp)) },
  footer: context {
    set align(center)
    small(stacked(there(c.footer, d.foot, if d.printedOn != none { d.printedOn })))
    if counter(page).final().first() > 1 { small([ \ #counter(page).display() / #counter(page).final().first()]) }
  },
)
#set text(font: "Libertinus Serif", fill: paper, size: 10pt, number-width: "tabular")
#show regex("[\p{Latin}\p{N}\p{P}\p{S}]{30,}"): it => it.text.clusters().join(box())

#grid(columns: (1fr, auto), align: (left + top, right + top),
  {
    text(size: 38pt, d.heading)
    if d.serial != none { block(above: 4mm, text(size: 12pt, d.serial)) }
    if d.title != none { block(above: 3mm, text(size: 13pt, d.title)) }
    stacked(d.dates.map(x => [#small(x.label) #x.value]))
  },
  {
    if c.logo != none { block(below: 3mm, image("files/" + c.logo, height: 16mm)) }
    stacked(there(text(weight: "bold", c.name), c.subtitle, ..c.address, ..c.lines))
  },
)
#v(8mm)
#grid(columns: (1fr, 1fr), gutter: 8mm,
  if d.party != none { stacked((small(d.party.label), text(size: 13pt, d.party.name), ..d.party.lines)) },
  stacked(d.facts.map(x => [#small(x.label) #x.value])),
)
#v(6mm)
#let sheet(t) = {
  let last = t.columns.len() - 1
  pad(x: -side, table(
    columns: t.columns.enumerate().map(((i, _)) => if i == t.wide { 1fr } else { auto }),
    align: t.columns.map(x => if x.align == "right" { right } else { left }),
    stroke: none,
    inset: (x, _) => (left: if x == 0 { side } else { 4mm }, right: if x == last { side } else { 4mm }, y: 3mm),
    fill: (_, y) => if y == 0 { band },
    table.header(..t.columns.map(x => text(weight: "bold", x.label))),
    ..t.rows.flatten().map(short),
    ..if t.at("total", default: none) != none {
      (table.cell(colspan: calc.max(1, last), align: right, t.total.label), table.cell(align: right, short(t.total.value)))
    },
  ))
}
#for t in d.tables { if d.tables.len() > 1 { small(t.label) }; sheet(t) }
#v(4mm)
#block(breakable: false, grid(columns: (1fr, auto), gutter: 10mm, align: (left + bottom, right + bottom),
  stacked(d.pay),
  grid(columns: 2, column-gutter: 8mm, row-gutter: 3mm, align: right,
    ..d.totals.map(x => (
      if x.big { text(size: 13pt, x.label) } else { small(x.label) },
      if x.big { text(size: 24pt, short(x.value)) } else { short(x.value) },
    )).flatten()),
))
#if d.inWords != none { block(above: 6mm)[#small(d.inWords.label) #d.inWords.value] }
#for n in d.notes { block(above: 5mm, stacked((small(n.label), ..n.value.split("\n")))) }
#for t in d.below { v(5mm); small(t.label); sheet(t) }
#if d.sign != none { v(8mm); align(right)[For #d.sign] }
`;
export const lookRecipe = (name: string, more = "") =>
  `---\nname: ${name}\nkind: look\ntitle: Dark look\ndescription: Dark pages.\n${more}---\n`;

const LINES = [
  ["Window display, spring", "2", "£1,240.00", "£2,480.00"],
  ["Hand-lettered shop sign, two coats", "1", "£865.50", "£865.50"],
  ["Paper bags, printed one side", "750", "£0.42", "£315.00"],
  ["Site visit and measuring up", "3", "£95.00", "£285.00"],
] as const;
/** An invented record: several lines, two taxes, a part payment, and an address that won't stop. */
export const inventedPage = (lines: number): PrintDocumentData => ({
  heading: "Invoice",
  title: null,
  serial: "PLT/2026/0187",
  unnumbered: false,
  stamp: null,
  dates: [
    { label: "Date", value: "3 Dec 2026" },
    { label: "Due", value: "2 Jan 2027" },
  ],
  party: {
    label: "Billed to",
    name: "Marrowby & Finch Provisions Ltd",
    lines: [
      "The Old Rope Works, Second Floor Rear",
      "Unit 14b, Saltmarsh Trading Estate",
      "Long Quay Road, Upper Wexcombe",
      "Near Wexcombe-under-Edge",
      "Northshire WX4 9QT",
      "VAT GB 000 1234 56",
    ],
  },
  facts: [
    { label: "Your order", value: "MF-3301" },
    { label: "Project", value: "Spring windows" },
  ],
  tables: [
    {
      label: "Lines",
      columns: [
        { label: "What", align: "left" },
        { label: "Quantity", align: "right" },
        { label: "Rate", align: "right" },
        { label: "Amount", align: "right" },
      ],
      wide: 0,
      rows: Array.from(
        { length: lines },
        (_, at) => LINES[at] ?? [`Follow-up visit ${at - 3}, included`, "1", "£0.00", "£0.00"],
      ),
    },
  ],
  totals: [
    { label: "Subtotal", value: "£3,945.50", big: false },
    { label: "VAT at 20%", value: "£726.10", big: false },
    { label: "VAT at 5%", value: "£15.75", big: false },
    { label: "Total", value: "£4,687.35", big: true },
    { label: "Less received", value: "\u2212£1,687.35", big: false },
    { label: "Balance due", value: "£3,000.00", big: true },
  ],
  inWords: null,
  below: [],
  notes: [{ label: "Notes", value: "Fitting is on 9 Jan 2027.\nPlease quote the number above." }],
  foot: "This is a computer-generated invoice and needs no signature.",
  printedOn: null,
  pay: ["Pelican Lettering Ltd", "Account number 00012345 · Sort code 00-11-22", "Sample Bank"],
  sign: null,
  paper: "a4",
  company: {
    name: "Pelican Lettering Ltd",
    subtitle: null,
    address: ["5 Tern Yard", "Lower Wexcombe WX1 2AB"],
    lines: ["VAT GB 999 8765 43"],
    logo: "logo.svg",
    primaryColor: "#9c5b34",
    secondaryColor: null,
    font: null,
    footer: "Signs that last.",
  },
});
export const INVENTED_LOGO = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 80"><circle cx="40" cy="40" r="34" fill="#f3eee3"/><path d="M24 50 L40 18 L56 50 Z" fill="#9c5b34"/><rect x="86" y="30" width="66" height="8" fill="#f3eee3"/><rect x="86" y="46" width="44" height="8" fill="#9c5b34"/></svg>',
);
