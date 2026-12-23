import {
  type KinMoney,
  type KinOrgId,
  KinPersonId,
  type KinRecord,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { companyFacts } from "../service/companyFacts.ts";
import * as SqlClient from "effect/sql/SqlClient";

import * as Crm from "../movein/old/crm.ts";
import * as Deals from "../movein/old/deals.ts";
import { fieldList, fieldText, isMoney, parseFields } from "../movein/old/lists.ts";
import { currencyDigits, dayIn } from "../../work/money.ts";
import { moneySummary } from "../movein/old/moneyViews.ts";
import { partnersOwed } from "../movein/old/partnersOwed.ts";
import * as ProjectSpine from "../movein/old/projectSpine.ts";
import {
  owedInvoices,
  type RecordRow,
  repeatOf,
  selectRecords,
  toRecord,
} from "../movein/old/recordRows.ts";
import {
  crmSeenBy,
  KIN_OWNER_LEVEL,
  type KinViewer,
  seenBy,
  viewerOfPeople,
} from "../movein/old/teamView.ts";
import type { C } from "../lang.ts";
import { readText } from "../textShapes.ts";
import { type Cell, cx, empty, type Rec, run, type State } from "../reader.ts";
import { eyes, fieldFor } from "../sight.ts";
import { heldIn, withAlso, withHeldRoles } from "../roles.ts";
import { fundingOf } from "../movein/old/reimbursement.ts";
import { type Brought, type BroughtOver, momentIn } from "./bringOver.ts";
import type { LeftOut, Topic } from "./left.ts";
import type { Opened, RoleGiven } from "./members.ts";

/**
 * The ledger lines whose records and figures a check reads in full from both sides, by the ledgers'
 * own numbers: W for WORK.md, M for MONEY.md. Screens, actions and refusals are proven elsewhere.
 */
export const COVERS = {
  "tasks: what each one says": [
    "W.T13",
    "W.T14",
    "W.T16",
    "W.T17",
    "W.T18",
    "W.T19",
    "W.T21",
    "W.T22",
    "W.T23",
    "W.T34",
    "W.T40",
  ],
  "tasks: who can open them": ["W.T37", "W.T38"],
  "clients: what each one says": ["W.C5", "W.C6", "W.C7"],
  "clients: who can open them": ["W.C15"],
  "contacts: what each one says": ["W.C9", "W.C10"],
  "contacts: who can open them": [],
  "projects: what each one says": ["W.P5", "W.P6", "W.P7", "W.P8", "M.I18"],
  "projects: who can open them": [],
  "milestones: what each one says": ["W.P9", "W.P10"],
  "milestones: who can open them": [],
  "deals: what each one says": ["W.D5", "W.D7"],
  "deals: who can open them": ["W.D13"],
  "deals: figures": ["W.D1"],
  "invoices: what each one says": [
    "M.I1",
    "M.I4",
    "M.I9",
    "M.I10",
    "M.I13",
    "M.P1",
    "M.P3",
    "M.P6",
    "M.P10",
  ],
  "invoices: who can open them": ["M.I6"],
  "quotes: what each one says": ["M.Q1", "M.Q3", "M.Q4", "M.Q8"],
  "quotes: who can open them": [],
  "credit_notes: what each one says": ["M.C1", "M.C2", "M.C3"],
  "credit_notes: who can open them": [],
  "receipts: what each one says": [],
  "receipts: who can open them": [],
  "expenses: what each one says": ["M.E5", "M.E6", "M.E8", "M.E9"],
  "expenses: who can open them": ["M.E1"],
  "subscriptions: what each one says": [],
  "subscriptions: who can open them": [],
  "money: figures": ["M.M4", "M.M5", "M.M9", "M.M11", "M.I17", "M.P5", "M.P9"],
  "money: partners": ["M.M7"],
} as const satisfies Record<string, ReadonlyArray<string>>;
/** Lines read only in part, with what is still unread: none of these is proven yet. */
export const PARTLY: Readonly<Record<string, string>> = {
  "W.T20": "the deal a task is filed under",
  "W.C1": "what is next, and the last contact",
  "W.C8": "a campaign as the source",
  "W.P1": "the next day",
  "W.P3": "the reasons given",
  "W.D2": "promises, quote and activity",
  "W.D4": "notes and quote",
  "W.D14": "concerns, which no seeded deal has",
  "W.D15": "months, win rate and the week",
  "M.R3": "which receipts are unused",
};
export type CheckName = keyof typeof COVERS;

export type Difference = {
  readonly check: CheckName;
  /** "owner", or a person's id. */
  readonly reader: string;
  /** The record by the key people know, or the figure's name. */
  readonly of: string;
  readonly what: string;
  readonly today: string;
  readonly engine: string;
};
export type Compared = {
  readonly differences: ReadonlyArray<Difference>;
  /** How many values, sets and figures were read from both sides, by check. */
  readonly compared: Readonly<Partial<Record<CheckName, number>>>;
  readonly lines: ReadonlyArray<string>;
  readonly readers: ReadonlyArray<string>;
};
type Said = Readonly<Record<string, string>>;
type Amounts = ReadonlyArray<readonly [string, number]>;
/** What is meant to read differently on a record named under each of these, and told to the owner. */
const DIFFERS: Partial<Record<Topic, ReadonlyArray<string>>> = {
  every_few_days: ["repeats"],
  project_client: ["client"],
  paid_short: ["status", "owed", "overdue", "due"],
  credit_differs: ["status", "owed", "overdue", "due", "withheld"],
  paid_over: ["status", "owed", "overdue", "due"],
  no_amount: ["state"],
  lines_priced: ["amount"],
};
/** Counts on a record that others stand on, and those others when they are meant to differ. */
const STANDS_ON: Partial<Record<Topic, ReadonlyArray<string>>> = {
  project_client: ["tasks_we_owe", "tasks_they_owe", "late", "they_late"],
  paid_short: ["money owed", "money received", "health"],
  credit_differs: ["money owed", "health"],
  paid_over: ["money owed", "health"],
};

const NOTHING = "-";
/** The engine refuses this reader the value, which is not the same as it being empty. */
const NOT_SHOWN = "not shown";
const said = (value: unknown): string =>
  value === null ||
  value === undefined ||
  value === "" ||
  (Array.isArray(value) && value.length === 0)
    ? NOTHING
    : Array.isArray(value)
      ? value.map(String).join(", ")
      : typeof value === "object"
        ? purse(Object.entries(value as Record<string, number>))
        : String(value);
const purse = (amounts: ReadonlyArray<readonly [string, number]>) => {
  const sums = new Map<string, number>();
  for (const [currency, minor] of amounts) sums.set(currency, (sums.get(currency) ?? 0) + minor);
  const text = [...sums]
    .filter(([, minor]) => minor !== 0)
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([currency, minor]) => `${currency} ${minor}`)
    .join(" + ");
  return text === "" ? "nothing" : text;
};
/** Rounded to a whole unit, half away from zero, as `aboutTotal` rounds today's. */
const wholeUnits = (minor: number, currency: string) => {
  const unit = 10 ** currencyDigits(currency);
  return Math.sign(minor) * Math.round(Math.abs(minor) / unit) * unit;
};
const moneyIn = (money: KinMoney | null | undefined): ReadonlyArray<readonly [string, number]> =>
  money == null ? [] : [[money.currency, money.minor]];
