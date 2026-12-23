import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import {
  KinAgentId,
  KinChatError,
  KinPersonId,
  KinRecordId,
  KinRepeatRule,
  type KinOrgId,
  type KinPartyKind,
  type KinRecord,
  type KinRecordCategory,
  type KinRecordDetail,
  type KinRecordLink,
  type KinRecordSide,
  type KinRecordState,
  type KinWorkActor,
  type KinWorkPrincipal,
  KinTrigger,
} from "@t3tools/contracts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { billedParty, billingClientFromProject } from "./billTo.ts";
import { fieldList, isBuiltIn, listNameOf, parseFields } from "./lists.ts";
import { DAY_MS } from "../durations.ts";
import { iso } from "../dayText.ts";
export { iso } from "../dayText.ts";

/** The plain rows behind `KinRecords`: reads and the shapes they decode into. No writes here. */

export type Principal = KinWorkPrincipal;

export type Actor = KinWorkActor;

export type RecordRow = {
  readonly listMoneyVisible?: number;
  readonly orgId: string;
  readonly recordId: string;
  readonly registerId: string;
  readonly key: string;
  readonly title: string;
  readonly state: KinRecordState;
  readonly waitingOnKind: "person" | "agent" | null;
  readonly waitingOnId: string | null;
  readonly ownerKind: "person" | "agent";
  readonly ownerId: string;
  readonly side: KinRecordSide;
  /** A Work category, or a client's kind. */
  readonly category: string | null;
  readonly dueAt: number | null;
  readonly dueAllDay: number;
  readonly sensitive: number;
  /** The owner shared it with the team (`teamView.ts`). */
  readonly teamShared: number;
  readonly confirmed: number;
  readonly notes: string;
  /** The person whose words the title and the notes are (`KinRecords` sets them on each write). */
  readonly titleBy: string | null;
  readonly notesBy: string | null;
  readonly rev: number;
  readonly sourceChatId: string | null;
  readonly sourceMessageId: string | null;
  readonly createdByKind: "person" | "agent" | "system";
  readonly createdById: string | null;
  readonly assignedBy: string | null;
  readonly assignedByAgent: string | null;
  readonly assignedAt: number | null;
  /** Who handed it back to its holder, and when, until it is given again or closed. */
  readonly handedBackKind: "person" | "agent" | null;
  readonly handedBackId: string | null;
  readonly handedBackAt: number | null;
  /** The person who marked it private, while it is (`teamView.ts`). */
  readonly markedBy: string | null;
  readonly originKey: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly closedAt: number | null;
  readonly partyId: string | null;
  readonly projectId: string | null;
  readonly repo: string | null;
  readonly fieldsJson: string;
  readonly working: number;
  readonly pullUrl: string | null;
  readonly partyKey: string | null;
  readonly partyTitle: string | null;
  readonly partyCategory: string | null;
  readonly projectKey: string | null;
  readonly projectTitle: string | null;
  /** Its client, its project or its project's client is labelled sensitive. */
  readonly inheritedSensitive: number;
  readonly amountMinor: number | null;
  readonly currency: string | null;
  readonly dateAt: number | null;
  readonly dateAllDay: number;
  readonly repeatJson: string | null;
  /** A task's checklist (`stepsOf`), and whether someone marked it urgent. */
  readonly stepsJson: string | null;
  readonly urgent: number | null;
  /** Payments not voided, in its own currency. */
  readonly paid: number;
  readonly credited?: number;
  /** Of `paid`, tax withheld or a credit note, rather than cash paid in. */
  readonly withheld: number;
  /** Its list's entries are paid over time: Invoices, or a list whose definition says so. */
  readonly takesPayments: number;
  /** An issued invoice's due as its reader may know it (`invoiceDayColumns`); Money's list only. */
  readonly invoiceDueAt?: number | null;
  /** A paid invoice's last payment day, not voided nor a credit; Money's list only. */
  readonly paidOn?: string | null;
};

export const ownerOnly = new KinChatError({
  reason: "not_allowed",
  message: REFUSAL_WORDS.ownerOnlyWork,
});

export const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Work is unavailable right now. Try again.",
});

export const notFound = (key: string) =>
  new KinChatError({ reason: "not_found", message: `No entry ${key.slice(0, 40)} in Work.` });

const isChatError = Schema.is(KinChatError);

/** A Work read or write that failed for any reason but a refusal: logged, and "unavailable". */
export function workFailure<A, E extends { readonly _tag: string }, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, KinChatError, R> {
  return effect.pipe(
    Effect.tapError((error) =>
      isChatError(error)
        ? Effect.void
        : Effect.logWarning("Kin Work failed", { errorTag: error._tag }),
    ),
    Effect.mapError((error) => (isChatError(error) ? error : unavailable)),
  );
}

export const mistakenPromise = (sql: SqlClient.SqlClient) =>
  sql`(r.register_id = 'work' AND r.state = 'dropped' AND json_extract(r.fields_json, '$.mistaken') IS 'yes')`;

export const isClosed = (state: KinRecordState) => state === "done" || state === "dropped";

export const principal = (kind: string | null, id: string | null): Principal | null =>
  id === null
    ? null
    : kind === "person"
      ? { _tag: "person", personId: KinPersonId.make(id) }
      : kind === "agent"
        ? { _tag: "agent", agentId: KinAgentId.make(id) }
        : null;

export const principalId = (who: Principal) => (who._tag === "person" ? who.personId : who.agentId);

export const samePrincipal = (left: Principal | null, right: Principal | null) =>
  left === null || right === null
    ? left === right
    : left._tag === right._tag && principalId(left) === principalId(right);

