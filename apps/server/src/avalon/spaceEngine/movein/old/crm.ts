import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as AvalonShell from "./AvalonShell.ts";
import {
  AVALON_CAMPAIGN_SOURCE,
  AVALON_RECORDS_PAGE_CAP,
  AVALON_PROJECT_BILLING,
  isCalendarDay,
  AvalonChatError,
  AvalonRecordId,
  type AvalonContact,
  type AvalonOrgId,
  type AvalonPartyDetail,
  type AvalonPartyKind,
  type AvalonPartyRow,
  type AvalonProjectDetail,
  type AvalonProjectHealth,
  type AvalonProjectRow,
  type AvalonProjectState,
  type AvalonRecord,
  type AvalonRecordRef,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import {
  accountsForTax,
  fieldList,
  fieldText,
  isMoney,
  parseFields,
  sensitiveFields,
} from "./lists.ts";
import { hourlyTerms, principalOfText } from "./projectSpine.ts";
import {
  allSeeClients,
  clientsPlaceSeenBy,
  crmSeenBy,
  crmSeesAs,
  keyedAs,
  personSeesAs,
  projectOpensAs,
  seenBy,
  seesProjectTerms,
  stableBinding,
  type AvalonViewer,
} from "./teamView.ts";
import {
  daysOverdue,
  endOfDay,
  iso,
  overdueInvoice,
  partyKind,
  principal,
  ownerZone,
  owedInvoices,
  type RecordRow,
  recordSeq,
} from "./recordRows.ts";
import { contactAll, contactSensitive } from "./contactDetails.ts";
import { homeCurrency } from "../../../work/companyProfile.ts";
import { addUp, dayIn } from "../../../work/money.ts";
import { playbookClientValues } from "../../../work/playbooks.ts";
import { spellingsOf } from "./tags.ts";
import { lastContactRows, lastContacts } from "./touches.ts";
import { WEEK_MS } from "../../../durations.ts";
import { addDays } from "../../../dayText.ts";

const OPEN = ["open", "doing", "waiting"] as const;

const encodeStringsJson = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

type Sql = SqlClient.SqlClient;

const titled = (title: string) => title as AvalonRecord["title"];

const ref = (recordId: string, key: string, title: string): AvalonRecordRef => ({
  recordId: AvalonRecordId.make(recordId),
  key,
  title: titled(title),
});

const owned = (kind: string, id: string) =>
  principal(kind, id) ?? { _tag: "person" as const, personId: id as never };

/** When an entry last became `waiting`, from its change log; its last change if none says so. */
export const waitingSince = (sql: Sql, alias: string) => sql`COALESCE((
    SELECT MAX(c.at) FROM avalon_record_changes c, json_each(c.fields_json) j
    WHERE c.org_id = ${sql(alias)}.org_id AND c.record_id = ${sql(alias)}.record_id
      AND json_extract(j.value, '$.field') = 'state'
      AND json_extract(j.value, '$.to') = 'waiting'),
  ${sql(alias)}.updated_at)`;

/** The rule, applied on read: never stored and never typed by anyone. */
const healthOf = (
  state: string,
  because: AvalonProjectDetail["healthBecause"],
): AvalonProjectHealth | null =>
  state === "done" || state === "dropped"
    ? null
    : because.targetPassed
      ? "late"
      : because.late > 0 ||
          because.waitingOverAWeek > 0 ||
          (because.overdueInvoices ?? 0) > 0 ||
          // Nothing logged at all is a gap in the notes, not a client gone quiet.
          (because.noContact?.lastContactAt ?? null) !== null
        ? "at_risk"
        : "on_track";

type PartyRowSql = {
  readonly matching: number;
  readonly recordId: string;
  readonly key: string;
  readonly title: string;
  readonly lowerTitle: string;
  readonly category: string | null;
  readonly ownerKind: string;
  readonly ownerId: string;
  readonly state: string;
  readonly sensitive: number;
  readonly rev: number;
  readonly fieldsJson: string;
  readonly weOwe: number | null;
  readonly theyOwe: number | null;
  readonly late: number | null;
  readonly overdue: number | null;
};

/** The campaigns these sources name that this viewer sees in Clients, by key. */
export const campaignsNamed = Effect.fn("AvalonCrm.campaignsNamed")(function* (
  orgId: AvalonOrgId,
  sources: ReadonlyArray<string | null>,
  viewer: AvalonViewer,
) {
  const keys = [
    ...new Set(
      sources.flatMap((source) =>
        source?.startsWith(AVALON_CAMPAIGN_SOURCE) === true
          ? [source.slice(AVALON_CAMPAIGN_SOURCE.length)]
          : [],
      ),
    ),
  ];
  if (keys.length === 0) return new Map<string, AvalonRecordRef>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string; key: string; title: string }>`
    SELECT r.record_id AS "recordId", r.key, r.title FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'projects' AND r.key IN ${sql.in(keys)}
      AND ${crmSeenBy(sql, viewer)}
    ORDER BY r.key`;
  return new Map(rows.map((row) => [row.key, ref(row.recordId, row.key, row.title)]));
});

/** A source as read: a campaign by its name, or the word alone for one this viewer can't see. */
export const sourceShown = (
  source: string | null,
  campaigns: ReadonlyMap<string, AvalonRecordRef>,
) => {
  if (source === null) return {};
  if (!source.startsWith(AVALON_CAMPAIGN_SOURCE)) return { source: titled(source) };
  const campaign = campaigns.get(source.slice(AVALON_CAMPAIGN_SOURCE.length));
  return campaign === undefined
    ? { source: titled("Campaign") }
    : { source: campaign.title, campaign };
};

