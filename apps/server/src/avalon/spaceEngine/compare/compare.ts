import {
  type AvalonMoney,
  type AvalonOrgId,
  AvalonPersonId,
  type AvalonRecord,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as Crm from "../../work/crm.ts";
import * as Deals from "../../work/deals.ts";
import { fieldList, fieldText, isMoney, parseFields } from "../../work/lists.ts";
import { dayIn } from "../../work/money.ts";
import { moneySummary } from "../../work/moneyViews.ts";
import { partnersOwed } from "../../work/partnersOwed.ts";
import * as ProjectSpine from "../../work/projectSpine.ts";
import {
  owedInvoices,
  type RecordRow,
  repeatOf,
  selectRecords,
  toRecord,
} from "../../work/recordRows.ts";
import {
  crmSeenBy,
  AVALON_OWNER_LEVEL,
  type AvalonViewer,
  seenBy,
  viewerOfPeople,
} from "../../work/teamView.ts";
import type { C } from "../lang.ts";
import { type Cell, cx, empty, type Rec, run, type State } from "../reader.ts";
import { eyes, fieldFor } from "../sight.ts";
import { type Brought, type BroughtOver, momentIn } from "./bringOver.ts";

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
const moneyIn = (money: AvalonMoney | null | undefined): ReadonlyArray<readonly [string, number]> =>
  money == null ? [] : [[money.currency, money.minor]];
const purseOf = (money: ReadonlyArray<AvalonMoney>) =>
  purse(money.map((one) => [one.currency, one.minor] as const));
const nameOf = (principal: AvalonWorkPrincipal | null | undefined) =>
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
  readonly viewer: AvalonViewer;
  /** Null for an owner, who has no roles and sees everything. */
  readonly roles: ReadonlyArray<string> | null;
};
const readersOf = Effect.fn("SpaceCompare.readers")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const people = yield* sql<{
    id: string;
    access: string;
    clients: number;
    money: number;
    books: number;
  }>`SELECT p.person_id AS id, p.access, p.sees_clients AS clients, p.sees_money AS money,
      EXISTS (SELECT 1 FROM avalon_handovers h WHERE h.org_id = p.org_id
        AND h.person_id = p.person_id AND h.thing = 'books') AS books
    FROM avalon_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL ORDER BY p.person_id`;
  return people.map((one): Reader =>
    one.access === "member"
      ? {
          name: one.id,
          viewer: viewerOfPeople([AvalonPersonId.make(one.id)]),
          roles: [
            "team",
            "task_worker",
            "payer",
            ...(one.clients === 1
              ? ["sales", "client_keeper", "touch_logger", "contact_editor", "deal_keeper"]
              : []),
            ...(one.clients === 1 && one.money === 1 ? ["deal_values"] : []),
            ...(one.money === 1 ? ["money_reader"] : []),
            ...(one.money === 1 && one.books === 1 ? ["books"] : []),
          ],
        }
      : { name: one.id, viewer: AVALON_OWNER_LEVEL, roles: null },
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

/** Every page of a list that answers with a cursor. */
const every = Effect.fn("SpaceCompare.every")(function* <A, E, R>(
  page: (
    cursor: string | undefined,
  ) => Effect.Effect<{ readonly rows: ReadonlyArray<A>; readonly nextCursor: string | null }, E, R>,
) {
  const all: Array<A> = [];
  let cursor: string | undefined;
  do {
    const answer = yield* page(cursor);
    all.push(...answer.rows);
    cursor = answer.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return all;
});

/** One reader's records as today's own services answer them, by the record's id. */
const todayFor = Effect.fn("SpaceCompare.today")(function* (
  orgId: AvalonOrgId,
  now: number,
  zone: string,
  home: string,
  reader: Reader,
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

  const rows = yield* sql<RecordRow>`${selectRecords(sql)}
    WHERE r.org_id = ${orgId} AND ${seenBy(sql, viewer)} ORDER BY r.created_at, r.record_id`;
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
  const money = (record: AvalonRecord, name: "amount" | "received" | "tdsDeducted") => {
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
          type: record.category === "obligation" ? "promise" : (record.category ?? "task"),
          side: record.side,
          owner: nameOf(record.owner),
          due:
            record.category === "meeting" && record.dueAt === null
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
              { bank: "bank transfer", upi: "UPI" }[fieldText(fields, "paidWith") ?? ""] ??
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
  for (const active of [true, false])
    for (const one of yield* every((cursor) =>
      Crm.parties(orgId, now, { active, cursor }, viewer),
    )) {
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
              gstin: detail.gstin,
              place_of_supply: detail.placeOfSupply,
              accounts_for_tax: yes(detail.accountsForTax),
            }),
      });
    }
  for (const row of crmRows) {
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
    for (const one of yield* every((cursor) =>
      Crm.projects(orgId, now, { state, cursor }, viewer),
    )) {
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
  const person = AvalonPersonId.make(reader.name);
  const identity = [{ _tag: "person" as const, orgId, personId: person }];
  for (const state of ["open", "won", "lost"] as const) {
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
    summary: yield* moneySummary(orgId, now, viewer),
    pipeline: yield* Deals.pipelineTotals(orgId, viewer),
    partners: owner ? yield* partnersOwed(orgId, home, { openBills: true }) : [],
  };
});

/** The same reader's records as the engine answers them, in the same words. */
const engineFor = (
  c: C,
  s: State,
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
          const steps = s.by.steps!.filter((step) => step.f.task === rec.id);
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
          const client = s.by.clients!.find((one) => one.id === rec.f.client);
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
            concerns: s.by.concerns!.flatMap((one) => (one.f.deal === rec.id ? [one.f.about] : [])),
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
          const of = [...s.by.advances!, ...s.by.payments!].find(
            (one) => one.id === (rec.f.advance ?? rec.f.payment),
          );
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
  const figure = (name: string, period?: { readonly from: string; readonly to: string }) => {
    const { node } = c.figures[name]!;
    const x = sight.mine(node, "");
    if (x === undefined) return NOT_SHOWN;
    const value = run(period === undefined ? x : { ...x, ...period, memo: new Map() }, node);
    if (typeof value !== "number") return bag(value);
    return node.ty.t === "money" ? purse([[home, value]]) : String(value);
  };
  /** Spending in a month under each category, as the Spending screen groups it. */
  const spentBy = (month: string) => {
    const groups = new Map<string, Array<readonly [string, number]>>();
    for (const rec of s.by.money_out!) {
      if (rec.undone !== undefined || (see !== undefined && !see(rec))) continue;
      if (!String(rec.f.paid_on).startsWith(month)) continue;
      const category = said(fieldFor(sight, rec, "category"));
      groups.set(category, [...(groups.get(category) ?? []), [rec.cur, Number(rec.f.amount)]]);
    }
    return groupsText([...groups].map(([category, sums]) => [category, purse(sums)] as const));
  };
  return { says, open, figure, spentBy };
};
const bag = (value: unknown) =>
  value === null || value === undefined
    ? "unknown"
    : typeof value === "string"
      ? value
      : purse(Object.entries(value as Record<string, number>));

const groupsText = (groups: ReadonlyArray<readonly [string, string]>) =>
  said(groups.map(([category, sum]) => `${category} ${sum}`).toSorted());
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
  readonly orgId: AvalonOrgId;
  readonly now: number;
  readonly c: C;
  readonly brought: BroughtOver;
}) {
  const { orgId, now, c, brought } = input;
  const { home, zone } = brought;
  const state = stateOf(c, brought.records, home, zone, now);
  const from = new Map(brought.records.map((one) => [one.id, one]));
  const explained = new Set(brought.leftOut.flatMap((one) => one.keys));
  const differences: Array<Difference> = [];
  const compared: Partial<Record<CheckName, number>> = {};
  const readers = yield* readersOf(orgId);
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
    const old = yield* todayFor(orgId, now, zone, home, reader);
    const engine = engineFor(c, state, reader, from, home);
    for (const kind of [...Object.values(LISTS), "milestones"] as ReadonlyArray<Kind>) {
      const was = old.answers.get(kind) ?? new Map<string, { key: string; says: Said }>();
      const opens = new Map(engine.open(kind).map((rec) => [rec.id, rec]));
      const sight: CheckName = `${kind}: who can open them`;
      for (const [recordId, one] of was) {
        const id = brought.idOf.get(recordId);
        const rec = id === undefined ? undefined : opens.get(id);
        if (id === undefined && explained.has(one.key)) continue;
        same(sight, who, one.key, `can open (${kind})`, "yes", rec === undefined ? "no" : "yes");
        if (rec === undefined) continue;
        const becomes = engine.says(rec);
        for (const [name, value] of Object.entries(one.says)) {
          // A person's own values are held to the counts their sight changes; the owner's to all.
          if (!owner && !COUNTS.has(name)) continue;
          same(`${kind}: what each one says`, who, one.key, name, value, becomes[name] ?? NOTHING);
        }
      }
      for (const id of opens.keys()) {
        const recordId = from.get(id)!.from.recordId;
        if (!was.has(recordId))
          same(sight, who, from.get(id)!.from.key ?? id, `can open (${kind})`, "no", "yes");
      }
    }

    const figure = (name: string, value: string, asked: string, month?: string) =>
      same(
        "money: figures",
        who,
        month === undefined ? name : `${name}, ${month}`,
        "figure",
        value,
        engine.figure(
          asked,
          month === undefined ? undefined : { from: `${month}-01`, to: `${nextMonth(month)}-01` },
        ),
      );
    const { summary, pipeline } = old;
    const nothing = summary.owed.invoices === 0 && summary.toPay === undefined;
    if (
      owner ||
      !nothing ||
      summary.series.some((one) => one.received.length + one.spent.length > 0)
    ) {
      figure("Owed to you", purseOf(summary.owed.total), "invoices__owed");
      figure("Overdue", purseOf(summary.owed.overdue), "invoices__overdue");
      figure("Invoices owing", String(summary.owed.invoices), "invoices__owed_count");
      figure("Invoices overdue", String(summary.owed.overdueInvoices), "invoices__overdue_count");
      figure("To pay", purseOf(summary.toPay?.total ?? []), "spending__to_pay");
      figure("Bills to pay", String(summary.toPay?.bills ?? 0), "spending__bills_to_pay");
      figure("Due this week", purseOf(summary.toPay?.dueSoon ?? []), "spending__due_soon");
      figure("Late bills", String(summary.toPay?.lateBills ?? 0), "spending__bills_late");
      for (const one of summary.series) {
        figure("Received", purseOf(one.received), "invoices__received", one.month);
        figure("Spent", purseOf(one.spent), "spending__spent", one.month);
      }
      for (const [month, held] of [
        [summary.thisMonth, summary.tdsDeducted.thisMonth],
        [summary.lastMonth, summary.tdsDeducted.lastMonth],
      ] as const)
        figure("Tax withheld", purseOf(held), "invoices__tax_withheld", month);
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
          groupsText(
            spent.byCategory.map((one) => [said(one.category), purseOf(one.total)] as const),
          ),
          engine.spentBy(month),
        );
        // Without a rate in it, today's one-currency total is what reached the bank.
        if (arrived !== undefined && arrived.basis === undefined && arrived.missing.length === 0)
          figure("Reached the bank", purseOf([arrived.total]), "invoices__reached_bank", month);
      }
      same(
        "money: partners",
        who,
        "Owed to partners",
        "figure",
        purseOf(old.partners.flatMap((one) => one.owed)),
        engine.figure("spending__owed_to_partners"),
      );
      for (const one of summary.owed.byClient) {
        if (one.party === null) continue;
        const rec = state.by.clients!.find(
          (client) => client.id === brought.idOf.get(one.party!.recordId),
        );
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
    if (owner || (reader.roles ?? []).includes("sales")) {
      const all = { from: "0000-01-01", to: "9999-01-01" };
      const deal = (name: string, value: string, asked: string, dated = false) =>
        same(
          "deals: figures",
          who,
          name,
          "figure",
          value,
          engine.figure(asked, dated ? all : undefined),
        );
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
/** Counts that change with who reads them. */
const COUNTS = new Set([
  "tasks_we_owe",
  "tasks_they_owe",
  "late",
  "they_late",
  "open_tasks",
  "late_tasks",
  "health",
  "total",
  "ready",
  "at_risk",
  "owed",
]);
