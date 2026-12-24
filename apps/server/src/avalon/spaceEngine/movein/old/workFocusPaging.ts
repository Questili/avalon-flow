import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import type { AvalonOrgId } from "@t3tools/contracts";
import {
  clientsPlaceSeenBy,
  crmSeenBy,
  onEntryProject,
  seenBy,
  type AvalonViewer,
} from "./teamView.ts";

// Match and hydrate one SQL batch of client ids. Wider searches use the exact full projection.
export const CLIENT_LINK_CHUNK = 500;

export type PartyMatch =
  | {
      readonly kind: "ids";
      readonly both: ReadonlyArray<string>;
      readonly ledOnly: ReadonlyArray<string>;
    }
  | { readonly kind: "overflow" };

type PrincipalFilter = {
  readonly kind: "person" | "agent";
  readonly id: string;
};

type ExactClause =
  | { readonly _tag: "stateIs"; readonly value: string }
  | { readonly _tag: "stateNot"; readonly value: string }
  | { readonly _tag: "stateIn"; readonly values: ReadonlyArray<string> }
  | { readonly _tag: "ownerIs"; readonly principal: PrincipalFilter }
  | { readonly _tag: "ownerNot"; readonly principal: PrincipalFilter }
  | {
      readonly _tag: "ownerIn";
      readonly people: ReadonlyArray<string>;
      readonly agents: ReadonlyArray<string>;
    };

type QueryPlan = {
  readonly query: string;
  readonly checkTitle: boolean;
  readonly checkDue: boolean;
  readonly checkUpdated: boolean;
  readonly checkParty: boolean;
  readonly matchedStates: ReadonlyArray<string>;
  readonly matchedPeople: ReadonlyArray<string>;
  readonly matchedAgents: ReadonlyArray<string>;
};

export type WorkFocusPlan =
  | { readonly kind: "none" }
  | { readonly kind: "empty" }
  | {
      readonly kind: "exact";
      readonly clauses: ReadonlyArray<ExactClause>;
      readonly query: QueryPlan | null;
    }
  | {
      readonly kind: "fallback";
      readonly preFilter: ReadonlyArray<ExactClause>;
    };

/** Shared own-project visibility predicate so client projection and search use one rule. */
export const onVisibleProject = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
) =>
  sql`COALESCE(${onEntryProject(sql, viewer)} AND r.project_id IN (SELECT r.record_id FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'projects' AND ${seenBy(sql, viewer)}), 0)`;

// In Unicode, only U+0130 (İ -> i\u0307) and U+212A (K -> k) lowercase to ASCII outside A-Z.
const asciiFoldMatch = (
  sql: SqlClient.SqlClient,
  expr: Statement.Fragment,
  query: string,
): Statement.Fragment => {
  let folded = sql`lower(${expr})`;
  if (query.includes("i")) folded = sql`replace(${folded}, char(304), 'i' || char(775))`;
  if (query.includes("k")) folded = sql`replace(${folded}, char(8490), 'k')`;
  return sql`instr(${folded}, ${query}) > 0`;
};

const isoLowerSql = (sql: SqlClient.SqlClient, col: Statement.Fragment) =>
  sql`(strftime('%Y-%m-%dt%H:%M:%S', (${col} - (((${col} % 1000) + 1000) % 1000)) / 1000, 'unixepoch') || '.' || printf('%03d', ((${col} % 1000) + 1000) % 1000) || 'z')`;

const clauseSql = (sql: SqlClient.SqlClient, clause: ExactClause): Statement.Fragment => {
  switch (clause._tag) {
    case "stateIs":
      return sql`r.state = ${clause.value}`;
    case "stateNot":
      return sql`r.state <> ${clause.value}`;
    case "stateIn":
      return sql`r.state IN ${sql.in(clause.values)}`;
    case "ownerIs":
      return sql`(r.owner_kind = ${clause.principal.kind} AND r.owner_id = ${clause.principal.id})`;
    case "ownerNot":
      return sql`NOT (r.owner_kind = ${clause.principal.kind} AND r.owner_id = ${clause.principal.id})`;
    case "ownerIn": {
      const branches: Array<Statement.Fragment> = [];
      if (clause.people.length > 0)
        branches.push(sql`(r.owner_kind = 'person' AND r.owner_id IN ${sql.in(clause.people)})`);
      if (clause.agents.length > 0)
        branches.push(sql`(r.owner_kind = 'agent' AND r.owner_id IN ${sql.in(clause.agents)})`);
      return branches.length > 0 ? sql`(${sql.or(branches)})` : sql`0 = 1`;
    }
  }
};

export type WorkClientAccess = {
  readonly strict: boolean;
  readonly led: boolean;
};

/**
 * Resolve readable client IDs matching a search query once per read instead of evaluating
 * correlated client ACL subqueries inside every work row's OR branch.
 */
