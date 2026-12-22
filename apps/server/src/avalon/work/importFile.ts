import { sha256Hex } from "../shortHash.ts";
import { cutText } from "../text.ts";

import {
  AVALON_CURRENCY_CODES,
  AVALON_IMPORT_MAX_COLUMNS,
  AVALON_IMPORT_MAX_FILE_BYTES,
  AVALON_IMPORT_MAX_ROWS,
  AVALON_TEXT_LOCALE,
  AvalonChatError,
  avalonCurrency,
  avalonGroupDigits,
  avalonEmailOk,
  type AvalonDealStage,
  type AvalonImportApplied,
  type AvalonImportApplyInput,
  type AvalonImportCheck,
  type AvalonImportCheckInput,
  type AvalonImportDateFormat,
  type AvalonImportDecisions,
  type AvalonImportFile,
  type AvalonImportFileInput,
  type AvalonImportLeftOut,
  type AvalonImportMapping,
  type AvalonImportRuns,
  type AvalonImportRunning,
  type AvalonImportRunsInput,
  type AvalonImportTarget,
  type AvalonImportUndoInput,
  type AvalonImportUndone,
  type AvalonOrgId,
  type AvalonPartyKind,
  AvalonPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { requireOwnerLevel } from "../people/AvalonAccess.ts";
import { sectionOnFor as sectionOn } from "../shell/AvalonShell.ts";
import { DEALS_OFF } from "../shell/sections.ts";
import { companyMoneyState } from "./companyProfile.ts";
import { contactAll } from "./contactDetails.ts";
import { stagesOf } from "./dealStages.ts";
import { type CheckedClient, type ImportProblem, AvalonImport } from "./AvalonImport.ts";
import { beating } from "./importUndo.ts";
import { heldImportFile, holdImportFile, releaseImportFile } from "./importUploads.ts";
import { clientFamily } from "./AvalonRecords.ts";
import { fieldList, fieldText, parseFields } from "./lists.ts";
import { dayIn, formatMoney, isCurrency, parseAmount } from "./money.ts";
import { fold, matchName } from "./nameMatch.ts";
import { viewerOf } from "./ownerWork.ts";
import { iso, ownerZone, partyKind, workFailure } from "./recordRows.ts";

/**
 * A spreadsheet saved as CSV, brought in through the one import engine (`AvalonImport`): read, its
 * columns mapped, its rows matched to the clients and contacts Avalon has by plain rules, and turned
 * into `avalon-import` rows the engine checks and applies. Nothing here is a model's judgement.
 */

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const CLIENTS_CHANGED = invalid(
  "The file settings or client matches changed. Check the file again before importing.",
);
const isAvalonError = Schema.is(AvalonChatError);
const OWNERS_ONLY = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner brings a file in.",
});
const MB = 1024 * 1024;
export const TOO_BIG = `The file is over ${AVALON_IMPORT_MAX_FILE_BYTES / MB} MB; Avalon Flow takes up to ${AVALON_IMPORT_MAX_FILE_BYTES / MB} MB at a time. Split it into smaller files and import each.`;
const tooManyRows = (rows: string) =>
  `The file has ${rows} rows; Avalon Flow takes up to ${AVALON_IMPORT_MAX_ROWS.toLocaleString(AVALON_TEXT_LOCALE)} at a time. Split it into smaller files and import each.`;
const NOT_TEXT =
  "Avalon Flow reads files saved as CSV in UTF-8 or UTF-16, and this one is neither. Save it again as CSV UTF-8 and choose it again.";
const MAIL_BASIS =
  "Why we may mail them comes in with sending to a list. Avalon Flow doesn't import it yet.";
const LISTED = 2_000;

export type CsvRow = { readonly line: number; readonly cells: ReadonlyArray<string> };
export type Csv = { readonly headers: ReadonlyArray<string>; readonly rows: ReadonlyArray<CsvRow> };

const decodeText = (bytes: Uint8Array): string | AvalonChatError => {
  const decode = (label: string, from: number) => {
    try {
      return new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(bytes.subarray(from));
    } catch {
      return invalid(NOT_TEXT);
    }
  };
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return decode("utf-8", 3);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decode("utf-16le", 2);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decode("utf-16be", 2);
  // Without a mark, UTF-16 shows as a zero byte beside each letter of plain text.
  let even = 0;
  let odd = 0;
  const probe = Math.min(bytes.length, 2_000);
  for (let index = 0; index < probe; index += 1)
    if (bytes[index] === 0) {
      if (index % 2 === 0) even += 1;
      else odd += 1;
    }
  if (odd > probe / 4 && even === 0) return decode("utf-16le", 0);
  if (even > probe / 4 && odd === 0) return decode("utf-16be", 0);
  return decode("utf-8", 0);
};

/** The separator the header row uses most, outside quotes: comma, semicolon or tab. */
const separatorOf = (text: string) => {
  const counts = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) break;
    else if (!quoted && char in counts) counts[char as keyof typeof counts] += 1;
  }
  return counts[";"] > counts[","] && counts[";"] >= counts["\t"]
    ? ";"
    : counts["\t"] > counts[","]
      ? "\t"
      : ",";
};

/** RFC 4180 with any of three separators; a quoted field may hold separators and line breaks. */
export const readCsv = (bytes: Uint8Array): Csv | AvalonChatError => {
  if (bytes.length > AVALON_IMPORT_MAX_FILE_BYTES) return invalid(TOO_BIG);
  const text = decodeText(bytes);
  if (isAvalonError(text)) return text;
  const separator = separatorOf(text);
  const records: Array<CsvRow> = [];
  let cells: Array<string> = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let startLine = 1;
  let dataRows = 0;
  const endRecord = () => {
    cells.push(cell);
    cell = "";
    if (cells.some((one) => one.trim() !== "")) {
      records.push({ line: startLine, cells });
      if (records.length > 1) dataRows += 1;
    }
    cells = [];
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else {
        if (char === "\n" || (char === "\r" && text[index + 1] !== "\n")) line += 1;
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (char === separator) {
      cells.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      endRecord();
      line += 1;
      startLine = line;
      if (dataRows > AVALON_IMPORT_MAX_ROWS)
        return invalid(
          tooManyRows(`more than ${AVALON_IMPORT_MAX_ROWS.toLocaleString(AVALON_TEXT_LOCALE)}`),
        );
    } else cell += char;
  }
  if (cell !== "" || cells.length > 0) endRecord();
  if (dataRows > AVALON_IMPORT_MAX_ROWS)
    return invalid(
      tooManyRows(`more than ${AVALON_IMPORT_MAX_ROWS.toLocaleString(AVALON_TEXT_LOCALE)}`),
    );
  const [head, ...rows] = records;
  if (head === undefined) return invalid("The file is empty.");
  if (head.cells.length > AVALON_IMPORT_MAX_COLUMNS)
    return invalid(`The file has more than ${AVALON_IMPORT_MAX_COLUMNS} columns.`);
  if (rows.length === 0) return invalid("The file has a header row and nothing under it.");
  return { headers: head.cells.map((one) => one.trim()), rows };
};

/** The header words Avalon knows, folded (`nameMatch.fold`). */
const HEADER_WORDS: ReadonlyArray<readonly [AvalonImportTarget, ReadonlyArray<string>]> = [
  [
    "client.name",
    [
      "company",
      "company name",
      "organisation",
      "organization",
      "organisation name",
      "organization name",
      "account",
      "account name",
      "client",
      "client name",
      "customer",
      "customer name",
      "business",
      "business name",
      "prospect",
      "prospect name",
      "name",
    ],
  ],
  [
    "client.kind",
    ["status", "type", "kind", "lifecycle stage", "relationship", "client or prospect", "category"],
  ],
  ["client.address", ["address", "street address", "billing address", "postal address"]],
  ["client.notes", ["notes", "note", "comments", "comment", "description", "remarks"]],
  ["client.source", ["source", "lead source", "came from", "origin", "channel"]],
  ["client.tags", ["tags", "tag", "labels", "label"]],
  [
    "contact.name",
    ["contact", "contact name", "contact person", "full name", "person", "primary contact"],
  ],
  ["contact.role", ["job title", "title", "role", "position", "designation"]],
  ["deal.title", ["deal", "deal name", "deal title", "opportunity", "opportunity name"]],
  ["deal.stage", ["stage", "deal stage", "pipeline stage", "opportunity stage", "sales stage"]],
  [
    "deal.value",
    ["amount", "value", "deal value", "deal amount", "opportunity value", "opportunity amount"],
  ],
  ["deal.currency", ["currency", "currency code", "deal currency"]],
  [
    "deal.expected",
    ["close date", "expected close", "expected close date", "expected", "closing date"],
  ],
  [
    "owner",
    [
      "owner",
      "deal owner",
      "account owner",
      "contact owner",
      "assigned to",
      "sales rep",
      "salesperson",
      "looked after by",
    ],
  ],
];
/** Columns of several emails or phones, in any words that hold these. */
const EMAIL_WORDS = ["email", "e mail", "mail address"];
const PHONE_WORDS = ["phone", "mobile", "telephone", "tel", "cell", "whatsapp"];
const MAIL_BASIS_WORDS = [
  "why we may mail them",
  "mail basis",
  "consent",
  "marketing consent",
  "email consent",
  "lawful basis",
  "opt in",
  "gdpr",
];
/** Several columns may go to these; one column each to the rest. */
const MANY: ReadonlyArray<AvalonImportTarget> = ["contact.email", "contact.phone", "client.tags"];

const isMailBasis = (header: string) => MAIL_BASIS_WORDS.some((word) => fold(header) === word);

export const proposeColumns = (headers: ReadonlyArray<string>): Array<AvalonImportTarget> => {
  const taken = new Set<AvalonImportTarget>();
  return headers.map((header) => {
    const words = fold(header);
    if (words === "" || isMailBasis(header)) return "skip";
    const exact = HEADER_WORDS.find(([, known]) => known.includes(words))?.[0];
    const padded = ` ${words} `;
    const target =
      exact ??
      (EMAIL_WORDS.some((word) => padded.includes(` ${word} `)) || words.endsWith("email")
        ? "contact.email"
        : PHONE_WORDS.some((word) => padded.includes(` ${word} `))
          ? "contact.phone"
          : "skip");
    if (target === "skip" || MANY.includes(target)) return target;
    if (taken.has(target)) return "skip";
    taken.add(target);
    return target;
  });
};

/** Mail anyone can sign up for: the same domain says nothing about the same company. */
const PUBLIC_MAIL = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.uk",
  "yahoo.co.in",
  "yahoo.fr",
  "ymail.com",
  "hotmail.com",
  "hotmail.co.uk",
  "hotmail.fr",
  "outlook.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "gmx.de",
  "gmx.net",
  "web.de",
  "mail.com",
  "zoho.com",
  "zohomail.com",
  "yandex.com",
  "yandex.ru",
  "mail.ru",
  "qq.com",
  "163.com",
  "126.com",
  "rediffmail.com",
  "fastmail.com",
  "hey.com",
  "tutanota.com",
  "seznam.cz",
  "orange.fr",
  "free.fr",
  "laposte.net",
  "libero.it",
  "t-online.de",
  "btinternet.com",
  "comcast.net",
  "verizon.net",
  "att.net",
  "naver.com",
  "daum.net",
]);
const domainOf = (email: string) => {
  const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  return !domain.includes(".") || PUBLIC_MAIL.has(domain) ? undefined : domain;
};
const splitEmails = (cell: string) =>
  cell
    .split(/[;,]/)
    .map((one) => one.trim().replace(/^mailto:/i, ""))
    .filter((one) => one !== "");
