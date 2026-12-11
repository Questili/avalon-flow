import {
  KIN_DEFAULT_DEPTS,
  KIN_SCOPE_COMPANY,
  KIN_SCOPE_OWNERS,
  KinChatError,
  KinPersonId,
  KinScopeId,
  KinScopeSummary,
  type KinAgentId,
  type KinOrgId,
  type KinRecordId,
  kinDeptScopeId,
  parseKinScopeId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import { isOwnerLevelSql } from "../people/KinAccess.ts";
import { inheritedSensitive } from "../work/recordRows.ts";
import { bankRow, MONEY_DOC_KINDS, teamLists } from "../work/teamView.ts";
import {
  chatScope,
  fileScope,
  recordScope,
  type FileNodeFacts,
  type RecordScopeFacts,
} from "./scopeBackfill.ts";

// Access scopes: the compartments a chat, an entry and a file live in, and who is in each. One
// rule reads them (`inViewerScopesSql`): a row is seen by people who are all in its scope now. A
// row with no scope, a scope nobody is in, and a person whose access was removed all read as
// nothing. No read asks this yet; the older per-place rules still decide until they are replaced.

/** Who asks for a move between scopes. `ownTap` is the transport's word that a person tapped. */
export type KinScopeActor =
  | { readonly _tag: "person"; readonly personId: KinPersonId; readonly ownTap: boolean }
  | {
      readonly _tag: "agent";
      readonly agentId: KinAgentId;
      /** Everyone behind the agent's turn: it sees and may do only what all of them may. */
      readonly people: ReadonlyArray<KinPersonId>;
    };

const ENTITY_KEYS = {
  kin_chats: "chat_id",
  kin_records: "record_id",
  kin_files: "file_id",
} as const;
export type KinScopedTable = keyof typeof ENTITY_KEYS;

export interface KinScopeTransfer {
  readonly table: KinScopedTable;
  readonly entityId: string;
  readonly nextScopeId: KinScopeId;
}

export interface KinScopeTransferred {
  readonly previousScopeId: KinScopeId;
  readonly scopeId: KinScopeId;
  /** Someone who could not see it before can now. */
  readonly widened: boolean;
}

export interface KinScopeBackfilled {
  readonly records: number;
  readonly files: number;
  readonly chats: number;
}

// One answer for a missing item, one with no scope and one the asker isn't in: none is told apart.
const notFound = new KinChatError({ reason: "not_found", message: "No such item." });
const agentWidening = new KinChatError({
  reason: "not_allowed",
  message: "Only a person can let more people see this, with their own tap in Avalon Flow.",
});
const tapNeeded = new KinChatError({
  reason: "not_allowed",
  message: "Letting more people see this takes your own tap in Avalon Flow.",
});
const noAuthority = new KinChatError({
  reason: "not_allowed",
  message: "Only the owner, a co-owner or whoever runs this space can change who sees this.",
});

const decodeScope = Schema.decodeUnknownOption(KinScopeId);
const decodePerson = Schema.decodeUnknownOption(KinPersonId);
const decodeIds = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));
const scopeOf = (value: string | null | undefined) => {
  const scope = value == null ? undefined : decodeScope(value);
  return scope?._tag === "Some" ? scope.value : undefined;
};
const idsOf = (json: string | null) => {
  if (json === null) return undefined;
  const ids = decodeIds(json);
  return ids._tag === "Some" ? ids.value : undefined;
};

const PAGE = 500;
const chunksOf = <A>(items: ReadonlyArray<A>) =>
  Array.from({ length: Math.ceil(items.length / PAGE) }, (_, at) =>
    items.slice(at * PAGE, (at + 1) * PAGE),
  );

/** Registers that are not one of the company's lists of money and records. */
const NOT_COMPANY_LISTS = [
  "work",
  "milestones",
  "docs",
  "clients",
  "contacts",
  "projects",
  "deals",
  "bank_transactions",
];

const DEPT_LABELS: Record<(typeof KIN_DEFAULT_DEPTS)[number], string> = {
  finance: "Finance",
  sales: "Sales",
  docs: "Docs",
};

