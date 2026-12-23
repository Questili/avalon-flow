import {
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  type AvalonScopeId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as Scopes from "./AvalonScopes.ts";

export const scopesLayer = Scopes.layer.pipe(
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);

/**
 * For a test that writes people, entries or chats with its own SQL. Avalon's writers name scopes
 * inside their own writes; a row put in by hand has none, and a level or place set by hand is in
 * no scope, so each reads as nothing below the owner level until this runs: scopes as those
 * writers would have left them.
 */
export const scopesNamed = Effect.fn("AvalonScopes.testNamed")(function* (orgId: AvalonOrgId) {
  const scopes = Scopes.scopesOver(yield* SqlClient.SqlClient);
  yield* scopes.syncMemberships(orgId);
  yield* scopes.backfillEntityScopes(orgId);
  yield* scopes.followListFacts(orgId);
});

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
  ["goals", 1, "{}", 0],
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
  /** Where it came from, when that decides who reads it (`picture:<id>`). */
  readonly origin?: string;
  readonly scope?: AvalonScopeId;
}

/**
 * One invented company per call. Person ids are unique across the whole database, so every id
 * carries the company's `tag`.
 */
export const seedCompany = (tag: string, people: ReadonlyArray<PersonSeed>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orgId = AvalonOrgId.make(`org-${tag}`);
    const person = (id: string) => AvalonPersonId.make(`${tag}-${id}`);
    const record = (id: string) => AvalonRecordId.make(`${tag}-${id}`);
    yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
      VALUES (${orgId}, 'Larkspur Studio', ${CREATED})`;
    for (const one of people)
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
          access, removed_at, sees_money, sees_clients, sees_docs)
        VALUES (${person(one.id)}, ${orgId}, ${one.id}, ${one.id}, ${CREATED}, ${one.access},
          ${one.removed === true ? AT : null}, ${one.money === true ? 1 : 0},
          ${one.clients === true ? 1 : 0}, ${one.docs === true ? 1 : 0})`;
    for (const [id, builtIn, definition, bank] of REGISTERS)
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
          definition_json, created_at, bank_register)
        VALUES (${orgId}, ${id}, ${id}, ${id.slice(0, 3).toUpperCase()}, ${builtIn}, ${definition},
          ${AT}, ${bank})`;

    let serial = 0;
    const docs = new Set<string>();
    const tableOf = (id: string) => (docs.has(id) ? "avalon_docs" : "avalon_records");
    const addRecord = (seed: RecordSeed) =>
      (seed.list === "docs" ? docs.add(seed.id) : docs).has(seed.id)
        ? sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind,
          owner_id, party_id, project_id, sensitive, marked_by_person_id, team_shared, category,
          fields_json, created_by_kind, created_by_id, origin_key, created_at, updated_at, scope_id)
        VALUES (${orgId}, ${record(seed.id)}, ${`${tag}-${seed.id}`}, ${seed.id},
          'person', ${person(seed.owner ?? people[0]!.id)},
          ${seed.client === undefined ? null : record(seed.client)},
          ${seed.project === undefined ? null : record(seed.project)},
          ${seed.sensitive === true ? 1 : 0},
          ${seed.markedBy === undefined ? null : person(seed.markedBy)},
          ${seed.shared === true ? 1 : 0}, ${seed.category ?? null},
          ${JSON.stringify(seed.fields ?? {})}, 'person', ${person(people[0]!.id)},
          ${seed.origin ?? `seed:${tag}:${seed.id}`}, ${AT}, ${AT}, ${seed.scope ?? null})`
        : sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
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
          ${seed.origin ?? `seed:${tag}:${seed.id}`}, ${AT}, ${AT}, ${seed.scope ?? null})`;

    /** A file version on a doc: `mailTo` for a person's own mailbox, `null` for the company's. */
    const addMailVersion = (doc: string, version: number, mailTo: string | null) =>
      sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, file_json, title,
          kind, summary, operations_json, actor_kind, via, origin_key, created_at)
        VALUES (${orgId}, ${record(doc)}, ${version}, 'file', ${JSON.stringify({
          source: { kind: "mail", ...(mailTo === null ? {} : { privateTo: person(mailTo) }) },
        })}, ${doc}, 'created', '', '[]', 'system', 'import', ${`seed:${tag}:${doc}:${version}`},
          ${AT})`;

    /** A written version, or with `file` one that is a file (`null`: a file Avalon kept no facts of). */
    const addVersion = (
      doc: string,
      version: number,
      audience: "owner_only" | "shared" | null = null,
      file?: string | null,
    ) =>
      sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, file_json, title,
          kind, summary, operations_json, actor_kind, via, audience, origin_key, created_at)
        VALUES (${orgId}, ${record(doc)}, ${version}, ${file === undefined ? "markdown" : "file"},
          ${file ?? null}, ${doc}, 'created', '', '[]', 'agent', 'lead', ${audience},
          ${`seed:${tag}:${doc}:${version}`}, ${AT})`;

    const addOwnerOnlyVersion = (doc: string) => addVersion(doc, 1, "owner_only");

    /** The doc's file was deleted for good from Files: only the change is left. */
    const addPurge = (doc: string) =>
      sql`INSERT INTO avalon_file_changes (org_id, batch_id, file_id, source_key, op, actor_kind, at)
        VALUES (${orgId}, ${`purge:${doc}`}, ${`gone:${doc}`}, ${`doc:${record(doc)}`}, 'purge',
          'system', ${AT})`;

    const addFile = (seed: {
      readonly id: string;
      readonly parent?: string;
      readonly kind?: "folder" | "file";
      readonly audience?: "team" | "owners";
      readonly ownersOnly?: boolean;
      readonly role?: string;
      readonly doc?: string;
      /** The version of `doc` this file holds. */
      readonly docVersion?: number;
      readonly untrusted?: boolean;
      readonly trashed?: boolean;
    }) => {
      serial += 1;
      const name = seed.parent === undefined ? "" : seed.id;
      return sql`INSERT INTO avalon_files (org_id, file_id, serial, kind, parent_id, name, name_key,
          disk_name, disk_key, audience, owners_only, role, record_id, doc_version, untrusted,
          created_at, changed_at, changed_by_kind, trashed_at)
        VALUES (${orgId}, ${`F-${serial}`}, ${serial}, ${seed.kind ?? "folder"},
          ${seed.parent ?? null}, ${name}, ${name}, ${name}, ${name}, ${seed.audience ?? null},
          ${seed.ownersOnly === true ? 1 : 0}, ${seed.role ?? null},
          ${seed.doc === undefined ? null : record(seed.doc)}, ${seed.docVersion ?? null},
          ${seed.untrusted === true ? 1 : 0},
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
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, team_id, last_seq,
            created_at, task_record_id)
          VALUES (${chatId}, ${orgId}, ${seed.kind}, ${seed.kind === "direct" ? chatId : null},
            ${seed.teamId ?? null}, 0, ${CREATED},
            ${seed.task === undefined ? null : record(seed.task)})`;
        for (const one of seed.people)
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
              person_id, role, joined_at)
            VALUES (${`${chatId}:${one}`}, ${orgId}, ${chatId}, 'person', ${person(one)}, 'member',
              ${CREATED})`;
        return chatId;
      });

    const scopeOf = (table: Scopes.AvalonScopedTable, id: string) =>
      sql<{ scopeId: string | null }>`SELECT scope_id AS "scopeId" FROM ${sql.literal(table)}
        WHERE org_id = ${orgId} AND ${sql.literal(
          table === "avalon_chats" ? "chat_id" : table === "avalon_files" ? "file_id" : "record_id",
        )} = ${id}`.pipe(Effect.map((rows) => rows[0]?.scopeId ?? null));

    /** The entries and docs these people all read by scope: the one rule, over both tables. */
    const readBy = (ids: ReadonlyArray<string>) =>
      sql<{ id: string }>`SELECT r.record_id AS id
        FROM (SELECT org_id, record_id, scope_id FROM avalon_records
          UNION ALL SELECT org_id, record_id, scope_id FROM avalon_docs) r
        WHERE r.org_id = ${orgId}
          AND ${Scopes.inViewerScopesSql(sql, orgId, ids.map(person), sql`r.scope_id`)}
        ORDER BY r.record_id`.pipe(
        Effect.map((rows) => rows.map((row) => row.id.slice(tag.length + 1)).toSorted()),
      );

    /** Who is in each scope, at the role a grant and Avalon's own reasons give them together. */
    const members = sql<{ scopeId: string; personId: string; role: string }>`SELECT
        m.scope_id AS "scopeId", m.person_id AS "personId",
        ${sql.literal(Scopes.scopeRoleSql("m"))} AS role FROM avalon_scope_members m
      WHERE m.org_id = ${orgId} ORDER BY m.scope_id, m.person_id`;

    return {
      sql,
      orgId,
      person,
      record,
      addRecord,
      tableOf,
      addMailVersion,
      addOwnerOnlyVersion,
      addVersion,
      addPurge,
      addFile,
      addChat,
      scopeOf,
      readBy,
      members,
      scopes: yield* Scopes.AvalonScopes,
    };
  });