export const actorOf = (kind: string, id: string | null): Actor =>
  kind === "system" ? { _tag: "system" } : (principal(kind, id) ?? { _tag: "system" });

/** Lists whose entries are private only by their own label: a task never inherits one. */
export const OWN_LABEL_LISTS = ["work", "milestones"] as const;

/** `r` is a promise (`promises.ts`): an obligation sitting on a deal, `d`. */
const promiseOn = (
  sql: SqlClient.SqlClient,
  deal: Statement.Fragment,
) => sql`(r.register_id = 'work'
  AND r.category = 'obligation' AND EXISTS (SELECT 1 FROM kin_record_links dl
    JOIN kin_records d ON d.org_id = dl.org_id AND d.record_id = dl.target
    WHERE dl.org_id = r.org_id AND dl.record_id = r.record_id AND dl.kind = 'record'
      AND d.register_id = 'deals' AND ${deal}))`;

/**
 * The entry `r` was made from: a receipt's invoice, through the payment its `tie` stored
 * (`gendocs/receipts.ts`, the only writer of `$.payment`). Null for anything else.
 */
const madeFrom = (sql: SqlClient.SqlClient) => sql`(CASE WHEN r.register_id = 'receipts' THEN
    (SELECT pay.record_id FROM kin_record_payments pay WHERE pay.org_id = r.org_id
      AND pay.payment_id = json_extract(r.fields_json, '$.payment')) END)`;

/**
 * A promise on a deal kept private, or on any deal while Deals (or Clients, which holds it) is off
 * (`KinShell.sectionOn`): it is as hidden as its deal.
 */
const promiseOnHiddenDeal = (sql: SqlClient.SqlClient, shell: boolean) =>
  promiseOn(
    sql,
    shell
      ? sql`(d.sensitive = 1 OR EXISTS (SELECT 1 FROM kin_company_shell sh, json_each(sh.shell_json) j
      WHERE sh.org_id = r.org_id AND json_extract(j.value, '$.id') IN ('deals', 'clients')
        AND json_extract(j.value, '$.on') = 0))`
      : sql`d.sensitive = 1`,
  );

/**
 * Whether `r`'s client, its project or its project's client is labelled sensitive, or its deal; for
 * an entry made from another (`madeFrom`), that entry's client, project or project's client too.
 */
const parentLabelled = (sql: SqlClient.SqlClient, shell = true) => sql`(EXISTS (SELECT 1
    FROM kin_records s
    WHERE s.org_id = r.org_id AND s.sensitive = 1 AND s.record_id IN (r.party_id, r.project_id,
      (SELECT p.party_id FROM kin_records p WHERE p.org_id = r.org_id AND p.record_id = r.project_id),
      (SELECT f.party_id FROM kin_records f WHERE f.org_id = r.org_id AND f.record_id = ${madeFrom(sql)}),
      (SELECT f.project_id FROM kin_records f WHERE f.org_id = r.org_id AND f.record_id = ${madeFrom(sql)}),
      (SELECT fp.party_id FROM kin_records f JOIN kin_records fp
        ON fp.org_id = f.org_id AND fp.record_id = f.project_id
        WHERE f.org_id = r.org_id AND f.record_id = ${madeFrom(sql)})))
  OR ${promiseOnHiddenDeal(sql, shell)})`;

/**
 * Whether `r` inherits a label from its client or project (design 4.9), or a promise from its deal.
 * Other tasks and milestones are private only when marked so themselves.
 */
export const inheritedSensitive = (sql: SqlClient.SqlClient, shell = true) =>
  sql`((r.register_id NOT IN ${sql.in(OWN_LABEL_LISTS)} AND ${parentLabelled(sql, shell)})
    OR ${promiseOnHiddenDeal(sql, shell)})`;

/** `r`'s own label or one it inherits: the one check every screen and Kin agent uses. */
export const sensitiveNow = (sql: SqlClient.SqlClient) =>
  sql`(r.sensitive = 1 OR ${inheritedSensitive(sql)})`;

/**
 * Doc `r`'s file in Files, or a folder above it, is kept to the owners (`files/visibility.ts`
 * `reachOf`): it reads as labelled to an agent's turn and a coding-agent key, as Docs' own label does.
 */
export const filesKeptToOwners = (sql: SqlClient.SqlClient) =>
  // oxlint-disable-next-line t3code/kin-file-reads -- a doc's label in Files, which only narrows who reads it.
  sql`(r.register_id = 'docs' AND EXISTS (SELECT 1 FROM kin_files kf JOIN kin_files kn
    ON kn.org_id = kf.org_id AND kn.file_id IN (
      SELECT value FROM json_each(kf.chain_json) UNION ALL SELECT kf.file_id)
    WHERE kf.org_id = r.org_id AND kf.record_id = r.record_id
      AND (kn.audience = 'owners' OR kn.owners_only = 1)))`;

/**
 * What a coding-agent key never reaches: `r`'s own label, or its client's, project's or project's
 * client's, tasks included. Screens and Kin's own agents keep `sensitiveNow`.
 */
export const keySensitive = (sql: SqlClient.SqlClient) =>
  sql`(r.sensitive = 1 OR ${parentLabelled(sql)})`;

/**
 * A label a person put on `alias` on purpose: one on an entry of a list with no default label, or
 * one recorded as theirs (`marked_by_person_id`) where the list labels every entry when it is made.
 */