const splitPhones = (cell: string) =>
  cell
    .split(";")
    .map((one) => one.trim())
    .filter((one) => one !== "");

/** Symbols that name one currency only: `€`, `£`, `S$`; never a bare `$` or `¥`, which many use. */
const SYMBOLS: ReadonlyArray<readonly [string, string]> = (() => {
  const named = new Map<string, Array<string>>();
  for (const code of AVALON_CURRENCY_CODES) {
    const { symbol } = avalonCurrency(code);
    if (symbol === code || symbol.includes(" ") || symbol === "$" || symbol === "¥") continue;
    named.set(symbol, [...(named.get(symbol) ?? []), code]);
  }
  return [...named.entries()]
    .flatMap(([symbol, codes]) => (codes.length === 1 ? [[symbol, codes[0]!] as const] : []))
    .toSorted(([a], [b]) => b.length - a.length);
})();
/** The import engine takes bare exact decimals. Only strip a separator if the
 * whole part really is grouped, including a nonzero first group. */
const amountReading = (text: string, mark: "." | ",") => {
  const [whole, fraction, extra] = text.split(mark, 3);
  if (!whole || extra !== undefined || (fraction !== undefined && !/^\d{1,6}$/.test(fraction)))
    return undefined;
  const digits = whole.replace(/[.,]/g, "");
  if (!digits || digits.length > 15) return undefined;
  if (whole !== digits) {
    const grouped = whole.replaceAll(".", ",");
    if (
      digits.startsWith("0") ||
      (grouped !== avalonGroupDigits(digits, "western") &&
        grouped !== avalonGroupDigits(digits, "indian"))
    )
      return undefined;
  }
  return fraction === undefined ? digits : digits + "." + fraction;
};

type DecimalMark = NonNullable<AvalonImportMapping["decimalMark"]>;
type ColumnMark = DecimalMark | "mixed";