/** What the one-time move leaves for docs: entries under new ids, and docs, folders and scopes naming those. */
export const movedToSpaces = Effect.fn("AvalonScopes.testMoved")(function* (
  orgId: AvalonOrgId,
  renamed: Readonly<Record<string, string>>,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_engine_companies (org_id) VALUES (${orgId})`;
  for (const [old, now] of Object.entries(renamed)) {
    yield* sql`INSERT OR IGNORE INTO avalon_engine_kinds (org_id, name)
      VALUES (${orgId}, ${now.split(":")[0]!})`;
    yield* sql`INSERT INTO avalon_engine_ids (org_id, kind, id, made_at, made_by)
      SELECT ${orgId}, kind, ${now}, ${AT}, '' FROM avalon_engine_kinds
      WHERE org_id = ${orgId} AND name = ${now.split(":")[0]!}`;
    yield* sql`INSERT INTO avalon_engine_moved (org_id, old_id, rid)
      SELECT ${orgId}, ${old}, rid FROM avalon_engine_ids WHERE org_id = ${orgId} AND id = ${now}`;
    yield* sql`UPDATE avalon_docs SET party_id = ${now} WHERE org_id = ${orgId} AND party_id = ${old}`;
    yield* sql`UPDATE avalon_docs SET project_id = ${now}
      WHERE org_id = ${orgId} AND project_id = ${old}`;
    yield* sql`UPDATE avalon_scopes SET ref_id = ${now} WHERE org_id = ${orgId} AND ref_id = ${old}`;
    yield* sql`UPDATE avalon_files SET role = substr(role, 1, instr(role, ':')) || ${now}
      WHERE org_id = ${orgId} AND substr(role, instr(role, ':') + 1) = ${old}`;
  }
});