const chosenLabel = (sql: SqlClient.SqlClient, alias: string) =>
  sql`(${sql(alias)}.sensitive = 1 AND (${sql(alias)}.marked_by_person_id IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM kin_registers g WHERE g.org_id = ${sql(alias)}.org_id
      AND g.register_id = ${sql(alias)}.register_id AND g.built_in = 0
      AND json_extract(g.definition_json, '$.sensitive') = 1)))`;

/**
 * For key tools with a separate privacy filter: a label a person chose for `r` or its source,
 * or any label on its client, project or project's client (or theirs).
 * A list's own default label is no person's choice; Money's permission gates those lists.
 */
export const keyWithheld = (sql: SqlClient.SqlClient) =>
  sql`(${chosenLabel(sql, "r")} OR ${parentLabelled(sql)} OR ${filesKeptToOwners(sql)}
    OR EXISTS (SELECT 1 FROM kin_records f
      WHERE f.org_id = r.org_id AND f.record_id = ${madeFrom(sql)} AND ${chosenLabel(sql, "f")}))`;

/**
 * Whether an entry is sensitive now: its own label, or its client's, project's or project's
 * client's. Reads through the caller's transaction; `undefined` when the org has no such entry.
 */
export const effectivelySensitive = Effect.fn("KinRecords.effectivelySensitive")(function* (
  orgId: KinOrgId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ sensitive: number }>`SELECT ${sensitiveNow(sql)} AS sensitive
    FROM kin_records r WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}`;
  return row === undefined ? undefined : row.sensitive === 1;
});

/** Whether `r`'s list is paid over time, as `registers.ts` reads a definition. */
const takesPayments = (sql: SqlClient.SqlClient) =>
  sql`(r.register_id = 'invoices' OR EXISTS (SELECT 1 FROM kin_registers g
    WHERE g.org_id = r.org_id AND g.register_id = r.register_id AND g.built_in = 0
      AND json_extract(g.definition_json, '$.payments') = 1))`;

/**
 * A suggestion: an entry nobody with the right has kept, whatever it holds now. Its money is owed,
 * due, received or spent nowhere until the owner or a co-owner keeps it; as work or a date it is
 * still there. `KinRecords` alone decides the flag (`keepsAsked`).
 */
export const isSuggestion = (row: { readonly confirmed: number }) => row.confirmed === 0;

/** `isSuggestion` in SQL, for an entry `r`: true for one that was kept. */
export const keptEntry = (sql: SqlClient.SqlClient) => sql`r.confirmed = 1`;

/** The one refusal for anything done to a suggestion before it is kept, whoever asks. */
export const stillSuggestion = (key: string) =>
  `${key} is still a suggestion: the owner or a co-owner hasn't kept it. They keep it with Keep on its page, or by asking you to keep it themselves. Nothing changed.`;

/**
 * The one rule for what a figure, a chart or a file counts: an entry `r` that isn't void, dropped
 * or undone, unless the filter it answers names dropped entries itself, and isn't a suggestion.
 * Every query that adds up or exports amounts uses it or `countedPayment`; `counted.test.ts` finds
 * one that doesn't.
 */
export const countedEntry = (
  sql: SqlClient.SqlClient,
  asked?: ReadonlyArray<KinRecordState> | undefined,
) =>
  asked?.includes("dropped") === true
    ? keptEntry(sql)
    : sql`r.state <> 'dropped' AND ${keptEntry(sql)}`;

/** A payment `p` not taken back, on an entry `r` that counts. */
export const countedPayment = (sql: SqlClient.SqlClient) =>
  sql`p.voided_at IS NULL AND ${countedEntry(sql)}`;

/** `termsDays` in SQL, for the forms its test names; null where it finds no days. */
const termsDaysSql = (sql: SqlClient.SqlClient, terms: Statement.Fragment) => sql`(
  SELECT CASE WHEN days BETWEEN 0 AND 365 THEN days END FROM (
    SELECT CASE
      WHEN net > 0 AND (day = 0 OR net < day) AND afterNet GLOB '[0-9]*'
        THEN CAST(substr(afterNet, 1, 3) AS INTEGER)
      WHEN day > 0 AND (substr(x, day + 3) = '' OR substr(x, day + 3) GLOB '[^a-z0-9_]*'
          OR substr(x, day + 3) = 's' OR substr(x, day + 3) GLOB 's[^a-z0-9_]*')
        THEN CASE
          WHEN substr(beforeDay, -3) GLOB '[0-9][0-9][0-9]' THEN CAST(substr(beforeDay, -3) AS INTEGER)
          WHEN substr(beforeDay, -2) GLOB '[0-9][0-9]' THEN CAST(substr(beforeDay, -2) AS INTEGER)
          WHEN substr(beforeDay, -1) GLOB '[0-9]' THEN CAST(substr(beforeDay, -1) AS INTEGER)
        END
    END AS days FROM (
      SELECT x, net, day, ltrim(substr(x, net + 3), ' ' || char(9, 10, 13)) AS afterNet,
        rtrim(substr(x, 1, day - 1), ' -' || char(9, 10, 13)) AS beforeDay
      FROM (SELECT x, instr(x, 'net') AS net, instr(x, 'day') AS day
        FROM (SELECT lower(${terms}) AS x)))))`;

/**
 * When an issued invoice `r` falls due: its due date, else its issue day plus its client's terms
 * in days, else never (null), as an invoice with no due date and no terms isn't due at once.
 * Overdue is past it, the same in the pulse, Money, the client page and every brief.
 */
