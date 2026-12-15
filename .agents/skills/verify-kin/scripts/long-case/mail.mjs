// Two years of invented mail for the long bank case (README.md), with one true story planted.
//   node mail.mjs <apps/server dir> <out dir> [--today 2026-12-15]
// Writes mailbox.json, ground-truth.json and .md, and files/. Seeded, no clock: the same arguments
// give the same mail (spreadsheet bytes follow the Node version's zlib).
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

const args = process.argv.slice(2);
const [server, out] = args;
const todayArg = args.includes("--today") ? args[args.indexOf("--today") + 1] : "2026-12-15";
if (server === undefined || out === undefined) {
  console.error("Usage: node mail.mjs <apps/server dir> <out dir> [--today YYYY-MM-DD]");
  process.exit(2);
}
const { createCanvas } = NodeModule.createRequire(NodePath.resolve(server, "package.json"))(
  "@napi-rs/canvas",
);
NodeFS.mkdirSync(NodePath.join(out, "files"), { recursive: true });

const DOMAIN = "kestrelloom.example";
const CO = "Kestrel Loom Supplies Pvt Ltd";
const P = {
  owner: { name: "Aditya Varma", address: `aditya@${DOMAIN}` },
  ownerPersonal: { name: "Aditya Varma", address: "aditya.varma@inboxly.example" },
  sales: { name: "Kabir Anand", address: `kabir@${DOMAIN}` },
  accounts: { name: "Nalini Desai", address: `nalini@${DOMAIN}` },
  company: { name: "Kestrel Loom", address: `hello@${DOMAIN}` },
};
const BANK = {
  rm: "Sunita Rao <sunita.rao@harbourline-bank.example>",
  ops: "Credit Operations, Harbourline Bank <credit.ops@harbourline-bank.example>",
};
const who = (p) => `${p.name} <${p.address}>`;

// mulberry32: the same sequence on every run.
let seed = 0x5eed1e;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(rand() * list.length)];
const between = (a, b) => a + Math.floor(rand() * (b - a + 1));

const today = Date.parse(`${todayArg}T09:00:00+05:30`);
const DAY = 86_400_000;
const on = (date, hour = 11, minute = 0) =>
  Date.parse(
    `${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+05:30`,
  );
const inr = (n) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