/** A bare $ or ¥ names no currency. The column or the person's choice supplies it. */
const moneyReadings = (raw: string) => {
  // A spreadsheet's text marker ('12,500) is not part of the amount.
  let text = raw.trim().replace(/^'\s*/, "");
  if (text === "") return undefined;
  let currency: string | undefined;
  const code = /^([A-Za-z]{3})\s*|\s*([A-Za-z]{3})$/.exec(text);
  if (code !== null) {
    const found = (code[1] ?? code[2] ?? "").toUpperCase();
    if (!isCurrency(found)) return undefined;
    currency = found;
    text = text.replace(code[0], "");
  }
  for (const [symbol, named] of SYMBOLS)
    if (text.includes(symbol)) {
      if (currency !== undefined && currency !== named) return undefined;
      currency = named;
      text = text.replace(symbol, "");
    }
  // Real space or apostrophe grouping leaves four or more digits before the mark. Anything
  // shorter is a stray character, and the cell is as ambiguous as it is without it.
  text = text.replace(/[$¥\s']/g, "");
  const mark = /^[1-9]\d{0,2}([.,])\d{3}$/.exec(text)?.[1];
  if (mark === "." || mark === ",")
    return { currency, mark, decimal: text.replace(",", "."), grouped: text.replace(mark, "") };

  if (!/^\d[\d.,]*$/.test(text)) return undefined;
  const dot = amountReading(text, ".");
  const comma = amountReading(text, ",");
  if (dot === undefined && comma === undefined) return undefined;
  if (dot === comma) return { currency, amount: dot };
  // A leading zero reads both ways; only the reading with a fraction is an amount.
  if (dot !== undefined && (comma === undefined || dot.includes(".")))
    return { currency, amount: dot, evidence: "." as const };
  return { currency, amount: comma, evidence: "," as const };
};

type MoneyOptions = Pick<AvalonImportMapping, "currency" | "decimalMark">;

const readMoney = (
  readings: ReturnType<typeof moneyReadings>,
  column: ColumnMark | undefined,
  options: MoneyOptions,
) => {
  if (!readings) return undefined;
  const currency = readings.currency ?? options.currency;
  if (!readings.mark) return { amount: readings.amount, currency };
  const { mark, decimal, grouped } = readings;
  if (column === "mixed") return "conflict" as const;
  if (!currency) return { amount: grouped, currency };
  if (avalonCurrency(currency).decimals !== 3) {
    if (column === mark) return "conflict" as const;
    return { amount: grouped, currency };
  }
  if (column) return { amount: column === mark ? decimal : grouped, currency };
  if (mark === ".") return { amount: decimal, currency };
  const amount =
    options.decimalMark === "." ? grouped : options.decimalMark === "," ? decimal : undefined;
  return { amount, currency, choice: { dot: grouped, comma: decimal, currency } };
};

export const parseMoneyCell = (raw: string, options: MoneyOptions = {}) => {
  const result = readMoney(moneyReadings(raw), undefined, options);
  return result === "conflict" || result?.amount === undefined
    ? undefined
    : { amount: result.amount, currency: result.currency };
};

const DATE = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:[ T].*)?$/;
const validDay = (year: number, month: number, day: number) => {
  if (month < 1 || month > 12 || day < 1) return undefined;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const last = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  if (day > last) return undefined;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};
/** A day as the file writes it, read in `format`; ISO days read the same in every format. */
export const parseDayCell = (raw: string, format: AvalonImportDateFormat | undefined) => {
  const parts = DATE.exec(raw.trim());
  if (parts === null) return undefined;
  const [a, b, c] = [parts[1]!, parts[2]!, parts[3]!];
  if (a.length === 4) return validDay(Number(a), Number(b), Number(c));
  if (format === undefined || format === "ymd") return undefined;
  const year = c.length === 2 ? 2000 + Number(c) : Number(c);
  return format === "dmy"
    ? validDay(year, Number(b), Number(a))
    : validDay(year, Number(a), Number(b));
};
/** The formats every day of the column reads in; two means Avalon asks. */
const dayFormats = (values: ReadonlyArray<string>): ReadonlyArray<AvalonImportDateFormat> => {
  const written = values.filter((one) => DATE.test(one.trim()));
  if (written.every((one) => /^\d{4}/.test(one.trim()))) return ["ymd"];
  return (["dmy", "mdy"] as const).filter((format) =>
    written.every((one) => parseDayCell(one, format) !== undefined),
  );
};

const PROSPECT_WORDS = [
  "prospect",
  "lead",
  "opportunity",
  "potential",
  "cold",
  "warm",
  "qualified",
];
const VENDOR_WORDS = ["vendor", "supplier"];
/** A row's kind from the file's word for it; anything else is a client. */
const kindOf = (raw: string): "client" | "prospect" | "vendor" => {
  const words = fold(raw);
  if (PROSPECT_WORDS.some((word) => words.includes(word))) return "prospect";
  if (VENDOR_WORDS.some((word) => words.includes(word))) return "vendor";
  return "client";
};

const clip = (text: string, length: number) =>
  cutText(text.trim(), length, { mark: "", trimEnd: true });

type Stored = {
  readonly clients: ReadonlyArray<{
    recordId: string;
    key: string;
    name: string;
    family: AvalonPartyKind;
    notes: string;
    fields: ReturnType<typeof parseFields>;
  }>;
  readonly contacts: ReadonlyArray<{
    recordId: string;
    key: string;
    partyId: string;
    name: string;
    emails: ReadonlyArray<string>;
    fields: ReturnType<typeof parseFields>;
  }>;
  readonly people: ReadonlyArray<{ personId: string; name: string; handle: string }>;
  readonly stages: ReadonlyArray<AvalonDealStage>;
  readonly dealOrigins: ReadonlySet<string>;
  readonly priorClients: ReadonlyMap<
    string,
    { name: string; family: AvalonPartyKind; state: string }
  >;
  readonly homeCurrency: string;
};

const storedFor = Effect.fn("AvalonImportFile.stored")(function* (
  orgId: AvalonOrgId,
  batch: string,
) {
  const sql = yield* SqlClient.SqlClient;
  // A retry must not mistake clients and contacts it just created for pre-existing matches.
  // The engine reuses those rows by their batch origin instead.
  const clients = yield* sql<{
    recordId: string;
    key: string;
    name: string;
    family: AvalonPartyKind;
    notes: string;
    fields: string;
  }>`
    SELECT record_id AS "recordId", key, title AS name, ${clientFamily(sql, sql`category`)} AS family, notes, fields_json AS fields
    FROM avalon_records WHERE org_id = ${orgId} AND register_id = 'clients' AND state <> 'dropped'
      AND origin_key NOT GLOB ${`import:${batch}:client:*`}
    ORDER BY key`;
  const prior = yield* sql<{
    origin: string;
    name: string;
    family: AvalonPartyKind;
    state: string;
  }>`
    SELECT origin_key AS origin, title AS name, ${clientFamily(sql, sql`category`)} AS family, state
    FROM avalon_records WHERE org_id = ${orgId} AND origin_key >= ${`import:${batch}:client:`}
      AND origin_key < ${`import:${batch}:client;`} ORDER BY origin_key`;
  const contacts = yield* sql<{
    recordId: string;
    key: string;
    partyId: string;
    name: string;
    fields: string;
  }>`
    SELECT record_id AS "recordId", key, party_id AS "partyId", title AS name, fields_json AS fields FROM avalon_records
    WHERE org_id = ${orgId} AND register_id = 'contacts' AND state <> 'dropped'
      AND origin_key NOT GLOB ${`import:${batch}:contact:*`}
      AND party_id IS NOT NULL
    ORDER BY key`;
  const people = yield* sql<{ personId: string; name: string; handle: string }>`
    SELECT person_id AS "personId", display_name AS name, handle FROM avalon_people
    WHERE org_id = ${orgId} AND removed_at IS NULL ORDER BY person_id`;
  const deals = yield* sql<{ origin: string }>`SELECT origin_key AS origin FROM avalon_records
    WHERE org_id = ${orgId} AND origin_key >= ${`import:${batch}:deal:`}
      AND origin_key < ${`import:${batch}:deal;`} ORDER BY origin_key`;
  const { stages } = yield* stagesOf(orgId);
  const { homeCurrency } = yield* companyMoneyState(orgId);
  return {
    homeCurrency,
    clients: clients.map((one) => ({ ...one, fields: parseFields(one.fields) })),
    contacts: contacts.map((one) => {
      const fields = parseFields(one.fields);
      return {
        ...one,
        fields,
        emails: contactAll(fields, "email").map((email) => email.toLowerCase()),
      };
    }),
    people,
    stages,
    priorClients: new Map(prior.map((one) => [one.origin, one])),
    dealOrigins: new Set(deals.map((one) => one.origin)),
  } satisfies Stored;
});

type Row = {
  readonly line: number;
  readonly name: string;
  readonly kind: string;
  readonly address: string;
  readonly notes: string;
  readonly cameFrom: string;
  readonly tags: ReadonlyArray<string>;
  readonly contact: string;
  readonly role: string;
  readonly emails: ReadonlyArray<string>;
  readonly phones: ReadonlyArray<string>;
  readonly deal: string;
  readonly stage: string;
  readonly price:
    | {
        readonly column: number;
        readonly value: string;
        readonly currency: string | undefined;
        readonly readings: ReturnType<typeof moneyReadings>;
      }
    | undefined;
  readonly expected: string;
  readonly owner: string;
};

/** Rows joined when any key is shared: one client in the file, however many rows name it. */
const unionFind = (size: number) => {
  const parent = Array.from({ length: size }, (_, index) => index);
  const find = (index: number): number => {
    let at = index;
    while (parent[at] !== at) {
      parent[at] = parent[parent[at]!]!;
      at = parent[at]!;
    }
    return at;
  };
  return {
    find,
    join: (a: number, b: number) => {
      const [x, y] = [find(a), find(b)];
      if (x !== y) parent[Math.max(x, y)] = Math.min(x, y);
    },
  };
};
const groupBy = <T>(items: ReadonlyArray<T>, keysOf: (item: T) => ReadonlyArray<string>) => {
  const sets = unionFind(items.length);
  const first = new Map<string, number>();
  items.forEach((item, index) => {
    for (const key of keysOf(item)) {
      const seen = first.get(key);
      if (seen === undefined) first.set(key, index);
      else sets.join(seen, index);
    }
  });
  const groups = new Map<number, Array<T>>();
  items.forEach((item, index) => {
    const root = sets.find(index);
    const held = groups.get(root);
    if (held === undefined) groups.set(root, [item]);
    else held.push(item);
  });
  return [...groups.values()];
};

type AmountExample = NonNullable<AvalonImportCheck["asks"]["amountExamples"]>[number];
type AmountChoice = AmountExample & { readonly currency: string };
/** A row left out has one reason. A row that comes in can carry several warnings. */
type Omissions = Map<number | null, ReadonlyArray<string>>;
const addWarning = (omissions: Omissions, line: number | null, reason: string) => {
  const prior = omissions.get(line) ?? [];
  if (!prior.includes(reason)) omissions.set(line, [...prior, reason]);
};
type RowReview = NonNullable<AvalonImportCheck["rowReview"]>;
type ContactReview = RowReview["contacts"][string];
type Resolved = {
  readonly rowReview: {
    readonly contacts: Record<string, ContactReview>;
    readonly stages: Record<string, string>;
    readonly skipped: Record<string, string>;
  };
  readonly left: string[];
  readonly check: Omit<
    AvalonImportCheck,
    "batch" | "rows" | "columns" | "mapping" | "checked" | "leftOut" | "more"
  >;
  readonly amountChoices: ReadonlyMap<number, AmountChoice>;
  readonly omissions: Omissions;
  readonly lines: ReadonlyArray<string>;
  /** The file's line for each engine line, from 1; the header is the engine's line 1. */
  readonly lineOf: ReadonlyArray<number>;
  readonly checkedClients: ReadonlyMap<string, CheckedClient>;
  readonly datesPassed: number;
};

const firstOf = (rows: ReadonlyArray<Row>, pick: (row: Row) => string) =>
  rows.map(pick).find((one) => one.trim() !== "") ?? "";
const uniqueBy = (values: ReadonlyArray<string>, same: (text: string) => string) => {
  const seen = new Set<string>();
  return values.filter((one) => !seen.has(same(one)) && seen.add(same(one)) !== undefined);
};

const emailKeys = (row: Row) => row.emails.map((email) => `e:${email.toLowerCase()}`);
const domainKeys = (row: Row) =>
  row.emails.flatMap((email) => {
    const domain = domainOf(email);
    return domain === undefined ? [] : [`d:${domain}`];
  });

/**
 * The file's clients: a row is under the client its own row names, folded. A row naming none
 * joins the one named client its email, else its web domain, is at in the file; else it stands
 * with the other unnamed rows it shares an email or domain with.
 */
const clientGroups = (rows: ReadonlyArray<Row>, leave: (line: number, reason: string) => void) => {
  const named = groupBy(
    rows.filter((row) => row.name !== ""),
    (row) => [`n:${fold(row.name)}`],
  );
  const unnamed = groupBy(
    rows.filter((row) => {
      if (row.name !== "") return false;
      if (row.emails.length > 0) return true;
      if (row.contact !== "" || row.deal !== "" || row.notes !== "")
        leave(
          row.line,
          "This row names no client and no email, so Avalon Flow can't tell whose it is.",
        );
      return false;
    }),
    (row) => [...emailKeys(row), ...domainKeys(row)],
  );
  const holders = (keysOf: (row: Row) => ReadonlyArray<string>) => {
    const out = new Map<string, Set<number>>();
    named.forEach((group, index) => {
      for (const key of group.flatMap(keysOf)) out.set(key, (out.get(key) ?? new Set()).add(index));
    });
    return out;
  };
  const byEmail = holders(emailKeys);
  const byDomain = holders(domainKeys);
  const alone: Array<Array<Row>> = [];
  for (const group of unnamed) {
    const at = (index: Map<string, Set<number>>, keysOf: (row: Row) => ReadonlyArray<string>) =>
      new Set(group.flatMap(keysOf).flatMap((key) => [...(index.get(key) ?? [])]));
    const emailAt = at(byEmail, emailKeys);
    const one = emailAt.size > 0 ? emailAt : at(byDomain, domainKeys);
    if (one.size === 1) named[[...one][0]!]!.push(...group);
    else alone.push(group);
  }
  return [...named, ...alone]
    .map((group) => group.toSorted((a, b) => a.line - b.line))
    .toSorted((a, b) => a[0]!.line - b[0]!.line);
};

/** Names whose numbers differ are two companies, however close: "Works 001" and "Works 002". */
const numbersOf = (name: string) =>
  fold(name)
    .match(/\p{N}+/gu)
    ?.join(" ") ?? "";

const STAGE_SKIPPED = "Left out, as you chose for its stage.";

const resolve = (
  csv: Csv,
  mapping: AvalonImportMapping,
  decisions: AvalonImportDecisions,
  stored: Stored,
  header: { readonly batch: string; readonly file: string },
  today: string,
  dealsOn: boolean,
  review?: RowReview,
): Resolved | AvalonChatError => {
  const contacts: Record<string, ContactReview> = {};
  const stagesBySource: Record<string, string> = {};
  const skipped: Record<string, string> = {};
  const left: string[] = [];
  const omissions: Omissions = new Map();
  const leave = (line: number, reason: string) => {
    omissions.set(line, [reason]);
  };
  const warn = (line: number, reason: string) => addWarning(omissions, line, reason);
  const omit = (line: number, reason: string, summary = reason) => {
    left.push(summary);
    warn(line, reason);
  };
  const columns = (target: AvalonImportTarget) =>
    mapping.columns.flatMap((one, index) => (one === target ? [index] : []));
  const cell = (target: AvalonImportTarget) => {
    const at = columns(target);
    return (cells: ReadonlyArray<string>) =>
      at.map((index) => (cells[index] ?? "").trim()).find((one) => one !== "") ?? "";
  };
  const cells = (target: AvalonImportTarget) => {
    const at = columns(target);
    return (row: ReadonlyArray<string>) => at.map((index) => (row[index] ?? "").trim());
  };
  const read = {
    name: cell("client.name"),
    kind: cell("client.kind"),
    address: cell("client.address"),
    notes: cell("client.notes"),
    cameFrom: cell("client.source"),
    tags: cells("client.tags"),
    contact: cell("contact.name"),
    role: cell("contact.role"),
    emails: cells("contact.email"),
    phones: cells("contact.phone"),
    deal: cell("deal.title"),
    stage: cell("deal.stage"),
    valueColumns: columns("deal.value"),
    currency: cell("deal.currency"),
    expected: cell("deal.expected"),
    owner: cell("owner"),
  };

  const hasDeals =
    dealsOn &&
    columns("deal.title").length > 0 &&
    (!review || Object.keys(review.stages).length > 0);
  const conventions = new Map<number, ColumnMark>();
  let needsCurrency = false;
  const rows: Array<Row> = [];
  for (const { line, cells: raw } of csv.rows) {
    const emails: Array<string> = [];
    for (const one of read.emails(raw).flatMap(splitEmails))
      if (avalonEmailOk(one)) emails.push(one);
      else
        warn(
          line,
          `${clip(one, 80)} isn't an email address, so it stays out; the rest of the row comes in.`,
        );
    // Every parsed cell describes its column, even when its row or deal won't be used.
    const deal = read.deal(raw);
    let price: Row["price"];
    if (hasDeals) {
      for (const column of read.valueColumns) {
        const value = raw[column]?.trim();
        if (!value) continue;
        const readings = moneyReadings(value);
        const mark = readings?.evidence;
        if (mark) {
          const prior = conventions.get(column);
          conventions.set(column, prior && prior !== mark ? "mixed" : mark);
        }
        if (deal && !price) {
          const code = read.currency(raw).toUpperCase();
          const currency = isCurrency(code) ? code : mapping.currency;
          price = { column, value, currency, readings };
          if (readings && !readings.currency && !currency) needsCurrency = true;
        }
      }
    }
    rows.push({
      line,
      name: read.name(raw),
      kind: read.kind(raw),
      address: read.address(raw),
      notes: read.notes(raw),
      cameFrom: read.cameFrom(raw),
      tags: read
        .tags(raw)
        .flatMap((one) => one.split(/[;,]/))
        .map((one) => one.trim())
        .filter((one) => one !== ""),
      contact: read.contact(raw),
      role: read.role(raw),
      emails,
      phones: read.phones(raw).flatMap(splitPhones),
      deal,
      stage: read.stage(raw),
      price,
      expected: read.expected(raw),
      owner: read.owner(raw),
    });
  }

  // What Avalon asks once for the whole file: a currency, and how amounts and days are written.
  const amountChoices = new Map<number, AmountChoice>();
  const days = hasDeals
    ? rows.filter((row) => row.deal !== "" && row.expected !== "").map((row) => row.expected)
    : [];
  const formats = dayFormats(days);
  const dateFormat = mapping.dateFormat ?? (formats.length === 1 ? formats[0] : undefined);
  const needsDateFormat = mapping.dateFormat === undefined && formats.length > 1;
  const dateExamples = needsDateFormat
    ? uniqueBy(
        days.filter((one) => !/^\d{4}/.test(one.trim())),
        (one) => one,
      ).slice(0, 3)
    : [];

  const groups = [
    ...clientGroups(
      rows.filter((one) => kindOf(one.kind) !== "vendor"),
      leave,
    ),
    ...clientGroups(
      rows.filter((one) => kindOf(one.kind) === "vendor"),
      leave,
    ),
  ].sort((a, b) => a[0]!.line - b[0]!.line);
  const checkedClients = new Map<string, CheckedClient>();
  const pending = new Set(Object.keys(decisions.clients ?? {}));

  const clientById = new Map(stored.clients.map((one) => [one.recordId, one]));
  const byEmail = new Map<string, Set<string>>();
  const byDomain = new Map<string, Set<string>>();
  for (const one of stored.contacts) {
    const parent = clientById.get(one.partyId);
    if (!parent) continue;
    for (const email of one.emails) {
      const key = parent.family + ":" + email;
      byEmail.set(key, (byEmail.get(key) ?? new Set()).add(one.partyId));
      const domain = domainOf(email);
      if (domain !== undefined) {
        const site = parent.family + ":" + domain;
        byDomain.set(site, (byDomain.get(site) ?? new Set()).add(one.partyId));
      }
    }
  }
  // Indexed once, so a large file never compares every row with every client Avalon has.
  const index = <T, K>(items: ReadonlyArray<T>, keyOf: (item: T) => K) => {
    const out = new Map<K, Array<T>>();
    for (const item of items) {
      const held = out.get(keyOf(item));
      if (held === undefined) out.set(keyOf(item), [item]);
      else held.push(item);
    }
    return out;
  };
  const byFolded = index(stored.clients, (one) => fold(one.name));
  // A close name shares its first word with what it is close to: only those are compared.
  const byFirstWord = index(stored.clients, (one) => fold(one.name).split(" ")[0] ?? "");
  const contactsOf = index(stored.contacts, (one) => one.partyId);
  const clientByKey = new Map(stored.clients.map((one) => [one.key, one]));
  const personFor = (raw: string) => {
    if (raw === "") return undefined;
    const wanted = fold(raw.includes("@") ? raw.slice(0, raw.indexOf("@")) : raw);
    const found = stored.people.filter(
      (one) =>
        fold(one.name) === wanted ||
        fold(one.handle) === wanted ||
        fold(one.name.split(" ")[0] ?? "") === wanted,
    );
    return found.length === 1 ? found[0]!.personId : null;
  };
  const stageFor = (raw: string) =>
    stored.stages.find((one) => one.id === raw.trim().toLowerCase() || fold(one.name) === fold(raw))
      ?.id;

  const matches: Array<AvalonImportCheck["matches"][number]> = [];
  const decide: Array<AvalonImportCheck["decide"][number]> = [];
  const unknownStages = new Map<string, { value: string; rows: number }>();
  const will = { prospects: 0, clients: 0, contacts: 0, deals: 0 };
  let matched = 0;
  let ownersUnknown = 0;
  let undecided = 0;
  let datesPassed = 0;
  const lines: Array<string> = [
    JSON.stringify({
      format: "avalon-import",
      version: 1,
      batch: header.batch,
      source: clip(header.file, 60) || header.batch,
    }),
  ];
  const lineOf: Array<number> = [0, 0];
  const emit = (row: unknown, line: number) => {
    lines.push(JSON.stringify(row));
    lineOf.push(line);
  };

  for (const group of groups) {
    const source = `r${group[0]!.line}`;
    const name = clip(
      firstOf(group, (row) => row.name),
      280,
    );
    const emails = uniqueBy(
      group.flatMap((row) => row.emails),
      (one) => one.toLowerCase(),
    );
    const asked = decisions.clients?.[source];
    pending.delete(source);
    const kind = kindOf(firstOf(group, (row) => row.kind));
    const family = partyKind(kind);
    // A named row is matched by its name alone; an email or web domain only asks. A row naming
    // none: rule 1, a contact's email; rule 2, an email's web domain at one client.
    const emailHits = new Set(
      emails.flatMap((email) => [...(byEmail.get(family + ":" + email.toLowerCase()) ?? [])]),
    );
    const domains = uniqueBy(
      emails.flatMap((email) => domainOf(email) ?? []),
      (one) => one,
    );
    const domainHits = new Set(
      domains.flatMap((domain) => [...(byDomain.get(family + ":" + domain) ?? [])]),
    );
    const sameName =
      name === "" ? [] : (byFolded.get(fold(name)) ?? []).filter((one) => one.family === family);
    const clientsOf = (ids: ReadonlySet<string>) =>
      [...ids].flatMap((id) => clientById.get(id) ?? []);
    const closeNames = () => {
      const numbers = numbersOf(name);
      const found = matchName(
        name,
        (byFirstWord.get(fold(name).split(" ")[0] ?? "") ?? []).filter(
          (one) => one.family === family && numbersOf(one.name) === numbers,
        ),
      );
      return found._tag === "found"
        ? [found.item]
        : found._tag === "ambiguous"
          ? found.items.slice(0, 5)
          : [];
    };
    const exact =
      name !== ""
        ? sameName.length === 1
          ? { id: sameName[0]!.recordId, by: "name" as const, detail: "the same name" }
          : undefined
        : emailHits.size === 1
          ? {
              id: [...emailHits][0]!,
              by: "email" as const,
              detail: `contact email ${emails.find((email) => byEmail.has(family + ":" + email.toLowerCase())) ?? ""}`,
            }
          : emailHits.size === 0 && domainHits.size === 1
            ? {
                id: [...domainHits][0]!,
                by: "domain" as const,
                detail: `web domain ${domains.find((domain) => byDomain.has(family + ":" + domain)) ?? ""}`,
              }
            : undefined;
    const near =
      exact !== undefined
        ? []
        : name !== ""
          ? sameName.length > 1
            ? sameName
            : emailHits.size > 0
              ? clientsOf(emailHits).slice(0, 5)
              : domainHits.size === 1
                ? clientsOf(domainHits)
                : closeNames()
          : emailHits.size > 1
            ? clientsOf(emailHits)
            : domainHits.size > 1
              ? clientsOf(domainHits)
              : [];
    if (asked === "same" && !exact) return CLIENTS_CHANGED;
    const canCreate = name !== "" && !(kind === "vendor" && sameName.length > 0);
    if (asked === "new" && !canCreate) return CLIENTS_CHANGED;
    if (asked !== undefined && asked !== "same" && asked !== "skip" && asked !== "new") {
      const selected = clientByKey.get(asked);
      if (!selected || (exact ? selected.recordId !== exact.id : !near.includes(selected)))
        return CLIENTS_CHANGED;
    }
    const lines0 = group.map((row) => row.line);
    let target: Stored["clients"][number] | "new" | "skip";
    if (exact !== undefined) {
      const client = clientById.get(exact.id)!;
      const decision = asked === "skip" || asked === "new" ? asked : "same";
      const kept = [
        ...(client.notes.trim() !== "" && firstOf(group, (row) => row.notes) !== ""
          ? ["notes"]
          : []),
        ...(fieldText(client.fields, "address") !== null &&
        firstOf(group, (row) => row.address) !== ""
          ? ["address"]
          : []),
        ...(fieldText(client.fields, "source") !== null &&
        firstOf(group, (row) => row.cameFrom) !== ""
          ? ["came from"]
          : []),
        ...(fieldList(client.fields, "tags").length > 0 && group.some((row) => row.tags.length > 0)
          ? ["tags"]
          : []),
      ];
      if (matches.length < LISTED)
        matches.push({
          source,
          name: name || client.name,
          key: client.key as AvalonImportCheck["matches"][number]["key"],
          existing: client.name,
          by: exact.by,
          ...(canCreate ? { canCreate: true } : {}),
          detail: exact.detail,
          decision,
          kept: decision === "same" ? kept : [],
        });
      target = decision === "same" ? client : decision;
    } else if (near.length > 0) {
      const pick = asked ?? null;
      decide.push({
        source,
        name,
        rows: group.length,
        candidates: near.map((one) => ({
          key: one.key as AvalonImportCheck["matches"][number]["key"],
          name: one.name,
        })),
        decision: pick,
      });
      if (pick === null) {
        undecided += 1;
        continue;
      }
      target = pick === "new" || pick === "skip" ? pick : clientByKey.get(pick)!;
    } else target = asked === "skip" ? "skip" : "new";
    if (target === "skip") {
      for (const line of lines0) leave(line, "Left out, as you chose.");
      continue;
    }
    const prior = stored.priorClients.get(`import:${header.batch}:client:${source}`);
    if (
      prior &&
      (target !== "new" ||
        prior.name !== name ||
        prior.family !== family ||
        prior.state === "dropped")
    )
      return invalid(
        "A client added by this file has changed. Review the previous import before trying again.",
      );
    if (target === "new" && name === "") {
      for (const line of lines0)
        leave(line, "This row names no client, and no client Avalon Flow has uses its email.");
      continue;
    }
    const ownerId = personFor(firstOf(group, (row) => row.owner));
    if (ownerId === null) ownersUnknown += group.filter((row) => row.owner !== "").length;
    const notes = firstOf(group, (row) => row.notes);
    const address = firstOf(group, (row) => row.address);
    const cameFrom = firstOf(group, (row) => row.cameFrom);
    const tags = uniqueBy(
      group.flatMap((row) => row.tags),
      fold,
    )
      .map((one) => clip(one, 60))
      .slice(0, 20);
    if (target === "new") {
      checkedClients.set(
        source,
        asked === "new" && sameName[0] ? { distinctFrom: sameName[0].key } : {},
      );
      if (kind === "prospect") will.prospects += 1;
      else will.clients += 1;
    } else {
      const { recordId, key, name } = target;
      checkedClients.set(source, { recordId, key, name, family });
      matched += 1;
    }
    if (review?.skipped[source]) {
      omit(group[0]!.line, review.skipped[source]);
      continue;
    }
    emit(
      {
        client: {
          source,
          name: name || (target === "new" ? source : target.name),
          ...(target === "new" ? { kind } : { match: target.key }),
          ...(ownerId === undefined || ownerId === null ? {} : { owner: ownerId }),
          ...(address === "" ? {} : { address: clip(address, 500) }),
          ...(cameFrom === "" ? {} : { cameFrom: clip(cameFrom, 500) }),
          ...(tags.length === 0 ? {} : { tags }),
          ...(notes === "" ? {} : { notes: notes.slice(0, 4_000) }),
        },
      },
      group[0]!.line,
    );

    // Its contacts: by email, else by name, within this client, in the file and in Avalon.
    const people = groupBy(
      group.filter((row) => row.contact !== "" || row.emails.length > 0 || row.phones.length > 0),
      (row) => [
        ...row.emails.map((email) => `e:${email.toLowerCase()}`),
        ...(row.contact === "" ? [] : [`n:${fold(row.contact)}`]),
      ],
    );
    const theirs = target === "new" ? [] : (contactsOf.get(target.recordId) ?? []);
    for (const person of people) {
      const personEmails = uniqueBy(
        person.flatMap((row) => row.emails),
        (one) => one.toLowerCase(),
      );
      const personName = clip(firstOf(person, (row) => row.contact) || personEmails[0] || "", 280);
      if (personName === "") continue;
      const phones = uniqueBy(
        person.flatMap((row) => row.phones),
        (one) => one,
      ).map((one) => clip(one, 500));
      const role = firstOf(person, (row) => row.role);
      const line = person[0]!.line;
      const contactSource = `p${line}`;
      if (review?.skipped[contactSource]) {
        omit(line, review.skipped[contactSource]);
        continue;
      }
      // A rename does not move a fill to a namesake. A planned creation must not
      // turn into a fill, either. Legacy Apply requests have no row review.
      const checked = review?.contacts[contactSource];
      const had = checked
        ? theirs.find((one) => one.recordId === checked.id)
        : (theirs.find((one) =>
            personEmails.some((email) => one.emails.includes(email.toLowerCase())),
          ) ?? theirs.find((one) => fold(one.name) === fold(personName)));
      if (review && (checked === undefined) !== (had === undefined)) {
        const field = phones.length && !role && !personEmails.length ? "’s phone" : "";
        omit(line, `${clip(personName, 36)}${field}: the contact changed since the check.`);
        continue;
      }
      if (checked && had) {
        const existing = contactAll(had.fields, "phone");
        if (
          !checked.keep.includes("phones") &&
          existing.length &&
          phones.some((phone) => !existing.includes(phone))
        )
          omit(line, `${clip(personName, 36)}’s phone: already filled since the check.`);
        if (
          !checked.keep.includes("emails") &&
          had.emails.length &&
          personEmails.some((email) => !had.emails.includes(email.toLowerCase()))
        )
          omit(line, `${clip(personName, 36)}’s email: already filled since the check.`);
        const currentRole = fieldText(had.fields, "role");
        if (!checked.keep.includes("role") && role && currentRole && currentRole !== role)
          omit(line, `${clip(personName, 36)}’s role: already filled since the check.`);
      }
      if (had && !review) {
        const keep: Array<"phones" | "emails" | "role"> = [];
        if (contactAll(had.fields, "phone").length) keep.push("phones");
        if (had.emails.length) keep.push("emails");
        if (fieldText(had.fields, "role") !== null) keep.push("role");
        contacts[contactSource] = { id: had.recordId, keep };
      }
      if (had === undefined) will.contacts += 1;
      else if (matches.length > 0 && matches.at(-1)!.source === source) {
        const kept = [
          ...(personEmails.length > 0 &&
          had.emails.length > 0 &&
          !personEmails.every((email) => had.emails.includes(email.toLowerCase()))
            ? [`${had.name}'s email`]
            : []),
          ...(phones.length > 0 && contactAll(had.fields, "phone").length > 0
            ? [`${had.name}'s phone`]
            : []),
        ];
        if (kept.length > 0) {
          const last = matches.at(-1)!;
          matches[matches.length - 1] = { ...last, kept: [...last.kept, ...kept] };
        }
      }
      emit(
        {
          contact: {
            source: contactSource,
            client: source,
            name: personName,
            ...(role === "" || checked?.keep.includes("role") ? {} : { role: clip(role, 500) }),
            ...(personEmails.length === 0 || checked?.keep.includes("emails")
              ? {}
              : { emails: personEmails.map((one) => clip(one, 500)).slice(0, 20) }),
            ...(phones.length === 0 || checked?.keep.includes("phones")
              ? {}
              : { phones: phones.slice(0, 20) }),
            ...(had === undefined ? {} : { match: had.key }),
          },
        },
        person[0]!.line,
      );
    }

    // Its deals: one per title; a stage it doesn't have waits for a decision, never invented.
    const deals = groupBy(
      group.filter((row) => row.deal !== ""),
      (row) => [`t:${fold(row.deal)}`],
    );
    for (const deal of deals) {
      const first = deal[0]!;
      const dealSource = `d${first.line}`;
      if (!dealsOn) {
        skipped[dealSource] = DEALS_OFF;
        if (!stored.dealOrigins.has(`import:${header.batch}:deal:${dealSource}`))
          warn(first.line, DEALS_OFF);
        continue;
      }
      const skippedAtCheck = review?.skipped[dealSource];
      if (skippedAtCheck) {
        omit(
          first.line,
          skippedAtCheck,
          skippedAtCheck === STAGE_SKIPPED
            ? `${clip(first.deal, 36)} (stage skipped).`
            : skippedAtCheck,
        );
        continue;
      }
      const reviewedStage = review?.stages[dealSource];
      if (reviewedStage !== undefined && !stored.stages.some((one) => one.id === reviewedStage)) {
        omit(first.line, `${clip(first.deal, 36)}: its stage is no longer available.`);
        continue;
      }
      const known = reviewedStage ?? stageFor(first.stage);
      const decided = decisions.stages?.[fold(first.stage)];
      const stage =
        known ??
        (decided !== undefined &&
        (decided === "skip" || stored.stages.some((one) => one.id === decided))
          ? decided
          : undefined);
      if (known === undefined) {
        const slot = fold(first.stage);
        const had = unknownStages.get(slot);
        unknownStages.set(slot, {
          value: had?.value ?? first.stage,
          rows: (had?.rows ?? 0) + deal.length,
        });
      }
      if (stage === undefined) {
        undecided += 1;
        continue;
      }
      if (stage === "skip") {
        skipped[dealSource] = STAGE_SKIPPED;
        warn(first.line, STAGE_SKIPPED);
        continue;
      }
      stagesBySource[dealSource] = stage;
      const fresh = !stored.dealOrigins.has(`import:${header.batch}:deal:${dealSource}`);
      const price = fresh ? first.price : undefined;
      const money =
        price &&
        readMoney(price.readings, conventions.get(price.column), {
          currency: price.currency,
          decimalMark: mapping.decimalMark,
        });
      if (money === "conflict") {
        warn(
          first.line,
          `“${clip(price!.value, 80)}” could mean two amounts. Use one decimal separator throughout the column.`,
        );
        continue;
      }
      if (price && money?.choice)
        amountChoices.set(lines.length + 1, {
          line: first.line,
          source: clip(price.value, 80),
          ...money.choice,
        });
      if (price && !money)
        warn(
          first.line,
          `${clip(price.value, 40)} isn't an amount Avalon Flow can read, so the deal comes in without a value.`,
        );
      const expected = first.expected === "" ? undefined : parseDayCell(first.expected, dateFormat);
      if (first.expected !== "" && expected === undefined && !needsDateFormat)
        warn(
          first.line,
          `${clip(first.expected, 40)} isn't a day Avalon Flow can read, so the deal comes in without an expected day.`,
        );
      if (fresh) {
        will.deals += 1;
        if (expected !== undefined && expected < today) datesPassed += 1;
      }
      const dealOwner = personFor(first.owner) ?? ownerId;
      if (first.owner !== "" && personFor(first.owner) === null && ownerId !== null)
        ownersUnknown += 1;
      emit(
        {
          deal: {
            source: dealSource,
            client: source,
            title: clip(first.deal, 280),
            stage,
            ...(money?.amount === undefined || money.currency === undefined
              ? {}
              : { value: { amount: money.amount, currency: money.currency } }),
            ...(expected === undefined ? {} : { expected }),
            ...(dealOwner === undefined || dealOwner === null ? {} : { owner: dealOwner }),
            ...(cameFrom === "" ? {} : { cameFrom: clip(cameFrom, 500) }),
          },
        },
        first.line,
      );
    }
  }

  if (pending.size > 0) return CLIENTS_CHANGED;
  const stages = [...unknownStages.entries()].map(([slot, one]) => {
    const decided = decisions.stages?.[slot];
    return {
      value: one.value,
      rows: one.rows,
      decision:
        decided !== undefined &&
        (decided === "skip" || stored.stages.some((stage) => stage.id === decided))
          ? decided
          : null,
    };
  });
  return {
    check: {
      asks: {
        currency: needsCurrency,
        dateFormat: needsDateFormat,
        dateExamples,
      },
      will,
      matched,
      matches,
      decide: decide.slice(0, LISTED),
      stages,
      companyStages: stored.stages,
      homeCurrency: stored.homeCurrency,
      ownersUnknown,
      notImported: csv.headers.flatMap((header) =>
        isMailBasis(header) ? [{ header, reason: MAIL_BASIS }] : [],
      ),
      ready: !needsCurrency && !needsDateFormat && undecided === 0,
    },
    lines,
    amountChoices,
    omissions,
    checkedClients,
    rowReview: { contacts, stages: stagesBySource, skipped },
    left,
    lineOf,
    datesPassed,
  };
};

const decodeBase64 = (file: AvalonImportFile) => {
  if (!/^[A-Za-z0-9+/=\s]*$/.test(file.data))
    return invalid("The file didn't arrive whole. Choose it again.");
  return new Uint8Array(Buffer.from(file.data, "base64"));
};
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const FILE_GONE = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow no longer has this file. Choose it again.",
});
const NOT_CHECKED = invalid("This isn't the file you checked. Check it again before importing.");