export const invoiceDue = (sql: SqlClient.SqlClient) => sql`COALESCE(r.due_at,
  r.date_at + ${DAY_MS} * ${termsDaysSql(
    sql,
    sql`(SELECT json_extract(c.fields_json, '$.terms') FROM kin_records c
      WHERE c.org_id = r.org_id AND c.register_id = 'clients' AND c.record_id = ${billingClientFromProject(
        sql,
        sql`(SELECT p.party_id FROM kin_records p WHERE p.org_id = r.org_id AND p.record_id = r.project_id)`,
      )})`,
  )})`;

/**
 * Issued invoices still owed, oldest due first: counted, issued (waiting), with an amount and a
 * balance after payments not taken back. Overdue is past `invoiceDue`. What a client owes, the
 * Money tab and the weekly brief all read owed money here; the pulse chases on the same rows.
 */
export const owedInvoices = Effect.fn("KinRecordRows.owedInvoices")(function* (input: {
  readonly orgId: KinOrgId;
  readonly now: number;
  readonly partyId?: string | undefined;
  /** A viewer filter over `r`, such as `viewSees`; the company's own figures with none. */
  readonly seen?: Statement.Fragment | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    recordId: string;
    key: string;
    title: string;
    partyId: string | null;
    partyKey: string | null;
    partyTitle: string | null;
    fieldsJson: string | null;
    minor: number;
    currency: string;
    paid: number;
    dueAt: number | null;
    number: unknown;
  }>`SELECT r.record_id AS "recordId", r.key, r.title, r.party_id AS "partyId",
      CASE WHEN pa.record_id IS NULL THEN r.fields_json END AS "fieldsJson",
      pa.key AS "partyKey", pa.title AS "partyTitle", r.amount_minor AS minor, r.currency,
      (SELECT COALESCE(SUM(p.amount_minor), 0) FROM kin_record_payments p
        WHERE p.org_id = r.org_id AND p.record_id = r.record_id AND p.voided_at IS NULL) AS paid,
      ${invoiceDue(sql)} AS "dueAt", json_extract(r.fields_json, '$.number') AS number
    FROM kin_records r
    LEFT JOIN kin_records pa ON pa.org_id = r.org_id AND pa.record_id = r.party_id
    WHERE r.org_id = ${input.orgId} AND r.register_id = 'invoices' AND ${countedEntry(sql)}
      AND r.state = 'waiting' AND r.amount_minor IS NOT NULL
      ${input.partyId === undefined ? sql`` : sql`AND r.party_id = ${input.partyId}`}
      ${input.seen === undefined ? sql`` : sql`AND ${input.seen}`}
    ORDER BY r.due_at, r.key`;
  const zone = yield* ownerZone(input.orgId);
  return rows
    .map(({ fieldsJson, ...row }) => {
      const billTo =
        fieldsJson === null
          ? undefined
          : billedParty({ registerId: "invoices", fieldsJson }, undefined)?.name;
      const overdue = row.dueAt !== null && row.dueAt < input.now;
      return {
        ...row,
        ...(billTo === undefined ? {} : { billTo }),
        balance: { minor: row.minor - row.paid, currency: row.currency },
        overdue,
        daysOverdue: overdue ? daysOverdue(row.dueAt!, input.now, zone) : 0,
      };
    })
    .filter((row) => row.balance.minor > 0);
});

/**
 * The columns every read selects, with the derived ones: an old worker run, the last PR, the client
 * and project as they are now, and the label they lend it. Joins stay inside the entry's org.
 */
/** `shell` false reads labels alone, as `labelledNow` does for the pulse. */
export const selectRecords = (sql: SqlClient.SqlClient, extra = sql``, shell = true) => sql`
  SELECT r.org_id AS "orgId", r.record_id AS "recordId", r.register_id AS "registerId", r.key,
    r.title, r.state,
    r.waiting_on_kind AS "waitingOnKind", r.waiting_on_id AS "waitingOnId",
    r.owner_kind AS "ownerKind", r.owner_id AS "ownerId", r.side, r.category,
    r.due_at AS "dueAt", r.due_all_day AS "dueAllDay", r.sensitive, r.team_shared AS "teamShared",
    r.confirmed, r.notes, r.title_by AS "titleBy", r.notes_by AS "notesBy", r.rev,
    r.source_chat_id AS "sourceChatId", r.source_message_id AS "sourceMessageId",
    r.created_by_kind AS "createdByKind", r.created_by_id AS "createdById",
    r.assigned_by_person_id AS "assignedBy", r.assigned_by_agent_id AS "assignedByAgent",
    r.assigned_at AS "assignedAt", r.marked_by_person_id AS "markedBy",
    r.handed_back_kind AS "handedBackKind", r.handed_back_id AS "handedBackId",
    r.handed_back_at AS "handedBackAt",
    r.origin_key AS "originKey", r.created_at AS "createdAt", r.updated_at AS "updatedAt",
    r.closed_at AS "closedAt", r.party_id AS "partyId", r.project_id AS "projectId", r.repo,
    r.fields_json AS "fieldsJson",
    r.amount_minor AS "amountMinor", r.currency, r.date_at AS "dateAt",
    r.date_all_day AS "dateAllDay", r.repeat_json AS "repeatJson",
    r.steps_json AS "stepsJson", r.urgent,
    (SELECT COALESCE(SUM(p.amount_minor), 0) FROM kin_record_payments p
      WHERE p.org_id = r.org_id AND p.record_id = r.record_id AND p.voided_at IS NULL) AS paid,
    (SELECT COALESCE(SUM(p.amount_minor), 0) FROM kin_record_payments p
      WHERE p.org_id = r.org_id AND p.record_id = r.record_id AND p.voided_at IS NULL
        AND p.withheld = 1) AS withheld,
    (SELECT COALESCE(SUM(p.amount_minor), 0) FROM kin_record_payments p
      WHERE p.org_id = r.org_id AND p.record_id = r.record_id AND p.voided_at IS NULL
        AND p.withheld = 1 AND p.origin_key LIKE 'credit_note:%') AS credited,
    ${takesPayments(sql)} AS "takesPayments",
    pa.key AS "partyKey", pa.title AS "partyTitle", pa.category AS "partyCategory",
    pj.key AS "projectKey",
    pj.title AS "projectTitle",
    (${inheritedSensitive(sql, shell)} OR ${filesKeptToOwners(sql)}) AS "inheritedSensitive",
    EXISTS (SELECT 1 FROM kin_record_links l JOIN kin_workers k
        ON k.org_id = l.org_id AND k.worker_id = l.target
      WHERE l.org_id = r.org_id AND l.record_id = r.record_id AND l.kind = 'worker'
        AND k.ended_at IS NULL) AS working,
    (SELECT l.target FROM kin_record_links l WHERE l.org_id = r.org_id
      AND l.record_id = r.record_id AND l.kind = 'pull_request'
      ORDER BY l.created_at DESC, l.target LIMIT 1) AS "pullUrl"${extra}
  FROM kin_records r
  LEFT JOIN kin_records pa ON pa.org_id = r.org_id AND pa.record_id = r.party_id
  LEFT JOIN kin_records pj ON pj.org_id = r.org_id AND pj.record_id = r.project_id`;

