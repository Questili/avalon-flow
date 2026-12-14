import {
  type KinOrgId,
  type KinRecordState,
  type KinSpaceCustomField,
  type KinSpaceField,
  type KinSpaceFocus,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { storedPrincipal } from "../work/recordRows.ts";
import {
  clientsPlaceSeenBy,
  crmSeenBy,
  leadsEntryProject,
  seenBy,
  type KinViewer,
} from "../work/teamView.ts";
import type { ToolNames } from "../work/toolNames.ts";
import type { WorkList } from "./workSources.ts";

const WORK_STATES: ReadonlyArray<KinRecordState> = ["open", "doing", "waiting", "done", "dropped"];
const DATE_QUERY_RE = /^[0-9\-t:.z+]+$/;
const KNOWN_WORK_FIELDS = new Set(["title", "state", "owner", "due", "updated", "party"]);
// Match and hydrate one SQL batch of client ids. Wider searches use the exact full projection.
export const CLIENT_LINK_CHUNK = 500;

export type PartyMatch =
  | {
      readonly kind: "ids";
      readonly both: ReadonlyArray<string>;
      readonly strictOnly: ReadonlyArray<string>;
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

const isAscii = (value: string) => {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) > 0x7f) return false;
  }
  return true;
};

const toPrincipal = (value: string): PrincipalFilter | null => {
  const parsed = storedPrincipal(value);
  if (parsed === null) return null;
  return parsed._tag === "person"
    ? { kind: "person", id: parsed.personId }
    : { kind: "agent", id: parsed.agentId };
};

/**
 * Decide whether a work focus can be paged directly in SQL with exact totals and ordering.
 * Anything outside the exact subset falls back to exact JS residual filtering with sound pre-filters.
 */