/** The owner level, from the session; `guard` asks again inside the write's own transaction. */
const importer = Effect.fn("AvalonImportFile.ownerLevel")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const viewer = yield* viewerOf(people, orgId);
  if (viewer.teammate) return yield* OWNERS_ONLY;
  const personId = viewer.person.personId;
  const guard = requireOwnerLevel(orgId, personId, OWNERS_ONLY).pipe(workFailure);
  return { personId, guard };
});

/** The file as sent, or the one held for this person under its id; `upload` names the held one. */
const fileOf = Effect.fn("AvalonImportFile.file")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  file: AvalonImportFileInput,
) {
  const bytes =
    "data" in file ? decodeBase64(file) : yield* heldImportFile(orgId, personId, file.upload);
  if (bytes === "gone") return yield* FILE_GONE;
  if (bytes === "changed") return yield* NOT_CHECKED;
  if (!(bytes instanceof Uint8Array)) return yield* bytes;
  const csv = readCsv(bytes);
  if (isAvalonError(csv)) return yield* csv;
  const hash = "data" in file ? sha256Hex(bytes) : file.upload.hash;
  const upload = "data" in file ? null : file.upload;
  return { csv, bytes, hash, batch: `f${hash.slice(0, 16)}`, upload };
});

const linesOf = (lines: ReadonlyArray<string>) => Stream.fromIterable(lines);
const leftOutOf = (omissions: ReadonlyMap<number | null, ReadonlyArray<string>>) => {
  // In file order, so the check and the import list the same rows the same way.
  const all = [...omissions]
    .toSorted(([a], [b]) => (a ?? 0) - (b ?? 0))
    .flatMap(([line, reasons]) => reasons.map((reason): AvalonImportLeftOut => ({ line, reason })));
  return { leftOut: all.slice(0, LISTED), more: Math.max(0, all.length - LISTED) };
};