const purseOf = (money: ReadonlyArray<KinMoney>) =>
  purse(money.map((one) => [one.currency, one.minor] as const));
const nameOf = (principal: KinWorkPrincipal | null | undefined) =>
  principal == null
    ? null
    : principal._tag === "person"
      ? principal.personId
      : `agent:${principal.agentId}`;

/** What was brought over, held in memory as the engine reads it. */
export const stateOf = (
  c: C,
  brought: ReadonlyArray<Brought>,
  home: string,
  zone: string,
  now: number,
) => {
  const moment = momentIn(zone);
  const state: State = { ...empty(c, dayIn(now, zone)), now: moment(now) };
  for (const one of brought) {
    const kind = c.kinds[one.kind];
    if (kind === undefined) throw new Error(`No starter Space has the kind ${one.kind}.`);
    const strange = Object.keys(one.cells).filter((name) => kind.fields[name] === undefined);
    if (strange.length > 0) throw new Error(`${one.kind} has no field ${strange.join(", ")}.`);
    const rec: Rec = {
      id: one.id,
      kind: one.kind,
      rev: 1,
      by: one.from.addedBy ?? "",
      at: moment(one.from.addedAt),
      changed: moment(one.from.changedAt),
      since: moment(one.since ?? one.from.changedAt),
      stage: one.stage ?? "",
      cur: one.currency ?? home,
      f: {
        ...Object.fromEntries(Object.keys(kind.fields).map((name) => [name, null])),
        ...one.cells,
      },
      ...(one.reversed ? { undone: "before" } : {}),
    };
    state.by[one.kind]!.push(rec);
  }
  return state;
};

type Reader = {
  readonly name: string;
  readonly viewer: KinViewer;
  /** Null for an owner, who has no roles and sees everything. */
  readonly roles: ReadonlyArray<string> | null;
};
const readersOf = Effect.fn("SpaceCompare.readers")(function* (
  orgId: KinOrgId,
  roles: ReadonlyArray<RoleGiven>,
  c: C,
) {
  const sql = yield* SqlClient.SqlClient;
  const people = yield* sql<{ id: string; access: string }>`SELECT p.person_id AS id, p.access
    FROM kin_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL ORDER BY p.person_id`;
  const heldBy = Map.groupBy(roles, (one) => one.person);
  return people.map((one): Reader =>
    one.access === "member"
      ? {
          name: one.id,
          viewer: viewerOfPeople([KinPersonId.make(one.id)]),
          roles: withAlso(
            c,
            [one.id, null].flatMap((id) =>
              (heldBy.get(id) ?? []).map((held) => heldIn(held.space, held.role)),
            ),
          ),
        }
      : { name: one.id, viewer: KIN_OWNER_LEVEL, roles: null },
  );
});

const LISTS = {
  work: "tasks",
  clients: "clients",
  contacts: "contacts",
  projects: "projects",
  deals: "deals",
  invoices: "invoices",
  quotes: "quotes",
  credit_notes: "credit_notes",
  receipts: "receipts",
  expenses: "expenses",
  subscriptions: "subscriptions",
} as const;
type Kind = (typeof LISTS)[keyof typeof LISTS] | "milestones";

const encodeIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