/**
 * Clients, prospects and vendors with what each side owes, from one grouped read of the open Work
 * entries `viewer` sees in Clients (`crmSeenBy`): a count or a next step never names work they can't.
 */
const partyRowsWhere = Effect.fn("AvalonCrm.partyRows")(function* (
  orgId: AvalonOrgId,
  now: number,
  where: ReadonlyArray<ReturnType<Sql["and"]>>,
  order: "name" | "open" | "attention",
  limit: number,
  offset: number,
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const filter = sql.and([sql`c.org_id = ${orgId}`, sql`c.register_id = 'clients'`, ...where]);
  let rows: ReadonlyArray<PartyRowSql>;
  if (order === "name") {
    // Name order depends only on `c`, so page clients first and aggregate work only for the page.
    // oxlint-disable-next-line t3code/avalon-viewer-scoped-reads -- `filter` carries the caller's viewer predicate; work, namesakes, steps, invoices and contacts apply `viewer` below
    const page = yield* sql<
      Omit<PartyRowSql, "weOwe" | "theyOwe" | "late" | "overdue">
    >`SELECT c.record_id AS "recordId", c.key, c.title, lower(c.title) AS "lowerTitle",
        c.category, c.owner_kind AS "ownerKind", c.owner_id AS "ownerId", c.state,
        c.sensitive, c.rev, c.fields_json AS "fieldsJson", COUNT(*) OVER () AS matching
      FROM avalon_records c
      WHERE ${filter}
      ORDER BY lower(c.title), c.key
      LIMIT ${stableBinding(sql, limit)} OFFSET ${stableBinding(sql, offset)}`;
    if (page.length === 0) return [];
    const pageIds = page.map((row) => row.recordId);
    const workRows = yield* sql<{
      readonly partyId: string;
      readonly weOwe: number | null;
      readonly theyOwe: number | null;
      readonly late: number | null;
      readonly overdue: number | null;
    }>`SELECT r.party_id AS "partyId", SUM(r.side = 'ours') AS "weOwe",
        SUM(r.side = 'theirs') AS "theyOwe",
        SUM(r.side = 'ours' AND r.due_at < ${now}) AS late,
        SUM(r.side = 'theirs' AND r.due_at < ${now}) AS overdue
      FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'work'
        AND r.state IN ${sql.in(OPEN)}
        AND r.party_id IN (SELECT value FROM json_each(${encodeStringsJson(pageIds)}))
        AND ${crmSeenBy(sql, viewer)}
      GROUP BY r.party_id`;
    const workBy = new Map(workRows.map((row) => [row.partyId, row]));
    rows = page.map((row): PartyRowSql => {
      const work = workBy.get(row.recordId);
      return {
        ...row,
        weOwe: work?.weOwe ?? null,
        theyOwe: work?.theyOwe ?? null,
        late: work?.late ?? null,
        overdue: work?.overdue ?? null,
      };
    });
  } else {
    rows = yield* sql<PartyRowSql>`
      SELECT c.record_id AS "recordId", c.key, c.title, lower(c.title) AS "lowerTitle",
        c.category, c.owner_kind AS "ownerKind", c.owner_id AS "ownerId", c.state,
        c.sensitive, c.rev, c.fields_json AS "fieldsJson",
        n."weOwe", n."theyOwe", n.late, n.overdue, COUNT(*) OVER () AS matching
      FROM avalon_records c LEFT JOIN (
        SELECT r.party_id, SUM(r.side = 'ours') AS "weOwe", SUM(r.side = 'theirs') AS "theyOwe",
          SUM(r.side = 'ours' AND r.due_at < ${now}) AS late,
          SUM(r.side = 'theirs' AND r.due_at < ${now}) AS overdue
        FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'work'
          AND r.state IN ${sql.in(OPEN)} AND r.party_id IS NOT NULL AND ${crmSeenBy(sql, viewer)}
        GROUP BY r.party_id) n ON n.party_id = c.record_id
      WHERE ${filter}
      ORDER BY ${
        order === "attention"
          ? // Late first, then those with no next step, then by name (the list says so).
            sql`COALESCE(n.late, 0) + COALESCE(n.overdue, 0) = 0,
              c.category = 'vendor' OR COALESCE(n."weOwe", 0) > 0, lower(c.title), c.key`
          : sql`COALESCE(n."weOwe", 0) + COALESCE(n."theyOwe", 0) DESC, lower(c.title), c.key`
      }
      LIMIT ${stableBinding(sql, limit)} OFFSET ${stableBinding(sql, offset)}`;
  }
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.recordId);
  const lowerTitles = [...new Set(rows.map((row) => row.lowerTitle))];
  const namesakeRows = yield* sql<{
    readonly lowerTitle: string;
    readonly count: number;
    readonly onlyId: string;
  }>`SELECT lower(r.title) AS "lowerTitle", COUNT(*) AS count, MIN(r.record_id) AS "onlyId"
    FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'clients' AND r.state = 'open'
      AND lower(r.title) IN (SELECT value FROM json_each(${encodeStringsJson(lowerTitles)}))
      AND ${crmSeenBy(sql, viewer)}
    GROUP BY lower(r.title)`;
  const namesakeBy = new Map(namesakeRows.map((row) => [row.lowerTitle, row]));
  const nextBy = yield* nextSteps(orgId, now, ids, viewer);
  const last = yield* lastContacts(orgId, ids, now, viewer);
  const owing = yield* owedInvoices({ orgId, now, seen: crmSeenBy(sql, viewer) });
  const home = owing.length === 0 ? "" : yield* homeCurrency(orgId);
  const owedBy = new Map<string, ReadonlyArray<(typeof owing)[number]>>();
  for (const invoice of owing)
    if (invoice.partyId !== null)
      owedBy.set(invoice.partyId, [...(owedBy.get(invoice.partyId) ?? []), invoice]);
  const campaigns = yield* campaignsNamed(
    orgId,
    rows.map((row) => fieldText(parseFields(row.fieldsJson), "source")),
    viewer,
  );
  return rows.map((row): { readonly matching: number; readonly row: AvalonPartyRow } => {
    const soonest = nextBy.get(row.recordId);
    const fields = parseFields(row.fieldsJson);
    const source = fieldText(fields, "source");
    const nickname = fieldText(fields, "nickname");
    const tags = fieldList(fields, "tags");
    const owed = owedBy.get(row.recordId) ?? [];
    // Overdue as Money's summary counts it: the invoice's own `overdue`.
    const late = owed.filter((one) => one.overdue);
    const namesakeHit = namesakeBy.get(row.lowerTitle);
    const namesake =
      namesakeHit !== undefined && (namesakeHit.count > 1 || namesakeHit.onlyId !== row.recordId);
    return {
      /** Every client the filter matches, past `limit` too. */
      matching: row.matching,
      row: {
        recordId: AvalonRecordId.make(row.recordId),
        key: row.key,
        name: titled(row.title),
        ...(nickname === null ? {} : { nickname: titled(nickname) }),
        ...(namesake ? { namesake: true } : {}),
        kind: partyKind(row.category),
        ...(row.category === "prospect" ? { prospect: true as const } : {}),
        ...sourceShown(source, campaigns),
        ...(tags.length === 0 ? {} : { tags: tags.map(titled) }),
        owner: owned(row.ownerKind, row.ownerId),
        active: row.state === "open",
        sensitive: row.sensitive === 1,
        weOwe: row.weOwe ?? 0,
        theyOwe: row.theyOwe ?? 0,
        late: row.late ?? 0,
        overdue: row.overdue ?? 0,
        ...(owed.length === 0
          ? {}
          : {
              owed: addUp(
                owed.map((one) => one.balance),
                home,
              ),
              ...(owed.length === 1 ? { onlyOwedInvoice: owed[0]!.key } : {}),
            }),
        ...(late.length === 0
          ? {}
          : {
              owedOverdue: addUp(
                late.map((one) => one.balance),
                home,
              ),
              oldestOverdueDays: Math.max(...late.map((one) => one.daysOverdue)),
            }),
        lastContactAt: last.has(row.recordId) ? iso(last.get(row.recordId)!) : null,
        next: soonest ?? null,
        rev: row.rev,
      },
    };
  });
});