export const byKey = Effect.fn("KinRecords.byKey")(function* (orgId: KinOrgId, key: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<RecordRow>`${selectRecords(sql)}
    WHERE r.org_id = ${orgId} AND r.key = ${key} ORDER BY r.record_id`;
  return row;
});

export const byId = Effect.fn("KinRecords.byId")(function* (orgId: KinOrgId, recordId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<RecordRow>`${selectRecords(sql)}
    WHERE r.org_id = ${orgId} AND r.record_id = ${recordId} ORDER BY r.record_id`;
  return row;
});

const pullNumber = (url: string) => {
  const found = /\/pull\/(\d+)(?:[/?#]|$)/.exec(url)?.[1];
  return found === undefined ? undefined : Number.parseInt(found, 10);
};

const WORK_CATEGORIES: ReadonlyArray<string> = ["task", "issue", "obligation"];

/** A client's category says whether it is one we sell to or buy from. */
export const partyKind = (category: string | null): KinPartyKind =>
  category === "vendor" ? "vendor" : "client";

const refOf = (recordId: string | null, key: string | null, title: string | null) =>
  recordId === null || key === null || title === null
    ? undefined
    : { recordId: KinRecordId.make(recordId), key, title: title as KinRecord["title"] };

/**
 * Whether an entry is late at `now`. In Money's own invoice list (`invoiceDayColumns`) an invoice
 * is as Overdue counts it (`overdueInvoice`): issued, kept, a balance left, past its due as the
 * reader may know it. A draft is owed by nobody. Every other read keeps its own due date's rule.
 */
const lateAt = (row: RecordRow, now: number) => {
  if (row.registerId !== "invoices" || row.invoiceDueAt === undefined)
    return row.dueAt !== null && row.dueAt < now && !isClosed(row.state);
  return (
    row.state === "waiting" &&
    row.confirmed === 1 &&
    row.amountMinor !== null &&
    row.amountMinor > row.paid &&
    row.invoiceDueAt !== null &&
    row.invoiceDueAt < now
  );
};

export const toRecord = (row: RecordRow, now: number, showMoney = true): KinRecord => {
  const number = row.pullUrl === null ? undefined : pullNumber(row.pullUrl);
  const ref = refOf(row.partyId, row.partyKey, row.partyTitle);
  const party = ref === undefined ? undefined : { ...ref, kind: partyKind(row.partyCategory) };
  const project = refOf(row.projectId, row.projectKey, row.projectTitle);
  return {
    recordId: KinRecordId.make(row.recordId),
    orgId: row.orgId as KinOrgId,
    key: row.key,
    title: row.title as KinRecord["title"],
    state: row.state,
    ...(row.registerId === "work" &&
    row.state === "dropped" &&
    parseFields(row.fieldsJson).mistaken === "yes"
      ? { mistaken: true as const }
      : {}),
    waitingOn: row.state === "waiting" ? principal(row.waitingOnKind, row.waitingOnId) : null,
    owner: principal(row.ownerKind, row.ownerId) ?? {
      _tag: "agent",
      agentId: KinAgentId.make(row.ownerId),
    },
    category:
      row.category !== null && WORK_CATEGORIES.includes(row.category)
        ? (row.category as KinRecordCategory)
        : null,
    side: row.side,
    dueAt: row.dueAt === null ? null : iso(row.dueAt),
    dueAllDay: row.dueAllDay === 1,
    late: lateAt(row, now),
    confirmed: row.confirmed === 1,
    sensitive: row.sensitive === 1,
    working: row.working === 1,
    pullRequest: row.pullUrl === null || number === undefined ? null : { url: row.pullUrl, number },
    rev: row.rev,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    closedAt: row.closedAt === null ? null : iso(row.closedAt),
    ...(party === undefined ? {} : { party }),
    ...(project === undefined ? {} : { project }),
    ...(row.repo === null ? {} : { repo: row.repo }),
    ...(row.inheritedSensitive === 1 ? { sensitiveInherited: true as const } : {}),
    ...(row.teamShared === 1 ? { shared: true as const } : {}),
    ...givenOf(row),
    ...handedBackOf(row),
    ...(row.sensitive === 1 && row.markedBy !== null
      ? { markedBy: KinPersonId.make(row.markedBy) }
      : {}),
    ...moneyOf(row, showMoney),
    ...listNameOf(row.registerId),
    ...stepsCount(row),
    ...(row.registerId === "work" && row.urgent === 1 ? { urgent: true as const } : {}),
    ...alsoOnShown(row),
  };
};

/** `person:<id>` or `agent:<id>`, as a list of people in an entry's fields stores one. */
export const storedPrincipal = (text: string) => {
  const at = text.indexOf(":");
  return at < 1 || at === text.length - 1 ? null : principal(text.slice(0, at), text.slice(at + 1));
};

/** Who is on a task besides its holder (`fields.alsoOn`), in the order they were put on it. */
const alsoOnOf = (row: Pick<RecordRow, "registerId" | "fieldsJson">) => {
  if (row.registerId !== "work" || !row.fieldsJson.includes('"alsoOn"')) return [];
  return fieldList(parseFields(row.fieldsJson), "alsoOn").flatMap((text) => {
    const who = storedPrincipal(text);
    return who === null ? [] : [who];
  });
};

const alsoOnShown = (row: RecordRow) => {
  const alsoOn = alsoOnOf(row);
  return alsoOn.length === 0 ? {} : { alsoOn };
};

/** A task's steps as stored: in order, each its words and whether it is ticked. */
const StepsJson = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ title: Schema.String, done: Schema.Boolean })),
);