/** One reader's records as today's own services answer them, by the record's id. */
const todayFor = Effect.fn("SpaceCompare.today")(function* (
  orgId: KinOrgId,
  now: number,
  zone: string,
  home: string,
  reader: Reader,
  opened: Opened | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const { viewer } = reader;
  const owner = viewer._tag === "ownerLevel";
  const moment = momentIn(zone);
  const at = (iso: string | null | undefined, allDay: boolean | undefined) =>
    iso == null ? null : allDay === true ? dayIn(Date.parse(iso), zone) : moment(Date.parse(iso));
  const day = (iso: string | null | undefined) =>
    iso == null ? null : dayIn(Date.parse(iso), zone);
  const yes = (value: boolean | undefined) => (value === true ? "yes" : "no");
  const answers = new Map<Kind, Map<string, { key: string; says: Said }>>();
  const put = (kind: Kind, id: string, key: string, says: Readonly<Record<string, unknown>>) => {
    const held = answers.get(kind) ?? new Map<string, { key: string; says: Said }>();
    held.set(id, {
      key,
      says: Object.fromEntries(Object.entries(says).map(([name, value]) => [name, said(value)])),
    });
    answers.set(kind, held);
  };

  const seen =
    opened === undefined
      ? seenBy(sql, viewer)
      : sql`r.record_id IN (SELECT value FROM json_each(${encodeIds([...opened.keys()])}))`;
  const rows = yield* sql<RecordRow>`${selectRecords(sql)}
    WHERE r.org_id = ${orgId} AND ${seen} ORDER BY r.created_at, r.record_id`;
  const crmRows = yield* sql<RecordRow>`${selectRecords(sql)}
    WHERE r.org_id = ${orgId} AND r.register_id = 'contacts' AND ${crmSeenBy(sql, viewer)}
    ORDER BY r.created_at, r.record_id`;
  const owing = new Map(
    (yield* owedInvoices({ orgId, now, ...(owner ? {} : { seen: seenBy(sql, viewer) }) })).map(
      (one) => [one.recordId, one],
    ),
  );
  const partners = new Map(
    owner
      ? (yield* partnersOwed(orgId, home, { openBills: true })).flatMap((one) =>
          one.entries.map((entry) => [entry.recordId, entry.money] as const),
        )
      : [],
  );
  /** What each bill counted for as spent, and on which day: whole, once it is paid. */
  const spent = new Map(
    rows.flatMap((row) => {
      if (row.registerId !== "expenses" || row.state !== "done" || row.amountMinor === null)
        return [];
      const funding = fundingOf(parseFields(row.fieldsJson));
      if (funding.by !== "company" && funding.state !== "repaid") return [];
      const own = dayIn(row.dateAt ?? row.createdAt, zone);
      return [
        [
          row.recordId as string,
          {
            day: funding.by === "partner" ? (funding.repaidOn ?? own) : own,
            category: said(row.category),
            money: [row.currency ?? home, row.amountMinor] as const,
          },
        ] as const,
      ];
    }),
  );
  const money = (record: KinRecord, name: "amount" | "received" | "tdsDeducted") => {
    const value = record[name];
    return purse(value === undefined ? [] : [[value.currency, value.minor]]);
  };
  for (const row of rows) {
    const record = toRecord(row, now, true);
    const fields = parseFields(row.fieldsJson);
    const rule = repeatOf(row.repeatJson)?.rule;
    const filed = { client: record.party?.key, project: record.project?.key };
    switch (row.registerId) {
      case "work":
        put("tasks", row.recordId, row.key, {
          title: record.title,
          notes: row.notes,
          stage: record.mistaken === true ? "mistake" : record.state,
          type: row.category === "obligation" ? "promise" : (row.category ?? "task"),
          side: record.side,
          owner: nameOf(record.owner),
          due:
            row.category === "meeting" && record.dueAt === null
              ? at(record.dateAt, record.dateAllDay)
              : at(record.dueAt, record.dueAllDay),
          late: yes(record.late),
          suggested: yes(!record.confirmed),
          private: yes(record.sensitive),
          shared: yes(record.shared),
          urgent: yes(record.urgent),
          waiting_on: nameOf(record.waitingOn),
          given_by: record.givenBy?._tag === "person" ? record.givenBy.personId : null,
          with: record.alsoOn?.flatMap((one) => nameOf(one) ?? []).toSorted(),
          steps: `${record.steps?.done ?? 0} of ${record.steps?.of ?? 0}`,
          repeats:
            rule === undefined ? null : rule.every === "days" ? `${rule.days} days` : rule.every,
          repo: record.repo,
          project: filed.project,
          client: filed.client,
        });
        break;
      case "invoices": {
        const owed = owing.get(row.recordId);
        if (record.confirmed)
          put("invoices", row.recordId, row.key, {
            title: record.title,
            status:
              row.state === "open"
                ? "draft"
                : row.state === "dropped"
                  ? "void"
                  : row.state === "done"
                    ? "paid"
                    : "issued",
            number: fieldText(fields, "number"),
            amount: money(record, "amount"),
            owed: purse(owed === undefined ? [] : [[owed.currency, owed.balance.minor]]),
            overdue: yes(owed?.overdue),
            due: owed === undefined || owed.dueAt === null ? null : dayIn(owed.dueAt, zone),
            received: money(record, "received"),
            withheld: money(record, "tdsDeducted"),
            ...filed,
          });
        break;
      }
      case "quotes":
      case "credit_notes":
      case "receipts": {
        const quote = row.registerId === "quotes";
        const stage = quote
          ? { open: "draft", doing: "sent", waiting: "sent", done: "accepted", dropped: "void" }
          : { open: "draft", doing: "issued", waiting: "issued", done: "issued", dropped: "void" };
        if (record.confirmed)
          put(row.registerId, row.recordId, row.key, {
            stage: stage[row.state],
            number: fieldText(fields, "number"),
            amount: money(record, "amount"),
            ...(quote ? { due: at(record.dueAt, true), title: record.title, ...filed } : {}),
          });
        break;
      }
      case "expenses":
        if (record.confirmed)
          put("expenses", row.recordId, row.key, {
            title: record.title,
            amount: money(record, "amount"),
            state: partners.has(row.recordId) ? "owed to a partner" : row.state,
            owed_back: purse(
              partners.has(row.recordId)
                ? [[partners.get(row.recordId)!.currency, partners.get(row.recordId)!.minor]]
                : [],
            ),
            category: row.category,
            vendor: fieldText(fields, "vendor"),
            bought: at(record.dateAt, true),
            due: at(record.dueAt, true),
            supplier: filed.client,
            project: filed.project,
            paid_with:
              { bank: "bank transfer", upi: "payment app" }[fieldText(fields, "paidWith") ?? ""] ??
              fieldText(fields, "paidWith"),
            paid_by: fieldText(fields, "paidBy")?.replace("person:", ""),
            tax:
              fields.tax !== undefined && isMoney(fields.tax)
                ? purse([[fields.tax.currency, fields.tax.minor]])
                : purse([]),
          });
        break;
      case "subscriptions":
        if (record.confirmed)
          put("subscriptions", row.recordId, row.key, {
            title: record.title,
            amount: money(record, "amount"),
            active: yes(row.state !== "done" && row.state !== "dropped"),
            renews: at(record.dueAt, true),
          });
        break;
    }
  }
  const rowOf = new Map(rows.map((row) => [row.recordId as string, row]));
  const { country } = yield* companyFacts(orgId);
  /** As its field keeps it, or as it was where that can't be read. */
  const written = (as: string, said: string | null) => {
    const read = said === null ? null : readText(as, said, country, true);
    return read !== null && "value" in read ? read.value : said;
  };
  for (const active of [true, false])
    for (const one of (yield* Crm.parties(orgId, now, { active, whole: true }, viewer)).rows) {
      const row = owner ? rowOf.get(one.recordId) : undefined;
      const detail = row === undefined ? undefined : yield* Crm.partyDetail(row, now, viewer);
      put("clients", one.recordId, one.key, {
        name: one.name,
        nickname: one.nickname,
        kind: one.kind,
        prospect: yes(one.prospect),
        looks_after: nameOf(one.owner),
        active: yes(one.active),
        source: one.campaign?.key ?? one.source,
        tasks_we_owe: one.weOwe,
        tasks_they_owe: one.theyOwe,
        late: one.late,
        they_late: one.overdue,
        ...(row === undefined || detail === undefined
          ? {}
          : {
              private: yes(one.sensitive),
              notes: detail.notes,
              tags: fieldList(parseFields(row.fieldsJson), "tags"),
              terms: detail.terms,
              address: detail.address,
              gstin: written("tax_number", detail.gstin),
              place_of_supply: written("place", detail.placeOfSupply),
              accounts_for_tax: yes(detail.accountsForTax),
            }),
      });
    }
  for (const row of crmRows) {
    // Today's screen can't show a contact with no client at all.
    if (row.partyId === null) continue;
    const one = Crm.toContact(row);
    put("contacts", row.recordId, row.key, {
      name: one.name,
      client: one.party.key,
      job: one.role,
      emails: one.emails,
      phones: one.phones,
      tags: one.tags,
      billing: yes(one.billing),
      active: yes(one.active),
      private: yes(one.sensitive),
    });
  }
  for (const state of ["open", "done", "dropped"] as const)
    for (const one of (yield* Crm.projects(orgId, now, { state, whole: true }, viewer)).rows) {
      const row = rowOf.get(one.recordId);
      const detail =
        owner && row !== undefined ? yield* Crm.projectDetail(row, now, viewer) : undefined;
      const filed = owner ? yield* ProjectSpine.moneyOf(orgId, one.recordId, viewer) : undefined;
      put("projects", one.recordId, one.key, {
        name: one.name,
        client: one.party?.key,
        lead: nameOf(one.owner),
        stage: one.state,
        target: day(one.targetAt),
        open_tasks: one.open,
        late_tasks: one.late,
        health: one.health?.replace("_", " "),
        ...(detail === undefined || filed === undefined
          ? {}
          : {
              private: yes(one.sensitive),
              campaign: yes(one.campaign),
              billing: detail.billing,
              value: purse(
                detail.value === null ? [] : [[detail.value.currency, detail.value.minor]],
              ),
              people: detail.members.flatMap((who) => nameOf(who) ?? []).toSorted(),
              notes: detail.notes,
              hours: detail.billableHours,
              hourly_rate: purse(moneyIn(detail.hourlyRate)),
              hourly_cap: purse(moneyIn(detail.hourlyCap)),
              agreed_total: purse(moneyIn(detail.agreedTotal)),
              audience: detail.audience,
              repos: detail.repos,
              starts: detail.startsOn,
              renews: detail.renewsOn,
              notice_days: detail.noticeDays,
              "money billed": purseOf(filed.invoiced),
              "money received": purseOf(filed.received),
              "money owed": purseOf(filed.unpaid),
            }),
      });
      for (const step of yield* ProjectSpine.milestonesOf(
        orgId,
        { projectId: one.recordId },
        now,
        viewer,
      ))
        put("milestones", step.recordId, step.key, {
          name: step.title,
          stage: step.state,
          due: at(step.dueAt, true),
          total: step.total,
          ready: step.done,
          late: yes(step.late),
          at_risk: yes(step.atRisk),
        });
    }
  const person = KinPersonId.make(reader.name);
  const identity = [{ _tag: "person" as const, orgId, personId: person }];
  // Today's list of deals can't be read at all while one in it has no client.
  const listed = rows.every((row) => row.registerId !== "deals" || row.partyId !== null);
  for (const state of listed ? (["open", "won", "lost"] as const) : []) {
    let offset = 0;
    for (;;) {
      // Someone without Clients is refused the list: today they can open no deal, which is an answer.
      const page = yield* Deals.deals(identity, { orgId, state, offset, limit: 50 }).pipe(
        Effect.catchIf(
          (error) => error.reason === "not_allowed",
          () => Effect.succeed({ deals: [] }),
        ),
      );
      for (const one of page.deals)
        put("deals", one.recordId, one.key, {
          name: one.title,
          stage: one.state === "open" ? one.stage?.replace("-", "_") : one.state,
          value: purse(one.value === undefined ? [] : [[one.value.currency, one.value.minor]]),
          expected: day(one.expectedAt),
          client: one.party.key,
          keeper: nameOf(one.owner),
          lost_reason: one.lostReason,
          source: one.source,
          concerns: one.concerns?.map((concern) => concern.label),
          private: yes(one.sensitive),
        });
      if (page.deals.length < 50) break;
      offset += page.deals.length;
    }
  }
  return {
    answers,
    /** Every record they could open by its link, on a list or not. */
    seen: new Set<string>(rows.map((row) => row.recordId)),
    owing,
    spent,
    summary: yield* moneySummary(orgId, now, viewer),
    pipeline: yield* Deals.pipelineTotals(orgId, viewer),
    partners: owner ? yield* partnersOwed(orgId, home, { openBills: true }) : [],
  };
});