/** Each client's soonest open step of ours that `viewer` sees in Clients, as its row shows it. */
const nextSteps = Effect.fn("AvalonCrm.nextSteps")(function* (
  orgId: AvalonOrgId,
  now: number,
  ids: ReadonlyArray<string>,
  viewer: AvalonViewer,
) {
  if (ids.length === 0) return new Map<string, NonNullable<AvalonPartyRow["next"]>>();
  const sql = yield* SqlClient.SqlClient;
  const next = yield* sql<{
    partyId: string;
    key: string;
    title: string;
    dueAt: number | null;
    dueAllDay: number;
  }>`SELECT party_id AS "partyId", key, title, due_at AS "dueAt", due_all_day AS "dueAllDay"
    FROM (SELECT party_id, key, title, due_at, due_all_day, ROW_NUMBER() OVER (
        PARTITION BY party_id ORDER BY due_at IS NULL, due_at, key) AS n
      FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'work'
        AND r.side = 'ours' AND r.state IN ${sql.in(OPEN)}
        AND r.party_id IN (SELECT value FROM json_each(${encodeStringsJson(ids)}))
        AND ${crmSeenBy(sql, viewer)})
    WHERE n = 1 ORDER BY party_id`;
  return new Map(
    next.map((row): [string, NonNullable<AvalonPartyRow["next"]>] => [
      row.partyId,
      {
        key: row.key,
        title: titled(row.title),
        dueAt: row.dueAt === null ? null : iso(row.dueAt),
        dueAllDay: row.dueAllDay === 1,
        late: row.dueAt !== null && row.dueAt < now,
      },
    ]),
  );
});

type ProjectRowSql = {
  readonly matching: number;
  readonly recordId: string;
  readonly key: string;
  readonly title: string;
  readonly partyId: string | null;
  readonly partyKey: string | null;
  readonly partyTitle: string | null;
  readonly partyCategory: string | null;
  readonly partySensitive: number | null;
  readonly category: string | null;
  readonly ownerKind: string;
  readonly ownerId: string;
  readonly state: AvalonProjectState;
  readonly dueAt: number | null;
  readonly dueAllDay: number;
  readonly sensitive: number;
  readonly rev: number;
  readonly open: number | null;
  readonly late: number | null;
  readonly waitingLong: number | null;
  readonly lateKey: string | null;
  readonly waitingKey: string | null;
  readonly invoiceKey: string | null;
  readonly overdueInvoices: number | null;
  readonly lastContactAt: number | null;
  readonly quietFrom: number;
  readonly quiet: number;
};

