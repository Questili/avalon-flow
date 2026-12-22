import {
  KIN_INVOICE_CHAT_TEAM_PREFIX,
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

import { targetless } from "../numbers/numberRows.ts";
import { docHomeEntry, docInheritedSensitive, docPictureOrigin } from "../docs/docRules.ts";
import { isOwnerLevelSql } from "../people/KinAccess.ts";
import {
  bankRow,
  scopeLabelled,
  MONEY_DOC_KINDS,
  pictureOrigin,
  teamListOf,
} from "../work/teamView.ts";
import {
  chatScope,
  fileScope,
  narrowerScope,
  recordScope,
  type FileNodeFacts,
  type RecordScopeFacts,
} from "./scopeBackfill.ts";

// Access scopes: the compartments a chat, an entry and a file live in, and who is in each. One
// rule reads them (`inViewerScopesSql`): a row is seen by people who are all in its scope now. No
// scope, a scope nobody is in and a person whose access was removed all read as nothing. Work asks
// it for every entry but a doc (`work/teamView.ts`), which is still read by its place in Files.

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
  kin_docs: "record_id",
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
  /** Someone who could not see it before can now, or could as the people in the two change. */
  readonly widened: boolean;
}

export interface KinScopeBackfilled {
  readonly records: number;
  readonly files: number;
  readonly chats: number;
}

// One answer for a missing item, one with no scope and one the asker isn't in, and the same for
// where it is to go: none is told apart.
const notFound = new KinChatError({ reason: "not_found", message: "No such item." });
const notToOnePerson = new KinChatError({
  reason: "not_allowed",
  message: "What others can see can't be made one person's alone.",
});
const agentWidening = new KinChatError({
  reason: "not_allowed",
  message: "Only a person can let more people see this, with their own tap in Avalon Flow.",
});
const tapNeeded = new KinChatError({
  reason: "not_allowed",
  message: "Letting more people see this takes your own tap in Avalon Flow.",
});
const chatFollowsFacts = new KinChatError({
  reason: "not_allowed",
  message: "A chat with one person stays theirs, and a task's discussion goes where its task does.",
});
const noAuthority = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner or whoever runs this space can change who sees this.",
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

/**
 * Everyone in `to` is in `from` by how scopes are made, whoever is in them today: everyone is in
 * `company`, and the owner level is in every department and project. Any other move may let
 * someone new in, now or when people change, even while both hold the same people.
 */
const staysWithin = (from: KinScopeId, to: KinScopeId) => {
  if (from === to) return true;
  const kind = parseKinScopeId(from)?.kind;
  const next = parseKinScopeId(to)?.kind;
  if (next === undefined || next === "private" || next === "company") return false;
  if (kind === "company") return true;
  return (kind === "dept" || kind === "project") && next === "owners";
};

/** What a person is in the scope of row `m`: the most a grant and Kin's own reasons give them. */
export const scopeRoleSql = (m: string) =>
  `CASE WHEN ${m}.role = 'admin' OR ${m}.derived_role = 'admin' THEN 'admin' ELSE 'member' END`;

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

export { inPersonScopeSql, inViewerScopesSql } from "./scopeSight.ts";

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
    /** The people in a scope now, whose access wasn't removed: everyone who reads its chat. */
    readonly scopeReaders: (
      orgId: KinOrgId,
      scopeId: KinScopeId,
    ) => Effect.Effect<ReadonlySet<KinPersonId>, SqlError>;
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
     * What a turn that answers in these chats reads by. `scopes`: `effectiveTurnScopes` over every
     * one of them. `readers`: the people below the owner level who read one of those chats by
     * its scope, whether or not they have opened it: what the turn says there is theirs to read,
     * so it reads only what they see too. A chat with no scope yet adds no one.
     */
    readonly turnReach: (
      orgId: KinOrgId,
      turn: {
        readonly people: ReadonlyArray<KinPersonId>;
        readonly chatIds: ReadonlyArray<string>;
      },
    ) => Effect.Effect<
      { readonly scopes: ReadonlySet<KinScopeId>; readonly readers: ReadonlyArray<KinPersonId> },
      SqlError
    >;
    /**
     * Moves one chat, entry or file to another scope. Everyone asking must be in its scope now,
     * run that scope or be at the owner level, and be in the scope it goes to. Nothing shared
     * becomes one person's alone. A move that may let anyone new see it, today or by how the two
     * scopes are made, also takes a person's own tap, never an agent.
     */
    readonly transferScope: (
      orgId: KinOrgId,
      actor: KinScopeActor,
      transfer: KinScopeTransfer,
    ) => Effect.Effect<KinScopeTransferred, KinChatError | SqlError>;
    /** The scope each of these entries has by what it is now (`recordScope`), stored or not. */
    readonly recordFactScopes: (
      orgId: KinOrgId,
      recordIds: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyMap<string, KinScopeId>, SqlError>;
    /**
     * Names these entries' scopes inside the write that made or changed them: each is in the
     * scope it has by what it is now. An entry moves by its own facts (shared, labelled, its
     * project, its client), which Work's own writes change; a task's discussion goes with it.
     */
    readonly followRecordFacts: (
      orgId: KinOrgId,
      recordIds: ReadonlyArray<string>,
    ) => Effect.Effect<void, SqlError>;
    /**
     * `followRecordFacts` for every entry of these lists, or of the company with none named:
     * for a change that is no entry's own write (a list opened to the team, a section switched).
     */
    readonly followListFacts: (
      orgId: KinOrgId,
      lists?: ReadonlyArray<string>,
    ) => Effect.Effect<void, SqlError>;
    /** The scope this chat has by its kind, people and task now (`chatScope`); none if no chat. */
    readonly chatFactScope: (
      orgId: KinOrgId,
      chatId: string,
    ) => Effect.Effect<KinScopeId | undefined, SqlError>;
    /** `followRecordFacts` for a chat: named when made, and again as its people change. */
    readonly followChatFacts: (
      orgId: KinOrgId,
      chatId: string,
      before?: KinScopeId,
    ) => Effect.Effect<void, SqlError>;
  }