export function planWorkFocus(input: {
  readonly list: WorkList;
  readonly fields: ReadonlyArray<KinSpaceField>;
  readonly focus: KinSpaceFocus | undefined;
  readonly me: string;
  readonly names: ToolNames | undefined;
  readonly extra: readonly KinSpaceCustomField[];
}): WorkFocusPlan {
  const { list, fields, focus, me, names, extra } = input;
  if (!focus || focus.list !== list) return { kind: "none" };
  if (list !== "work") return { kind: "fallback", preFilter: [] };

  const fieldMap = new Map(fields.map((field) => [field.name, field] as const));
  if (focus.where?.some((clause) => !fieldMap.has(clause.field))) return { kind: "empty" };

  const clauses: Array<ExactClause> = [];
  let hasResidual = false;

  if (focus.mine) {
    const self = toPrincipal(me);
    if (self === null) return { kind: "empty" };
    clauses.push({ _tag: "ownerIs", principal: self });
  }

  const wanted = (text: string) => (text === "me" ? me : text === "$param.key" ? "" : text);
  for (const clause of focus.where ?? []) {
    const one = typeof clause.value === "string" ? wanted(clause.value) : null;
    if (clause.field === "state") {
      switch (clause.op) {
        case "empty":
          return { kind: "empty" };
        case "set":
          break;
        case "is":
          if (one === null) return { kind: "empty" };
          clauses.push({ _tag: "stateIs", value: one });
          break;
        case "not":
          if (one !== null) clauses.push({ _tag: "stateNot", value: one });
          break;
        case "in": {
          if (!Array.isArray(clause.value)) return { kind: "empty" };
          const values = [...new Set(clause.value.map(wanted).filter((value) => value !== ""))];
          if (values.length === 0) return { kind: "empty" };
          clauses.push({ _tag: "stateIn", values });
          break;
        }
        case "has": {
          if (one === null) return { kind: "empty" };
          const needle = one.toLowerCase();
          const matched = WORK_STATES.filter((state) => state.includes(needle));
          if (matched.length === 0) return { kind: "empty" };
          clauses.push({ _tag: "stateIn", values: matched });
          break;
        }
        case "before":
        case "after":
          hasResidual = true;
          break;
      }
      continue;
    }

    if (clause.field === "owner") {
      switch (clause.op) {
        case "empty":
          return { kind: "empty" };
        case "set":
          break;
        case "is": {
          if (one === null) return { kind: "empty" };
          const principal = toPrincipal(one);
          if (principal === null) return { kind: "empty" };
          clauses.push({ _tag: "ownerIs", principal });
          break;
        }
        case "not": {
          if (one === null) break;
          const principal = toPrincipal(one);
          if (principal !== null) clauses.push({ _tag: "ownerNot", principal });
          break;
        }
        case "in": {
          if (!Array.isArray(clause.value)) return { kind: "empty" };
          const people = new Set<string>();
          const agents = new Set<string>();
          for (const entry of clause.value) {
            const principal = toPrincipal(wanted(entry));
            if (principal === null) continue;
            if (principal.kind === "person") people.add(principal.id);
            else agents.add(principal.id);
          }
          if (people.size === 0 && agents.size === 0) return { kind: "empty" };
          clauses.push({ _tag: "ownerIn", people: [...people], agents: [...agents] });
          break;
        }
        case "has":
        case "before":
        case "after":
          hasResidual = true;
          break;
      }
      continue;
    }

    hasResidual = true;
  }

  if (hasResidual) return { kind: "fallback", preFilter: clauses };

  const query = focus.query?.trim().toLowerCase() ?? "";
  if (query === "") return { kind: "exact", clauses, query: null };

  // SQLite lower() folds ASCII only; non-ASCII queries and custom space fields use exact fallback.
  if (
    !isAscii(query) ||
    extra.length > 0 ||
    names === undefined ||
    !fields.every((field) => KNOWN_WORK_FIELDS.has(field.name))
  ) {
    return { kind: "fallback", preFilter: clauses };
  }

  const matchedStates: Array<string> = [];
  const stateField = fieldMap.get("state");
  if (stateField !== undefined) {
    const optionById = new Map(
      (stateField.options ?? []).map((option) => [option.id, option.name] as const),
    );
    for (const state of WORK_STATES) {
      const label = optionById.get(state) ?? state;
      if (label.toLowerCase().includes(query)) matchedStates.push(state);
    }
  }

  const matchedPeople: Array<string> = [];
  const matchedAgents: Array<string> = [];
  if (fieldMap.has("owner")) {
    for (const [id, name] of names.people) {
      if (name.toLowerCase().includes(query)) matchedPeople.push(id);
    }
    for (const [id, name] of names.agents) {
      if (name.toLowerCase().includes(query)) matchedAgents.push(id);
    }
  }

  const dateQuery = DATE_QUERY_RE.test(query);
  return {
    kind: "exact",
    clauses,
    query: {
      query,
      checkTitle: fieldMap.has("title"),
      checkDue: dateQuery && fieldMap.has("due"),
      checkUpdated: dateQuery && fieldMap.has("updated"),
      checkParty: fieldMap.has("party"),
      matchedStates,
      matchedPeople,
      matchedAgents,
    },
  };
}