/** Being on a project shows its work, not whose it is: the client's name takes the Clients switch. */
const namesClients = (orgId: AvalonOrgId, viewer: AvalonViewer) =>
  viewer._tag === "ownerLevel" ? Effect.succeed(true) : allSeeClients(orgId, viewer.people);

/**
 * Projects with their open and late counts, overdue invoices linked to them, their client's last
 * contact, and the health those give, ranked and paged in one read.
 */
const projectRowsWhere = Effect.fn("AvalonCrm.projectRows")(function* (
  orgId: AvalonOrgId,
  now: number,
  where: ReadonlyArray<ReturnType<Sql["and"]>>,
  order: "target" | "attention",
  limit: number,
  offset: number,
  viewer: AvalonViewer,
  seen: typeof seenBy = seenBy,
) {
  const sql = yield* SqlClient.SqlClient;
  // With Invoices and quotes off, an overdue invoice is no reason a project is at risk.
  const invoicesOn = yield* AvalonShell.sectionOnFor(orgId, "invoices");
  const naming = yield* namesClients(orgId, viewer);
  const filter = sql.and([sql`p.org_id = ${orgId}`, sql`p.register_id = 'projects'`, ...where]);
  const checkIn = yield* playbookClientValues(orgId, "client_checkin_days");
  const ownDays = Object.entries(checkIn.byClient);
  const zone = yield* ownerZone(orgId);
  const today = dayIn(now, zone);
  const cutoff = (days: number) => endOfDay(addDays(today, -days), zone);
  const waitingLong = sql`r.state = 'waiting' AND ${waitingSince(sql, "r")} < ${now - WEEK_MS}`;
  const toProjectRow = (row: ProjectRowSql) => {
    const late = row.late ?? 0;
    const noContact =
      row.quiet !== 1
        ? undefined
        : {
            lastContactAt: row.lastContactAt === null ? null : iso(row.lastContactAt),
            days: daysOverdue(row.quietFrom, now, zone),
          };
    const because = {
      targetPassed:
        row.state !== "done" && row.state !== "dropped" && row.dueAt !== null && row.dueAt < now,
      late,
      waitingOverAWeek: row.waitingLong ?? 0,
      overdueInvoices: row.overdueInvoices ?? 0,
      ...(noContact === undefined ? {} : { noContact }),
    } satisfies AvalonProjectDetail["healthBecause"];
    const health = healthOf(row.state, because);
    const risk: AvalonProjectRow["risk"] =
      health !== "at_risk"
        ? undefined
        : row.lateKey !== null
          ? { kind: "late", key: row.lateKey }
          : row.waitingKey !== null
            ? { kind: "waiting", key: row.waitingKey }
            : row.invoiceKey !== null
              ? { kind: "invoice", key: row.invoiceKey }
              : noContact !== undefined && row.partyKey !== null
                ? { kind: "contact", key: row.partyKey, lastContactAt: noContact.lastContactAt }
                : undefined;
    return {
      /** Every project the filter matches, past `limit` too. */
      matching: row.matching,
      row: {
        recordId: AvalonRecordId.make(row.recordId),
        key: row.key,
        name: titled(row.title),
        party:
          !naming || row.partyId === null || row.partyKey === null || row.partyTitle === null
            ? null
            : {
                ...ref(row.partyId, row.partyKey, row.partyTitle),
                kind: partyKind(row.partyCategory),
              },
        owner: owned(row.ownerKind, row.ownerId),
        state: row.state,
        targetAt: row.dueAt === null ? null : iso(row.dueAt),
        targetAllDay: row.dueAllDay === 1,
        open: row.open ?? 0,
        late,
        health,
        ...(risk === undefined ? {} : { risk }),
        sensitive: row.sensitive === 1,
        sensitiveInherited: row.partySensitive === 1,
        ...(row.category === "campaign" ? { campaign: true as const } : {}),
        rev: row.rev,
      } satisfies AvalonProjectRow,
      because,
    };
  };
  if (order === "target") {
    // Target order depends only on `p`, so page projects first and aggregate work, invoices and
    // contacts only for the page rather than scanning every project-linked row in the company.
    // oxlint-disable-next-line t3code/avalon-viewer-scoped-reads -- `filter` carries the caller's viewer predicate; work, invoices and contacts apply `viewer` below
    const page = yield* sql<
      Pick<
        ProjectRowSql,
        | "matching"
        | "recordId"
        | "key"
        | "title"
        | "partyId"
        | "partyKey"
        | "partyTitle"
        | "partyCategory"
        | "partySensitive"
        | "category"
        | "ownerKind"
        | "ownerId"
        | "state"
        | "dueAt"
        | "dueAllDay"
        | "sensitive"
        | "rev"
      > & { readonly partyState: string | null; readonly partyCreatedAt: number | null }
    >`SELECT p.record_id AS "recordId", p.key, p.title, p.party_id AS "partyId",
        pa.key AS "partyKey", pa.title AS "partyTitle", pa.category AS "partyCategory",
        pa.sensitive AS "partySensitive", pa.state AS "partyState",
        pa.created_at AS "partyCreatedAt", p.category,
        p.owner_kind AS "ownerKind", p.owner_id AS "ownerId", p.state, p.due_at AS "dueAt",
        p.due_all_day AS "dueAllDay", p.sensitive, p.rev, COUNT(*) OVER () AS matching
      FROM avalon_records p
      LEFT JOIN avalon_records pa ON pa.org_id = p.org_id AND pa.record_id = p.party_id
      WHERE ${filter}
      ORDER BY p.state IN ('done', 'dropped'), p.due_at IS NULL, p.due_at, lower(p.title), p.key
      LIMIT ${stableBinding(sql, limit)} OFFSET ${stableBinding(sql, offset)}`;
    if (page.length === 0) return [];
    const projectIds = page.map((row) => row.recordId);
    const workRows = yield* sql<{
      readonly projectId: string;
      readonly open: number;
      readonly late: number | null;
      readonly waitingLong: number | null;
      readonly lateKey: string | null;
      readonly waitingKey: string | null;
    }>`SELECT r.project_id AS "projectId", COUNT(*) AS open,
        SUM(r.due_at IS NOT NULL AND r.due_at < ${now}) AS late,
        SUM(${waitingLong}) AS "waitingLong",
        MIN(CASE WHEN r.due_at < ${now} THEN r.key END) AS "lateKey",
        MIN(CASE WHEN ${waitingLong} THEN r.key END) AS "waitingKey"
      FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'work'
        AND r.state IN ${sql.in(OPEN)} AND r.project_id IN ${sql.in(projectIds)}
        AND ${seen(sql, viewer)}
      GROUP BY r.project_id`;
    const workBy = new Map(workRows.map((row) => [row.projectId, row]));
    const invoiceRows = !invoicesOn
      ? []
      : yield* sql<{
          readonly projectId: string;
          readonly overdue: number;
          readonly invoiceKey: string | null;
        }>`SELECT r.project_id AS "projectId", COUNT(*) AS overdue, MIN(r.key) AS "invoiceKey"
          FROM avalon_records r WHERE r.org_id = ${orgId} AND r.project_id IN ${sql.in(projectIds)}
            AND ${overdueInvoice(sql, now)} AND ${crmSeenBy(sql, viewer)}
          GROUP BY r.project_id`;
    const invoiceBy = new Map(invoiceRows.map((row) => [row.projectId, row]));
    const openClientIds = [
      ...new Set(
        page.flatMap((row) =>
          row.state === "open" &&
          row.partyId !== null &&
          row.partyState === "open" &&
          (row.partyCategory ?? "client") === "client"
            ? [row.partyId]
            : [],
        ),
      ),
    ];
    const readableClients =
      openClientIds.length === 0
        ? new Set<string>()
        : viewer._tag === "ownerLevel" && !viewer.keyed
          ? new Set(openClientIds)
          : new Set(
              (yield* sql<{ readonly recordId: string }>`SELECT r.record_id AS "recordId"
                  FROM avalon_records r
                  WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in(openClientIds)}
                    AND ${clientsPlaceSeenBy(sql, viewer)} AND ${crmSeenBy(sql, viewer)}`).map(
                (row) => row.recordId,
              ),
            );
    const lastBy = yield* lastContacts(orgId, [...readableClients], now, viewer);
    return page.map((row) => {
      const work = workBy.get(row.recordId);
      const invoice = invoiceBy.get(row.recordId);
      const lastContactAt = row.partyId === null ? null : (lastBy.get(row.partyId) ?? null);
      const quietFrom = lastContactAt ?? row.partyCreatedAt ?? 0;
      const clientDays =
        row.partyId !== null && Object.hasOwn(checkIn.byClient, row.partyId)
          ? checkIn.byClient[row.partyId]!
          : checkIn.value;
      const isQuiet =
        row.state === "open" &&
        row.partyId !== null &&
        row.partyState === "open" &&
        (row.partyCategory ?? "client") === "client" &&
        readableClients.has(row.partyId) &&
        row.partyCreatedAt !== null &&
        quietFrom <= cutoff(clientDays);
      return toProjectRow({
        ...row,
        open: work?.open ?? null,
        late: work?.late ?? null,
        waitingLong: work?.waitingLong ?? null,
        lateKey: work?.lateKey ?? null,
        waitingKey: work?.waitingKey ?? null,
        invoiceKey: invoice?.invoiceKey ?? null,
        overdueInvoices: invoice?.overdue ?? null,
        lastContactAt,
        quietFrom,
        quiet: isQuiet ? 1 : 0,
      });
    });
  }
  // oxlint-disable-next-line t3code/avalon-viewer-scoped-reads -- only narrows whose contact is read; WHERE scopes the rows, the touches apply the viewer
  const clientsOfRows = sql`SELECT p.party_id FROM avalon_records p WHERE ${filter} AND p.state = 'open'`;
  const checkInCutoff =
    ownDays.length === 0
      ? sql`${cutoff(checkIn.value)}`
      : sql`CASE p.party_id${ownDays.reduce(
          (whens, [partyId, days]) => sql`${whens} WHEN ${partyId} THEN ${cutoff(days)}`,
          sql``,
        )} ELSE ${cutoff(checkIn.value)} END`;
  const quietFrom = sql`COALESCE(lc.at, pa.created_at)`;
  const mayReadLog =
    viewer._tag === "ownerLevel" && !viewer.keyed
      ? sql`1`
      : sql`EXISTS (SELECT 1 FROM avalon_records r WHERE r.org_id = p.org_id AND r.record_id = p.party_id
      AND ${clientsPlaceSeenBy(sql, viewer)} AND ${crmSeenBy(sql, viewer)})`;
  const quiet = sql`(p.state = 'open' AND pa.state = 'open' AND ${mayReadLog}
    AND COALESCE(pa.category, 'client') = 'client' AND ${quietFrom} <= ${checkInCutoff})`;
  const health = sql`CASE WHEN p.state IN ('done', 'dropped') THEN 3
    WHEN p.due_at < ${now} THEN 0
    WHEN COALESCE(n.late, 0) + COALESCE(n."waitingLong", 0) + COALESCE(i.overdue, 0) > 0
      OR ${quiet} THEN 1
    ELSE 2 END`;
  const rows = yield* sql<ProjectRowSql>`
    SELECT p.record_id AS "recordId", p.key, p.title, p.party_id AS "partyId",
      pa.key AS "partyKey", pa.title AS "partyTitle", pa.category AS "partyCategory",
      pa.sensitive AS "partySensitive", p.category,
      p.owner_kind AS "ownerKind", p.owner_id AS "ownerId", p.state, p.due_at AS "dueAt",
      p.due_all_day AS "dueAllDay", p.sensitive, p.rev, n.open, n.late, n."waitingLong",
      n."lateKey", n."waitingKey", i."invoiceKey", i.overdue AS "overdueInvoices", lc.at AS "lastContactAt", ${quietFrom} AS "quietFrom",
      ${quiet} AS quiet, COUNT(*) OVER () AS matching
    FROM avalon_records p
    LEFT JOIN avalon_records pa ON pa.org_id = p.org_id AND pa.record_id = p.party_id
    LEFT JOIN (
      SELECT r.project_id, COUNT(*) AS open,
        SUM(r.due_at IS NOT NULL AND r.due_at < ${now}) AS late,
        SUM(${waitingLong}) AS "waitingLong",
        MIN(CASE WHEN r.due_at < ${now} THEN r.key END) AS "lateKey",
        MIN(CASE WHEN ${waitingLong} THEN r.key END) AS "waitingKey"
      FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'work'
        AND r.state IN ${sql.in(OPEN)} AND r.project_id IS NOT NULL AND ${seen(sql, viewer)}
      GROUP BY r.project_id) n ON n.project_id = p.record_id
    LEFT JOIN (
      SELECT r.project_id, COUNT(*) AS overdue, MIN(r.key) AS "invoiceKey"
      FROM avalon_records r WHERE r.org_id = ${orgId} AND r.project_id IS NOT NULL
        AND ${invoicesOn ? sql`1` : sql`0`}
        AND ${overdueInvoice(sql, now)} AND ${crmSeenBy(sql, viewer)}
      GROUP BY r.project_id) i ON i.project_id = p.record_id
    LEFT JOIN (${lastContactRows(sql, orgId, clientsOfRows, now, viewer)}) lc
      ON lc."partyId" = p.party_id
    WHERE ${filter}
    ORDER BY ${health}, p.due_at IS NULL, p.due_at, lower(p.title), p.key
    LIMIT ${stableBinding(sql, limit)} OFFSET ${stableBinding(sql, offset)}`;
  return rows.map(toProjectRow);
});