>()("t3/kin/access/KinScopes") {}

/**
 * The scopes' operations over a caller's own connection, so a write to people, entries or chats
 * names scopes inside its own transaction and no read ever sees one without the other.
 */
export const scopesOver = (sql: SqlClient.SqlClient): KinScopes["Service"] => {
  /** The org's people with access now, as `(scope, person) -> role`: the people a scope has. */
  const activeMembers = Effect.fn("KinScopes.activeMembers")(function* (
    orgId: KinOrgId,
    scopeId: KinScopeId,
  ) {
    const rows = yield* sql<{ personId: string; role: string }>`SELECT m.person_id AS "personId",
        ${sql.literal(scopeRoleSql("m"))} AS role FROM kin_scope_members m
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
   * scope but another person's own; a project's lead is one of its members, as its people are.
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
      UNION ALL SELECT 'project:' || r.record_id, a.person_id, 'member' FROM kin_records r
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
      // A membership a person granted stays while they have access, at the role they gave; what
      // Kin derived is set again each time and goes when its reason does, so a level or a project
      // someone no longer has leaves nothing behind. No grant makes an owner, or lets anyone into
      // another person's scope.
      yield* sql`${derivedSql(orgId)} DELETE FROM kin_scope_members
        WHERE org_id = ${orgId} AND (
          person_id NOT IN (SELECT a.person_id FROM active a)
          OR (scope_id LIKE 'private:%' AND scope_id <> 'private:' || person_id)
          OR (scope_id = 'owners'
            AND person_id NOT IN (SELECT a.person_id FROM active a WHERE a.top))
          OR (granted_by IS NULL AND NOT EXISTS (SELECT 1 FROM derived d
            WHERE d.scope_id = kin_scope_members.scope_id
              AND d.person_id = kin_scope_members.person_id)))`;
      yield* sql`${derivedSql(orgId)} UPDATE kin_scope_members SET derived_role = (SELECT d.role
          FROM derived d WHERE d.scope_id = kin_scope_members.scope_id
            AND d.person_id = kin_scope_members.person_id)
        WHERE org_id = ${orgId} AND derived_role IS NOT (SELECT d.role FROM derived d
          WHERE d.scope_id = kin_scope_members.scope_id
            AND d.person_id = kin_scope_members.person_id)`;
      yield* sql`${derivedSql(orgId)} INSERT INTO kin_scope_members
          (org_id, scope_id, person_id, derived_role, granted_at)
        SELECT ${orgId}, d.scope_id, d.person_id, d.role, ${now} FROM derived d WHERE true
        ON CONFLICT (org_id, scope_id, person_id) DO NOTHING`;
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

  const turnReach = Effect.fn("KinScopes.turnReach")(function* (
    orgId: KinOrgId,
    turn: {
      readonly people: ReadonlyArray<KinPersonId>;
      readonly chatIds: ReadonlyArray<string>;
    },
  ) {
    const chatScopes = new Set<KinScopeId>();
    for (const chunk of chunksOf([...new Set(turn.chatIds)])) {
      const rows = yield* sql<{ scopeId: string | null }>`SELECT DISTINCT scope_id AS "scopeId"
        FROM kin_chats WHERE org_id = ${orgId} AND chat_id IN ${sql.in(chunk)}
        ORDER BY scope_id`;
      for (const row of rows) {
        const scope = scopeOf(row.scopeId);
        if (scope !== undefined) chatScopes.add(scope);
      }
    }
    let scopes = yield* effectiveTurnScopes(orgId, { people: turn.people });
    const readers = new Set<KinPersonId>();
    for (const chatScopeId of chatScopes) {
      const within = yield* effectiveTurnScopes(orgId, { people: turn.people, chatScopeId });
      scopes = new Set([...scopes].filter((scope) => within.has(scope)));
      const below = yield* sql<{ personId: string }>`SELECT m.person_id AS "personId"
        FROM kin_scope_members m
        JOIN kin_people p ON p.org_id = m.org_id AND p.person_id = m.person_id
        WHERE m.org_id = ${orgId} AND m.scope_id = ${chatScopeId} AND p.removed_at IS NULL
          AND NOT ${sql.literal(isOwnerLevelSql("p"))}
        ORDER BY m.person_id`;
      for (const row of below) {
        const person = decodePerson(row.personId);
        if (person._tag === "Some") readers.add(person.value);
      }
    }
    return { scopes, readers: [...readers].toSorted() };
  });

  /** `unnamed`: only rows with no scope yet. `narrowed`: rows this pass found a narrower one for. */
  const assign = Effect.fn("KinScopes.assign")(function* (
    orgId: KinOrgId,
    table: KinScopedTable,
    decided: ReadonlyMap<string, KinScopeId>,
    rows: "unnamed" | "narrowed" = "unnamed",
  ) {
    const byScope = new Map<KinScopeId, Array<string>>();
    for (const [id, scope] of decided) byScope.set(scope, [...(byScope.get(scope) ?? []), id]);
    for (const [scope, ids] of byScope)
      for (const chunk of chunksOf(ids)) {
        yield* sql`UPDATE ${sql.literal(table)} SET scope_id = ${scope}
          WHERE org_id = ${orgId} AND ${rows === "unnamed" ? sql`scope_id IS NULL` : sql`scope_id IS NOT NULL`}
            AND ${sql.literal(ENTITY_KEYS[table])} IN ${sql.in(chunk)}`;
      }
  });

  /** One page of entries past `after`, each with the scope it has by what it is now. */
  const recordFactsPage = Effect.fn("KinScopes.recordFactsPage")(function* (
    orgId: KinOrgId,
    which: Statement.Fragment,
    after: string,
  ) {
    const onTeamList = sql`COALESCE(r.sensitive = 0 AND ${teamListOf(sql, "open")}
      AND r.created_at >= (SELECT json_extract(g.definition_json, '$.teamSince')
        FROM kin_registers g WHERE g.org_id = r.org_id AND g.register_id = r.register_id), 0)`;
    const mail = sql`json_valid(fv.file_json)
      AND json_extract(fv.file_json, '$.source.kind') = 'mail'`;
    const versions = sql`FROM kin_doc_versions fv
      WHERE fv.org_id = r.org_id AND fv.record_id = r.record_id`;
    const home = sql`json_extract(r.fields_json, '$.home')`;
    {
      // oxlint-disable-next-line t3code/kin-file-reads -- each entry's own labels and place, and whether its file is gone, read to name its scope; shown to no one.
      const rows = yield* sql<{
        recordId: KinRecordId;
        registerId: string;
        stored: string | null;
        closedList: number;
        privateTo: string | null;
        mailboxes: number;
        companyMail: number;
        ownerTurn: number;
        nonMailOwnerTurn: number;
        bank: number;
        labelled: number;
        draft: number;
        money: number;
        teamList: number;
        teamShared: number;
        companyHome: number;
        hasProject: number;
        projectId: KinRecordId | null;
        hasParty: number;
        hasClient: number;
        purged: number;
        computedGoal: number;
        picture: number;
        pictureOpen: number;
      }>`SELECT r.record_id AS "recordId", r.register_id AS "registerId", r.scope_id AS stored,
          ${teamListOf(sql, "closed")} AS "closedList",
          (SELECT json_extract(fv.file_json, '$.source.privateTo') ${versions} AND ${mail}
            AND json_extract(fv.file_json, '$.source.privateTo') IS NOT NULL
            ORDER BY fv.version DESC LIMIT 1) AS "privateTo",
          (SELECT COUNT(DISTINCT json_extract(fv.file_json, '$.source.privateTo')) ${versions}
            AND ${mail}) AS mailboxes,
          EXISTS (SELECT 1 ${versions} AND fv.body_kind = 'file'
            AND (fv.file_json IS NULL OR NOT json_valid(fv.file_json)
            OR (json_extract(fv.file_json, '$.source.kind') = 'mail'
              AND json_extract(fv.file_json, '$.source.privateTo') IS NULL))) AS "companyMail",
          (r.register_id = 'docs' AND r.team_shared = 0 AND r.project_id IS NULL
            AND ${home} IS NOT 'company'
            AND EXISTS (SELECT 1 ${versions} AND fv.audience = 'owner_only')) AS "ownerTurn",
          (r.register_id = 'docs' AND r.team_shared = 0 AND r.project_id IS NULL
            AND ${home} IS NOT 'company'
            AND EXISTS (SELECT 1 ${versions} AND fv.audience = 'owner_only'
              AND NOT (${mail} AND json_extract(fv.file_json, '$.source.privateTo') IS NOT NULL))) AS "nonMailOwnerTurn",
          ${bankRow(sql)} AS bank,
          ${scopeLabelled(sql)} AS labelled,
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
          r.project_id IS NOT NULL AS "hasProject",
          (SELECT p.record_id FROM kin_records p WHERE p.org_id = r.org_id
            AND p.record_id = r.project_id AND p.register_id = 'projects') AS "projectId",
          r.party_id IS NOT NULL AS "hasParty",
          EXISTS (SELECT 1 FROM kin_records hc WHERE hc.org_id = r.org_id
            AND hc.record_id = r.party_id) AS "hasClient",
          (NOT EXISTS (SELECT 1 FROM kin_files s WHERE s.org_id = r.org_id
              AND s.record_id = r.record_id)
            AND EXISTS (SELECT 1 FROM kin_file_changes fh WHERE fh.org_id = r.org_id
              AND fh.source_key = 'doc:' || r.record_id)) AS purged,
          (r.register_id = 'goals' AND ${targetless(sql)}
            AND json_type(r.fields_json, '$.spec') IS NOT NULL) AS "computedGoal",
          (r.register_id = 'docs' AND ${pictureOrigin(sql)}) AS picture,
          COALESCE((SELECT fv.audience = 'shared' ${versions}
            ORDER BY fv.version DESC LIMIT 1), 0) AS "pictureOpen"
        FROM kin_records r WHERE r.org_id = ${orgId} AND ${which}
          AND r.record_id > ${after}
        ORDER BY r.record_id LIMIT ${PAGE}`;
      const decided = new Map<string, KinScopeId>();
      const stored = new Map<string, string | null>();
      for (const row of rows) {
        stored.set(row.recordId, row.stored);
        const person = row.privateTo === null ? undefined : decodePerson(row.privateTo);
        // Cancel personal-mailbox scoping on mail ambiguity, unreadable mail metadata, or any
        // non-mail owner-only edit (which hides the doc from non-owners and keeps co-owners in).
        // A pure mail save in an owner's own turn stays private to that owner.
        const cancelPrivate =
          row.companyMail === 1 ||
          row.mailboxes > 1 ||
          row.nonMailOwnerTurn === 1 ||
          (person !== undefined && person._tag === "None");
        const ownersDoc = cancelPrivate || row.ownerTurn === 1;
        const facts: RecordScopeFacts = {
          registerId: row.registerId,
          privateTo: !cancelPrivate && person?._tag === "Some" ? person.value : null,
          bank: row.bank === 1,
          labelled: row.labelled === 1,
          ownersDoc,
          draft: row.draft === 1,
          closedList: row.closedList === 1,
          purged: row.purged === 1,
          computedGoal: row.computedGoal === 1,
          picture: row.picture === 1 ? (row.pictureOpen === 1 ? "open" : "kept") : null,
          money: row.money === 1,
          teamList: row.teamList === 1,
          teamShared: row.teamShared === 1,
          companyHome: row.companyHome === 1,
          project: row.projectId !== null ? row.projectId : row.hasProject === 1 ? "gone" : null,
          client: row.hasClient === 1 ? "here" : row.hasParty === 1 ? "gone" : null,
        };
        decided.set(row.recordId, recordScope(row.recordId, facts));
      }
      return { decided, stored, last: rows.at(-1)?.recordId, full: rows.length === PAGE };
    }
  });

  /** One page of docs past `after` in `kin_docs`, each with the scope it has by what it is now. */
  const docFactsPage = Effect.fn("KinScopes.docFactsPage")(function* (
    orgId: KinOrgId,
    which: Statement.Fragment,
    after: string,
  ) {
    const mail = sql`json_valid(fv.file_json)
      AND json_extract(fv.file_json, '$.source.kind') = 'mail'`;
    const versions = sql`FROM kin_doc_versions fv
      WHERE fv.org_id = r.org_id AND fv.record_id = r.record_id`;
    const home = sql`json_extract(r.fields_json, '$.home')`;
    // oxlint-disable-next-line t3code/kin-file-reads -- each doc's own labels and whether its file is gone, read to name its scope; shown to no one.
    const rows = yield* sql<{
      recordId: KinRecordId;
      stored: string | null;
      privateTo: string | null;
      mailboxes: number;
      companyMail: number;
      ownerTurn: number;
      nonMailOwnerTurn: number;
      labelled: number;
      draft: number;
      money: number;
      teamShared: number;
      companyHome: number;
      hasProject: number;
      projectId: KinRecordId | null;
      hasParty: number;
      hasClient: number;
      purged: number;
      picture: number;
      pictureOpen: number;
    }>`SELECT r.record_id AS "recordId", r.scope_id AS stored,
        (SELECT json_extract(fv.file_json, '$.source.privateTo') ${versions} AND ${mail}
          AND json_extract(fv.file_json, '$.source.privateTo') IS NOT NULL
          ORDER BY fv.version DESC LIMIT 1) AS "privateTo",
        (SELECT COUNT(DISTINCT json_extract(fv.file_json, '$.source.privateTo')) ${versions}
          AND ${mail}) AS mailboxes,
        EXISTS (SELECT 1 ${versions} AND fv.body_kind = 'file'
          AND (fv.file_json IS NULL OR NOT json_valid(fv.file_json)
          OR (json_extract(fv.file_json, '$.source.kind') = 'mail'
            AND json_extract(fv.file_json, '$.source.privateTo') IS NULL))) AS "companyMail",
        (r.team_shared = 0 AND r.project_id IS NULL
          AND ${home} IS NOT 'company'
          AND EXISTS (SELECT 1 ${versions} AND fv.audience = 'owner_only')) AS "ownerTurn",
        (r.team_shared = 0 AND r.project_id IS NULL
          AND ${home} IS NOT 'company'
          AND EXISTS (SELECT 1 ${versions} AND fv.audience = 'owner_only'
            AND NOT (${mail} AND json_extract(fv.file_json, '$.source.privateTo') IS NOT NULL))) AS "nonMailOwnerTurn",
        COALESCE(${docInheritedSensitive(sql)} OR r.sensitive = 1, 1) AS labelled,
        (json_extract(r.fields_json, '$.draftFor') IS NOT NULL
          AND r.team_shared = 0 AND ${home} IS NOT 'company') AS draft,
        (COALESCE(r.category IN ${sql.in(MONEY_DOC_KINDS)}, 0)
          OR EXISTS (SELECT 1 ${versions} AND fv.body_kind = 'file'
            AND json_valid(fv.file_json) AND json_extract(fv.file_json, '$.number') IS NOT NULL)
          OR EXISTS (SELECT 1 FROM kin_doc_versions mv
            JOIN kin_doc_jobs mj ON mj.org_id = mv.org_id AND mj.worker_id = mv.worker_id
            JOIN kin_records me ON me.org_id = mj.org_id AND me.record_id = mj.entry_record_id
            WHERE mv.org_id = r.org_id AND mv.record_id = r.record_id
              AND me.register_id NOT IN ${sql.in(NOT_COMPANY_LISTS)})) AS money,
        r.team_shared AS "teamShared",
        COALESCE(${home} = 'company', 0) AS "companyHome",
        r.project_id IS NOT NULL AS "hasProject",
        -- A project moved to a Space has a new id; its scope is still named after the old one.
        COALESCE((SELECT p.record_id FROM kin_records p WHERE p.org_id = r.org_id
            AND p.record_id = r.project_id AND p.register_id = 'projects'),
          CASE WHEN ${docHomeEntry(sql, "project_id")} IS NOT NULL THEN
            (SELECT substr(ps.scope_id, length('project:') + 1) FROM kin_scopes ps
              WHERE ps.org_id = r.org_id AND ps.kind = 'project' AND ps.ref_id = r.project_id)
          END) AS "projectId",
        r.party_id IS NOT NULL AS "hasParty",
        ${docHomeEntry(sql, "party_id")} IS NOT NULL AS "hasClient",
        (NOT EXISTS (SELECT 1 FROM kin_files s WHERE s.org_id = r.org_id
            AND s.record_id = r.record_id)
          AND EXISTS (SELECT 1 FROM kin_file_changes fh WHERE fh.org_id = r.org_id
            AND fh.source_key = 'doc:' || r.record_id)) AS purged,
        ${docPictureOrigin(sql)} AS picture,
        COALESCE((SELECT fv.audience = 'shared' ${versions}
          ORDER BY fv.version DESC LIMIT 1), 0) AS "pictureOpen"
      FROM kin_docs r WHERE r.org_id = ${orgId} AND ${which}
        AND r.record_id > ${after}
      ORDER BY r.record_id LIMIT ${PAGE}`;
    const decided = new Map<string, KinScopeId>();
    const stored = new Map<string, string | null>();
    for (const row of rows) {
      stored.set(row.recordId, row.stored);
      const person = row.privateTo === null ? undefined : decodePerson(row.privateTo);
      const cancelPrivate =
        row.companyMail === 1 ||
        row.mailboxes > 1 ||
        row.nonMailOwnerTurn === 1 ||
        (person !== undefined && person._tag === "None");
      const ownersDoc = cancelPrivate || row.ownerTurn === 1;
      const facts: RecordScopeFacts = {
        registerId: "docs",
        privateTo: !cancelPrivate && person?._tag === "Some" ? person.value : null,
        bank: false,
        labelled: row.labelled === 1,
        ownersDoc,
        draft: row.draft === 1,
        closedList: false,
        purged: row.purged === 1,
        computedGoal: false,
        picture: row.picture === 1 ? (row.pictureOpen === 1 ? "open" : "kept") : null,
        money: row.money === 1,
        teamList: false,
        teamShared: row.teamShared === 1,
        companyHome: row.companyHome === 1,
        project: row.projectId !== null ? row.projectId : row.hasProject === 1 ? "gone" : null,
        client: row.hasClient === 1 ? "here" : row.hasParty === 1 ? "gone" : null,
      };
      decided.set(row.recordId, recordScope(row.recordId, facts));
    }
    return { decided, stored, last: rows.at(-1)?.recordId, full: rows.length === PAGE };
  });

  const backfillRecords = Effect.fn("KinScopes.backfillRecords")(function* (
    orgId: KinOrgId,
    seen: Set<KinScopeId>,
    backfilled: Set<string>,
  ) {
    let total = 0;
    // Pages by id, so a pass ends even where a row could not be named.
    let after = "";
    let more = true;
    while (more) {
      const page = yield* recordFactsPage(orgId, sql`r.scope_id IS NULL`, after);
      more = page.full;
      after = page.last ?? after;
      for (const [recordId, scope] of page.decided) {
        backfilled.add(recordId);
        seen.add(scope);
      }
      yield* assign(orgId, "kin_records", page.decided);
      total += page.decided.size;
    }
    after = "";
    more = true;
    while (more) {
      const page = yield* docFactsPage(orgId, sql`r.scope_id IS NULL`, after);
      more = page.full;
      after = page.last ?? after;
      for (const [recordId, scope] of page.decided) {
        backfilled.add(recordId);
        seen.add(scope);
      }
      yield* assign(orgId, "kin_docs", page.decided);
      total += page.decided.size;
    }
    return total;
  });

  const recordFactScopes = Effect.fn("KinScopes.recordFactScopes")(function* (
    orgId: KinOrgId,
    recordIds: ReadonlyArray<string>,
  ) {
    const scopes = new Map<string, KinScopeId>();
    for (const chunk of chunksOf([...new Set(recordIds)])) {
      const page = yield* recordFactsPage(orgId, sql`r.record_id IN ${sql.in(chunk)}`, "");
      for (const [recordId, scope] of page.decided) scopes.set(recordId, scope);
      const docPage = yield* docFactsPage(orgId, sql`r.record_id IN ${sql.in(chunk)}`, "");
      for (const [recordId, scope] of docPage.decided) scopes.set(recordId, scope);
    }
    return scopes;
  });

  /** A scope of someone's own has a row, so it is listed with the rest; who is in it is theirs. */
  const ensurePrivateScopes = Effect.fn("KinScopes.ensurePrivateScopes")(function* (
    orgId: KinOrgId,
    scopes: Iterable<KinScopeId>,
  ) {
    const own = [...new Set(scopes)].flatMap((scopeId) => {
      const ref = parseKinScopeId(scopeId);
      return ref?.kind === "private" ? [{ scopeId, personId: ref.personId }] : [];
    });
    if (own.length === 0) return;
    const now = yield* Clock.currentTimeMillis;
    for (const { scopeId, personId } of own)
      yield* sql`INSERT INTO kin_scopes (org_id, scope_id, kind, label, ref_id, created_at)
        VALUES (${orgId}, ${scopeId}, 'private', COALESCE((SELECT p.display_name
          FROM kin_people p WHERE p.org_id = ${orgId} AND p.person_id = ${personId}), ''),
          ${personId}, ${now})
        ON CONFLICT DO NOTHING`;
  });

  // Runs inside the write that made or changed the entries, so it opens no transaction of its
  // own and reads their facts and the scope they have in one statement for up to a page of
  // them: an import of thousands names its entries in a few statements a chunk.
  const followRecordFacts = Effect.fn("KinScopes.followRecordFacts")(function* (
    orgId: KinOrgId,
    recordIds: ReadonlyArray<string>,
  ) {
    const named = new Map<string, KinScopeId>();
    const moved = new Map<string, KinScopeId>();
    const docNamed = new Map<string, KinScopeId>();
    const docMoved = new Map<string, KinScopeId>();
    for (const chunk of chunksOf([...new Set(recordIds)])) {
      const page = yield* recordFactsPage(orgId, sql`r.record_id IN ${sql.in(chunk)}`, "");
      for (const [recordId, scope] of page.decided) {
        const stored = page.stored.get(recordId) ?? null;
        if (stored !== scope) (stored === null ? named : moved).set(recordId, scope);
      }
      const docPage = yield* docFactsPage(orgId, sql`r.record_id IN ${sql.in(chunk)}`, "");
      for (const [recordId, scope] of docPage.decided) {
        const stored = docPage.stored.get(recordId) ?? null;
        if (stored !== scope) (stored === null ? docNamed : docMoved).set(recordId, scope);
      }
    }
    yield* assign(orgId, "kin_records", named);
    yield* assign(orgId, "kin_records", moved, "narrowed");
    yield* assign(orgId, "kin_docs", docNamed);
    yield* assign(orgId, "kin_docs", docMoved, "narrowed");
    yield* ensurePrivateScopes(orgId, [
      ...named.values(),
      ...moved.values(),
      ...docNamed.values(),
      ...docMoved.values(),
    ]);
    // A task's discussion is read by whoever reads the task: its chat goes where the task does.
    // An entry named for the first time is new, and has none yet.
    const byScope = new Map<KinScopeId, Array<string>>();
    for (const [id, scope] of moved) byScope.set(scope, [...(byScope.get(scope) ?? []), id]);
    for (const [scope, ids] of byScope)
      for (const chunk of chunksOf(ids))
        yield* sql`UPDATE kin_chats SET scope_id = ${scope}
          WHERE org_id = ${orgId} AND task_record_id IN ${sql.in(chunk)} AND kind <> 'direct'
            AND scope_id IS NOT ${scope}`;
  });

  const followListFacts = Effect.fn("KinScopes.followListFacts")(
    function* (orgId: KinOrgId, lists?: ReadonlyArray<string>) {
      if (lists?.length === 0) return;
      let after = "";
      let more = true;
      while (more) {
        const rows = yield* sql<{ recordId: string }>`SELECT r.record_id AS "recordId"
          FROM kin_records r WHERE r.org_id = ${orgId} AND r.record_id > ${after}
            AND ${lists === undefined ? sql`1 = 1` : sql`r.register_id IN ${sql.in([...lists])}`}
          ORDER BY r.record_id LIMIT ${PAGE}`;
        more = rows.length === PAGE;
        after = rows.at(-1)?.recordId ?? after;
        yield* followRecordFacts(
          orgId,
          rows.map((row) => row.recordId),
        );
      }
      if (lists === undefined || lists.includes("docs")) {
        let docAfter = "";
        let docMore = true;
        while (docMore) {
          const rows = yield* sql<{ recordId: string }>`SELECT r.record_id AS "recordId"
            FROM kin_docs r WHERE r.org_id = ${orgId} AND r.record_id > ${docAfter}
            ORDER BY r.record_id LIMIT ${PAGE}`;
          docMore = rows.length === PAGE;
          docAfter = rows.at(-1)?.recordId ?? docAfter;
          yield* followRecordFacts(
            orgId,
            rows.map((row) => row.recordId),
          );
        }
      }
    },
    (effect) => sql.withTransaction(effect),
  );

  const backfillFiles = Effect.fn("KinScopes.backfillFiles")(function* (
    orgId: KinOrgId,
    seen: Set<KinScopeId>,
    backfilledRecords: ReadonlySet<string>,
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
          readonly stale: number;
        }
      >`SELECT f.file_id AS "fileId", f.chain_json AS "chainJson", f.audience,
          f.owners_only AS "ownersOnly", f.role, f.trashed_at IS NOT NULL AS trashed,
          f.untrusted, f.record_id AS "recordId", f.serial,
          (SELECT d.scope_id FROM kin_docs d WHERE d.org_id = f.org_id
            AND d.record_id = f.record_id) AS "docScope",
          (f.record_id IS NOT NULL AND COALESCE(f.doc_version = (SELECT MAX(lv.version)
            FROM kin_doc_versions lv WHERE lv.org_id = f.org_id
              AND lv.record_id = f.record_id), 0) = 0) AS stale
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
      const docs = new Map<string, KinScopeId>();
      for (const row of rows) {
        const ids = chains.get(row.fileId);
        const folders = ids?.map((id) => nodes.get(id));
        const docScope = row.recordId === null ? undefined : (scopeOf(row.docScope) ?? null);
        const facts = {
          chain:
            folders === undefined || folders.some((node) => node === undefined)
              ? null
              : [
                  ...folders.flatMap((node) => (node === undefined ? [] : [nodeOf(node)])),
                  nodeOf(row),
                ],
          untrusted: row.untrusted === 1,
          docScope,
          gateScope: (role: string) => gates.get(role.slice(role.indexOf(":") + 1)),
        };
        const scope = fileScope({ ...facts, stale: row.stale === 1 });
        decided.set(row.fileId, scope);
        seen.add(scope);
        // A doc is read only where its place in Files is: the folders narrow the doc as well as
        // its file. An older version's file narrows that file alone, and a doc that already had a
        // scope before this backfill keeps it untouched.
        if (row.recordId === null || docScope == null || !backfilledRecords.has(row.recordId))
          continue;
        const from = docs.get(row.recordId) ?? docScope;
        const place = narrowerScope(from, fileScope({ ...facts, stale: false }));
        if (place !== from) docs.set(row.recordId, place);
      }
      yield* assign(orgId, "kin_files", decided);
      yield* assign(orgId, "kin_docs", docs, "narrowed");
      for (const scope of docs.values()) seen.add(scope);
      total += rows.length;
    }
    return total;
  });

  /** One page of chats past `after`, each with the scope it has by its kind, people and task. */
  const chatFactsPage = Effect.fn("KinScopes.chatFactsPage")(function* (
    orgId: KinOrgId,
    which: Statement.Fragment,
    after: string,
  ) {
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
      FROM kin_chats c WHERE c.org_id = ${orgId} AND ${which} AND c.chat_id > ${after}
      ORDER BY c.chat_id LIMIT ${PAGE}`;
    const decided = new Map<string, KinScopeId>();
    for (const row of rows) {
      const people = (idsOf(row.people) ?? []).map((id) => decodePerson(id));
      decided.set(
        row.chatId,
        people.some((person) => person._tag === "None")
          ? KIN_SCOPE_OWNERS
          : chatScope({
              kind: row.kind,
              people: people.flatMap((person) => (person._tag === "Some" ? [person.value] : [])),
              taskScope: row.taskRecordId === null ? undefined : (scopeOf(row.taskScope) ?? null),
            }),
      );
    }
    return { decided, last: rows.at(-1)?.chatId, full: rows.length === PAGE };
  });

  const backfillChats = Effect.fn("KinScopes.backfillChats")(function* (
    orgId: KinOrgId,
    seen: Set<KinScopeId>,
  ) {
    let total = 0;
    let after = "";
    let more = true;
    while (more) {
      const page = yield* chatFactsPage(orgId, sql`c.scope_id IS NULL`, after);
      more = page.full;
      after = page.last ?? after;
      for (const scope of page.decided.values()) seen.add(scope);
      yield* assign(orgId, "kin_chats", page.decided);
      total += page.decided.size;
    }
    return total;
  });

  const chatFactScope = Effect.fn("KinScopes.chatFactScope")(function* (
    orgId: KinOrgId,
    chatId: string,
  ) {
    const page = yield* chatFactsPage(orgId, sql`c.chat_id = ${chatId}`, "");
    return page.decided.get(chatId);
  });

  const followChatFacts = Effect.fn("KinScopes.followChatFacts")(
    function* (orgId: KinOrgId, chatId: string, before?: KinScopeId) {
      const scope = yield* chatFactScope(orgId, chatId);
      if (scope === undefined) return;
      const decided = new Map([[chatId, scope]]);
      yield* assign(orgId, "kin_chats", decided);
      if (before !== undefined && before !== scope)
        yield* assign(orgId, "kin_chats", decided, "narrowed");
      yield* ensurePrivateScopes(orgId, [scope]);
    },
    (effect) => sql.withTransaction(effect),
  );

  const backfillEntityScopes = Effect.fn("KinScopes.backfillEntityScopes")(
    function* (orgId: KinOrgId) {
      yield* ensureOrgScopes(orgId);
      const seen = new Set<KinScopeId>();
      const backfilledRecords = new Set<string>();
      // Entries first: a doc's file and a task's chat start where the doc and the task did.
      const records = yield* backfillRecords(orgId, seen, backfilledRecords);
      const files = yield* backfillFiles(orgId, seen, backfilledRecords);
      const chats = yield* backfillChats(orgId, seen);
      // Someone no longer here still has a scope for what was theirs alone; nobody is in it.
      yield* ensurePrivateScopes(orgId, seen);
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
      if (transfer.nextScopeId === current)
        return { previousScopeId: current, scopeId: current, widened: false };

      // Authority over where it is comes before anything about where it would go, so nobody
      // without it learns which scopes exist. The owner level is read from the people
      // themselves, not from rows a sync has yet to catch up.
      const top = new Set(
        (yield* sql<{ personId: string }>`SELECT p.person_id AS "personId" FROM kin_people p
          WHERE p.org_id = ${orgId} AND p.person_id IN ${sql.in(asking)}
            AND p.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))}
          ORDER BY p.person_id`).map((row) => row.personId),
      );
      if (!asking.every((person) => has.get(person) === "admin" || top.has(person)))
        return yield* noAuthority;
      // One person's chat with an agent is theirs alone, and a task's discussion is read by
      // whoever reads the task: neither is moved on its own.
      if (transfer.table === "kin_chats") {
        const fixed = yield* sql<{
          invoice: number;
        }>`SELECT team_id GLOB ${KIN_INVOICE_CHAT_TEAM_PREFIX + "*"} AS invoice
          FROM kin_chats WHERE org_id = ${orgId}
          AND chat_id = ${transfer.entityId}
          AND (kind = 'direct' OR kind = 'router' OR task_record_id IS NOT NULL
            OR team_id GLOB ${KIN_INVOICE_CHAT_TEAM_PREFIX + "*"}) LIMIT 1`;
        if (fixed[0]?.invoice === 1)
          return yield* new KinChatError({
            reason: "not_allowed",
            message:
              "Invoice discussions are invite-only. Invite invoice readers from chat details.",
          });
        if (fixed.length > 0) return yield* chatFollowsFacts;
      }
      // Whoever's it would be: the others in its scope, the owners among them, would lose it.
      if (parseKinScopeId(transfer.nextScopeId)?.kind === "private") return yield* notToOnePerson;
      // They move it only to where they are themselves: never out of their own sight, into a
      // scope nobody is in, or one they can't see, which answers as one that doesn't exist.
      const gets = yield* activeMembers(orgId, transfer.nextScopeId);
      if (!asking.every((person) => gets.has(person))) return yield* notFound;

      const widened =
        !staysWithin(current, transfer.nextScopeId) ||
        [...gets.keys()].some((person) => !has.has(person));
      if (widened && actor._tag === "agent") return yield* agentWidening;
      if (widened && !(actor._tag === "person" && actor.ownTap)) return yield* tapNeeded;
      yield* sql`UPDATE ${sql.literal(transfer.table)} SET scope_id = ${transfer.nextScopeId}
        WHERE org_id = ${orgId} AND ${sql.literal(key)} = ${transfer.entityId}`;
      // A task's discussion is read by whoever reads the task: its chat goes where the task does.
      if (transfer.table === "kin_records") {
        yield* sql`UPDATE kin_chats SET scope_id = ${transfer.nextScopeId}
          WHERE org_id = ${orgId} AND task_record_id = ${transfer.entityId} AND kind <> 'direct'`;
      }
      return { previousScopeId: current, scopeId: transfer.nextScopeId, widened };
    },
    (effect) => sql.withTransaction(effect),
  );

  const scopeReaders = Effect.fn("KinScopes.scopeReaders")(function* (
    orgId: KinOrgId,
    scopeId: KinScopeId,
  ) {
    return new Set(
      [...(yield* activeMembers(orgId, scopeId)).keys()].map((id) => KinPersonId.make(id)),
    );
  });

  return {
    ensureOrgScopes,
    syncMemberships,
    backfillEntityScopes,
    scopesOfPerson,
    scopeReaders,
    effectiveTurnScopes,
    turnReach,
    transferScope,
    recordFactScopes,
    followRecordFacts,
    followListFacts,
    chatFactScope,
    followChatFacts,
  };
};

/**
 * At the host's start, before anything reads by scope: who is in which scope now, and a scope
 * for every chat, entry and file from before each was named as it is made. Names only what has
 * none, so a start that finds nothing to do changes nothing.
 */
export const nameOrgScopes = Effect.fn("KinScopes.nameOrgScopes")(function* (orgId: KinOrgId) {
  const scopes = scopesOver(yield* SqlClient.SqlClient);
  yield* scopes.syncMemberships(orgId);
  return yield* scopes.backfillEntityScopes(orgId);
});

export const layer = Layer.effect(
  KinScopes,
  Effect.map(SqlClient.SqlClient, (sql) => KinScopes.of(scopesOver(sql))),
);