/** Shared led-project visibility predicate so client projection and search use one rule. */
export const leadsVisibleProject = (sql: SqlClient.SqlClient, orgId: KinOrgId, viewer: KinViewer) =>
  sql`COALESCE(${leadsEntryProject(sql, viewer)} AND r.project_id IN (SELECT r.record_id FROM kin_records r WHERE r.org_id = ${orgId} AND r.register_id = 'projects' AND ${seenBy(sql, viewer)}), 0)`;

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
  orgId: KinOrgId,
  viewer: KinViewer,
  query: string,
  access: WorkClientAccess,
) {
  if ((viewer._tag === "people" && viewer.people.length === 0) || (!access.strict && !access.led)) {
    return { kind: "ids", both: [], strictOnly: [], ledOnly: [] } satisfies PartyMatch;
  }
  const sql = yield* SqlClient.SqlClient;
  const clientMatch = sql`(${asciiFoldMatch(sql, sql`r.title`, query)} OR ${asciiFoldMatch(sql, sql`r.key`, query)})`;
  type Row = { readonly id: string; readonly strictOk: number; readonly ledOk: number };
  // crmSeenBy implies seenBy on clients, so the combined case filters once by seenBy.
  const rows =
    viewer._tag === "ownerLevel"
      ? yield* sql<Row>`SELECT r.record_id AS id, 1 AS strictOk, 1 AS ledOk
          FROM kin_records r
          WHERE r.org_id = ${orgId} AND r.register_id = 'clients'
            AND ${seenBy(sql, viewer)} AND ${clientMatch}
          LIMIT ${CLIENT_LINK_CHUNK + 1}`
      : !access.led
        ? yield* sql<Row>`SELECT r.record_id AS id, 1 AS strictOk, 1 AS ledOk
            FROM kin_records r
            WHERE r.org_id = ${orgId} AND r.register_id = 'clients'
              AND ${clientMatch}
              AND ${clientsPlaceSeenBy(sql, viewer)} AND ${crmSeenBy(sql, viewer)}
            LIMIT ${CLIENT_LINK_CHUNK + 1}`
        : !access.strict
          ? yield* sql<Row>`SELECT r.record_id AS id, 0 AS strictOk, 1 AS ledOk
              FROM kin_records r
              WHERE r.org_id = ${orgId} AND r.register_id = 'clients'
                AND ${clientMatch} AND ${seenBy(sql, viewer)}
              LIMIT ${CLIENT_LINK_CHUNK + 1}`
          : yield* sql<Row>`SELECT r.record_id AS id,
                CASE WHEN ${clientsPlaceSeenBy(sql, viewer)} AND ${crmSeenBy(sql, viewer)} THEN 1 ELSE 0 END AS strictOk,
                1 AS ledOk
              FROM kin_records r
              WHERE r.org_id = ${orgId} AND r.register_id = 'clients'
                AND ${clientMatch} AND ${seenBy(sql, viewer)}
              LIMIT ${CLIENT_LINK_CHUNK + 1}`;
  if (rows.length > CLIENT_LINK_CHUNK) return { kind: "overflow" } satisfies PartyMatch;
  const both: Array<string> = [];
  const strictOnly: Array<string> = [];
  const ledOnly: Array<string> = [];
  for (const row of rows) {
    if (row.strictOk === 1 && row.ledOk === 1) both.push(row.id);
    else if (row.strictOk === 1) strictOnly.push(row.id);
    else if (row.ledOk === 1) ledOnly.push(row.id);
  }
  return { kind: "ids", both, strictOnly, ledOnly } satisfies PartyMatch;
});

const partyIdsSql = (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  viewer: KinViewer,
  match: Extract<PartyMatch, { readonly kind: "ids" }>,
): Statement.Fragment | null => {
  const branches: Array<Statement.Fragment> = [];
  if (match.both.length > 0) branches.push(sql`r.party_id IN ${sql.in(match.both)}`);
  if (match.strictOnly.length > 0 || match.ledOnly.length > 0) {
    const leadsProject = leadsVisibleProject(sql, orgId, viewer);
    if (match.strictOnly.length > 0)
      branches.push(sql`(NOT ${leadsProject} AND r.party_id IN ${sql.in(match.strictOnly)})`);
    if (match.ledOnly.length > 0)
      branches.push(sql`(${leadsProject} AND r.party_id IN ${sql.in(match.ledOnly)})`);
  }
  if (branches.length === 0) return null;
  return sql`(r.party_id IS NOT NULL AND (${sql.or(branches)}))`;
};

const querySql = (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  viewer: KinViewer,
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
  orgId: KinOrgId,
  viewer: KinViewer,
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