const pageOf = (cursor: string | undefined) => {
  if (cursor === undefined) return Effect.succeed(0);
  const found = /^o:(\d{1,9})$/.exec(cursor);
  return found === null
    ? Effect.fail(
        new AvalonChatError({ reason: "invalid_state", message: "That page cursor is stale." }),
      )
    : Effect.succeed(Number.parseInt(found[1]!, 10));
};

/** The clients directory: active by default, by name, a page at a time. */
export const parties = Effect.fn("AvalonCrm.parties")(function* (
  orgId: AvalonOrgId,
  now: number,
  input: {
    readonly kind?: AvalonPartyKind | undefined;
    readonly prospect?: true | undefined;
    readonly withoutProspects?: true | undefined;
    readonly owner?: AvalonWorkPrincipal | undefined;
    readonly active?: boolean | undefined;
    readonly text?: string | undefined;
    readonly source?: string | undefined;
    readonly tag?: string | undefined;
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
    /** The whole list in one answer: each page counts everyone's work again. */
    readonly whole?: true | undefined;
  },
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const offset = yield* pageOf(input.cursor);
  const limit = input.whole === true ? -1 : Math.min(input.limit ?? 50, AVALON_RECORDS_PAGE_CAP);
  const where = yield* partiesWhere(orgId, input, viewer);
  const shown = yield* partyRowsWhere(orgId, now, where, "attention", limit, offset, viewer);
  const text = input.text?.trim().toLowerCase() ?? "";
  // A client the words found through a contact, not its own name, says which contact.
  const contacts =
    text === "" || shown.length === 0
      ? []
      : yield* sql<{ partyId: string; title: string }>`SELECT ct.party_id AS "partyId", ct.title
          FROM avalon_records ct JOIN avalon_records c ON c.org_id = ct.org_id
            AND c.record_id = ct.party_id
          WHERE ct.org_id = ${orgId} AND ct.register_id = 'contacts' AND ct.state = 'open'
            AND ct.party_id IN ${sql.in(shown.map(({ row }) => row.recordId))}
            AND instr(lower(c.title), ${text}) = 0 AND instr(lower(ct.title), ${text}) > 0
            AND ${contactSeen(sql, viewer)}
          ORDER BY ct.party_id, lower(ct.title), ct.key`;
  const contactOf = new Map<string, string>();
  for (const one of contacts)
    if (!contactOf.has(one.partyId)) contactOf.set(one.partyId, one.title);
  const rows = shown.map(({ row }) =>
    contactOf.has(row.recordId) ? { ...row, contact: titled(contactOf.get(row.recordId)!) } : row,
  );
  const total =
    shown[0]?.matching ??
    (offset === 0 && limit !== 0
      ? 0
      : ((yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM avalon_records c
            WHERE ${sql.and([sql`c.org_id = ${orgId}`, sql`c.register_id = 'clients'`, ...where])}`)[0]
          ?.total ?? 0));
  const next = offset + rows.length;
  return { rows, total, nextCursor: next < total ? `o:${next}` : null };
});

/** What of a client's contacts this viewer reads in Clients, over `ct`. */
const contactSeen = (sql: Sql, viewer: AvalonViewer) =>
  sql.and([
    ...(viewer._tag === "ownerLevel"
      ? []
      : viewer.people.map((person) => crmSeesAs(sql, person, "ct"))),
    keyedAs(sql, viewer, "ct"),
  ]);

/** The Clients filter as SQL over `c`, for the list and for the contacts at what it shows. */
export const partiesWhere = Effect.fn("AvalonCrm.partiesWhere")(function* (
  orgId: AvalonOrgId,
  input: {
    readonly kind?: AvalonPartyKind | undefined;
    readonly prospect?: true | undefined;
    readonly withoutProspects?: true | undefined;
    readonly owner?: AvalonWorkPrincipal | undefined;
    readonly active?: boolean | undefined;
    readonly text?: string | undefined;
    readonly source?: string | undefined;
    readonly tag?: string | undefined;
  },
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const spellings =
    input.tag === undefined ? undefined : yield* spellingsOf(orgId, input.tag, viewer);
  return [
    ...(viewer._tag === "ownerLevel"
      ? []
      : viewer.people.map((person) => crmSeesAs(sql, person, "c"))),
    keyedAs(sql, viewer, "c"),
    input.active === false ? sql`c.state != 'open'` : sql`c.state = 'open'`,
    ...(input.kind === undefined ? [] : [sql`c.category = ${input.kind}`]),
    ...(input.prospect === true ? [sql`c.category = 'prospect'`] : []),
    ...(input.withoutProspects === true ? [sql`c.category IS NOT 'prospect'`] : []),
    ...(input.owner === undefined
      ? []
      : [
          sql`c.owner_kind = ${input.owner._tag} AND c.owner_id = ${
            input.owner._tag === "person" ? input.owner.personId : input.owner.agentId
          }`,
        ]),
    ...(input.text === undefined || input.text.trim() === ""
      ? []
      : [
          sql`(instr(lower(c.title), ${input.text.trim().toLowerCase()}) > 0
            OR instr(lower(json_extract(c.fields_json, '$.nickname')), ${input.text.trim().toLowerCase()}) > 0
            OR EXISTS (SELECT 1 FROM avalon_records ct WHERE ct.org_id = c.org_id
              AND ct.register_id = 'contacts' AND ct.party_id = c.record_id AND ct.state = 'open'
              AND ${contactSeen(sql, viewer)}
              AND instr(lower(ct.title), ${input.text.trim().toLowerCase()}) > 0))`,
        ]),
    ...(input.source === undefined
      ? []
      : [sql`json_extract(c.fields_json, '$.source') = ${input.source.trim()}`]),
    ...(spellings === undefined
      ? []
      : [
          sql`(EXISTS (SELECT 1 FROM json_each(c.fields_json, '$.tags') t
              WHERE t.value IN ${sql.in(spellings)})
            OR EXISTS (SELECT 1 FROM avalon_records ct, json_each(ct.fields_json, '$.tags') t
              WHERE ct.org_id = c.org_id AND ct.register_id = 'contacts'
                AND ct.party_id = c.record_id AND ct.state = 'open' AND ${contactSeen(sql, viewer)}
                AND t.value IN ${sql.in(spellings)}))`,
        ]),
  ];
});

/** Projects: open by default, soonest target first, a page at a time. */
export const projects = Effect.fn("AvalonCrm.projects")(function* (
  orgId: AvalonOrgId,
  now: number,
  input: {
    readonly partyId?: string | undefined;
    readonly forTask?: boolean;
    readonly state?: AvalonProjectState | undefined;
    readonly text?: string | undefined;
    readonly person?: string | undefined;
    readonly campaign?: true | undefined;
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
    /** The whole list in one answer: each page counts everyone's work again. */
    readonly whole?: true | undefined;
  },
  /** Counting, for a person, only what they see. */
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const offset = yield* pageOf(input.cursor);
  const limit = input.whole === true ? -1 : Math.min(input.limit ?? 50, AVALON_RECORDS_PAGE_CAP);
  const where = [
    ...(viewer._tag === "ownerLevel"
      ? []
      : viewer.people.map((person) =>
          input.forTask === true
            ? projectOpensAs(sql, person, "p")
            : personSeesAs(sql, person, "p"),
        )),
    keyedAs(sql, viewer, "p"),
    sql`p.state = ${input.state ?? "open"}`,
    ...(input.partyId === undefined ? [] : [sql`p.party_id = ${input.partyId}`]),
    ...(input.campaign === true ? [sql`p.category = 'campaign'`] : []),
    ...(input.text === undefined || input.text.trim() === ""
      ? []
      : [sql`instr(lower(p.title), ${input.text.trim().toLowerCase()}) > 0`]),
    ...(input.person === undefined
      ? []
      : [
          sql`((p.owner_kind = 'person' AND p.owner_id = ${input.person})
            OR EXISTS (SELECT 1 FROM json_each(p.fields_json, '$.members') m
              WHERE m.value = 'person:' || ${input.person}))`,
        ]),
  ];
  const rows = yield* projectRowsWhere(orgId, now, where, "target", limit, offset, viewer);
  const total =
    rows[0]?.matching ??
    (offset === 0 && limit !== 0
      ? 0
      : ((yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM avalon_records p
            WHERE ${sql.and([sql`p.org_id = ${orgId}`, sql`p.register_id = 'projects'`, ...where])}`)[0]
          ?.total ?? 0));
  const next = offset + rows.length;
  return { rows: rows.map((row) => row.row), total, nextCursor: next < total ? `o:${next}` : null };
});