/** Records by their id, and parts by the record they belong to. */
const indexOf = (s: State) => {
  const all = new Map(Object.values(s.by).flatMap((recs) => recs.map((rec) => [rec.id, rec])));
  const parts = (kind: string, field: string) => Map.groupBy(s.by[kind]!, (rec) => rec.f[field]);
  const under = { steps: parts("steps", "task"), concerns: parts("concerns", "deal") };
  return { one: (id: unknown) => all.get(String(id)), under };
};

/** The same reader's records as the engine answers them, in the same words. */
const engineFor = (
  c: C,
  s: State,
  { one, under }: ReturnType<typeof indexOf>,
  reader: Reader,
  from: ReadonlyMap<string, Brought>,
  home: string,
) => {
  const owner = reader.roles === null;
  const sight = eyes(c, s, { id: reader.name, owner, roles: reader.roles ?? [] });
  const { see } = sight;
  const keyOf = (id: unknown) => (typeof id === "string" ? (from.get(id)?.from.key ?? id) : null);
  const says = (rec: Rec): Said => {
    const value = (name: string): Cell => {
      // Of a member's screen only the counts are held to today's; the rest is the owner's too.
      if (!owner && !COUNTS.has(name)) return NOT_SHOWN;
      const shown = fieldFor(sight, rec, name);
      return shown === undefined ? NOT_SHOWN : shown;
    };
    const cash = (...names: ReadonlyArray<string>) => {
      const parts = names.map(value);
      return parts.includes(NOT_SHOWN)
        ? NOT_SHOWN
        : purse(parts.map((part) => [rec.cur, Number(part ?? 0)] as const));
    };
    const people = (name: string) => {
      const listed = value(name);
      return Array.isArray(listed) ? listed.toSorted() : listed;
    };
    const plain = (...names: ReadonlyArray<string>) =>
      Object.fromEntries(names.map((name) => [name, value(name)]));
    const link = (name: string) => ({ [name]: keyOf(rec.f[name]) });
    const facts = (): Readonly<Record<string, unknown>> => {
      switch (rec.kind) {
        case "tasks": {
          const steps = under.steps.get(rec.id) ?? [];
          const given = value("given_by");
          const every = value("repeat_every");
          return {
            title: value("what"),
            stage: rec.stage,
            ...plain("notes"),
            ...plain("type", "side", "owner", "due", "late", "suggested", "private", "shared"),
            ...plain("urgent", "repo"),
            waiting_on: rec.stage === "waiting" ? value("waiting_on") : null,
            given_by: given === value("owner") ? null : given,
            with: people("with"),
            steps: `${steps.filter((step) => step.f.ticked === "yes").length} of ${steps.length}`,
            repeats: every === "week" ? "7 days" : every === "2 weeks" ? "14 days" : every,
            ...link("project"),
            ...link("client"),
          };
        }
        case "clients":
          return {
            ...plain("name", "nickname", "prospect", "looks_after"),
            ...plain("tasks_we_owe", "tasks_they_owe", "late", "they_late"),
            kind: value("type"),
            active: rec.stage === "active" ? "yes" : "no",
            source: keyOf(rec.f.campaign) ?? value("source"),
            ...plain("private", "notes", "tags", "terms", "address", "gstin"),
            ...plain("place_of_supply", "accounts_for_tax"),
          };
        case "contacts": {
          const client = one(rec.f.client);
          return {
            ...plain("name", "job", "emails", "phones", "tags", "billing"),
            ...link("client"),
            active: rec.stage === "active" ? "yes" : "no",
            private: rec.f.private === "yes" || client?.f.private === "yes" ? "yes" : "no",
          };
        }
        case "projects":
          return {
            ...plain("name", "lead", "target", "open_tasks", "late_tasks"),
            ...link("client"),
            stage: rec.stage,
            health: rec.stage === "open" ? value("health") : null,
            ...(owner
              ? {
                  ...plain("private", "campaign", "billing", "repos", "starts", "renews"),
                  ...plain("notice_days", "notes", "hours", "audience"),
                  hourly_rate: cash("hourly_rate"),
                  hourly_cap: cash("hourly_cap"),
                  agreed_total: cash("agreed_total"),
                  value: cash("value"),
                  people: people("people"),
                  "money billed": bag(value("billed")),
                  "money received": bag(value("received")),
                  "money owed": bag(value("owed")),
                }
              : {}),
          };
        case "milestones":
          return { ...plain("name", "due", "total", "ready", "late", "at_risk"), stage: rec.stage };
        case "deals":
          return {
            ...plain("name", "expected", "keeper", "lost_reason"),
            stage: rec.stage,
            value: cash("value"),
            ...link("client"),
            source: keyOf(rec.f.campaign) ?? value("source"),
            concerns: (under.concerns.get(rec.id) ?? []).map((concern) => concern.f.about),
            private: value("hidden"),
          };
        case "invoices": {
          const status = value("status");
          const owing = value("owing") === "yes";
          return {
            title: value("what"),
            status: ["draft", "void", "paid"].includes(String(status)) ? status : "issued",
            ...plain("number"),
            amount: cash("total"),
            owed: cash("owed"),
            overdue: status === "overdue" ? "yes" : "no",
            due: owing ? value("due_on") : null,
            received: cash("received", "from_advance"),
            withheld: cash("tax_withheld"),
            ...link("client"),
            ...link("project"),
          };
        }
        case "quotes":
          return {
            title: value("what"),
            stage: rec.stage,
            ...plain("number"),
            amount: cash("total"),
            due: value("valid_until"),
            ...link("client"),
            ...link("project"),
          };
        case "credit_notes":
          return { stage: rec.stage, ...plain("number"), amount: cash("amount") };
        case "receipts": {
          const of = one(rec.f.advance ?? rec.f.payment);
          return {
            stage: rec.stage,
            ...plain("number"),
            amount: purse(of === undefined ? [] : [[of.cur, Number(of.f.amount)]]),
          };
        }
        case "expenses": {
          const owedBack = Number(value("owed_back") ?? 0);
          return {
            title: value("what"),
            amount: cash("amount"),
            state:
              rec.stage === "void"
                ? "dropped"
                : owedBack !== 0
                  ? "owed to a partner"
                  : value("to_pay") === 0
                    ? "done"
                    : "open",
            owed_back: cash("owed_back"),
            ...plain("category", "vendor", "bought", "due", "paid_with", "paid_by"),
            tax: cash("tax"),
            ...link("supplier"),
            ...link("project"),
          };
        }
        case "subscriptions":
          return {
            title: value("what"),
            amount: cash("amount"),
            active: rec.stage === "active" ? "yes" : "no",
            ...plain("renews"),
          };
        default:
          return {};
      }
    };
    return Object.fromEntries(Object.entries(facts()).map(([name, value]) => [name, said(value)]));
  };
  const open = (kind: Kind) =>
    s.by[kind]!.filter((r) => r.undone === undefined && (see === undefined || see(r)));
  /** `more` is what today's screens count and this doesn't, so both can be held to one sum. */
  const figure = (
    name: string,
    period?: { readonly from: string; readonly to: string },
    more: Amounts | number = [],
    whole = false,
  ) => {
    const { node } = c.figures[name]!;
    const x = sight.mine(node, "");
    if (x === undefined) return NOT_SHOWN;
    const value = run(period === undefined ? x : { ...x, ...period, memo: new Map() }, node);
    if (typeof value === "number" && node.ty.t !== "money")
      return String(value + (typeof more === "number" ? more : 0));
    if (typeof more === "number") return bag(value);
    if (typeof value === "number")
      return purse([[home, whole ? wholeUnits(value, home) : value], ...more]);
    return typeof value === "object" && value !== null
      ? purse([...Object.entries(value as Record<string, number>), ...more])
      : bag(value);
  };
  /** An invoice's own part of what is owed, as this reader may have it. */
  const owes = (id: string) => {
    const rec = one(id);
    if (rec === undefined || (see !== undefined && !see(rec))) return undefined;
    const owed = Number(fieldFor(sight, rec, "owed") ?? 0);
    return {
      owed: [[rec.cur, owed]] as Amounts,
      owing: fieldFor(sight, rec, "owing") === "yes",
      overdue: fieldFor(sight, rec, "status") === "overdue",
    };
  };
  /** What was paid in a month, each with its category, for every bill or for some. */
  const paidIn = (month: string, bills?: ReadonlySet<string>) =>
    s.by.money_out!.flatMap((rec) =>
      rec.undone !== undefined ||
      (see !== undefined && !see(rec)) ||
      !String(rec.f.paid_on).startsWith(month) ||
      (bills !== undefined && !bills.has(String(rec.f.expense)))
        ? []
        : [
            {
              category: said(fieldFor(sight, rec, "category")),
              money: [rec.cur, Number(rec.f.amount)] as const,
            },
          ],
    );
  return { says, open, figure, owes, paidIn };
};
const bag = (value: unknown) =>
  value === null || value === undefined
    ? "unknown"
    : typeof value === "string"
      ? value
      : purse(Object.entries(value as Record<string, number>));