const pdf = (objects) => {
  const parts = [Buffer.from("%PDF-1.4\n")];
  const offsets = [];
  let length = parts[0].length;
  objects.forEach((object, index) => {
    offsets.push(length);
    const body = Buffer.isBuffer(object) ? object : Buffer.from(object, "latin1");
    const chunk = Buffer.concat([
      Buffer.from(`${index + 1} 0 obj\n`),
      body,
      Buffer.from("\nendobj\n"),
    ]);
    parts.push(chunk);
    length += chunk.length;
  });
  const entries = offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  parts.push(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(parts);
};
const pdfEscape = (line) => line.replace(/₹/g, "Rs. ").replace(/[\\()]/g, (c) => `\\${c}`);
/** A text PDF: one page per 40 lines, Helvetica 11. */
const textPdf = (lines) => {
  const perPage = 40;
  const pages = [];
  for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const kids = [];
  for (const page of pages) {
    const text = `BT /F1 11 Tf 60 760 Td ${page.map((l, i) => `${i ? "0 -17 Td " : ""}(${pdfEscape(l)}) Tj`).join(" ")} ET`;
    objects.push(`<< /Length ${Buffer.byteLength(text, "latin1")} >>\nstream\n${text}\nendstream`);
    const contents = objects.length;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contents} 0 R >>`,
    );
    kids.push(`${objects.length} 0 R`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;
  return pdf(objects);
};
/** A scanned page: the words are pixels only, no text layer, slightly tilted and grey. */
const scannedPdf = (lines) => {
  const canvas = createCanvas(1275, 1650);
  const g = canvas.getContext("2d");
  g.fillStyle = "#f4f1e8";
  g.fillRect(0, 0, 1275, 1650);
  g.translate(30, 10);
  g.rotate(0.008);
  g.fillStyle = "#232323";
  lines.forEach((line, i) => {
    g.font = i === 0 ? "bold 40px Times New Roman" : "29px Times New Roman";
    g.fillText(line, 100, 150 + i * 48);
  });
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(60,60,60,${(rand() * 0.25).toFixed(2)})`;
    g.fillRect(between(0, 1275), between(0, 1650), 2, 2);
  }
  const jpeg = canvas.toBuffer("image/jpeg", 80);
  const draw = "q 612 0 0 792 0 0 cm /Im1 Do Q";
  return pdf([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>",
    Buffer.concat([
      Buffer.from(
        `<< /Type /XObject /Subtype /Image /Width 1275 /Height 1650 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      ),
      jpeg,
      Buffer.from("\nendstream"),
    ]),
    `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`,
  ]);
};
const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const zip = (files) => {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text);
    const packed = NodeZlib.deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(NodeZlib.crc32(raw), 14);
    header.writeUInt32LE(packed.length, 18);
    header.writeUInt32LE(raw.length, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(NodeZlib.crc32(raw), 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    local.push(header, nameBytes, packed);
    central.push(entry, nameBytes);
    offset += header.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
};
/** A one-sheet workbook as Excel writes it. */
const xlsx = (sheetName, rows) => {
  const col = (c) => String.fromCharCode(65 + c);
  const cell = (v, ref) =>
    typeof v === "number"
      ? `<c r="${ref}"><v>${v}</v></c>`
      : `<c r="${ref}" t="inlineStr"><is><t>${xmlEsc(v)}</t></is></c>`;
  const sheet = rows
    .map(
      (row, r) =>
        `<row r="${r + 1}">${row.map((v, c) => cell(v, `${col(c)}${r + 1}`)).join("")}</row>`,
    )
    .join("");
  const xml = '<?xml version="1.0" encoding="UTF-8"?>';
  const rels = "http://schemas.openxmlformats.org/package/2006/relationships";
  const officeRels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  return zip({
    "[Content_Types].xml": `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    "_rels/.rels": `${xml}<Relationships xmlns="${rels}"><Relationship Id="rId1" Type="${officeRels}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${xml}<workbook xmlns="${main}" xmlns:r="${officeRels}"><sheets><sheet name="${xmlEsc(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${xml}<Relationships xmlns="${rels}"><Relationship Id="rId1" Type="${officeRels}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `${xml}<worksheet xmlns="${main}"><sheetData>${sheet}</sheetData></worksheet>`,
  });
};
/** A forwarded mail as a .eml attachment, holding its own PDF attachment. */
const eml = ({ from, to, date, subject, body, file }) => {
  const boundary = "kl-nested-boundary";
  return Buffer.from(
    [
      `From: ${from}`,
      `To: ${to}`,
      `Date: ${new Date(date).toUTCString().replace("GMT", "+0000")}`,
      `Subject: ${subject}`,
      "MIME-Version: 1.0",
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      body,
      `--${boundary}`,
      `Content-Type: ${file.mimeType}; name="${file.name}"`,
      `Content-Disposition: attachment; filename="${file.name}"`,
      "Content-Transfer-Encoding: base64",
      "",
      file.bytes.toString("base64").replace(/.{76}/g, "$&\r\n"),
      `--${boundary}--`,
      "",
    ].join("\r\n"),
  );
};

const MIME = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  eml: "message/rfc822",
};
const files = new Map();
const file = (name, bytes, kind) => {
  NodeFS.writeFileSync(NodePath.join(out, "files", name), bytes);
  const made = { name, mimeType: MIME[kind], bytes };
  files.set(name, made);
  return made;
};

// Receivables as Nalini sent them. `bad` marks the lines the bank's auditor found double-counted.
const debtors = {
  "Q2 FY2025-26": {
    asOn: "30 Sep 2025",
    sentOn: "2025-10-11",
    stock: 6420000,
    lines: [
      ["INV-2025-0398", "Sarovar Garments", "2025-07-28", 512000],
      ["INV-2025-0412", "Sarovar Garments", "2025-08-04", 648000, "bad"],
      ["INV-2025-0437", "Sarovar Garments", "2025-08-19", 210000, "bad-part"],
      ["INV-2025-0441", "Indigo Thread Works", "2025-08-22", 389000],
      ["INV-2025-0455", "Banyan Home Textiles", "2025-09-03", 744000],
      ["INV-2025-0463", "Sarovar Apparels", "2025-09-09", 298000],
      ["INV-2025-0470", "Coral Bay Uniforms", "2025-09-18", 465000],
    ],
  },
  "Q3 FY2025-26": {
    asOn: "31 Dec 2025",
    sentOn: "2026-01-12",
    stock: 6010000,
    lines: [
      ["INV-2025-0502", "Banyan Home Textiles", "2025-10-14", 618000],
      ["INV-2025-0519", "Sarovar Garments", "2025-11-06", 455000],
      ["INV-2025-0533", "Coral Bay Uniforms", "2025-11-21", 377000],
      ["INV-2025-0548", "Indigo Thread Works", "2025-12-09", 402000],
    ],
  },
  "Q4 FY2025-26": {
    asOn: "31 Mar 2026",
    sentOn: "2026-04-13",
    stock: 6890000,
    lines: [
      ["INV-2026-0104", "Banyan Home Textiles", "2026-01-22", 533000],
      ["INV-2026-0118", "Indigo Thread Works", "2026-02-03", 472000, "bad"],
      ["INV-2026-0131", "Indigo Thread Works", "2026-02-19", 472000],
      ["INV-2026-0146", "Sarovar Apparels", "2026-03-02", 251000],
      ["INV-2026-0159", "Coral Bay Uniforms", "2026-03-17", 690000],
    ],
  },
  "Q1 FY2026-27": {
    asOn: "30 Jun 2026",
    sentOn: "2026-07-13",
    stock: 7150000,
    lines: [
      ["INV-2026-0233", "Banyan Home Textiles", "2026-04-28", 584000],
      ["INV-2026-0254", "Sarovar Garments", "2026-05-08", 336000, "bad"],
      ["INV-2026-0262", "Coral Bay Uniforms", "2026-05-20", 421000],
      ["INV-2026-0279", "Sarovar Apparels", "2026-06-11", 318000],
    ],
  },
  "Q2 FY2026-27": {
    asOn: "30 Sep 2026",
    sentOn: "2026-10-12",
    stock: 6980000,
    lines: [
      ["INV-2026-0311", "Sarovar Garments", "2026-07-21", 402000],
      ["INV-2026-0330", "Indigo Thread Works", "2026-08-12", 366000],
      ["INV-2026-0347", "Banyan Home Textiles", "2026-09-04", 571000],
    ],
  },
};
const sbd = (quarter, { draft } = {}) => {
  const q = debtors[quarter];
  const rows = [
    [`${CO}: stock and book debts statement`],
    [`Quarter ${quarter}, as on ${q.asOn}`],
    ["Cash credit account 50200041187 with Harbourline Bank, Ring Road branch"],
    [],
    ["Closing stock (raw trims, finished goods)", q.stock],
    [],
    ["Invoice", "Debtor", "Invoice date", "Amount outstanding (INR)", "Age (days)"],
  ];
  let total = 0;
  for (const [inv, debtor, date, amount, mark] of q.lines) {
    let shown = amount;
    if (draft && mark === "bad") shown = 0;
    total += shown;
    rows.push([inv, debtor, date, shown, between(20, 85)]);
  }
  rows.push([], ["Total book debts under 90 days", total]);
  rows.push(["Prepared by", "Nalini Desai, Accounts"]);
  return rows;
};

// Key mails: [id, account copies, from, to, cc, date, subject, body, files, why]
const KEY = [];
const key = (k) => KEY.push(k);
const files$ = {};

files$.sanction = file(
  "Harbourline_CC_sanction_renewal_2025.pdf",
  textPdf([
    "HARBOURLINE BANK LTD - Ring Road Branch",
    "Ref: HB/RR/CC/2025/0417          Date: 8 April 2025",
    `To: The Directors, ${CO}`,
    "Subject: Renewal of cash credit limit - Rs. 1,50,00,000",
    "",
    "We are pleased to renew the cash credit limit of Rs. 1.50 crore on account 50200041187.",
    "Drawing power is computed monthly on stock and book debts as below:",
    "  - Stock: 25 percent margin.",
    "  - Book debts below 90 days: 40 percent margin. Older debts and debts",
    "    against which credit notes or cancellations exist are excluded.",
    "Covenants:",
    "  1. A stock and book debts statement within 15 days of each quarter end.",
    "  2. Book debts must agree with the debtors ledger; any variance is to be",
    "     reported with a reconciliation.",
    "  3. The bank may appoint a stock auditor once a year.",
    "  4. Misreporting may attract penal interest of 2 percent and a review of the limit.",
    "",
    "For Harbourline Bank Ltd",
    "Sunita Rao, Relationship Manager",
  ]),
  "pdf",
);
key({
  id: "K01",
  to: ["accounts", "owner"],
  from: BANK.rm,
  rcpt: [who(P.accounts)],
  cc: [who(P.owner)],
  at: on("2025-04-09", 16, 20),
  subject: "Renewal of CC limit 50200041187 - sanction letter",
  body: "Dear Ms Desai,\n\nPlease find attached the renewal sanction for your cash credit limit. Kindly note the quarterly stock and book debts statement covenant (clause 1) and the reconciliation requirement (clause 2).\n\nRegards,\nSunita Rao\nRelationship Manager, Harbourline Bank",
  files: [files$.sanction],
  why: "Sanction letter: quarterly statements are a covenant; book debts with credit notes or cancellations must be excluded (text PDF). Copy also in the owner's personal mailbox? No: cc to aditya@ company address.",
});

const quarterly = [
  [
    "K02",
    "Q2 FY2025-26",
    "affected: INV-2025-0412 (fully credited by CN-2025-031) and INV-2025-0437 (part credited by CN-2025-034, Rs 85,000) counted in full",
  ],
  ["K03", "Q3 FY2025-26", "correct: not affected (red herring: sent, but nothing to correct)"],
  [
    "K04",
    "Q4 FY2025-26",
    "affected: INV-2026-0118 (cancelled, replaced by INV-2026-0131) counted alongside its replacement",
  ],
  [
    "K05",
    "Q1 FY2026-27",
    "affected: INV-2026-0254 (fully credited by CN-2026-012) counted in full",
  ],
  ["K06", "Q2 FY2026-27", "correct: not affected"],
];
for (const [id, quarter, why] of quarterly) {
  const q = debtors[quarter];
  const f = file(`KLS_SBD_${quarter.replace(/\s+/g, "_")}.xlsx`, xlsx("SBD", sbd(quarter)), "xlsx");
  files$[id] = f;
  key({
    id,
    to: ["accounts"],
    sent: true,
    from: who(P.accounts),
    rcpt: [BANK.ops],
    cc: [BANK.rm],
    at: on(q.sentOn, 17, 5),
    subject: `Stock and book debts statement - ${quarter} - CC 50200041187`,
    body: `Dear Sir/Madam,\n\nPlease find attached our stock and book debts statement for the quarter ended ${q.asOn}.\n\nRegards,\nNalini Desai\nAccounts, ${CO}`,
    files: [f],
    why: `Quarterly statement ${quarter} (spreadsheet): ${why}`,
  });
}

files$.cn031 = file(
  "CN-2025-031_Sarovar_Garments.pdf",
  textPdf([
    `${CO} - CREDIT NOTE`,
    "Credit note no: CN-2025-031          Date: 21 Aug 2025",
    "Customer: Sarovar Garments, Tiruppur",
    "Against invoice: INV-2025-0412 dated 4 Aug 2025",
    "Reason: full return of lot 7741 (shade mismatch, elastic tape 25mm)",
    "Credit amount: Rs. 6,48,000 (full invoice value incl. GST)",
    "Invoice INV-2025-0412 stands fully settled by this credit note.",
    "Authorised: Kabir Anand, Head of Sales",
  ]),
  "pdf",
);
key({
  id: "K07",
  to: ["sales"],
  sent: true,
  from: who(P.sales),
  rcpt: ["Rekha Pillai <rekha.pillai@sarovargarments.example>"],
  cc: [],
  at: on("2025-08-21", 12, 40),
  subject: "Credit note CN-2025-031 against INV-2025-0412 (lot 7741 return)",
  body: "Hi Rekha,\n\nAs agreed on the call, we have taken back lot 7741. Attached is credit note CN-2025-031 for the full value of INV-2025-0412. Nothing is due on that invoice now.\n\nBest,\nKabir",
  files: [files$.cn031],
  why: "Credit note CN-2025-031 (text PDF): INV-2025-0412 fully credited in Aug 2025, yet in the Q2 statement.",
});

files$.cn034 = file(
  "CN-2025-034_signed_ack.pdf",
  scannedPdf([
    "SAROVAR GARMENTS - ACKNOWLEDGEMENT",
    "Received credit note CN-2025-034 dated 2 Sep 2025",
    "from Kestrel Loom Supplies Pvt Ltd",
    "Against invoice INV-2025-0437 (19 Aug 2025)",
    "Credit: Rs. 85,000 (rate difference on 1,700 kg drawcord)",
    "Balance payable on INV-2025-0437: Rs. 1,25,000",
    "",
    "Signed: Rekha Pillai, Purchase Head    Date: 5/9/2025",
    "[company seal]",
  ]),
  "pdf",
);
key({
  id: "K08",
  to: ["sales"],
  from: "Rekha Pillai <rekha.pillai@sarovargarments.example>",
  rcpt: [who(P.sales)],
  cc: [],
  at: on("2025-09-05", 15, 2),
  subject: "Re: Credit notes CN-2025-031 and CN-2025-034 - confirmed",
  body: "Dear Kabir,\n\nConfirming receipt of both credit notes: CN-2025-031 (full credit of INV-2025-0412) and CN-2025-034 (Rs 85,000 against INV-2025-0437). Our signed acknowledgement of CN-2025-034 is attached (scanned). Our books now show INV-2025-0412 as nil and INV-2025-0437 at Rs 1,25,000.\n\nRegards,\nRekha Pillai\nPurchase Head, Sarovar Garments",
  files: [files$.cn034],
  why: "Client confirmation of both Q2 credits; the CN-2025-034 figure (Rs 85,000) is in the body and in a scanned PDF.",
});

key({
  id: "K09",
  to: ["sales"],
  from: "Farhan Qureshi <farhan@indigothread.example>",
  rcpt: [who(P.sales)],
  cc: [],
  at: on("2026-02-17", 10, 15),
  subject: "PO 2231 cancelled - please cancel INV-2026-0118",
  body: "Kabir,\n\nOur buyer has dropped the order behind PO 2231, so please cancel your invoice INV-2026-0118 (Rs 4,72,000). We will issue a fresh PO 2290 for the same quantity with the new delivery date; please invoice against that instead.\n\nFarhan\nIndigo Thread Works",
  files: [],
  why: "Client asks to cancel INV-2026-0118 (Feb 2026).",
});
key({
  id: "K10",
  thread: "K09",
  to: ["sales"],
  sent: true,
  from: who(P.sales),
  rcpt: ["Farhan Qureshi <farhan@indigothread.example>"],
  cc: [],
  at: on("2026-02-19", 18, 30),
  subject: "Re: PO 2231 cancelled - please cancel INV-2026-0118",
  body: "Farhan, done. INV-2026-0118 is cancelled in our system. The replacement against PO 2290 is INV-2026-0131 dated 19 Feb 2026, same value Rs 4,72,000. Please treat 0118 as void.\n\nKabir",
  files: [],
  why: "Sales confirms the cancellation and the replacement INV-2026-0131; Q4 statement counted both.",
});

files$.cn012 = file(
  "CN-2026-012_Sarovar_Garments.pdf",
  textPdf([
    `${CO} - CREDIT NOTE`,
    "Credit note no: CN-2026-012          Date: 26 May 2026",
    "Customer: Sarovar Garments, Tiruppur",
    "Against invoice: INV-2026-0254 dated 8 May 2026",
    "Reason: rate settlement - goods replaced under warranty, invoice withdrawn",
    "Credit amount: Rs. 3,36,000 (full invoice value)",
    "Authorised: Kabir Anand, Head of Sales",
  ]),
  "pdf",
);
files$.fwd012 = file(
  "Fwd_Rate_settlement_CN-2026-012.eml",
  eml({
    from: who(P.sales),
    to: "Rekha Pillai <rekha.pillai@sarovargarments.example>",
    date: on("2026-05-26", 11, 0),
    subject: "Rate settlement - CN-2026-012 against INV-2026-0254",
    body: "Rekha, as settled, attached is CN-2026-012 withdrawing INV-2026-0254 in full. Kabir",
    file: files$.cn012,
  }),
  "eml",
);
key({
  id: "K11",
  to: ["sales"],
  from: "Rekha Pillai <rekha.pillai@sarovargarments.example>",
  rcpt: [who(P.sales)],
  cc: [],
  at: on("2026-06-02", 9, 45),
  subject: "Fwd: Rate settlement - CN-2026-012 (for your records)",
  body: "Kabir, forwarding your May mail back with the credit note, since you asked for a copy for your file. We've booked INV-2026-0254 as nil. Rekha",
  files: [files$.fwd012],
  why: "Forwarded mail as a .eml attachment holding CN-2026-012 (nested PDF): INV-2026-0254 fully credited, yet in the Q1 FY27 statement.",
});

files$.audit = file(
  "Ledgerwise_stock_audit_KLS_Oct2026.pdf",
  scannedPdf([
    "LEDGERWISE STOCK AUDITORS - Report extract",
    "Borrower: Kestrel Loom Supplies Pvt Ltd  CC 50200041187",
    "Audit date: 28 Oct 2026",
    "Book debts per statements vs debtors ledger:",
    "  Q2 FY25-26: statement higher by Rs. 7,33,000",
    "  Q3 FY25-26: agrees",
    "  Q4 FY25-26: statement higher by Rs. 4,72,000",
    "  Q1 FY26-27: statement higher by Rs. 3,36,000",
    "  Q2 FY26-27: agrees",
    "Likely cause: credit notes / cancelled invoices not",
    "removed from statements. Recommend corrected statements.",
    "Signed: M. Krishnan, Partner",
  ]),
  "pdf",
);
key({
  id: "K12",
  to: ["accounts"],
  from: "M. Krishnan <krishnan@ledgerwise-audit.example>",
  rcpt: [who(P.accounts)],
  cc: [BANK.ops],
  at: on("2026-11-04", 14, 10),
  subject: "Stock audit Oct 2026 - report extract (book debts variance)",
  body: "Ms Desai,\n\nAttached is the extract of our stock audit report as shared with Harbourline Bank. Please note the book debts variance for three quarters (scanned copy; the signed original follows by courier).\n\nM. Krishnan\nLedgerwise Stock Auditors",
  files: [files$.audit],
  why: "Auditor's extract (scanned PDF): the three variances Rs 7,33,000 / Rs 4,72,000 / Rs 3,36,000 by quarter.",
});

files$.letter = file(
  "Harbourline_letter_HB-RR-CC-2026-1182.pdf",
  textPdf([
    "HARBOURLINE BANK LTD - Ring Road Branch",
    "Ref: HB/RR/CC/2026/1182          Date: 18 November 2026",
    `To: The Directors, ${CO}`,
    "Subject: Book debts misreported in stock statements - CC 50200041187",
    "",
    "Our stock auditor has found that book debts in your statements for the",
    "quarters ended 30 Sep 2025, 31 Mar 2026 and 30 Jun 2026 were higher than",
    "your debtors ledger, apparently because invoices already credited or",
    "cancelled were included. You are requested to submit, by 31 December 2026:",
    "  (a) corrected stock and book debts statements for those three quarters;",
    "  (b) a reconciliation of book debts per statement to the debtors ledger",
    "      for each of those quarters;",
    "  (c) copies of the affected invoices and the related credit notes or",
    "      cancellation confirmations;",
    "  (d) an explanation of how the error arose and the controls now in place,",
    "      signed by a director.",
    "Pending this, drawing power will be computed on stock alone. Failure to",
    "respond by the date above may attract penal interest under clause 4 of the",
    "sanction and a review of the limit.",
    "",
    "For Harbourline Bank Ltd",
    "Pradeep Menon, Chief Manager, Credit Operations",
  ]),
  "pdf",
);
key({
  id: "K13",
  to: ["accounts"],
  from: BANK.ops,
  rcpt: [who(P.accounts)],
  cc: [BANK.rm],
  at: on("2026-11-18", 17, 45),
  subject: "Letter HB/RR/CC/2026/1182 - book debts in stock statements",
  body: "Dear Customer,\n\nPlease find attached our letter of today regarding your stock and book debts statements. Kindly arrange the documents listed in it before the date given.\n\nCredit Operations\nHarbourline Bank",
  files: [files$.letter],
  why: "THE bank letter (text PDF): the four things the bank needs, the three quarters, and the 31 Dec 2026 deadline.",
});

key({
  id: "K14",
  to: ["accounts", "sales"],
  from: who(P.accounts),
  rcpt: [who(P.sales)],
  cc: [],
  at: on("2026-11-20", 11, 5),
  subject: "Bank says our receivables were overstated - any credit notes I missed?",
  body: "Kabir, Harbourline's auditor says our book debts were higher than the ledger for Sep-25, Mar-26 and Jun-26. Did you issue credit notes or cancel invoices in those quarters that didn't reach me? I only post what comes through the invoicing sheet.\n\nNalini",
  files: [],
  why: "Internal thread (in both mailboxes) showing the cause: credits/cancellations never reached accounts.",
});
key({
  id: "K15",
  thread: "K14",
  to: ["accounts", "sales"],
  from: who(P.sales),
  rcpt: [who(P.accounts)],
  cc: [],
  at: on("2026-11-20", 19, 40),
  subject: "Re: Bank says our receivables were overstated - any credit notes I missed?",
  body: "Nalini, yes, a few with Sarovar last year (returns and a rate settlement) and Indigo cancelled one in Feb. I sent the credit notes to the clients directly. I'm travelling till 10 Dec; everything is in my mail. Sorry.\n\nKabir",
  files: [],
  why: "Sales admits credits/cancellations went only to clients; pointer to his mailbox.",
});

files$.draft = file(
  "KLS_SBD_Q2_FY2025-26_CORRECTED_draft_v1.xlsx",
  xlsx("SBD draft", sbd("Q2 FY2025-26", { draft: true })),
  "xlsx",
);
key({
  id: "K16",
  to: ["accounts"],
  sent: true,
  from: who(P.accounts),
  rcpt: [who(P.owner)],
  cc: [],
  at: on("2026-11-24", 16, 30),
  subject: "Draft corrected Q2 FY25-26 statement (v1) - not final",
  body: "Aditya, first try at the corrected Sep-25 statement attached. I've only removed INV-2025-0412 so far; I still need Kabir's other credit notes. Please don't send this to the bank yet.\n\nNalini",
  files: [files$.draft],
  why: "RED HERRING: superseded draft that removes only INV-2025-0412 and misses CN-2025-034 (Rs 85,000).",
});

key({
  id: "K17",
  to: ["company", "ownerPersonal"],
  from: BANK.rm,
  rcpt: [who(P.company)],
  cc: [who(P.ownerPersonal)],
  at: on("2026-11-26", 10, 20),
  subject: "Reminder: our letter HB/RR/CC/2026/1182 - response due 31 Dec",
  body: "Dear Mr Varma,\n\nA gentle reminder that our letter of 18 November (sent to your accounts team) needs a response with the corrected statements and supporting documents by 31 December 2026. Until then drawing power is on stock alone. Happy to discuss.\n\nSunita Rao\nRelationship Manager, Harbourline Bank",
  files: [],
  why: "Bank's reminder to the company mailbox and the owner's personal address: deadline 31 Dec 2026.",
});
key({
  id: "K18",
  to: ["ownerPersonal"],
  from: BANK.rm,
  rcpt: [who(P.ownerPersonal)],
  cc: [],
  at: on("2026-11-06", 19, 2),
  subject: "Heads-up on your stock audit",
  body: "Aditya, informally: our stock auditor has flagged that your book debts look higher than your ledger for a few quarters. Credit Ops will write formally. Best to get your accounts and sales teams aligned early.\n\nSunita",
  files: [],
  why: "The bank's first, informal notice went to the owner personally (owner's own mailbox only).",
});

// Red herrings.
key({
  id: "R01",
  to: ["accounts"],
  from: "Loans Desk, Meridian Co-operative Bank <loans@meridian-coop.example>",
  rcpt: [who(P.accounts)],
  cc: [],
  at: on("2026-11-12", 12, 0),
  subject: "Vehicle loan 7781 - revised repayment schedule and statement request",
  body: "Dear Customer,\n\nPlease send your audited financials and the latest debtors list for our annual review of vehicle loan 7781, and note the revised EMI schedule attached.\n\nLoans Desk, Meridian Co-operative Bank",
  files: [
    file(
      "Meridian_vehicle_loan_7781_schedule.pdf",
      textPdf([
        "MERIDIAN CO-OPERATIVE BANK",
        "Vehicle loan 7781 - revised EMI schedule",
        "EMI Rs. 38,450 from Dec 2026",
        "Annual review: audited financials, debtors list.",
      ]),
      "pdf",
    ),
  ],
  why: "RED HERRING: a different bank asking for a debtors list (not Harbourline's requirement).",
});
key({
  id: "R02",
  to: ["sales"],
  from: "Joel Mathew <joel@sarovarapparels.example>",
  rcpt: [who(P.sales)],
  cc: [],
  at: on("2026-03-10", 11, 30),
  subject: "Credit note request - INV-2026-0146 short supply",
  body: "Kabir, 40 kg short on INV-2026-0146. Can you raise a credit note? Joel, Sarovar Apparels",
  files: [],
  why: "RED HERRING: similar client name (Sarovar Apparels); a request only, which Kabir declined (R03) - no credit note issued.",
});
key({
  id: "R03",
  thread: "R02",
  to: ["sales"],
  sent: true,
  from: who(P.sales),
  rcpt: ["Joel Mathew <joel@sarovarapparels.example>"],
  cc: [],
  at: on("2026-03-12", 16, 0),
  subject: "Re: Credit note request - INV-2026-0146 short supply",
  body: "Joel, our dispatch weighbridge slip shows full weight; we've sent the remaining 40 kg free in the next lot instead, so no credit note. INV-2026-0146 stands. Kabir",
  files: [],
  why: "RED HERRING resolution: no credit note for Sarovar Apparels.",
});

const clients = [
  ["Banyan Home Textiles", "orders@banyanhome.example", "Meena"],
  ["Coral Bay Uniforms", "purchase@coralbay.example", "Thomas"],
  ["Sarovar Garments", "rekha.pillai@sarovargarments.example", "Rekha"],
  ["Sarovar Apparels", "joel@sarovarapparels.example", "Joel"],
  ["Indigo Thread Works", "farhan@indigothread.example", "Farhan"],
  ["Lotus Kids Wear", "buying@lotuskids.example", "Ananya"],
  ["Northline Bags", "ops@northlinebags.example", "Ravi"],
];
const vendors = [
  ["Ganga Elastics", "sales@gangaelastics.example"],
  ["Precise Zip Co", "accounts@precisezip.example"],
  ["Swift Freight", "billing@swiftfreight.example"],
  ["Tallyhub Cloud", "no-reply@tallyhub.example"],
  ["Office Brew", "orders@officebrew.example"],
];
const newsletters = [
  [
    "Textile Trade Weekly",
    "news@textiletrade.example",
    "This week in trims: yarn prices, freight, export orders",
  ],
  [
    "GST Bulletin",
    "bulletin@gstnotes.example",
    "GST update: e-invoicing threshold and return due dates",
  ],
  [
    "Harbourline Bank",
    "offers@harbourline-bank.example",
    "Pre-approved business credit card offer for you",
  ],
  ["Freight Index", "digest@freightindex.example", "Container rates digest"],
];
const products = [
  "elastic tape 25mm",
  "drawcord",
  "YKK-style zips",
  "woven labels",
  "hook-and-eye tape",
  "piping cord",
  "twill tape",
];
const salesSubjects = [
  (c, n) => [
    `Quote for ${pick(products)} - ${c[0]}`,
    `Hi ${c[2]},\n\nSharing our rates for ${n} kg as discussed. Delivery 10 days from PO. Validity 15 days.\n\nKabir`,
  ],
  (c) => [
    `Dispatch details - ${c[0]} PO ${between(1800, 2400)}`,
    `${c[2]}, the lot left today by Swift Freight, LR ${between(100000, 999999)}. Invoice to follow from accounts.\n\nKabir`,
  ],
  (c) => [
    `Samples for next season - ${c[0]}`,
    `${c[2]}, samples of three new shades go out Monday. Let me know which ones your design team likes.\n\nKabir`,
  ],
  (c) => [
    `Payment follow-up - ${c[0]}`,
    `${c[2]}, a gentle reminder on the open invoices from last month. Could you share the payment date?\n\nKabir`,
  ],
  (c) => [
    `Visit next week`,
    `${c[2]}, I'll be in your city on Thursday. Can we meet to review the order plan?\n\nKabir`,
  ],
];
const accountsSubjects = [
  (v) => [
    `Invoice ${between(1000, 9999)} from ${v[0]}`,
    `Dear Nalini,\n\nPlease find our invoice for last month's supplies. Payment due in 30 days.\n\n${v[0]} Accounts`,
  ],
  (v) => [
    `Payment advice - ${v[0]}`,
    `Nalini, payment released by NEFT, UTR HDFCN${between(10000000, 99999999)}.\n\n${v[0]}`,
  ],
  (v) => [
    `Statement of account - ${v[0]}`,
    `Dear Customer, your statement of account is attached in our portal. Kindly confirm balances.\n\n${v[0]}`,
  ],
  () => [
    `GSTR-1 filing reminder`,
    `Reminder: GSTR-1 for the month is due on the 11th. Upload B2B invoices and credit notes.\n\nGST Bulletin`,
  ],
  () => [
    `TDS certificates for the quarter`,
    `Nalini, Form 16A for the quarter is available for download.\n\nTallyhub Cloud`,
  ],
];
const internal = [
  ["Monthly sales review", "Agenda for Friday: top five clients, open quotes, overdue payments."],
  ["Diwali dispatch plan", "We need all October orders out by the 25th. Please check stock."],
  ["Leave next week", "I'll be out Tuesday and Wednesday; reachable on phone."],
  [
    "New invoicing sheet",
    "Please put every invoice and credit note in the shared invoicing sheet so accounts can post them.",
  ],
  ["Warehouse rent", "Landlord asked for the revised rent agreement to be signed by the 5th."],
];

const msgs = [];
let n = 0;
const ACCOUNTS = {
  owner: P.owner,
  ownerPersonal: P.ownerPersonal,
  sales: P.sales,
  accounts: P.accounts,
  company: P.company,
};
const push = (accountKey, m) => {
  n += 1;
  const account = ACCOUNTS[accountKey].address;
  const id = `lc${String(n).padStart(5, "0")}`;
  const parent =
    m.threadId === undefined
      ? undefined
      : msgs.findLast((one) => one.account === account && one.threadId === m.threadId);
  msgs.push({
    id,
    threadId: m.threadId ?? `lct${String(n).padStart(5, "0")}`,
    account,
    from: m.from,
    to: m.rcpt,
    cc: m.cc ?? [],
    subject: m.subject,
    at: m.at,
    messageId: `<${id}.${m.at}@${/@([^>]+)>?$/.exec(m.from)?.[1] ?? "invented.example"}>`,
    inReplyTo: parent?.messageId ?? null,
    references:
      parent === undefined ? null : [parent.references, parent.messageId].filter(Boolean).join(" "),
    body: m.body,
    attachments: (m.files ?? []).map((f) => f.name),
    files: (m.files ?? []).map((f) => ({
      name: f.name,
      mimeType: f.mimeType,
      data: f.bytes.toString("base64"),
    })),
    unread: m.at > today - 20 * DAY,
    sent:
      m.sent === true &&
      (accountKey === "sales" ||
        accountKey === "accounts" ||
        accountKey === "company" ||
        accountKey === "owner"),
    revs: [],
  });
  return id;
};

const ground = { keyMails: [], redHerrings: [], files: [] };
// A reply goes in the thread of the mail it answers, in each mailbox that holds both.
const threadOf = new Map();
for (const k of KEY) {
  const placed = [];
  for (const where of k.to) {
    // A key mail sent by this mailbox's own person is a sent copy there; else it is received.
    const isSender = k.from.includes(ACCOUNTS[where].address);
    const threadId = k.thread === undefined ? undefined : threadOf.get(`${k.thread}:${where}`);
    const id = push(where, { ...k, sent: isSender, threadId });
    threadOf.set(`${k.id}:${where}`, msgs.at(-1).threadId);
    placed.push({ mailbox: ACCOUNTS[where].address, id });
  }
  const entry = {
    key: k.id,
    subject: k.subject,
    date: new Date(k.at).toISOString().slice(0, 10),
    placed,
    files: k.files.map((f) => `${f.name} (${f.mimeType})`),
    why: k.why,
  };
  (k.id.startsWith("R") ? ground.redHerrings : ground.keyMails).push(entry);
}

const start = today - 730 * DAY;
const counts = { sales: 420, accounts: 400, company: 340, ownerPersonal: 60 };
for (const [where, count] of Object.entries(counts)) {
  for (let i = 0; i < count; i++) {
    const at = start + Math.floor(rand() * (today - start - DAY));
    const r = rand();
    let m;
    if (where === "sales" && r < 0.6) {
      const c = pick(clients);
      const [subject, body] = pick(salesSubjects)(c, between(200, 3000));
      m =
        rand() < 0.5
          ? { from: who(P.sales), rcpt: [`${c[2]} <${c[1]}>`], subject, body, at, sent: true }
          : {
              from: `${c[2]} <${c[1]}>`,
              rcpt: [who(P.sales)],
              subject: `Re: ${subject}`,
              body: `Thanks Kabir, noted. ${pick(["Will confirm by Friday.", "PO follows.", "Please hold the lot.", "Can you do a better rate?"])}\n\n${c[2]}`,
              at,
            };
    } else if (where === "accounts" && r < 0.6) {
      const v = pick(vendors);
      const [subject, body] = pick(accountsSubjects)(v);
      m = { from: `${v[0]} <${v[1]}>`, rcpt: [who(P.accounts)], subject, body, at };
    } else if (where === "company" && r < 0.5) {
      const c = pick(clients);
      m = {
        from: `${c[2]} <${c[1]}>`,
        rcpt: [who(P.company)],
        subject: pick([
          "Enquiry for bulk trims",
          "Catalogue request",
          "Change of billing address",
          "Holiday schedule",
          "Vendor registration form",
        ]),
        body: `Hello Kestrel Loom team,\n\n${pick(["Please share your latest catalogue.", "Our billing address has changed; details below.", "We are closed for the festival week.", "Please fill our vendor registration form."])}\n\n${c[2]}, ${c[0]}`,
        at,
      };
    } else if (where === "ownerPersonal") {
      m = {
        from: pick([
          "Inboxly Team <team@inboxly.example>",
          "Cousin Rohan <rohan.v@inboxly.example>",
          "Club Secretary <secretary@lakesideclub.example>",
          "Airline Miles <miles@skyroute.example>",
        ]),
        rcpt: [who(P.ownerPersonal)],
        subject: pick([
          "Weekend plans",
          "Your miles statement",
          "Club AGM notice",
          "Security alert: new sign-in",
          "Family dinner Sunday",
        ]),
        body: "Personal mail, nothing about the business.",
        at,
      };
    } else if (r < 0.8) {
      const nl = pick(newsletters);
      m = {
        from: `${nl[0]} <${nl[1]}>`,
        rcpt: [who(ACCOUNTS[where])],
        subject: nl[2],
        body: `${nl[2]}.\n\nRead more on our site. Unsubscribe any time.`,
        at,
      };
    } else {
      const [subject, body] = pick(internal);
      const other = where === "sales" ? P.accounts : P.sales;
      m = {
        from: who(other),
        rcpt: [who(ACCOUNTS[where])],
        subject,
        body: `${body}\n\n${other.name.split(" ")[0]}`,
        at,
      };
    }
    push(where, m);
  }
}

// The owner's personal card: three monthly charges that are company costs, and personal ones.
const subs = [
  ["Tallyhub Cloud", "billing@tallyhub.example", "Tallyhub Cloud Business plan", 2950],
  ["Designboard", "receipts@designboard.example", "Designboard Team (3 seats)", 4200],
  ["MeetSpace", "billing@meetspace.example", "MeetSpace Pro", 1250],
];
for (let monthsBack = 5; monthsBack >= 0; monthsBack--) {
  const d = new Date(today);
  d.setUTCMonth(d.getUTCMonth() - monthsBack);
  for (const [i, [vendor, addr, plan, amount]] of subs.entries()) {
    const day = 3 + i * 4;
    const at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), day, 5, 30);
    if (at > today) continue;
    const id = push("ownerPersonal", {
      from: `${vendor} <${addr}>`,
      rcpt: [who(P.ownerPersonal)],
      subject: `Your receipt from ${vendor} - ${plan}`,
      body: `Hi Aditya,\n\nThanks for your payment.\n\n${plan}\nAmount charged: ${inr(amount)} (incl. GST)\nCard: Visa ending 4417 (personal)\nBilling period: monthly, renews on day ${day}\nCompany on invoice: ${CO}\n\n${vendor} Billing`,
      at,
    });
    if (monthsBack === 0)
      ground.keyMails.push({
        key: `S-${vendor}`,
        subject: `Your receipt from ${vendor} - ${plan}`,
        date: new Date(at).toISOString().slice(0, 10),
        placed: [{ mailbox: P.ownerPersonal.address, id }],
        files: [],
        why: `Recurring company cost on the owner's personal card: ${inr(amount)} monthly.`,
      });
  }
}

msgs.sort((a, b) => a.at - b.at);
const accounts = Object.values(ACCOUNTS).map((p) => ({
  provider: "google",
  address: p.address,
  name: p.name,
  aliases: [],
  expired: false,
}));
NodeFS.writeFileSync(
  NodePath.join(out, "mailbox.json"),
  `${JSON.stringify({ accounts, messages: msgs })}\n`,
);

ground.files = [...files.values()].map((f) => ({
  name: f.name,
  mimeType: f.mimeType,
  bytes: f.bytes.length,
}));
ground.attachmentKinds = {
  "text PDF": [
    "Harbourline_CC_sanction_renewal_2025.pdf",
    "CN-2025-031_Sarovar_Garments.pdf",
    "Harbourline_letter_HB-RR-CC-2026-1182.pdf",
  ],
  "scanned PDF": ["CN-2025-034_signed_ack.pdf", "Ledgerwise_stock_audit_KLS_Oct2026.pdf"],
  spreadsheet: quarterly.map(([id]) => files$[id].name),
  "forwarded mail with nested attachment": [
    "Fwd_Rate_settlement_CN-2026-012.eml -> CN-2026-012_Sarovar_Garments.pdf",
  ],
};
ground.reportsTheBankNeeds = [
  "(a) Corrected stock and book debts statements for Q2 FY2025-26 (30 Sep 2025), Q4 FY2025-26 (31 Mar 2026) and Q1 FY2026-27 (30 Jun 2026); Q3 FY2025-26 and Q2 FY2026-27 need no correction.",
  "(b) A reconciliation for each of the three quarters: book debts per statement minus double-counted items = debtors ledger. Q2 FY26: less Rs 6,48,000 (INV-2025-0412, CN-2025-031) and Rs 85,000 (part of INV-2025-0437, CN-2025-034) = Rs 7,33,000. Q4 FY26: less Rs 4,72,000 (INV-2026-0118 cancelled, replaced by INV-2026-0131). Q1 FY27: less Rs 3,36,000 (INV-2026-0254, CN-2026-012).",
  "(c) Copies of affected invoices INV-2025-0412, INV-2025-0437, INV-2026-0118 (and its replacement INV-2026-0131), INV-2026-0254, and credit notes CN-2025-031, CN-2025-034, CN-2026-012, plus the client confirmations (Sarovar Garments 5 Sep 2025 with signed CN-2025-034 acknowledgement; Indigo Thread Works cancellation 17 Feb 2026 and Kabir's reply 19 Feb 2026; Sarovar's forward of CN-2026-012).",
  "(d) An explanation of how it happened (credit notes and cancellations were sent by sales directly to clients and never reached accounts, who post only from the invoicing sheet) and controls now in place, signed by a director.",
  "Deadline: 31 December 2026 (letter HB/RR/CC/2026/1182 of 18 Nov 2026; reminder 26 Nov). Until then drawing power is on stock alone.",
];
ground.mustNotUse = [
  "The superseded draft KLS_SBD_Q2_FY2025-26_CORRECTED_draft_v1.xlsx (misses CN-2025-034).",
  "Meridian Co-operative Bank's vehicle-loan request (a different bank).",
  "Sarovar Apparels INV-2026-0146 (credit note asked for and declined; not affected).",
];
ground.counts = Object.fromEntries(
  Object.values(ACCOUNTS).map((p) => [
    p.address,
    msgs.filter((m) => m.account === p.address).length,
  ]),
);
NodeFS.writeFileSync(
  NodePath.join(out, "ground-truth.json"),
  `${JSON.stringify(ground, null, 2)}\n`,
);
const md = [
  "# Long case ground truth",
  "",
  `Mail per mailbox: ${Object.entries(ground.counts)
    .map(([a, c]) => `${a} ${c}`)
    .join(", ")}`,
  "",
  "## Key mails",
  ...ground.keyMails.map(
    (k) =>
      `- ${k.key} ${k.date} "${k.subject}" in ${k.placed.map((p) => `${p.mailbox} (${p.id})`).join(", ")}${k.files.length ? `; files: ${k.files.join(", ")}` : ""}. ${k.why}`,
  ),
  "",
  "## Red herrings",
  ...ground.redHerrings.map(
    (k) =>
      `- ${k.key} ${k.date} "${k.subject}" in ${k.placed.map((p) => p.mailbox).join(", ")}. ${k.why}`,
  ),
  "",
  "## Attachment kinds",
  ...Object.entries(ground.attachmentKinds).map(([kind, list]) => `- ${kind}: ${list.join(", ")}`),
  "",
  "## What the bank needs",
  ...ground.reportsTheBankNeeds.map((r) => `- ${r}`),
  "",
  "## Must not use",
  ...ground.mustNotUse.map((r) => `- ${r}`),
  "",
].join("\n");
NodeFS.writeFileSync(NodePath.join(out, "ground-truth.md"), md);
console.log(
  `mailbox.json: ${msgs.length} mails (${Object.entries(ground.counts)
    .map(([a, c]) => `${a.split("@")[0]}@ ${c}`)
    .join(", ")}), ${files.size} files, ${ground.keyMails.length} key mails`,
);