const decodeSteps = Schema.decodeUnknownOption(StepsJson);

export const encodeSteps = Schema.encodeEffect(StepsJson);

export const stepsOf = (row: Pick<RecordRow, "registerId" | "stepsJson">) =>
  row.registerId !== "work" || row.stepsJson === null
    ? []
    : Option.getOrElse(decodeSteps(row.stepsJson), () => []);

const stepsCount = (row: RecordRow) => {
  const steps = stepsOf(row);
  return steps.length === 0
    ? {}
    : { steps: { done: steps.filter((step) => step.done).length, of: steps.length } };
};

/** How a checklist reads in a task's history: "Wireframe (done), Review with Zoya". */
export const shownSteps = (steps: ReadonlyArray<{ title: string; done: boolean }>) =>
  steps.length === 0
    ? null
    : steps.map((step) => (step.done ? `${step.title} (done)` : step.title)).join(", ");

/** Who gave a task to whoever holds it now, when that is someone else. */
const givenOf = (row: RecordRow): { readonly givenBy?: KinWorkPrincipal } => {
  if (row.registerId !== "work") return {};
  const by: KinWorkPrincipal | null =
    row.assignedBy !== null
      ? { _tag: "person", personId: KinPersonId.make(row.assignedBy) }
      : row.assignedByAgent !== null
        ? { _tag: "agent", agentId: KinAgentId.make(row.assignedByAgent) }
        : null;
  return by === null ||
    (by._tag === row.ownerKind && (by._tag === "person" ? by.personId : by.agentId) === row.ownerId)
    ? {}
    : { givenBy: by };
};

const handedBackOf = (row: RecordRow) => {
  if (
    row.registerId !== "work" ||
    isClosed(row.state) ||
    row.handedBackAt === null ||
    row.handedBackId === null
  )
    return {};
  const by: KinWorkPrincipal =
    row.handedBackKind === "agent"
      ? { _tag: "agent", agentId: KinAgentId.make(row.handedBackId) }
      : { _tag: "person", personId: KinPersonId.make(row.handedBackId) };
  return { handedBack: { by, at: iso(row.handedBackAt) } };
};

/** Its amount, own date and repeat; in a defined list, the list, its category and a balance. */
const moneyOf = (row: RecordRow, showMoney: boolean) => {
  const amount = showMoney ? amountOf(row) : undefined;
  const repeat = repeatOf(row.repeatJson);
  const tds = row.withheld - (row.credited ?? 0);
  return {
    ...(isBuiltIn(row.registerId) ? {} : { list: row.registerId }),
    ...(row.category === null || isBuiltIn(row.registerId) ? {} : { listCategory: row.category }),
    ...(amount === undefined ? {} : { amount }),
    ...(row.dateAt === null ? {} : { dateAt: iso(row.dateAt), dateAllDay: row.dateAllDay === 1 }),
    ...(repeat === undefined ? {} : { repeat: repeat.rule }),
    // A suggestion owes and has received nothing yet; its old payments are only history.
    ...(amount === undefined || row.takesPayments !== 1 || isSuggestion(row)
      ? {}
      : {
          balance: { minor: Math.max(amount.minor - row.paid, 0), currency: amount.currency },
          received: { minor: row.paid - row.withheld, currency: amount.currency },
          ...(tds === 0 ? {} : { tdsDeducted: { minor: tds, currency: amount.currency } }),
        }),
  };
};

export const amountOf = (row: RecordRow) =>
  row.amountMinor === null || row.currency === null
    ? undefined
    : { minor: row.amountMinor, currency: row.currency };

// Only a clock moved through a daylight gap needs a reminder of its original time.
const RepeatClock = Schema.Struct({ hour: Schema.Int, minute: Schema.Int, second: Schema.Int });

/** A repeat rule as stored, with the day of the month each date keeps. */
export const StoredRepeat = Schema.Struct({
  rule: KinRepeatRule,
  dueDay: Schema.optional(Schema.Int),
  dateDay: Schema.optional(Schema.Int),
  dueClock: Schema.optional(RepeatClock),
  dateClock: Schema.optional(RepeatClock),
});

export type StoredRepeat = typeof StoredRepeat.Type;

