import { KinOrgId, KinPersonId, KinRecordId, type KinScopeId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as KinPersistence from "../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as Scopes from "./KinScopes.ts";

export const scopesLayer = Scopes.layer.pipe(
  Layer.provideMerge(KinPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);

const AT = 1_800_000_000_000;
const CREATED = "2027-01-15T00:00:00.000Z";

export interface PersonSeed {
  readonly id: string;
  readonly access: "owner" | "co_owner" | "member";
  readonly removed?: boolean;
  readonly money?: boolean;
  readonly clients?: boolean;
  readonly docs?: boolean;
}

/** Built-in lists, a money list labelled by default, and the bank. */
const REGISTERS = [
  ["work", 1, "{}", 0],
  ["docs", 1, "{}", 0],
  ["projects", 1, "{}", 0],
  ["clients", 1, "{}", 0],
  ["deals", 1, "{}", 0],
  ["invoices", 0, JSON.stringify({ sensitive: true }), 0],
  ["bank_transactions", 1, "{}", 1],
] as const;

export interface RecordSeed {
  readonly id: string;
  readonly list: (typeof REGISTERS)[number][0];
  readonly owner?: string;
  readonly project?: string;
  readonly client?: string;
  readonly sensitive?: boolean;
  readonly markedBy?: string;
  readonly shared?: boolean;
  readonly fields?: Record<string, unknown>;
  readonly category?: string;
  readonly scope?: KinScopeId;
}

/**
 * One invented company per call. Person ids are unique across the whole database, so every id
 * carries the company's `tag`.
 */
export const seedCompany = (tag: string, people: ReadonlyArray<PersonSeed>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orgId = KinOrgId.make(`org-${tag}`);
    const person = (id: string) => KinPersonId.make(`${tag}-${id}`);
    const record = (id: string) => KinRecordId.make(`${tag}-${id}`);
    yield* sql`INSERT INTO kin_orgs (org_id, name, created_at)
      VALUES (${orgId}, 'Larkspur Studio', ${CREATED})`;
    for (const one of people)
      yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at,
          access, removed_at, sees_money, sees_clients, sees_docs)
        VALUES (${person(one.id)}, ${orgId}, ${one.id}, ${one.id}, ${CREATED}, ${one.access},
          ${one.removed === true ? AT : null}, ${one.money === true ? 1 : 0},
          ${one.clients === true ? 1 : 0}, ${one.docs === true ? 1 : 0})`;
    for (const [id, builtIn, definition, bank] of REGISTERS)
      yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, built_in,
          definition_json, created_at, bank_register)
        VALUES (${orgId}, ${id}, ${id}, ${id.slice(0, 3).toUpperCase()}, ${builtIn}, ${definition},
          ${AT}, ${bank})`;

    let serial = 0;
    const addRecord = (seed: RecordSeed) =>
      sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, party_id, project_id, sensitive, marked_by_person_id, team_shared, category,
          fields_json, created_by_kind, created_by_id, origin_key, created_at, updated_at, scope_id)
        VALUES (${orgId}, ${record(seed.id)}, ${seed.list}, ${`${tag}-${seed.id}`}, ${seed.id},
          'person', ${person(seed.owner ?? people[0]!.id)},
          ${seed.client === undefined ? null : record(seed.client)},
          ${seed.project === undefined ? null : record(seed.project)},
          ${seed.sensitive === true ? 1 : 0},
          ${seed.markedBy === undefined ? null : person(seed.markedBy)},
          ${seed.shared === true ? 1 : 0}, ${seed.category ?? null},
          ${JSON.stringify(seed.fields ?? {})}, 'person', ${person(people[0]!.id)},
          ${`seed:${tag}:${seed.id}`}, ${AT}, ${AT}, ${seed.scope ?? null})`;

    /** A file version on a doc: `mailTo` for a person's own mailbox, `null` for the company's. */
    const addMailVersion = (doc: string, version: number, mailTo: string | null) =>
      sql`INSERT INTO kin_doc_versions (org_id, record_id, version, body_kind, file_json, title,
          kind, summary, operations_json, actor_kind, via, origin_key, created_at)
        VALUES (${orgId}, ${record(doc)}, ${version}, 'file', ${JSON.stringify({
          source: { kind: "mail", ...(mailTo === null ? {} : { privateTo: person(mailTo) }) },
        })}, ${doc}, 'created', '', '[]', 'system', 'import', ${`seed:${tag}:${doc}:${version}`},
          ${AT})`;

    const addOwnerOnlyVersion = (doc: string) =>
      sql`INSERT INTO kin_doc_versions (org_id, record_id, version, title, kind, summary,
          operations_json, actor_kind, via, audience, origin_key, created_at)
        VALUES (${orgId}, ${record(doc)}, 1, ${doc}, 'created', '', '[]', 'agent', 'lead',
          'owner_only', ${`seed:${tag}:${doc}:1`}, ${AT})`;

    const addFile = (seed: {
      readonly id: string;
      readonly parent?: string;
      readonly kind?: "folder" | "file";
      readonly audience?: "team" | "owners";
      readonly ownersOnly?: boolean;
      readonly role?: string;
      readonly doc?: string;
      readonly untrusted?: boolean;
      readonly trashed?: boolean;
    }) => {
      serial += 1;
      const name = seed.parent === undefined ? "" : seed.id;
      return sql`INSERT INTO kin_files (org_id, file_id, serial, kind, parent_id, name, name_key,
          disk_name, disk_key, audience, owners_only, role, record_id, untrusted, created_at,
          changed_at, changed_by_kind, trashed_at)
        VALUES (${orgId}, ${`F-${serial}`}, ${serial}, ${seed.kind ?? "folder"},
          ${seed.parent ?? null}, ${name}, ${name}, ${name}, ${name}, ${seed.audience ?? null},
          ${seed.ownersOnly === true ? 1 : 0}, ${seed.role ?? null},
          ${seed.doc === undefined ? null : record(seed.doc)}, ${seed.untrusted === true ? 1 : 0},
          ${AT}, ${AT}, 'system', ${seed.trashed === true ? AT : null})`.pipe(
        Effect.as(`F-${serial}`),
      );
    };

    const addChat = (seed: {
      readonly id: string;
      readonly kind: "direct" | "team_group";
      readonly people: ReadonlyArray<string>;
      readonly task?: string;
      readonly teamId?: string;
    }) =>
      Effect.gen(function* () {
        const chatId = `${tag}-${seed.id}`;
        yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, direct_key, team_id, last_seq,
            created_at, task_record_id)
          VALUES (${chatId}, ${orgId}, ${seed.kind}, ${seed.kind === "direct" ? chatId : null},
            ${seed.teamId ?? null}, 0, ${CREATED},
            ${seed.task === undefined ? null : record(seed.task)})`;
        for (const one of seed.people)
          yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind,
              person_id, role, joined_at)
            VALUES (${`${chatId}:${one}`}, ${orgId}, ${chatId}, 'person', ${person(one)}, 'member',
              ${CREATED})`;
        return chatId;
      });

    const scopeOf = (table: Scopes.KinScopedTable, id: string) =>
      sql<{ scopeId: string | null }>`SELECT scope_id AS "scopeId" FROM ${sql.literal(table)}
        WHERE org_id = ${orgId} AND ${sql.literal(
          table === "kin_chats" ? "chat_id" : table === "kin_files" ? "file_id" : "record_id",
        )} = ${id}`.pipe(Effect.map((rows) => rows[0]?.scopeId ?? null));

    /** The entries these people all read by scope: the one rule, over `kin_records`. */
    const readBy = (ids: ReadonlyArray<string>) =>
      sql<{ id: string }>`SELECT r.record_id AS id FROM kin_records r
        WHERE r.org_id = ${orgId}
          AND ${Scopes.inViewerScopesSql(sql, orgId, ids.map(person), sql`r.scope_id`)}
        ORDER BY r.record_id`.pipe(
        Effect.map((rows) => rows.map((row) => row.id.slice(tag.length + 1)).toSorted()),
      );

    const members = sql<{ scopeId: string; personId: string; role: string }>`SELECT
        scope_id AS "scopeId", person_id AS "personId", role FROM kin_scope_members
      WHERE org_id = ${orgId} ORDER BY scope_id, person_id`;

    return {
      sql,
      orgId,
      person,
      record,
      addRecord,
      addMailVersion,
      addOwnerOnlyVersion,
      addFile,
      addChat,
      scopeOf,
      readBy,
      members,
      scopes: yield* Scopes.KinScopes,
    };
  });