const recordProblem = (resolved: Resolved, problem: ImportProblem) => {
  const line = problem.line === null ? null : (resolved.lineOf[problem.line] ?? null);
  addWarning(resolved.omissions, line, problem.reason);
};

const plan = Effect.fn("AvalonImportFile.plan")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  file: string,
  resolved: Resolved,
) {
  const imports = yield* AvalonImport;
  // Only the engine can reject a deal against existing records. Filter before taking three examples.
  const rejected = new Set<number>();
  const report = yield* imports.plan(orgId, personId, linesOf(resolved.lines), {
    file,
    checkedClients: resolved.checkedClients,
    onProblem: (problem) => {
      if (problem.line !== null && resolved.amountChoices.has(problem.line))
        rejected.add(problem.line);
      if (problem.source) resolved.rowReview.skipped[problem.source] = problem.reason;
      recordProblem(resolved, problem);
    },
  });
  const amountExamples: Array<AmountExample> = [];
  for (const [at, { line, source, dot, comma, currency }] of resolved.amountChoices) {
    if (rejected.has(at)) continue;
    const a = parseAmount(dot, currency);
    const b = parseAmount(comma, currency);
    if ("error" in a) return yield* a.error;
    if ("error" in b) return yield* b.error;
    amountExamples.push({ line, source, dot: formatMoney(a.money), comma: formatMoney(b.money) });
    if (amountExamples.length === 3) break;
  }
  return { report, amountExamples };
});