const RepeatJson = Schema.fromJsonString(StoredRepeat);

const decodeRepeat = Schema.decodeUnknownOption(RepeatJson);

export const encodeRepeat = Schema.encodeEffect(RepeatJson);

export const repeatOf = (json: string | null) =>
  json === null ? undefined : Option.getOrUndefined(decodeRepeat(json));

/**
 * Whether an invoice is issued: kept, and numbered as printed or by Kin's issue. The one test
 * for both the write guard and the invoice-amount card: its amount changes only on that card.
 */
export const issuedInvoice = Effect.fn("KinRecords.issuedInvoice")(function* (
  orgId: KinOrgId,
  row: {
    readonly recordId: string;
    readonly registerId: string;
    readonly confirmed: number;
    readonly fieldsJson: string;
  },
) {
  if (row.registerId !== "invoices" || isSuggestion(row)) return false;
  if (numberText(parseFields(row.fieldsJson).number) !== undefined) return true;
  const sql = yield* SqlClient.SqlClient;
  const issued = yield* sql`SELECT 1 FROM kin_issued_numbers
    WHERE org_id = ${orgId} AND record_id = ${row.recordId} LIMIT 1`;
  return issued.length > 0;
});

const numberText = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

/** An entry's issued number from its `$.number` field, as an optional `number` to spread. */
export const issuedNumber = (value: unknown) => {
  const number = numberText(value);
  return number === undefined ? {} : { number };
};

/**
 * An entry as text agents read names it: its issued number, as people see it, then the key its
 * tools take, "INV/26-27/004 (INV-1)"; the key alone until it has one.
 */
export const recordName = (key: string, number: unknown) => {
  const issued = numberText(number);
  return issued === undefined ? key : `${issued} (${key})`;
};

export type FieldChange = {
  readonly field: string;
  readonly from: string | null;
  readonly to: string | null;
  /** What `from` and `to` read as at the change, such as a deal's stage names for their ids. */
  readonly names?: { readonly from: string | null; readonly to: string | null };
};

export const parseChanges = (json: string): ReadonlyArray<FieldChange> => {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as ReadonlyArray<FieldChange>) : [];
  } catch {
    return [];
  }
};

/**
 * Who wrote an entry's title and notes up to change `upTo`, newest first, and who made the entry
 * those words began on. A repeat's next occurrence (`spawnNext`) is made by Kin with the words of
 * the one it follows, so its words are that one's, as they were when it was made.
 */
export const wordsOf = Effect.fn("KinRecords.wordsOf")(function* (
  orgId: KinOrgId,
  recordId: string,
  upTo: number = Number.MAX_SAFE_INTEGER,
) {
  const sql = yield* SqlClient.SqlClient;
  const copied = sql`r.created_by_kind = 'system' AND r.origin_key LIKE 'repeat:%'`;
  const chain = sql`WITH RECURSIVE chain(record_id, bound) AS (
      SELECT ${recordId}, ${upTo}
      UNION
      SELECT substr(r.origin_key, 8), (SELECT MIN(c.seq) FROM kin_record_changes c
          WHERE c.org_id = ${orgId} AND c.record_id = chain.record_id)
        FROM chain JOIN kin_records r ON r.org_id = ${orgId} AND r.record_id = chain.record_id
        WHERE ${copied})`;
  const writers = yield* sql<{
    actorKind: string;
    actorId: string | null;
    coding: number;
    notes: number;
  }>`${chain} SELECT c.actor_kind AS "actorKind", c.actor_id AS "actorId",
      c.coding_agent_key IS NOT NULL AS coding,
      EXISTS (SELECT 1 FROM json_each(c.fields_json) f
        WHERE json_extract(f.value, '$.field') = 'notes') AS notes
    FROM chain JOIN kin_records r ON r.org_id = ${orgId} AND r.record_id = chain.record_id
    JOIN kin_record_changes c ON c.org_id = r.org_id AND c.record_id = r.record_id
      AND c.seq <= chain.bound
    WHERE EXISTS (SELECT 1 FROM json_each(c.fields_json) f
        WHERE json_extract(f.value, '$.field') IN ('title', 'notes'))
      AND NOT (c.kind = 'created' AND ${copied})
    ORDER BY c.seq DESC`;
  const [madeBy] = yield* sql<{ kind: string; id: string | null }>`${chain}
    SELECT r.created_by_kind AS kind, r.created_by_id AS id
    FROM chain JOIN kin_records r ON r.org_id = ${orgId} AND r.record_id = chain.record_id
    WHERE NOT (${copied}) ORDER BY r.created_at LIMIT 1`;
  return { writers, madeBy };
});

/**
 * A record's chat links as `personId` may follow them, by the rule a chat opens by (an active
 * member). A chat they can't open keeps no id or label, only the
 * agent it was with; a source in one is not theirs.
 */