/**
 * The one rule for reading by scope: `column` names a scope every one of `people` is in now.
 * No people, a person whose access was removed or who is unknown here, and a NULL scope all
 * read as nothing.
 */
export const inViewerScopesSql = (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId | Statement.Fragment,
  people: ReadonlyArray<KinPersonId>,
  column: Statement.Fragment,
): Statement.Fragment => {
  const ids = [...new Set(people)];
  if (ids.length === 0) return sql`0 = 1`;
  return sql`COALESCE(${column} IN (SELECT vm.scope_id FROM kin_scope_members vm
    JOIN kin_people vp ON vp.org_id = vm.org_id AND vp.person_id = vm.person_id
    WHERE vm.org_id = ${orgId} AND vm.person_id IN ${sql.in(ids)} AND vp.removed_at IS NULL
    GROUP BY vm.scope_id HAVING COUNT(*) = ${ids.length}), 0)`;
};

export class KinScopes extends Context.Service<
  KinScopes,
  {
    /** Makes sure the company's scopes exist: owners, company, departments, people, projects. */
    readonly ensureOrgScopes: (
      orgId: KinOrgId,
    ) => Effect.Effect<ReadonlyArray<KinScopeSummary>, SqlError>;
    /** Puts each person in the scopes their level, places and projects give them, and no others. */
    readonly syncMemberships: (orgId: KinOrgId) => Effect.Effect<void, SqlError>;
    /** Names a scope for every chat, entry and file that has none, by today's rules or narrower. */
    readonly backfillEntityScopes: (orgId: KinOrgId) => Effect.Effect<KinScopeBackfilled, SqlError>;
    /** The scopes this person is in now; none for someone removed or unknown. */
    readonly scopesOfPerson: (
      orgId: KinOrgId,
      personId: KinPersonId,
    ) => Effect.Effect<ReadonlySet<KinScopeId>, SqlError>;
    /**
     * What a turn may read: the scopes every one of `people` is in, and in a chat only those
     * everyone who reads that chat is in too. Never wider than any one of them.
     */
    readonly effectiveTurnScopes: (
      orgId: KinOrgId,
      turn: {
        readonly people: ReadonlyArray<KinPersonId>;
        readonly chatScopeId?: KinScopeId | undefined;
      },
    ) => Effect.Effect<ReadonlySet<KinScopeId>, SqlError>;
    /**
     * Moves one chat, entry or file to another scope. The asker must be in its scope now. A
     * move that changes who sees it takes whoever runs its scope or the owner level; one that
     * lets anyone new see it also takes a person's own tap, never an agent.
     */
    readonly transferScope: (
      orgId: KinOrgId,
      actor: KinScopeActor,
      transfer: KinScopeTransfer,
    ) => Effect.Effect<KinScopeTransferred, KinChatError | SqlError>;
  }