const resolvedFor = Effect.fn("AvalonImportFile.resolved")(function* (
  orgId: AvalonOrgId,
  file: { readonly name: string },
  csv: Csv,
  batch: string,
  mapping: AvalonImportMapping,
  decisions: AvalonImportDecisions | undefined,
  review?: RowReview,
) {
  if (mapping.columns.length !== csv.headers.length)
    return yield* invalid("The columns changed since the file was read. Choose the file again.");
  const stored = yield* storedFor(orgId, batch).pipe(workFailure);
  const today = dayIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId).pipe(workFailure));
  // Matching a large file is one long pass over memory: give the event loop back first.
  yield* Effect.yieldNow;
  const dealsOn =
    !mapping.columns.includes("deal.title") || (yield* sectionOn(orgId, "deals").pipe(workFailure));
  const resolved = resolve(
    csv,
    mapping,
    decisions ?? {},
    stored,
    { batch, file: file.name },
    today,
    dealsOn,
    review,
  );
  if (isAvalonError(resolved)) return yield* resolved;
  // Bind every group, not just the bounded list shown in the preview. The batch itself must
  // stay content-addressed so a lost reply or a stopped run can reuse the same origins.
  const clientReview = sha256Hex(
    encodeJson([
      orgId,
      batch,
      mapping.columns,
      mapping.currency,
      mapping.decimalMark,
      mapping.dateFormat,
      [...resolved.checkedClients],
    ]),
  );
  return { ...resolved, clientReview };
});

