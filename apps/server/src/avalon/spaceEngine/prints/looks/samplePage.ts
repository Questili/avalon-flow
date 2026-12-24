import type { PrintDocumentData, PrintItem } from "../layout.ts";

/**
 * Two invented pages every look is tried on before it is kept: one with everything a page can hold,
 * over several sheets, and one with next to nothing. A company's own record rarely has it all.
 */
const items = (what: string, count: number): ReadonlyArray<PrintItem> =>
  Array.from({ length: count }, (_, at) => ({
    label: `${what} ${"ABCDE"[at]!}`,
    value: `${what} answer ${"ABCDE"[at]!}`,
  }));
const LONG =
  "A note long enough to run over several lines, as somebody writes one when a short word won't do and everything has to be said in one place.";

const FULL: PrintDocumentData = {
  heading: "Sample heading",
  title: "Sample title",
  serial: "SMP/26-27/0042",
  unnumbered: false,
  stamp: "Sample stamp",
  dates: [
    { label: "Dated", value: "3 Mar 2026" },
    { label: "Until", value: "17 Apr 2026" },
  ],
  party: {
    label: "Meant for",
    name: "Larkspur & Fennimore Household Goods Cooperative",
    lines: [
      "Third Floor, Old Granary Building",
      "118 Upper Weighbridge Road",
      "Little Thornbury-on-the-Marsh",
      "Tax number XK 7734 9021",
    ],
  },
  facts: items("Fact", 4),
  tables: [
    {
      label: "First table",
      columns: [
        { label: "Description", align: "left" },
        { label: "How many", align: "right" },
        { label: "Each", align: "right" },
        { label: "Comes to", align: "right" },
      ],
      wide: 0,
      rows: Array.from({ length: 45 }, (_, at) => [
        `Row ${at + 101} of the sample${at % 9 === 0 ? ", described at a length that takes more than one line of its column to say" : ""}`,
        String(at + 201),
        `$${at + 301}.50`,
        `$${at + 401},000.00`,
      ]),
      total: { label: "Table total", value: "$19,035,000.00" },
    },
    {
      label: "Second table",
      columns: [
        { label: "Part", align: "left" },
        { label: "Amount", align: "right" },
      ],
      wide: 0,
      rows: [["Only part", "$12.75"]],
    },
  ],
  totals: [
    { label: "Before tax", value: "$19,035,012.75", big: false },
    { label: "Levy one at 7.5%", value: "$1,427,625.96", big: false },
    { label: "Levy two at 2%", value: "$380,700.26", big: false },
    { label: "Whole amount", value: "$20,843,338.97", big: true },
    { label: "Less received", value: "\u2212$843,338.97", big: false },
    { label: "Still to come", value: "$20,000,000.00", big: true },
  ],
  inWords: { label: "In words", value: "Twenty million dollars only" },
  below: [
    {
      label: "Table below",
      columns: [
        { label: "Day", align: "left" },
        { label: "Sum", align: "right" },
      ],
      wide: 0,
      rows: [
        ["9 Mar 2026", "$843,000.00"],
        ["11 Mar 2026", "$338.97"],
      ],
    },
  ],
  notes: [
    { label: "First note", value: LONG },
    { label: "Second note", value: "Its first line\nIts second line" },
  ],
  foot: "This sample needs no signature.",
  printedOn: "21 May 2026",
  pay: ["Sample Holdings", "Account 5550 1234 987 · Code SMPL0X", "Sample Bank, High Street"],
  sign: "Sample Studio Limited",
  paper: "a4",
  company: {
    name: "Sample Studio Limited",
    subtitle: "Sample Studio",
    address: ["Unit 9, Invented Yard", "Nowhere 40404"],
    lines: ["Tax number ZZ 1122 3344", "State: Example (07)"],
    logo: "logo.svg",
    primaryColor: "#2457a6",
    secondaryColor: "#d9a441",
    font: null,
    footer: "Thank you from everybody here.",
  },
};
const BARE: PrintDocumentData = {
  ...FULL,
  title: null,
  serial: null,
  unnumbered: true,
  stamp: null,
  dates: [],
  party: null,
  facts: [],
  tables: [],
  totals: [],
  inWords: null,
  below: [],
  notes: [],
  foot: null,
  printedOn: null,
  pay: [],
  sign: null,
  company: {
    name: "Sample Studio Limited",
    subtitle: null,
    address: [],
    lines: [],
    logo: null,
    primaryColor: null,
    secondaryColor: null,
    font: null,
    footer: null,
  },
};

const LOGO = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80" viewBox="0 0 240 80"><rect width="240" height="80" rx="10" fill="#94a3b8"/><rect x="76" y="30" width="140" height="20" rx="6" fill="#e2e8f0"/></svg>',
);
export const SAMPLE_PAGES = [
  { data: FULL, files: [{ name: "logo.svg", bytes: LOGO }] },
  { data: BARE, files: [] },
] as const;
export const SAMPLE_DECIMAL = ".";