>()("t3/kin/access/KinScopes") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  /** The org's people with access now, as `(scope, person) -> role`: the people a scope has. */
  const activeMembers = Effect.fn("KinScopes.activeMembers")(function* (
    orgId: KinOrgId,
    scopeId: KinScopeId,
  ) {
    const rows = yield* sql<{ personId: string; role: string }>`SELECT m.person_id AS "personId",
        m.role FROM kin_scope_members m
      JOIN kin_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
      WHERE m.org_id = ${orgId} AND m.scope_id = ${scopeId} AND p.removed_at IS NULL
      ORDER BY m.person_id`;
    return new Map(rows.map((row) => [row.personId, row.role]));
  });

  const summaries = Effect.fn("KinScopes.summaries")(function* (orgId: KinOrgId) {
    const rows = yield* sql<{
      scopeId: string;
      kind: KinScopeSummary["kind"];
      label: string;
      refId: string | null;
    }>`SELECT scope_id AS "scopeId", kind, label, ref_id AS "refId" FROM kin_scopes
      WHERE org_id = ${orgId} ORDER BY scope_id`;
    return rows.flatMap((row): Array<KinScopeSummary> => {
      const scopeId = scopeOf(row.scopeId);
      return scopeId === undefined ? [] : [{ ...row, scopeId }];
    });
  });

  const ensureOrgScopes = Effect.fn("KinScopes.ensureOrgScopes")(
    function* (orgId: KinOrgId) {
      const now = yield* Clock.currentTimeMillis;
      const fixed: ReadonlyArray<{
        scope_id: KinScopeId;
        kind: string;
        label: string;
        ref_id: string | null;
      }> = [
        { scope_id: KIN_SCOPE_OWNERS, kind: "owners", label: "Owners", ref_id: null },
        { scope_id: KIN_SCOPE_COMPANY, kind: "company", label: "Company", ref_id: null },
        ...KIN_DEFAULT_DEPTS.map((slug) => ({
          scope_id: kinDeptScopeId(slug),
          kind: "dept",
          label: DEPT_LABELS[slug],
          ref_id: slug,
        })),
      ];
      for (const row of fixed)
        yield* sql`INSERT INTO kin_scopes (org_id, scope_id, kind, label, ref_id, created_at)
          VALUES (${orgId}, ${row.scope_id}, ${row.kind}, ${row.label}, ${row.ref_id}, ${now})
          ON CONFLICT DO NOTHING`;
      yield* sql`INSERT INTO kin_scopes (org_id, scope_id, kind, label, ref_id, created_at)
        SELECT p.org_id, 'private:' || p.person_id, 'private', p.display_name, p.person_id, ${now}
        FROM kin_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL
        ON CONFLICT (org_id, scope_id) DO UPDATE SET label = excluded.label
          WHERE kin_scopes.label <> excluded.label`;
      yield* sql`INSERT INTO kin_scopes (org_id, scope_id, kind, label, ref_id, created_at)
        SELECT r.org_id, 'project:' || r.record_id, 'project', r.title, r.record_id, ${now}
        FROM kin_records r WHERE r.org_id = ${orgId} AND r.register_id = 'projects'
        ON CONFLICT (org_id, scope_id) DO UPDATE SET label = excluded.label
          WHERE kin_scopes.label <> excluded.label`;
      return yield* summaries(orgId);
    },
    (effect) => sql.withTransaction(effect),
  );

  /**
   * `derived`: who each scope has by level, place and project. Owner-level people run every
   * scope but another person's own; a project's lead runs its scope.
   */
  const derivedSql = (orgId: KinOrgId) => sql`WITH active AS (
      SELECT p.person_id, ${sql.literal(isOwnerLevelSql("p"))} AS top,
        p.sees_money, p.sees_clients, p.sees_docs
      FROM kin_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL),
    want(scope_id, person_id, role) AS (
      SELECT 'company', person_id, CASE WHEN top THEN 'admin' ELSE 'member' END FROM active
      UNION ALL SELECT 'owners', person_id, 'admin' FROM active WHERE top
      UNION ALL SELECT 'private:' || person_id, person_id, 'admin' FROM active
      UNION ALL SELECT 'dept:finance', person_id, 'member' FROM active WHERE sees_money = 1
      UNION ALL SELECT 'dept:sales', person_id, 'member' FROM active WHERE sees_clients = 1
      UNION ALL SELECT 'dept:docs', person_id, 'member' FROM active WHERE sees_docs = 1
      UNION ALL SELECT s.scope_id, a.person_id, 'admin' FROM kin_scopes s JOIN active a ON a.top
        WHERE s.org_id = ${orgId} AND s.kind IN ('dept', 'project')
      UNION ALL SELECT 'project:' || r.record_id, a.person_id, 'admin' FROM kin_records r
        JOIN active a ON r.owner_kind = 'person' AND r.owner_id = a.person_id
        WHERE r.org_id = ${orgId} AND r.register_id = 'projects'
      UNION ALL SELECT 'project:' || r.record_id, a.person_id, 'member'
        FROM kin_records r, json_each(r.fields_json, '$.members') m
        JOIN active a ON m.value = 'person:' || a.person_id
        WHERE r.org_id = ${orgId} AND r.register_id = 'projects'),
    derived AS (SELECT w.scope_id, w.person_id, MIN(w.role) AS role FROM want w
      JOIN kin_scopes s ON s.org_id = ${orgId} AND s.scope_id = w.scope_id
      GROUP BY w.scope_id, w.person_id)`;

  const syncMemberships = Effect.fn("KinScopes.syncMemberships")(
    function* (orgId: KinOrgId) {
      yield* ensureOrgScopes(orgId);
      const now = yield* Clock.currentTimeMillis;
      // A membership a person granted stays while they have access; one Kin derived goes when
      // its reason does. No grant makes an owner, or lets anyone into another person's scope.
      yield* sql`${derivedSql(orgId)} DELETE FROM kin_scope_members
        WHERE org_id = ${orgId} AND (
          person_id NOT IN (SELECT a.person_id FROM active a)
          OR (scope_id LIKE 'private:%' AND scope_id <> 'private:' || person_id)
          OR (scope_id = 'owners'
            AND person_id NOT IN (SELECT a.person_id FROM active a WHERE a.top))
          OR (granted_by IS NULL AND NOT EXISTS (SELECT 1 FROM derived d
            WHERE d.scope_id = kin_scope_members.scope_id
              AND d.person_id = kin_scope_members.person_id)))`;
      yield* sql`${derivedSql(orgId)} INSERT INTO kin_scope_members
          (org_id, scope_id, person_id, role, granted_at, granted_by)
        SELECT ${orgId}, d.scope_id, d.person_id, d.role, ${now}, NULL FROM derived d WHERE true
        ON CONFLICT (org_id, scope_id, person_id) DO UPDATE SET role = CASE
          WHEN kin_scope_members.granted_by IS NULL THEN excluded.role
          ELSE min(kin_scope_members.role, excluded.role) END`;
    },
    (effect) => sql.withTransaction(effect),
  );

  const effectiveTurnScopes = Effect.fn("KinScopes.effectiveTurnScopes")(function* (
    orgId: KinOrgId,
    turn: {
      readonly people: ReadonlyArray<KinPersonId>;
      readonly chatScopeId?: KinScopeId | undefined;
    },
  ): Effect.fn.Return<ReadonlySet<KinScopeId>, SqlError> {
    const none = new Set<KinScopeId>();
    const audience = new Set<string>(turn.people);
    if (audience.size === 0) return none;
    if (turn.chatScopeId !== undefined) {
      const readers = yield* activeMembers(orgId, turn.chatScopeId);
      if (readers.size === 0) return none;
      for (const reader of readers.keys()) audience.add(reader);
    }
    // A scope stays only while every one of them has it.
    const ids = [...audience];
    const counts = new Map<string, number>();
    for (const chunk of chunksOf(ids)) {
      const rows = yield* sql<{ scopeId: string; people: number }>`SELECT m.scope_id AS "scopeId",
          COUNT(*) AS people FROM kin_scope_members m
        JOIN kin_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
        WHERE m.org_id = ${orgId} AND m.person_id IN ${sql.in(chunk)} AND p.removed_at IS NULL
        GROUP BY m.scope_id ORDER BY m.scope_id`;
      for (const row of rows) counts.set(row.scopeId, (counts.get(row.scopeId) ?? 0) + row.people);
    }
    return new Set(
      [...counts].flatMap(([scope, people]) =>
        people === ids.length ? (scopeOf(scope) ?? []) : [],
      ),
    );
  });

  const scopesOfPerson = Effect.fn("KinScopes.scopesOfPerson")(function* (
    orgId: KinOrgId,
    personId: KinPersonId,
  ) {
    return yield* effectiveTurnScopes(orgId, { people: [personId] });
  });

  const assign = Effect.fn("KinScopes.assign")(function* (
    orgId: KinOrgId,
    table: KinScopedTable,
    decided: ReadonlyMap<string, KinScopeId>,
  ) {
    const byScope = new Map<KinScopeId, Array<string>>();
    for (const [id, scope] of decided) byScope.set(scope, [...(byScope.get(scope) ?? []), id]);
    for (const [scope, ids] of byScope)
      for (const chunk of chunksOf(ids))
        yield* sql`UPDATE ${sql.literal(table)} SET scope_id = ${scope}
          WHERE org_id = ${orgId} AND scope_id IS NULL
            AND ${sql.literal(ENTITY_KEYS[table])} IN ${sql.in(chunk)}`;
  });

  const backfillRecords = Effect.fn("KinScopes.backfillRecords")(function* (
    orgId: KinOrgId,
    seen: Set<KinScopeId>,
  ) {
    const open = [
      ...(yield* teamLists(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql))),
    ];
    const onTeamList =
      open.length === 0
        ? sql`0`
        : sql`COALESCE(r.sensitive = 0 AND r.register_id IN ${sql.in(open)}
            AND r.created_at >= (SELECT json_extract(g.definition_json, '$.teamSince')
              FROM kin_registers g WHERE g.org_id = r.org_id AND g.register_id = r.register_id), 0)`;
    const mail = sql`json_valid(fv.file_json)
      AND json_extract(fv.file_json, '$.source.kind') = 'mail'`;
    const versions = sql`FROM kin_doc_versions fv
      WHERE fv.org_id = r.org_id AND fv.record_id = r.record_id`;
    const home = sql`json_extract(r.fields_json, '$.home')`;
    let total = 0;
    // Pages by id, so a pass ends even where a row could not be named.
    let after = "";
    let more = true;
    while (more) {
      // Each entry's own labels and place, read to name its scope; shown to no one.
      const rows = yield* sql<{
        recordId: KinRecordId;
        registerId: string;
        privateTo: string | null;
        mailboxes: number;
        companyMail: number;
        ownerTurn: number;
        bank: number;
        labelled: number;
        draft: number;
        money: number;
        teamList: number;
        teamShared: number;
        companyHome: number;
        projectId: KinRecordId | null;
        hasClient: number;
      }>`SELECT r.record_id AS "recordId", r.register_id AS "registerId",
          (SELECT json_extract(fv.file_json, '$.source.privateTo') ${versions} AND ${mail}
            AND json_extract(fv.file_json, '$.source.privateTo') IS NOT NULL
            ORDER BY fv.version DESC LIMIT 1) AS "privateTo",
          (SELECT COUNT(DISTINCT json_extract(fv.file_json, '$.source.privateTo')) ${versions}
            AND ${mail}) AS mailboxes,
          EXISTS (SELECT 1 ${versions} AND fv.body_kind = 'file' AND (NOT json_valid(fv.file_json)
            OR (json_extract(fv.file_json, '$.source.kind') = 'mail'
              AND json_extract(fv.file_json, '$.source.privateTo') IS NULL))) AS "companyMail",
          (r.register_id = 'docs' AND r.team_shared = 0 AND r.project_id IS NULL
            AND ${home} IS NOT 'company'
            AND EXISTS (SELECT 1 ${versions} AND fv.audience = 'owner_only')) AS "ownerTurn",
          ${bankRow(sql)} AS bank,
          COALESCE(${inheritedSensitive(sql)} OR (r.sensitive = 1
            AND NOT (r.marked_by_person_id IS NULL AND EXISTS (SELECT 1 FROM kin_registers g
              WHERE g.org_id = r.org_id AND g.register_id = r.register_id AND g.built_in = 0
                AND json_extract(g.definition_json, '$.sensitive') = 1))), 1) AS labelled,
          (r.register_id = 'docs' AND json_extract(r.fields_json, '$.draftFor') IS NOT NULL
            AND r.team_shared = 0 AND ${home} IS NOT 'company') AS draft,
          ((r.register_id NOT IN ${sql.in(NOT_COMPANY_LISTS)} AND NOT ${onTeamList})
            OR (r.register_id = 'docs' AND (
            COALESCE(r.category IN ${sql.in(MONEY_DOC_KINDS)}, 0)
            OR EXISTS (SELECT 1 ${versions} AND fv.body_kind = 'file'
              AND json_valid(fv.file_json) AND json_extract(fv.file_json, '$.number') IS NOT NULL)
            OR EXISTS (SELECT 1 FROM kin_doc_versions mv
              JOIN kin_doc_jobs mj ON mj.org_id = mv.org_id AND mj.worker_id = mv.worker_id
              JOIN kin_records me ON me.org_id = mj.org_id AND me.record_id = mj.entry_record_id
              WHERE mv.org_id = r.org_id AND mv.record_id = r.record_id
                AND me.register_id NOT IN ${sql.in(NOT_COMPANY_LISTS)})))) AS money,
          ${onTeamList} AS "teamList", r.team_shared AS "teamShared",
          COALESCE(${home} = 'company', 0) AS "companyHome",
          (SELECT p.record_id FROM kin_records p WHERE p.org_id = r.org_id
            AND p.record_id = r.project_id AND p.register_id = 'projects') AS "projectId",
          r.party_id IS NOT NULL AS "hasClient"
        FROM kin_records r WHERE r.org_id = ${orgId} AND r.scope_id IS NULL
          AND r.record_id > ${after}
        ORDER BY r.record_id LIMIT ${PAGE}`;
      more = rows.length === PAGE;
      after = rows.at(-1)?.recordId ?? after;
      const decided = new Map<string, KinScopeId>();
      for (const row of rows) {
        const person = row.privateTo === null ? undefined : decodePerson(row.privateTo);
        const ownersDoc =
          row.companyMail === 1 ||
          row.ownerTurn === 1 ||
          row.mailboxes > 1 ||
          (person !== undefined && person._tag === "None");
        const facts: RecordScopeFacts = {
          registerId: row.registerId,
          privateTo: !ownersDoc && person?._tag === "Some" ? person.value : null,
          bank: row.bank === 1,
          labelled: row.labelled === 1,
          ownersDoc,
          draft: row.draft === 1,
          money: row.money === 1,
          teamList: row.teamList === 1,
          teamShared: row.teamShared === 1,
          companyHome: row.companyHome === 1,
          projectId: row.projectId,
          hasClient: row.hasClient === 1,
        };
        const scope = recordScope(row.recordId, facts);
        decided.set(row.recordId, scope);
        seen.add(scope);
      }
      yield* assign(orgId, "kin_records", decided);
      total += rows.length;
    }
    return total;
  });

  const backfillFiles = Effect.fn("KinScopes.backfillFiles")(function* (
    orgId: KinOrgId,
    seen: Set<KinScopeId>,
  ) {
    type Node = Pick<FileNodeFacts, "audience" | "role"> & {
      readonly fileId: string;
      readonly ownersOnly: number;
      readonly trashed: number;
    };
    let total = 0;
    let after = 0;
    let more = true;
    while (more) {
      // oxlint-disable-next-line t3code/kin-file-reads -- each item's own labels, read to name its scope; shown to no one.
      const rows = yield* sql<
        Node & {
          readonly chainJson: string | null;
          readonly untrusted: number;
          readonly serial: number;
          readonly recordId: string | null;
          readonly docScope: string | null;
        }
      >`SELECT f.file_id AS "fileId", f.chain_json AS "chainJson", f.audience,
          f.owners_only AS "ownersOnly", f.role, f.trashed_at IS NOT NULL AS trashed,
          f.untrusted, f.record_id AS "recordId", f.serial,
          (SELECT d.scope_id FROM kin_records d WHERE d.org_id = f.org_id
            AND d.record_id = f.record_id) AS "docScope"
        FROM kin_files f WHERE f.org_id = ${orgId} AND f.scope_id IS NULL AND f.serial > ${after}
        ORDER BY f.serial LIMIT ${PAGE}`;
      more = rows.length === PAGE;
      after = rows.at(-1)?.serial ?? after;
      const chains = new Map(rows.map((row) => [row.fileId, idsOf(row.chainJson)]));
      const above = [...new Set([...chains.values()].flatMap((ids) => ids ?? []))];
      const nodes = new Map<string, Node>();
      for (const chunk of chunksOf(above)) {
        // oxlint-disable-next-line t3code/kin-file-reads -- the folders above those items, for the same reason.
        const found = yield* sql<Node>`SELECT f.file_id AS "fileId", f.audience,
            f.owners_only AS "ownersOnly", f.role, f.trashed_at IS NOT NULL AS trashed
          FROM kin_files f WHERE f.org_id = ${orgId} AND f.file_id IN ${sql.in(chunk)}
          ORDER BY f.file_id`;
        for (const node of found) nodes.set(node.fileId, node);
      }
      const nodeOf = (node: Node): FileNodeFacts => ({
        audience: node.audience,
        ownersOnly: node.ownersOnly === 1,
        role: node.role,
        trashed: node.trashed === 1,
      });
      const gateIds = [
        ...new Set(
          [...rows, ...nodes.values()].flatMap((node) => {
            const role = node.role?.split("~")[0];
            const at = role?.indexOf(":") ?? -1;
            return role === undefined || at < 0 ? [] : [role.slice(at + 1)];
          }),
        ),
      ];
      const gates = new Map<string, KinScopeId>();
      for (const chunk of chunksOf(gateIds)) {
        const found = yield* sql<{ recordId: string; scopeId: string | null }>`SELECT
            g.record_id AS "recordId", g.scope_id AS "scopeId" FROM kin_records g
          WHERE g.org_id = ${orgId} AND g.record_id IN ${sql.in(chunk)} ORDER BY g.record_id`;
        for (const gate of found) {
          const scope = scopeOf(gate.scopeId);
          if (scope !== undefined) gates.set(gate.recordId, scope);
        }
      }
      const decided = new Map<string, KinScopeId>();
      for (const row of rows) {
        const ids = chains.get(row.fileId);
        const folders = ids?.map((id) => nodes.get(id));
        const scope = fileScope({
          chain:
            folders === undefined || folders.some((node) => node === undefined)
              ? null
              : [
                  ...folders.flatMap((node) => (node === undefined ? [] : [nodeOf(node)])),
                  nodeOf(row),
                ],
          untrusted: row.untrusted === 1,
          docScope: row.recordId === null ? undefined : (scopeOf(row.docScope) ?? null),
          gateScope: (role) => gates.get(role.slice(role.indexOf(":") + 1)),
        });
        decided.set(row.fileId, scope);
        seen.add(scope);
      }
      yield* assign(orgId, "kin_files", decided);
      total += rows.length;
    }
    return total;
  });

  const backfillChats = Effect.fn("KinScopes.backfillChats")(function* (
    orgId: KinOrgId,
    seen: Set<KinScopeId>,
  ) {
    let total = 0;
    let after = "";
    let more = true;
    while (more) {
      const rows = yield* sql<{
        chatId: string;
        kind: string;
        people: string;
        taskRecordId: string | null;
        taskScope: string | null;
      }>`SELECT c.chat_id AS "chatId", c.kind,
          (SELECT json_group_array(m.person_id) FROM kin_chat_members m
            WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
              AND m.principal_kind = 'person') AS people,
          c.task_record_id AS "taskRecordId",
          (SELECT t.scope_id FROM kin_records t WHERE t.org_id = c.org_id
            AND t.record_id = c.task_record_id) AS "taskScope"
        FROM kin_chats c WHERE c.org_id = ${orgId} AND c.scope_id IS NULL AND c.chat_id > ${after}
        ORDER BY c.chat_id LIMIT ${PAGE}`;
      more = rows.length === PAGE;
      after = rows.at(-1)?.chatId ?? after;
      const decided = new Map<string, KinScopeId>();
      for (const row of rows) {
        const people = (idsOf(row.people) ?? []).map((id) => decodePerson(id));
        const scope = people.some((person) => person._tag === "None")
          ? KIN_SCOPE_OWNERS
          : chatScope({
              kind: row.kind,
              people: people.flatMap((person) => (person._tag === "Some" ? [person.value] : [])),
              taskScope: row.taskRecordId === null ? undefined : (scopeOf(row.taskScope) ?? null),
            });
        decided.set(row.chatId, scope);
        seen.add(scope);
      }
      yield* assign(orgId, "kin_chats", decided);
      total += rows.length;
    }
    return total;
  });

  const backfillEntityScopes = Effect.fn("KinScopes.backfillEntityScopes")(
    function* (orgId: KinOrgId) {
      yield* ensureOrgScopes(orgId);
      const seen = new Set<KinScopeId>();
      // Entries first: a doc's file and a task's chat start where the doc and the task did.
      const records = yield* backfillRecords(orgId, seen);
      const files = yield* backfillFiles(orgId, seen);
      const chats = yield* backfillChats(orgId, seen);
      // Someone no longer here still has a scope for what was theirs alone; nobody is in it.
      const now = yield* Clock.currentTimeMillis;
      for (const scopeId of seen) {
        const ref = parseKinScopeId(scopeId);
        if (ref?.kind !== "private") continue;
        yield* sql`INSERT INTO kin_scopes (org_id, scope_id, kind, label, ref_id, created_at)
          VALUES (${orgId}, ${scopeId}, 'private', COALESCE((SELECT p.display_name
            FROM kin_people p WHERE p.org_id = ${orgId} AND p.person_id = ${ref.personId}), ''),
            ${ref.personId}, ${now})
          ON CONFLICT DO NOTHING`;
      }
      return { records, files, chats };
    },
    (effect) => sql.withTransaction(effect),
  );

  const transferScope = Effect.fn("KinScopes.transferScope")(
    function* (orgId: KinOrgId, actor: KinScopeActor, transfer: KinScopeTransfer) {
      const key = ENTITY_KEYS[transfer.table];
      const [row] = yield* sql<{ scopeId: string | null }>`SELECT scope_id AS "scopeId"
        FROM ${sql.literal(transfer.table)}
        WHERE org_id = ${orgId} AND ${sql.literal(key)} = ${transfer.entityId}`;
      const current = scopeOf(row?.scopeId);
      const asking = [...new Set(actor._tag === "person" ? [actor.personId] : actor.people)];
      if (current === undefined || asking.length === 0) return yield* notFound;
      const has = yield* activeMembers(orgId, current);
      if (!asking.every((person) => has.has(person))) return yield* notFound;
      const [known] = yield* sql`SELECT 1 FROM kin_scopes
        WHERE org_id = ${orgId} AND scope_id = ${transfer.nextScopeId}`;
      if (known === undefined) return yield* notFound;
      if (transfer.nextScopeId === current)
        return { previousScopeId: current, scopeId: current, widened: false };

      const gets = yield* activeMembers(orgId, transfer.nextScopeId);
      const widened = [...gets.keys()].some((person) => !has.has(person));
      const narrowed = [...has.keys()].some((person) => !gets.has(person));
      if (widened && actor._tag === "agent") return yield* agentWidening;
      if (widened || narrowed) {
        const owners = yield* activeMembers(orgId, KIN_SCOPE_OWNERS);
        if (!asking.every((person) => has.get(person) === "admin" || owners.has(person)))
          return yield* noAuthority;
      }
      if (widened && !(actor._tag === "person" && actor.ownTap)) return yield* tapNeeded;
      yield* sql`UPDATE ${sql.literal(transfer.table)} SET scope_id = ${transfer.nextScopeId}
        WHERE org_id = ${orgId} AND ${sql.literal(key)} = ${transfer.entityId}`;
      return { previousScopeId: current, scopeId: transfer.nextScopeId, widened };
    },
    (effect) => sql.withTransaction(effect),
  );

  return KinScopes.of({
    ensureOrgScopes,
    syncMemberships,
    backfillEntityScopes,
    scopesOfPerson,
    effectiveTurnScopes,
    transferScope,
  });
});

export const layer = Layer.effect(KinScopes, make);