export const toContact = (row: RecordRow): AvalonContact => {
  const fields = parseFields(row.fieldsJson);
  const text = (key: string) => fieldText(fields, key) as AvalonContact["role"];
  return {
    recordId: AvalonRecordId.make(row.recordId),
    key: row.key,
    party: ref(row.partyId ?? "", row.partyKey ?? "", row.partyTitle ?? ""),
    name: titled(row.title),
    role: text("role"),
    email: text("email"),
    phone: text("phone"),
    emails: contactAll(fields, "email"),
    phones: contactAll(fields, "phone"),
    ...(fieldList(fields, "tags").length === 0
      ? {}
      : { tags: fieldList(fields, "tags").map(titled) }),
    ...(fields.billing === undefined ? {} : { billing: true as const }),
    notes: row.notes,
    active: row.state === "open",
    sensitive: row.sensitive === 1 || row.inheritedSensitive === 1,
    sensitiveFields: contactSensitive(sensitiveFields("contacts"), fields),
    rev: row.rev,
    updatedAt: iso(row.updatedAt),
  };
};

export const partyDetail = Effect.fn("AvalonCrm.partyDetail")(function* (
  row: RecordRow,
  now: number,
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const orgId = row.orgId as AvalonOrgId;
  const [counted] = yield* partyRowsWhere(
    orgId,
    now,
    [sql`c.record_id = ${row.recordId}`],
    "name",
    1,
    0,
    viewer,
  );
  const fields = parseFields(row.fieldsJson);
  return {
    ...counted!.row,
    notes: row.notes,
    terms: fieldText(fields, "terms"),
    address: fieldText(fields, "address"),
    gstin: fieldText(fields, "gstin"),
    ...(viewer._tag === "ownerLevel" ? { accountsForTax: accountsForTax(fields) } : {}),
    placeOfSupply: fieldText(fields, "placeOfSupply"),
    sensitiveFields: [...sensitiveFields("clients")],
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    closedAt: row.closedAt === null ? null : iso(row.closedAt),
    seq: yield* recordSeq(orgId, row.recordId),
  } satisfies AvalonPartyDetail;
});