export const check = Effect.fn("AvalonImportFile.check")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonImportCheckInput,
) {
  const { personId } = yield* importer(people, input.orgId);
  const { csv, batch, bytes, hash, ...file } = yield* fileOf(input.orgId, personId, input.file);
  const upload = file.upload ?? (yield* holdImportFile(input.orgId, personId, bytes, hash));
  const sample = (index: number) =>
    clip(csv.rows.map((row) => row.cells[index] ?? "").find((one) => one.trim() !== "") ?? "", 80);
  const mapping = input.mapping ?? { columns: proposeColumns(csv.headers) };
  const columns = csv.headers.map((header, index) => ({
    header,
    sample: sample(index),
    target: mapping.columns[index] ?? "skip",
    ...(isMailBasis(header) ? { note: MAIL_BASIS } : {}),
  }));
  const resolved = yield* resolvedFor(
    input.orgId,
    input.file,
    csv,
    batch,
    mapping,
    input.decisions,
  );
  const base = {
    batch,
    rows: csv.rows.length,
    columns,
    mapping,
    upload,
    clientReview: input.mapping === undefined ? undefined : resolved.clientReview,
  };
  if (input.mapping === undefined || (!resolved.check.ready && resolved.amountChoices.size === 0))
    return {
      ...base,
      ...resolved.check,
      ...leftOutOf(resolved.omissions),
      checked: input.mapping !== undefined,
    } satisfies AvalonImportCheck;
  const { report, amountExamples } = yield* plan(input.orgId, personId, input.file.name, resolved);
  const needsMark = mapping.decimalMark === undefined && amountExamples.length > 0;
  const ready = resolved.check.ready && !needsMark;
  return {
    ...base,
    ...resolved.check,
    asks: {
      ...resolved.check.asks,
      ...(amountExamples.length ? { decimalMark: needsMark, amountExamples } : {}),
    },
    ready,
    ...(ready ? { rowReview: resolved.rowReview } : {}),
    will: {
      prospects: report.prospects,
      clients: report.clients.create - report.prospects,
      contacts: report.contacts.create,
      deals: report.deals.create,
    },
    ...leftOutOf(resolved.omissions),
    checked: true,
  } satisfies AvalonImportCheck;
});