export const chatLinksFor = Effect.fn("KinRecords.chatLinksFor")(function* <
  A extends {
    readonly links: ReadonlyArray<KinRecordLink>;
    readonly source?: KinRecordDetail["source"];
  },
>(orgId: KinOrgId, personId: KinPersonId, detail: A) {
  const chatIds = [
    ...new Set([
      ...detail.links.flatMap((link) =>
        link.kind === "message" && link.chatId !== null ? [link.chatId] : [],
      ),
      ...(detail.source?.chatId == null ? [] : [detail.source.chatId]),
    ]),
  ];
  if (chatIds.length === 0) return detail;
  const sql = yield* SqlClient.SqlClient;
  // `me` binds the reader once, so the owner-level rule reads trusted column names.
  const rows = yield* sql<{ chatId: string; open: number; agent: string | null }>`
    SELECT c.chat_id AS "chatId",
      EXISTS (SELECT 1 FROM kin_chat_members m WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.principal_kind = 'person' AND m.person_id = me.person_id AND m.left_at IS NULL) AS open,
      (SELECT CASE WHEN COUNT(DISTINCT a.agent_id) = 1 THEN MIN(a.display_name) END
        FROM kin_chat_members m JOIN kin_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
        WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id AND m.principal_kind = 'agent') AS agent
    FROM kin_chats c, (SELECT ${orgId} AS org_id, ${personId} AS person_id) me
    WHERE c.org_id = ${orgId} AND c.chat_id IN ${sql.in(chatIds)}
    ORDER BY c.chat_id`;
  const chats = new Map(rows.map((row) => [row.chatId, row]));
  const opens = (chatId: string) => chats.get(chatId)?.open === 1;
  return {
    ...detail,
    links: detail.links.map((link): KinRecordLink =>
      link.kind !== "message" || link.chatId === null || opens(link.chatId)
        ? link
        : {
            ...link,
            chatId: null,
            label: null,
            closedChat: { agent: chats.get(link.chatId)?.agent ?? null },
          },
    ),
    ...(detail.source?.chatId == null || opens(detail.source.chatId)
      ? {}
      : { source: { chatId: null, messageId: null } }),
  };
});

const decodeOwnerZone = Schema.decodeUnknownOption(KinTrigger.fields.timeZone);

/** The zone Kin uses until the owner sets one: the host's, whose clock check-ins run on. */
export const unsetOwnerZone = () =>
  Option.getOrElse(decodeOwnerZone(Intl.DateTimeFormat().resolvedOptions().timeZone), () => "UTC");

export const readOwnerZone = Effect.fn("KinRecords.readOwnerZone")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  // oxlint-disable-next-line t3code/kin-zoned-time -- this is the one owner-zone read
  const [row] = yield* sql<{ zone: unknown }>`SELECT time_zone AS zone
    FROM kin_trigger_settings WHERE org_id = ${orgId} ORDER BY org_id`;
  const zone = decodeOwnerZone(row?.zone);
  return Option.isSome(zone)
    ? { zone: zone.value, source: "stored" as const }
    : {
        zone: unsetOwnerZone(),
        source: row === undefined ? ("missing" as const) : ("invalid" as const),
      };
});

export const requireOwnerZone = Effect.fn("KinRecords.requireOwnerZone")((orgId: KinOrgId) =>
  readOwnerZone(orgId).pipe(Effect.map(({ zone }) => zone)),
);

export const ownerZone = Effect.fn("KinRecords.ownerZone")((orgId: KinOrgId) =>
  readOwnerZone(orgId).pipe(
    Effect.tap(({ source }) =>
      source === "invalid"
        ? Effect.logWarning("Invalid owner time zone; using the host's zone", { orgId })
        : Effect.void,
    ),
    Effect.map(({ zone }) => zone),
    Effect.orElseSucceed(unsetOwnerZone),
  ),
);

const dayStart = (day: string, zone: string) => {
  const [year, month, date] = day.split("-").map((part) => Number.parseInt(part, 10));
  return DateTime.makeZonedUnsafe(
    { year: year ?? 1970, month: month ?? 1, day: date ?? 1 },
    { timeZone: zone, adjustForTimeZone: true },
  );
};

/** Lists ask for the same few days thousands of times, and a zone's clock is slow to read. */
const daysRead = new Map<string, number>();

const calendarDay = (ms: number, zone: string) => {
  const at = `${zone}|${ms}`;
  const read = daysRead.get(at);
  if (read !== undefined) return read;
  const day = Date.parse(DateTime.formatIsoDate(DateTime.makeZonedUnsafe(ms, { timeZone: zone })));
  if (daysRead.size >= 5000) daysRead.clear();
  daysRead.set(at, day);
  return day;
};

/**
 * Days overdue, for money and tasks alike: whole calendar days in `zone`, the company's, from the
 * day `dueAt` falls on to today's. Due the 8th, on the 20th that is 12; due today, 0.
 */
export const daysOverdue = (dueAt: number, now: number, zone: string) =>
  Math.max(0, Math.round((calendarDay(now, zone) - calendarDay(dueAt, zone)) / DAY_MS));

/** A calendar day's last millisecond in `zone`: an all-day entry is late only once it is over. */
export const endOfDay = (day: string, zone: string) =>
  DateTime.toEpochMillis(DateTime.add(dayStart(day, zone), { days: 1 })) - 1;

/** A date field's value as an instant: a day is its last millisecond, as an all-day entry's is. */
export const fieldDateAt = (value: string, zone: string) => {
  if (value.length === 10) return { at: endOfDay(value, zone), allDay: true };
  const [hour, minute] = value
    .slice(11)
    .split(":")
    .map((part) => Number.parseInt(part, 10));
  const [year, month, day] = value
    .slice(0, 10)
    .split("-")
    .map((part) => Number.parseInt(part, 10));
  return {
    at: DateTime.toEpochMillis(
      DateTime.makeZonedUnsafe(
        {
          year: year ?? 1970,
          month: month ?? 1,
          day: day ?? 1,
          hour: hour ?? 0,
          minute: minute ?? 0,
        },
        { timeZone: zone, adjustForTimeZone: true },
      ),
    ),
    allDay: false,
  };
};

/** A calendar day's first millisecond in `zone`. */
export const startOfDay = (day: string, zone: string) =>
  DateTime.toEpochMillis(dayStart(day, zone));