export const projectDetail = Effect.fn("AvalonCrm.projectDetail")(function* (
  row: RecordRow,
  now: number,
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const orgId = row.orgId as AvalonOrgId;
  const [counted] = yield* projectRowsWhere(
    orgId,
    now,
    [sql`p.record_id = ${row.recordId}`],
    "target",
    1,
    0,
    viewer,
  );
  const fields = parseFields(row.fieldsJson);
  // Its price and terms, which the notes often carry, are money: only with the Money switch.
  const terms = yield* seesProjectTerms(orgId, viewer);
  const billing = terms ? fieldText(fields, "billing") : null;
  const value = terms ? fields.value : undefined;
  const day = (key: string) => {
    const text = fieldText(fields, key);
    return text !== null && isCalendarDay(text) ? text : null;
  };
  return {
    ...counted!.row,
    notes: terms ? row.notes : "",
    repos: [...fieldList(fields, "repos")],
    billing: AVALON_PROJECT_BILLING.find((kind) => kind === billing) ?? null,
    value: value !== undefined && isMoney(value) ? value : null,
    ...(viewer._tag === "ownerLevel" ? hourlyTerms(fields) : {}),
    startsOn: day("startsOn"),
    renewsOn: day("renewsOn"),
    noticeDays: noticeDaysOf(fieldText(fields, "noticeDays")),
    members: fieldList(fields, "members").flatMap((text) => {
      const who = principalOfText(text);
      return who === null ? [] : [who];
    }),
    // A campaign turned off keeps its audience for when it returns; its form shows the kept one.
    ...(row.category === "campaign" || fieldText(fields, "audience") !== null
      ? { audience: fieldText(fields, "audience") as AvalonProjectDetail["audience"] }
      : {}),
    healthBecause: counted!.because,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    closedAt: row.closedAt === null ? null : iso(row.closedAt),
    seq: yield* recordSeq(orgId, row.recordId),
  } satisfies AvalonProjectDetail;
});

const noticeDaysOf = (text: string | null) => {
  const days = text === null ? NaN : Number(text);
  return Number.isInteger(days) && days >= 1 ? days : null;
};

/** Deals at the clients and prospects that came from this campaign, as the viewer sees them. */
export const dealsFromCampaign = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  key: string,
  viewer: AvalonViewer,
) =>
  // Its client must be seen too; `crmSeenBy` reads `r`, which inside names the client.
  sql`r.party_id IN (SELECT r.record_id FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'clients'
      AND json_extract(r.fields_json, '$.source') = ${`${AVALON_CAMPAIGN_SOURCE}${key}`}
      AND ${crmSeenBy(sql, viewer)})`;