const groupsText = (
  lines: ReadonlyArray<{ readonly category: string; readonly money: readonly [string, number] }>,
) =>
  said(
    [...Map.groupBy(lines, (one) => one.category)]
      .map(([category, of]) => `${category} ${purse(of.map((one) => one.money))}`)
      .filter((line) => !line.endsWith(" nothing"))
      .toSorted(),
  );
const nextMonth = (month: string) => {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
};

/**
 * One company read twice, through today's services and through the engine over what was brought
 * over: once as its owner and once as each person. Records are matched one by one, so two lists of
 * the same length holding different records still differ.
 */
export const compareCompany = Effect.fn("SpaceEngine.compareCompany")(function* (input: {
  readonly orgId: KinOrgId;
  readonly now: number;
  readonly c: C;
  readonly brought: BroughtOver;
  /** Everything the owner is told doesn't come over whole; only that may differ. */
  readonly leftOut: ReadonlyArray<LeftOut>;
  readonly roles: ReadonlyArray<RoleGiven>;
  readonly opened: ReadonlyMap<string, Opened>;
}) {
  const { orgId, now, brought } = input;
  const c = withHeldRoles(input.c);
  const { home, zone } = brought;
  const state = stateOf(c, brought.records, home, zone, now);
  const index = indexOf(state);
  const from = new Map(brought.records.map((one) => [one.id, one]));
  const under = (topic: Topic) =>
    new Set(input.leftOut.flatMap((one) => (one.topic === topic ? one.ids : [])));
  const sees = under("sees_less");
  const behind = under("suggestions");
  /** The lists each person is told they read less of: a figure over one may not be theirs any more. */
  const lessOf = new Set(
    [...sees].map((id) => {
      const [person, of, field] = id.split("|") as [string, string, string?];
      return `${person}|${field === undefined ? brought.idOf.get(of)?.split(":")[0] : of}`;
    }),
  );
  const differs = new Map<string, Set<string>>();
  const mayDiffer = (id: string | null | undefined, names: ReadonlyArray<string>) => {
    if (id != null) differs.set(id, new Set([...(differs.get(id) ?? []), ...names]));
  };
  const recordOf = new Map(brought.records.map((one) => [one.id, one.from.recordId]));
  const mainOf = new Map(
    brought.records.flatMap((one) =>
      one.from.key === null ? [] : [[one.from.recordId, one] as const],
    ),
  );
  for (const topic of Object.keys(DIFFERS) as Array<Topic>)
    for (const id of under(topic)) {
      mayDiffer(id, DIFFERS[topic]!);
      const { client, project } = mainOf.get(id)?.cells ?? {};
      for (const above of [client, project])
        if (typeof above === "string") mayDiffer(recordOf.get(above), STANDS_ON[topic] ?? []);
    }
  const oddInvoices = [
    ...new Set([...under("paid_short"), ...under("credit_differs"), ...under("paid_over")]),
  ];
  const oddBills = under("spent_day");
  const odd = under("odd_fields");
  const differences: Array<Difference> = [];
  const compared: Partial<Record<CheckName, number>> = {};
  const readers = yield* readersOf(orgId, input.roles, c);
  const same = (
    check: CheckName,
    reader: string,
    of: string,
    what: string,
    was: string,
    becomes: string,
  ) => {
    compared[check] = (compared[check] ?? 0) + 1;
    if (was !== becomes) differences.push({ check, reader, of, what, today: was, engine: becomes });
  };

  for (const reader of readers) {
    const owner = reader.roles === null;
    const who = owner ? `${reader.name} (owner)` : reader.name;
    const old = yield* todayFor(orgId, now, zone, home, reader, input.opened.get(reader.name));
    const engine = engineFor(c, state, index, reader, from, home);
    for (const kind of [...Object.values(LISTS), "milestones"] as ReadonlyArray<Kind>) {
      const was = old.answers.get(kind) ?? new Map<string, { key: string; says: Said }>();
      const opens = new Map(engine.open(kind).map((rec) => [rec.id, rec]));
      const sight: CheckName = `${kind}: who can open them`;
      for (const [recordId, one] of was) {
        const id = brought.idOf.get(recordId);
        const rec = id === undefined ? undefined : opens.get(id);
        if (id === undefined && behind.has(recordId)) continue;
        if (rec === undefined && sees.has(`${reader.name}|${recordId}`)) continue;
        same(sight, who, one.key, `can open (${kind})`, "yes", rec === undefined ? "no" : "yes");
        if (rec === undefined) continue;
        if (odd.has(recordId)) continue;
        const becomes = engine.says(rec);
        for (const [name, value] of Object.entries(one.says)) {
          // A person's own values are held to the counts their sight changes; the owner's to all.
          if (!owner && !COUNTS.has(name)) continue;
          if (differs.get(recordId)?.has(name) === true) continue;
          same(`${kind}: what each one says`, who, one.key, name, value, becomes[name] ?? NOTHING);
        }
      }
      for (const id of opens.keys()) {
        const recordId = from.get(id)!.from.recordId;
        if (!old.seen.has(recordId))
          same(sight, who, from.get(id)!.from.key ?? id, `can open (${kind})`, "no", "yes");
      }
    }

    // What an odd record counts for on one side is added to the other, so all the rest must agree.
    const oddOld = oddInvoices.flatMap((id) => old.owing.get(id) ?? []);
    const oddNew = oddInvoices.flatMap((id) => engine.owes(brought.idOf.get(id) ?? "") ?? []);
    const bills = new Set([...oddBills].flatMap((id) => brought.idOf.get(id) ?? []));
    const spentOld = (month: string) =>
      [...oddBills].flatMap((id) => {
        const one = old.spent.get(id);
        return one === undefined || !one.day.startsWith(month) ? [] : [one];
      });
    const readsLess = (list: string) => lessOf.has(`${reader.name}|${list}`);
    const figure = (
      name: string,
      value: ReadonlyArray<KinMoney> | number,
      asked: string,
      month?: string,
      odd: { readonly today: Amounts; readonly now: Amounts } | readonly [number, number] = {
        today: [],
        now: [],
      },
      whole = false,
    ) => {
      const now = engine.figure(
        asked,
        month === undefined ? undefined : { from: `${month}-01`, to: `${nextMonth(month)}-01` },
        typeof value === "number" ? (0 in odd ? odd[0] : 0) : 0 in odd ? [] : odd.today,
        whole,
      );
      if (readsLess(asked.startsWith("invoices") ? "invoices" : "expenses")) return;
      // Nothing they could add up is nothing they lose.
      const none = typeof value === "number" ? value === 0 : value.every((one) => one.minor === 0);
      if (!owner && now === NOT_SHOWN && none) return;
      same(
        "money: figures",
        who,
        month === undefined ? name : `${name}, ${month}`,
        "figure",
        typeof value === "number"
          ? String(value + (0 in odd ? odd[1] : 0))
          : purse([...value.flatMap(moneyIn), ...(0 in odd ? [] : odd.now)]),
        now,
      );
    };
    const owedBy = (late: boolean) => ({
      today: oddOld.flatMap((one) => (late && !one.overdue ? [] : moneyIn(one.balance))),
      now: oddNew.flatMap((one) => (late && !one.overdue ? [] : one.owed)),
    });
    const late = [
      oddOld.filter((one) => one.overdue).length,
      oddNew.filter((one) => one.overdue).length,
    ] as const;
    const { summary, pipeline } = old;
    const nothing = summary.owed.invoices === 0 && summary.toPay === undefined;
    if (
      owner ||
      !nothing ||
      summary.series.some((one) => one.received.length + one.spent.length > 0)
    ) {
      figure("Owed to you", summary.owed.total, "invoices__owed", undefined, owedBy(false));
      figure("Overdue", summary.owed.overdue, "invoices__overdue", undefined, owedBy(true));
      figure("Invoices owing", summary.owed.invoices, "invoices__owed_count", undefined, [
        oddOld.length,
        oddNew.filter((one) => one.owing).length,
      ]);
      figure(
        "Invoices overdue",
        summary.owed.overdueInvoices,
        "invoices__overdue_count",
        undefined,
        late,
      );
      figure("To pay", summary.toPay?.total ?? [], "spending__to_pay");
      figure("Bills to pay", summary.toPay?.bills ?? 0, "spending__bills_to_pay");
      figure("Due this week", summary.toPay?.dueSoon ?? [], "spending__due_soon");
      figure("Late bills", summary.toPay?.lateBills ?? 0, "spending__bills_late");
      for (const one of summary.series) {
        figure("Received", one.received, "invoices__received", one.month);
        figure("Spent", one.spent, "spending__spent", one.month, {
          today: spentOld(one.month).map((bill) => bill.money),
          now: engine.paidIn(one.month, bills).map((line) => line.money),
        });
      }
      for (const [month, held] of [
        [summary.thisMonth, summary.tdsDeducted.thisMonth],
        [summary.lastMonth, summary.tdsDeducted.lastMonth],
      ] as const)
        figure("Tax withheld", held, "invoices__tax_withheld", month);
    }
    if (owner) {
      for (const [month, spent, arrived] of [
        [summary.thisMonth, summary.spent.thisMonth, summary.about?.receivedThisMonth],
        [summary.lastMonth, summary.spent.lastMonth, summary.about?.receivedLastMonth],
      ] as const) {
        same(
          "money: figures",
          who,
          `Spent by category, ${month}`,
          "figure",
          groupsText([
            ...spent.byCategory.flatMap((one) =>
              one.total.flatMap(moneyIn).map((money) => ({ category: said(one.category), money })),
            ),
            ...engine.paidIn(month, bills),
          ]),
          groupsText([...engine.paidIn(month), ...spentOld(month)]),
        );
        // Without a rate in it, today's one-currency total is what reached the bank. It is rounded
        // to a whole unit and the Space's isn't, so the Space's is rounded the same way first.
        if (arrived !== undefined && arrived.basis === undefined && arrived.missing.length === 0)
          figure(
            "Reached the bank",
            [arrived.total],
            "invoices__reached_bank",
            month,
            undefined,
            true,
          );
      }
      same(
        "money: partners",
        who,
        "Owed to partners",
        "figure",
        purseOf(old.partners.flatMap((one) => one.owed)),
        engine.figure("spending__owed_to_partners"),
      );
      const oddClients = new Set(oddInvoices.map((id) => mainOf.get(id)?.cells.client));
      for (const one of summary.owed.byClient) {
        if (one.party === null || oddClients.has(brought.idOf.get(one.party.recordId))) continue;
        const rec = index.one(brought.idOf.get(one.party.recordId));
        const value = (name: string) =>
          rec === undefined
            ? NOTHING
            : bag(run(cx(c, state, reader.name), c.kinds.clients!.values[name]!.node, rec));
        same("money: figures", who, one.party.key, "owed", purseOf(one.owed), value("owed"));
        same(
          "money: figures",
          who,
          one.party.key,
          "overdue",
          purseOf(one.overdue),
          value("overdue"),
        );
      }
    }
    if (
      owner ||
      ["sales", "sales_lead"].some((role) => reader.roles!.includes(heldIn("deals", role)))
    ) {
      const all = { from: "0000-01-01", to: "9999-01-01" };
      const deal = (name: string, value: string, asked: string, dated = false) => {
        const now = engine.figure(asked, dated ? all : undefined);
        if (!readsLess("deals")) same("deals: figures", who, name, "figure", value, now);
      };
      deal("Open deals", String(pipeline.open.count), "deals__open");
      deal("Open value", purseOf(pipeline.open.values), "deals__open_value");
      deal("Won deals", String(pipeline.won.count), "deals__won", true);
      deal("Won value", purseOf(pipeline.won.values), "deals__won_value", true);
      deal("Lost deals", String(pipeline.lost.count), "deals__lost", true);
    }
  }
  const lines = new Set<string>(
    (Object.keys(compared) as Array<CheckName>).flatMap((check) => COVERS[check]),
  );
  return {
    differences,
    compared,
    lines: [...lines].toSorted(),
    readers: readers.map((one) => one.name),
  } satisfies Compared;
});
/**
 * Counts that change with who reads them. Not a project's health: today it leaves out an overdue
 * invoice of a project somebody is on and reads through that alone; a Space counts what they may open.
 */
const COUNTS = new Set([
  "tasks_we_owe",
  "tasks_they_owe",
  "late",
  "they_late",
  "open_tasks",
  "late_tasks",
  "total",
  "ready",
  "at_risk",
  "owed",
]);
