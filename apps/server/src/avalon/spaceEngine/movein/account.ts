import { AVALON_CAMPAIGN_SOURCE, type AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { BroughtOver } from "../compare/bringOver.ts";
import { type Catalog, columnOf, type KindTable, tableOf } from "../store/catalog.ts";

/**
 * A second reading of the old tables, in SQL alone, straight against the new columns. It shares
 * nothing with `bringOver`, so a slip there can't hide in its own check.
 */
type Cell = {
  /** What the new column must hold; `r` is the old entry and `k` the new record. */
  readonly is: string;
  /** Keys of the old entry's own fields it speaks for. */
  readonly of?: ReadonlyArray<string>;
};
type Reading = {
  readonly kind: string;
  readonly stage: string;
  readonly cells: Readonly<Record<string, Cell>>;
  /** Field keys another check speaks for. */
  readonly also?: ReadonlyArray<string>;
};

const f = (key: string, inside = "") => `json_extract(r.fields_json, '$."${key}"${inside}')`;
const own = (key: string): Cell => ({ is: f(key), of: [key] });
const yes = (test: string) => `CASE WHEN ${test} THEN 'yes' ELSE 'no' END`;
const said = (text: string) => `NULLIF(${text}, '')`;
const principal = (name: string) =>
  `CASE r.${name}_kind WHEN 'agent' THEN 'agent:' || r.${name}_id ELSE r.${name}_id END`;
const now = (id: string) =>
  `(SELECT m.rid FROM avalon_engine_moved m WHERE m.org_id = r.org_id AND m.old_id = ${id})`;
const byKey = (key: string): Cell => ({
  is: `(SELECT m.rid FROM avalon_records x JOIN avalon_engine_moved m
    ON m.org_id = x.org_id AND m.old_id = x.record_id WHERE x.org_id = r.org_id AND x.key = ${f(key)})`,
  of: [key],
});
/** Money in another currency than its record is named as left out, never put in as this one. */
const money = (key: string): Cell => ({
  is: `CASE WHEN ${f(key, ".currency")} = k.cur THEN ${f(key, ".minor")} END`,
  of: [key],
});
const list = (key: string): Cell => ({
  is: `replace(CASE json_type(r.fields_json, '$."${key}"') WHEN 'array' THEN ${f(key)}
    WHEN 'text' THEN json_array(${f(key)}) ELSE '[]' END, '"person:', '"')`,
  of: [key],
});
const several = (many: string, one: string): Cell => ({
  is: `CASE WHEN json_type(r.fields_json, '$."${many}"') = 'array' THEN ${f(many)}
    WHEN ${f(one)} IS NOT NULL THEN json_array(${f(one)}) ELSE '[]' END`,
  of: [many, one],
});
const person = (key: string): Cell => ({
  is: `CASE WHEN ${f(key)} LIKE 'person:%' THEN substr(${f(key)}, 8) ELSE ${f(key)} END`,
  of: [key],
});
const number: Cell = {
  is: `COALESCE(${f("number")}, (SELECT n.number FROM avalon_issued_numbers n
    WHERE n.org_id = r.org_id AND n.record_id = r.record_id))`,
  of: ["number"],
};
/** Where no file was attached by hand, the entry's last made document stands. */
const file = (key: string): Cell => ({ is: `COALESCE(${f(key)}, $new)`, of: [key] });
const col = (name: string): Cell => ({ is: `r.${name}` });
const notes: Cell = { is: said("r.notes") };
const holder: Cell = { is: principal("owner") };
const client: Cell = { is: now("r.party_id") };
const project: Cell = { is: now("r.project_id") };
const hidden: Cell = { is: yes("r.sensitive = 1") };
const billTo = {
  bill_to_name: own("billToName"),
  bill_to_address: own("billToAddress"),
  bill_to_tax_number: own("billToTaxNumber"),
  bill_to_place: own("billToPlace"),
  bill_to_email: own("billToEmail"),
};
const stages = (words: Readonly<Record<string, string>>) =>
  `CASE r.state ${Object.entries(words)
    .map(([from, to]) => `WHEN '${from}' THEN '${to}'`)
    .join(" ")} ELSE r.state END`;
const issued = { open: "draft", waiting: "issued", done: "issued", dropped: "void" };
const fromCampaign = `COALESCE(${f("source")}, '') LIKE '${AVALON_CAMPAIGN_SOURCE}%'`;
const source: Cell = {
  is: `CASE WHEN ${fromCampaign} AND $campaign IS NOT NULL THEN NULL ELSE ${f("source")} END`,
  of: ["source"],
};

const READINGS: Readonly<Record<string, Reading>> = {
  clients: {
    kind: "clients",
    stage: stages({ open: "active", dropped: "closed" }),
    cells: {
      name: col("title"),
      nickname: own("nickname"),
      type: { is: "CASE r.category WHEN 'vendor' THEN 'vendor' ELSE 'client' END" },
      prospect: { is: yes("r.category = 'prospect'") },
      looks_after: holder,
      source,
      tags: list("tags"),
      terms: own("terms"),
      address: own("address"),
      gstin: own("gstin"),
      place_of_supply: own("placeOfSupply"),
      accounts_for_tax: { is: yes(`${f("accountsForTax")} = 'true'`), of: ["accountsForTax"] },
      notes,
      private: hidden,
    },
  },
  contacts: {
    kind: "contacts",
    stage: stages({ open: "active", dropped: "left" }),
    cells: {
      name: col("title"),
      client,
      job: own("role"),
      emails: several("emails", "email"),
      phones: several("phones", "phone"),
      tags: list("tags"),
      billing: { is: yes(`${f("billing")} = 'true'`), of: ["billing"] },
      notes,
      private: hidden,
    },
  },
  projects: {
    kind: "projects",
    stage: "r.state",
    cells: {
      name: col("title"),
      client,
      lead: holder,
      people: list("members"),
      notes,
      repos: list("repos"),
      billing: own("billing"),
      value: money("value"),
      hours: { is: `$number(${f("billableHours")})`, of: ["billableHours"] },
      hourly_rate: money("hourlyRate"),
      hourly_cap: money("hourlyCap"),
      agreed_total: money("agreedTotal"),
      starts: own("startsOn"),
      renews: own("renewsOn"),
      notice_days: { is: `$number(${f("noticeDays")})`, of: ["noticeDays"] },
      campaign: { is: yes("r.category = 'campaign'") },
      audience: own("audience"),
      private: hidden,
    },
  },
  milestones: {
    kind: "milestones",
    stage: "r.state",
    cells: { name: col("title"), project, looks_after: holder, notes },
  },
  work: {
    kind: "tasks",
    stage: `CASE WHEN ${f("mistaken")} = 'yes' THEN 'mistake' ELSE r.state END`,
    also: ["mistaken"],
    cells: {
      what: col("title"),
      type: {
        is: "CASE COALESCE(r.category, 'task') WHEN 'obligation' THEN 'promise' ELSE COALESCE(r.category, 'task') END",
      },
      side: col("side"),
      owner: holder,
      asked_by: {
        is: "CASE r.created_by_kind WHEN 'person' THEN r.created_by_id ELSE r.asked_by_person_id END",
      },
      given_by: col("assigned_by_person_id"),
      with: list("alsoOn"),
      attending: list("attendees"),
      urgent: { is: yes("r.urgent = 1") },
      notes,
      why: own("reason"),
      promised_in: own("from"),
      promised_to: person("promisedTo"),
      size: own("size"),
      waiting_on: { is: principal("waiting_on") },
      repo: col("repo"),
      place: own("where"),
      suggested: { is: yes("r.confirmed = 0") },
      shared: { is: yes("r.team_shared = 1") },
      private: hidden,
      marked_by: col("marked_by_person_id"),
      client: {
        is: now(`COALESCE(r.party_id, (SELECT p.party_id FROM avalon_records p
          WHERE p.org_id = r.org_id AND p.record_id = r.project_id))`),
      },
      project,
      milestone: byKey("milestone"),
    },
  },
  deals: {
    kind: "deals",
    stage: `CASE r.state WHEN 'done' THEN 'won' WHEN 'dropped' THEN 'lost' ELSE
      CASE ${f("stage")} WHEN 'in-talks' THEN 'in_talks' WHEN 'proposal' THEN 'proposal'
        WHEN 'deciding' THEN 'deciding' ELSE 'new' END END`,
    also: ["stage", "concerns"],
    cells: {
      name: col("title"),
      client,
      value: money("value"),
      keeper: holder,
      source,
      notes,
      lost_reason: own("lostReason"),
      private: hidden,
    },
  },
  invoices: {
    kind: "invoices",
    stage: stages(issued),
    cells: {
      number,
      what: col("title"),
      client,
      project,
      ...billTo,
      typed_total: col("amount_minor"),
      typed_tax: money("tax"),
      looks_after: holder,
      file: file("file"),
      notes,
    },
  },
  quotes: {
    kind: "quotes",
    stage: stages({ open: "draft", waiting: "sent", done: "accepted", dropped: "void" }),
    cells: {
      number,
      what: col("title"),
      client,
      project,
      ...billTo,
      typed_total: col("amount_minor"),
      typed_tax: money("tax"),
      looks_after: holder,
      file: file("file"),
      notes,
    },
  },
  credit_notes: {
    kind: "credit_notes",
    stage: stages(issued),
    cells: {
      number,
      invoice: byKey("invoice"),
      amount: col("amount_minor"),
      reason: own("reason"),
      file: file("file"),
    },
  },
  receipts: {
    kind: "receipts",
    stage: stages(issued),
    // An advance's own words are on the advance, checked with it.
    also: ["towards", "mode", "reference", "payment"],
    cells: { number, file: file("file") },
  },
  expenses: {
    kind: "expenses",
    stage: "CASE r.state WHEN 'dropped' THEN 'void' ELSE 'open' END",
    also: ["paidWith", "fundedBy", "reimbursement", "repaidOn", "paidPersonallyBy"],
    cells: {
      what: col("title"),
      vendor: own("vendor"),
      supplier: client,
      category: col("category"),
      project,
      amount: col("amount_minor"),
      tax: money("tax"),
      paid_by: person("paidBy"),
      looks_after: holder,
      receipt: own("receipt"),
      notes: { is: "CASE WHEN r.notes = '' OR instr($new, r.notes) = 1 THEN $new END" },
    },
  },
  subscriptions: {
    kind: "subscriptions",
    stage: "CASE WHEN r.state IN ('done', 'dropped') THEN 'cancelled' ELSE 'active' END",
    also: ["paidWith", "billingCycle"],
    cells: {
      what: col("title"),
      vendor: own("vendor"),
      used_for: own("usedFor"),
      used_by: person("usedBy"),
      project,
      amount: col("amount_minor"),
      notes,
    },
  },
};
/** The app's own marks: kept as they were, and nobody reads them. */
const MARKS = new Set(["untold", "fromHash"]);

export type Checked = { readonly checked: number; readonly wrong: ReadonlyArray<string> };

const filled = (text: string, table: KindTable, column: string) => {
  const at = (name: string) => `k.${columnOf(table.live.get(name)!.field)}`;
  const places = table.live.get(column)!.places;
  return text
    .replaceAll("$new", at(column))
    .replaceAll("$campaign", table.live.has("campaign") ? at("campaign") : "NULL")
    .replace(
      /\$number\((.*)\)$/s,
      (_all, inner: string) =>
        `CASE WHEN ${inner} IS NOT NULL THEN CAST(ROUND(CAST(${inner} AS REAL) * ${10 ** places}) AS INTEGER) END`,
    );
};

/** Every entry, value by value, and who added it and when. */
export const accountRecords = Effect.fn("SpaceMovein.accountRecords")(function* (
  orgId: AvalonOrgId,
  catalog: Catalog,
  brought: BroughtOver,
) {
  const sql = yield* SqlClient.SqlClient;
  const wrong: Array<string> = [];
  let checked = 0;
  const compare = Effect.fnUntraced(function* (
    register: string,
    table: KindTable,
    tests: ReadonlyArray<readonly [string, string]>,
  ) {
    const [row] = yield* sql.unsafe<Record<string, unknown>>(
      `SELECT COUNT(*) AS n, ${tests
        .map(
          ([, bad], i) =>
            `SUM(CASE WHEN ${bad} THEN 1 ELSE 0 END) AS c${i}, MIN(CASE WHEN ${bad} THEN r.key END) AS e${i}`,
        )
        .join(", ")}
       FROM avalon_records r JOIN avalon_engine_moved o ON o.org_id = r.org_id AND o.old_id = r.record_id
       JOIN avalon_engine_ids i ON i.org_id = o.org_id AND i.rid = o.rid
       JOIN ${tableOf(table.kind)} k ON k.rid = o.rid
       WHERE r.org_id = ? AND r.register_id = ?`,
      [orgId, register],
    );
    checked += Number(row!.n) * tests.length;
    for (const [i, [name]] of tests.entries())
      if (Number(row![`c${i}`] ?? 0) > 0)
        wrong.push(
          `${register}.${name}: ${String(row![`c${i}`])} differ from the old entry, such as ${String(row![`e${i}`])}`,
        );
  });
  const always: ReadonlyArray<readonly [string, string]> = [
    ["who added it", `i.made_by IS NOT COALESCE(${principal("created_by")}, '')`],
    ["the record's own who added it", `k.added_by IS NOT COALESCE(${principal("created_by")}, '')`],
    ["when it was added", "i.made_at IS NOT r.created_at"],
  ];
  for (const [register, reading] of Object.entries(READINGS)) {
    const table = catalog.get(reading.kind)!;
    yield* compare(register, table, [
      ...always,
      ["stage", `k.stage IS NOT (${reading.stage})`],
      ["currency", "r.currency IS NOT NULL AND k.cur IS NOT r.currency"],
      ...Object.entries(reading.cells).map(
        ([name, cell]) =>
          [
            name,
            `k.${columnOf(table.live.get(name)!.field)} IS NOT (${filled(cell.is, table, name)})`,
          ] as const,
      ),
    ]);
  }
  // The company's own lists: the parts every list has.
  const registers = yield* sql<{ id: string; kind: string }>`SELECT DISTINCT r.register_id AS id,
      k.name AS kind
    FROM avalon_records r JOIN avalon_engine_moved m ON m.org_id = r.org_id AND m.old_id = r.record_id
    JOIN avalon_engine_ids i ON i.org_id = m.org_id AND i.rid = m.rid
    JOIN avalon_engine_kinds k ON k.kind = i.kind
    WHERE r.org_id = ${orgId}`;
  for (const { id, kind } of registers) {
    if (READINGS[id] !== undefined || kind === "bank_lines") continue;
    const table = catalog.get(kind)!;
    const holds = (
      name: string,
      old: string,
      whole = old,
    ): ReadonlyArray<readonly [string, string]> =>
      table.live.has(name)
        ? [[name, `k.${columnOf(table.live.get(name)!.field)} IS NOT (${old})`]]
        : [[name, `${whole} IS NOT NULL`]];
    yield* compare(id, table, [
      ...always,
      ["stage", "k.stage IS NOT r.state"],
      ...holds("name", "r.title"),
      ...holds("amount", "r.amount_minor"),
      ...holds("notes", said("r.notes")),
      ...holds("category", "r.category"),
      ...holds("looks_after", principal("owner")),
      ...holds("client", now("r.party_id")),
      ...holds("project", now("r.project_id")),
    ]);
  }

  // Every entry is somewhere, and every one of its own fields is read, told or named as left out.
  const keysLeft = new Set(
    brought.leftOut.flatMap((one) => one.keys.flatMap((key) => [key, key.split(" to ")[0]!])),
  );
  const entries = yield* sql<{ id: string; key: string; register: string; moved: number }>`SELECT
      r.record_id AS id, r.key, r.register_id AS register, m.rid IS NOT NULL AS moved
    FROM avalon_records r LEFT JOIN avalon_engine_moved m
      ON m.org_id = r.org_id AND m.old_id = r.record_id
    WHERE r.org_id = ${orgId}`;
  checked += entries.length;
  for (const one of entries)
    if (one.moved === 0 && !keysLeft.has(one.key))
      wrong.push(`${one.key} (${one.register}) neither moved nor is named as left out`);
  const fields = yield* sql<{ id: string; key: string; register: string; field: string }>`SELECT
      r.record_id AS id, r.key, r.register_id AS register, j.key AS field
    FROM avalon_records r JOIN avalon_engine_moved m ON m.org_id = r.org_id AND m.old_id = r.record_id
    JOIN json_each(r.fields_json) j WHERE r.org_id = ${orgId} AND j.type <> 'null'`;
  for (const one of fields) {
    const reading = READINGS[one.register];
    if (reading === undefined || MARKS.has(one.field)) continue;
    checked += 1;
    const spoken =
      reading.also?.includes(one.field) === true ||
      Object.values(reading.cells).some((cell) => cell.of?.includes(one.field) === true);
    if (!spoken && !brought.told.has(one.id) && !keysLeft.has(one.key))
      wrong.push(`"${one.field}" on ${one.key} is held nowhere and nobody was told`);
  }
  return { checked, wrong } satisfies Checked;
});

/** Payments, contact logged and steps: one for one, and each currency's total to its smallest unit. */
export const accountParts = Effect.fn("SpaceMovein.accountParts")(function* (
  orgId: AvalonOrgId,
  catalog: Catalog,
) {
  const sql = yield* SqlClient.SqlClient;
  const wrong: Array<string> = [];
  let checked = 0;
  const totals: Array<{
    readonly what: string;
    readonly currency: string;
    readonly minor: string;
  }> = [];
  const field = (kind: string, name: string) => columnOf(catalog.get(kind)!.live.get(name)!.field);
  const table = (kind: string) => tableOf(catalog.get(kind)!.kind);
  const by = `CASE p.created_by_kind WHEN 'agent' THEN 'agent:' || p.created_by_id
    ELSE COALESCE(p.created_by_id, '') END`;
  for (const [kind, register, day] of [
    ["payments", "invoices", "paid_on"],
    ["money_out", "expenses", "paid_on"],
  ] as const) {
    // A credit note takes itself off its invoice, so its old payment row is not a payment here.
    const rows = `FROM avalon_record_payments p JOIN avalon_records r
      ON r.org_id = p.org_id AND r.record_id = p.record_id AND r.register_id = '${register}'
      LEFT JOIN avalon_engine_moved m ON m.org_id = p.org_id AND m.old_id = p.payment_id
      LEFT JOIN ${table(kind)} k ON k.rid = m.rid
      WHERE p.org_id = ? AND p.origin_key NOT LIKE 'credit_note:%'
        AND EXISTS (SELECT 1 FROM avalon_engine_moved e WHERE e.org_id = r.org_id AND e.old_id = r.record_id)`;
    const [row] = yield* sql.unsafe<{ n: number; bad: number; example: string | null }>(
      `SELECT COUNT(*) AS n, SUM(bad) AS bad, MIN(CASE WHEN bad THEN key END) AS example FROM (
        SELECT r.key, (k.rid IS NULL OR k.${field(kind, "amount")} IS NOT p.amount_minor
          OR k.cur IS NOT p.currency OR k.${field(kind, day)} IS NOT p.paid_on
          OR (k.gone_at IS NULL) <> (p.voided_at IS NULL) OR k.added_by IS NOT ${by}) AS bad ${rows})`,
      [orgId],
    );
    checked += row!.n;
    if ((row!.bad ?? 0) > 0)
      wrong.push(`${register}: ${row!.bad} payments differ, such as one on ${row!.example}`);
  }
  const [touches] = yield* sql.unsafe<{ n: number; bad: number }>(
    `SELECT COUNT(*) AS n, SUM(k.rid IS NULL OR k.${field("touches", "how")} IS NOT t.kind
        OR k.${field("touches", "note")} IS NOT NULLIF(t.note, '')
        OR k.${field("touches", "client")} IS NOT c.rid
        OR (k.gone_at IS NULL) <> (t.removed_at IS NULL)) AS bad
      FROM avalon_client_touches t
      JOIN avalon_engine_moved c ON c.org_id = t.org_id AND c.old_id = t.party_id
      LEFT JOIN avalon_engine_moved m ON m.org_id = t.org_id AND m.old_id = t.touch_id
      LEFT JOIN ${table("touches")} k ON k.rid = m.rid WHERE t.org_id = ?`,
    [orgId],
  );
  checked += touches!.n;
  if ((touches!.bad ?? 0) > 0) wrong.push(`${touches!.bad} contacts logged with clients differ`);
  const [steps] = yield* sql.unsafe<{ old: number; now: number }>(
    `SELECT (SELECT COALESCE(SUM(json_array_length(r.steps_json)), 0) FROM avalon_records r
        JOIN avalon_engine_moved m ON m.org_id = r.org_id AND m.old_id = r.record_id
        WHERE r.org_id = ?1 AND r.register_id = 'work' AND r.steps_json IS NOT NULL) AS old,
      (SELECT COUNT(*) FROM ${table("steps")}) AS now`,
    [orgId],
  );
  checked += steps!.old;
  if (steps!.old !== steps!.now)
    wrong.push(`Tasks had ${steps!.old} steps and have ${steps!.now} now`);

  for (const [register, kind, amount] of [
    ["invoices", "invoices", "typed_total"],
    ["quotes", "quotes", "typed_total"],
    ["credit_notes", "credit_notes", "amount"],
    ["expenses", "expenses", "amount"],
    ["subscriptions", "subscriptions", "amount"],
  ] as const) {
    const sums = (text: string) =>
      sql.unsafe<{ currency: string; minor: string }>(
        `SELECT currency, CAST(SUM(minor) AS TEXT) AS minor FROM (${text})
         WHERE minor IS NOT NULL GROUP BY currency ORDER BY currency`,
        [orgId],
      );
    const old = yield* sums(`SELECT r.currency, r.amount_minor AS minor FROM avalon_records r
      JOIN avalon_engine_moved m ON m.org_id = r.org_id AND m.old_id = r.record_id
      WHERE r.org_id = ? AND r.register_id = '${register}'`);
    const fresh = yield* sums(`SELECT k.cur AS currency, k.${field(kind, amount)} AS minor
      FROM ${table(kind)} k JOIN avalon_engine_ids i ON i.rid = k.rid WHERE i.org_id = ?`);
    checked += old.length;
    const line = (rows: typeof old) =>
      rows.map((one) => `${one.currency} ${one.minor}`).join(" + ") || "nothing";
    if (line(old) !== line(fresh))
      wrong.push(`${register} came to ${line(old)} and come to ${line(fresh)} now`);
    for (const one of fresh) totals.push({ what: register, ...one });
  }
  return { checked, wrong, totals };
});