export const resolveMatchingWorkClients = Effect.fnUntraced(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  query: string,
  access: WorkClientAccess,
) {
  if ((viewer._tag === "people" && viewer.people.length === 0) || (!access.strict && !access.led)) {
    return { kind: "ids", both: [], ledOnly: [] } satisfies PartyMatch;
  }
  const sql = yield* SqlClient.SqlClient;
  const clientMatch = sql`(${asciiFoldMatch(sql, sql`r.title`, query)} OR ${asciiFoldMatch(sql, sql`r.key`, query)})`;
  type Row = { readonly id: string; readonly strictOk: number };
  const strictExpr =
    viewer._tag === "ownerLevel" || !access.led
      ? sql`1`
      : !access.strict
        ? sql`0`
        : sql`CASE WHEN ${clientsPlaceSeenBy(sql, viewer)} AND ${crmSeenBy(sql, viewer)} THEN 1 ELSE 0 END`;
  // crmSeenBy implies seenBy on clients, so the combined case filters once by seenBy.
  const aclWhere =
    viewer._tag !== "ownerLevel" && !access.led
      ? sql`${clientsPlaceSeenBy(sql, viewer)} AND ${crmSeenBy(sql, viewer)}`
      : seenBy(sql, viewer);
  const rows = yield* sql<Row>`SELECT r.record_id AS id, ${strictExpr} AS strictOk
    FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'clients'
      AND ${clientMatch} AND ${aclWhere}
    LIMIT ${CLIENT_LINK_CHUNK + 1}`;
  if (rows.length > CLIENT_LINK_CHUNK) return { kind: "overflow" } satisfies PartyMatch;
  const both: Array<string> = [];
  const ledOnly: Array<string> = [];
  for (const row of rows) {
    if (row.strictOk === 1) both.push(row.id);
    else ledOnly.push(row.id);
  }
  return { kind: "ids", both, ledOnly } satisfies PartyMatch;
});

const partyIdsSql = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  match: Extract<PartyMatch, { readonly kind: "ids" }>,
): Statement.Fragment | null => {
  const branches: Array<Statement.Fragment> = [];
  if (match.both.length > 0) branches.push(sql`r.party_id IN ${sql.in(match.both)}`);
  if (match.ledOnly.length > 0)
    branches.push(
      sql`(${onVisibleProject(sql, orgId, viewer)} AND r.party_id IN ${sql.in(match.ledOnly)})`,
    );
  if (branches.length === 0) return null;
  return sql`(r.party_id IS NOT NULL AND (${sql.or(branches)}))`;
};

const querySql = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  partyMatch: Extract<PartyMatch, { readonly kind: "ids" }> | null,
  plan: QueryPlan,
): Statement.Fragment => {
  const branches: Array<Statement.Fragment> = [asciiFoldMatch(sql, sql`r.key`, plan.query)];
  if (plan.checkTitle) branches.push(asciiFoldMatch(sql, sql`r.title`, plan.query));
  if (plan.matchedStates.length > 0) branches.push(sql`r.state IN ${sql.in(plan.matchedStates)}`);
  if (plan.matchedPeople.length > 0)
    branches.push(sql`(r.owner_kind = 'person' AND r.owner_id IN ${sql.in(plan.matchedPeople)})`);
  if (plan.matchedAgents.length > 0)
    branches.push(sql`(r.owner_kind = 'agent' AND r.owner_id IN ${sql.in(plan.matchedAgents)})`);
  if (plan.checkUpdated)
    branches.push(sql`instr(${isoLowerSql(sql, sql`r.updated_at`)}, ${plan.query}) > 0`);
  if (plan.checkDue)
    branches.push(
      sql`(r.due_at IS NOT NULL AND instr(${isoLowerSql(sql, sql`r.due_at`)}, ${plan.query}) > 0)`,
    );
  const partyBranch =
    partyMatch !== null && plan.checkParty ? partyIdsSql(sql, orgId, viewer, partyMatch) : null;
  if (partyBranch !== null) branches.push(partyBranch);
  return sql`(${sql.or(branches)})`;
};

export function workFocusSql(
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  partyMatch: Extract<PartyMatch, { readonly kind: "ids" }> | null,
  plan: WorkFocusPlan,
): Statement.Fragment | null {
  if (plan.kind === "none") return null;
  if (plan.kind === "empty") return sql`0 = 1`;
  const parts = (plan.kind === "exact" ? plan.clauses : plan.preFilter).map((clause) =>
    clauseSql(sql, clause),
  );
  if (plan.kind === "exact" && plan.query !== null)
    parts.push(querySql(sql, orgId, viewer, partyMatch, plan.query));
  return parts.length > 0 ? sql`(${sql.and(parts)})` : null;
}