export const apply = Effect.fn("AvalonImportFile.apply")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonImportApplyInput,
) {
  const { personId, guard } = yield* importer(people, input.orgId);
  const { csv, batch, upload } = yield* fileOf(input.orgId, personId, input.file);
  if (batch !== input.batch) return yield* NOT_CHECKED;
  if (!input.clientReview)
    return yield* invalid("Update Avalon Flow and check the file again before importing.");
  const resolved = yield* resolvedFor(
    input.orgId,
    input.file,
    csv,
    batch,
    input.mapping,
    input.decisions,
    input.rowReview,
  );
  if (input.clientReview !== resolved.clientReview) return yield* CLIENTS_CHANGED;
  const undecided = invalid("Some rows still need a decision. Decide them, then import.");
  if (!resolved.check.ready) return yield* undecided;
  let accepted: Resolved = resolved;
  if (!input.mapping.decimalMark && resolved.amountChoices.size > 0) {
    const { amountExamples } = yield* plan(input.orgId, personId, input.file.name, resolved);
    if (amountExamples.length > 0) return yield* undecided;
    // A rejected deal may stop conflicting between plan and apply. Never write it without its amount.
    accepted = {
      ...resolved,
      lines: resolved.lines.filter((_, i) => !resolved.amountChoices.has(i + 1)),
      lineOf: resolved.lineOf.filter((_, i) => !resolved.amountChoices.has(i)),
    };
  }
  const imports = yield* AvalonImport;
  const report = yield* imports.apply(input.orgId, personId, linesOf(accepted.lines), {
    guard,
    file: input.file.name,
    checkedClients: resolved.checkedClients,
    checkedContacts: input.rowReview?.contacts,
    onProblem: (problem) => {
      recordProblem(accepted, problem);
      if (input.rowReview && problem.line !== null) resolved.left.push(problem.reason);
    },
  });
  if (upload !== null) yield* releaseImportFile(upload);
  const imported =
    report.clients.create + report.contacts.create + report.deals.create + report.filled;
  const first = resolved.left[0];
  return {
    batch,
    ...(first
      ? { receipt: `Imported ${imported}. Left out ${resolved.left.length}: ${clip(first, 85)}` }
      : {}),
    added: {
      prospects: report.prospects,
      clients: report.clients.create - report.prospects,
      contacts: report.contacts.create,
      deals: report.deals.create,
    },
    matched: report.clients.matched,
    filled: report.filled,
    ...leftOutOf(resolved.omissions),
    noticed: {
      noNextStep: report.deals.create,
      datesPassed: Math.min(resolved.datesPassed, report.deals.create),
    },
  } satisfies AvalonImportApplied;
});

export const undo = Effect.fn("AvalonImportFile.undo")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonImportUndoInput,
) {
  const { personId, guard } = yield* importer(people, input.orgId);
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(guard).pipe(workFailure);
  const done = yield* (yield* AvalonImport).undo(input.orgId, personId, input.batch, {
    apply: true,
    includeChanged: false,
  });
  return {
    batch: done.batch,
    removed: {
      clients: done.removes.clients,
      contacts: done.removes.contacts,
      deals: done.removes.deals,
      other: done.removes.entries + done.removes.projects,
    },
    restored: done.restored,
    kept: [
      ...done.changed.map((key) => ({ key, reason: "someone changed it since the import" })),
      ...done.kept,
    ],
  } satisfies AvalonImportUndone;
});

const Created = Schema.Struct({ create: Schema.optional(Schema.Number) });
const decodeSummary = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      clients: Schema.optional(Created),
      contacts: Schema.optional(Created),
      deals: Schema.optional(Created),
      entries: Schema.optional(Created),
      projects: Schema.optional(Created),
      file: Schema.optional(Schema.String),
      done: Schema.optional(Schema.Number),
      rows: Schema.optional(Schema.Number),
      beat: Schema.optional(Schema.Number),
    }),
  ),
);
const RUNS_SHOWN = 50;
const count = (value: number | undefined) => Math.max(0, Math.floor(value ?? 0));

/**
 * Each batch's last apply, newest first, and whether an undo came after it; then what runs now.
 * A run with no end whose host isn't running it stopped part way, as when the host restarted:
 * what its finished chunks made stays, and running it again completes it.
 */
export const runs = Effect.fn("AvalonImportFile.runs")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonImportRunsInput,
) {
  yield* importer(people, input.orgId);
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    seq: number;
    batch: string;
    action: string;
    personId: string;
    startedAt: number;
    finishedAt: number | null;
    summary: string | null;
  }>`SELECT seq, batch, action, person_id AS "personId", started_at AS "startedAt",
      finished_at AS "finishedAt", summary_json AS summary
    FROM avalon_import_runs WHERE org_id = ${input.orgId} ORDER BY seq`.pipe(workFailure);
  const live = yield* (yield* AvalonImport).running(input.orgId);
  const now = yield* Clock.currentTimeMillis;
  const liveSeqs = new Map(live.flatMap((one) => (one.seq === null ? [] : [[one.seq, one]])));
  const running: Array<AvalonImportRunning> = [];
  const last = new Map<string, AvalonImportRuns["runs"][number]>();
  for (const row of rows) {
    const summary = Option.getOrUndefined(decodeSummary(row.summary ?? "{}"));
    const progress = { done: count(summary?.done), of: count(summary?.rows) };
    // Another process's run, as the command line's, beats on its row as it goes.
    if (row.finishedAt === null && (liveSeqs.has(row.seq) || beating(summary?.beat, now))) {
      running.push({
        action: row.action === "undo" ? "undo" : row.action === "check" ? "check" : "apply",
        batch: row.batch,
        file: summary?.file ?? liveSeqs.get(row.seq)?.file ?? null,
        by: AvalonPersonId.make(row.personId),
        at: iso(row.startedAt),
        ...progress,
      });
      continue;
    }
    // A check keeps nothing: a row of one its host isn't running is left by a stop.
    if (row.action === "check") continue;
    const held = last.get(row.batch);
    if (row.action === "undo") {
      if (held === undefined) continue;
      const { undoStopped: _before, ...rest } = held;
      last.set(
        row.batch,
        row.finishedAt === null
          ? { ...rest, undoStopped: progress }
          : { ...rest, undone: { at: iso(row.startedAt), by: AvalonPersonId.make(row.personId) } },
      );
      continue;
    }
    const created = (part: { readonly create?: number | undefined } | undefined) =>
      count(part?.create);
    last.delete(row.batch);
    last.set(row.batch, {
      batch: row.batch,
      file: summary?.file ?? null,
      by: AvalonPersonId.make(row.personId),
      at: iso(row.startedAt),
      added: {
        clients: created(summary?.clients),
        contacts: created(summary?.contacts),
        deals: created(summary?.deals),
        other: created(summary?.entries) + created(summary?.projects),
      },
      undone: null,
      ...(row.finishedAt === null ? { stopped: progress } : {}),
    });
  }
  return {
    runs: [...last.values()].toReversed().slice(0, RUNS_SHOWN),
    running: running.toSorted((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)),
  } satisfies AvalonImportRuns;
});
