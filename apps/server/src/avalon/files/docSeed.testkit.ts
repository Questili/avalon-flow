// oxlint-disable effecttsgo/node-builtin-import -- a made PDF's bytes sit in the test's own attachment folder.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { AvalonPersonId, STORED_ID } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { docSeenBy } from "../docs/access.ts";
import { legacySeenBy, viewerOfPeople } from "../work/teamView.ts";
import { orgId, rhea } from "./files.testkit.ts";

/**
 * A company as a host on main left it, Files never on: docs of every kind filed every way, and
 * the people who read them. Invented names only. Each person is one role the access rule decides.
 */
export const people = {
  owner: rhea,
  coOwner: AvalonPersonId.make("ravi"),
  /** Leads Harbour refit (P1, for client Harbourline); "Can see Files" on, Clients off. */
  lead: AvalonPersonId.make("lena"),
  /** On P1; Files and Clients on. */
  member: AvalonPersonId.make("meera"),
  /** On P1; Files on, Clients off. */
  memberNoClients: AvalonPersonId.make("nora"),
  /** On P1; Files off. */
  memberNoFiles: AvalonPersonId.make("kai"),
  /** Holds a task in P1, not on it; Files and Clients on. */
  projectPerson: AvalonPersonId.make("tomas"),
  /** On no project; Files and Money on. */
  teammate: AvalonPersonId.make("tara"),
} as const;
export type Persona = keyof typeof people;
export const PERSONAS = Object.keys(people) as ReadonlyArray<Persona>;

const at = 1_790_000_000_000;
const fileJson = (n: number, ext: string, json: object) =>
  JSON.stringify({ attachmentId: attachment(n, ext), ...json });
const attachment = (n: number, ext: string) =>
  `${STORED_ID.attachmentDash}00000000-0000-4000-8000-${String(n).padStart(12, "0")}-${ext}`;

/** Every doc, by key, with how it was filed and labelled. */
const DOCS = {
  "D-1": "company doc",
  "D-2": "team-shared doc, unfiled",
  "D-3": "client doc, shared with the team",
  "D-4": "project doc",
  "D-5": "draft for Nora, private to her and the owners",
  "D-6": "draft for Kai",
  "D-7": "quote draft for Meera (her own money draft)",
  "D-8": "invoice PDF, shared with the team",
  "D-9": "doc saved from mail, shared with the team",
  "D-10": "picture shared with the team",
  "D-11": "deleted team-shared doc",
  "D-12": "an agent's character",
  "D-13": "company doc the owner labelled private",
  "D-14": "project doc for the second project",
  "D-15": "doc Meera saved from her own mailbox",
} as const;
export type DocKey = keyof typeof DOCS;
export const DOC_KEYS = Object.keys(DOCS) as ReadonlyArray<DocKey>;

export const seedCompany = (attachmentsDir: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_people SET sees_docs = 0 WHERE org_id = ${orgId}`;
    yield* sql`DELETE FROM avalon_people WHERE org_id = ${orgId} AND access = 'member'`;
    const member = (id: string, docs: number, clients: number, money = 0) =>
      sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access,
          sees_docs, sees_clients, sees_money)
        VALUES (${id}, ${orgId}, ${id}, ${id[0]!.toUpperCase() + id.slice(1)},
          '2026-11-01T00:00:00Z', 'member', ${docs}, ${clients}, ${money})`;
    yield* member(people.lead, 1, 0);
    yield* member(people.member, 1, 1);
    yield* member(people.memberNoClients, 1, 0);
    yield* member(people.memberNoFiles, 0, 1);
    yield* member(people.projectPerson, 1, 1);
    yield* member(people.teammate, 1, 0, 1);
    for (const [id, name, prefix] of [
      ["docs", "Docs", "D"],
      ["clients", "Clients", "C"],
      ["projects", "Projects", "P"],
      ["work", "Tasks", "T"],
    ] as const)
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
          created_at) VALUES (${orgId}, ${id}, ${name}, ${prefix}, 1, 1)`;
    const record = (row: {
      readonly id: string;
      readonly register: string;
      readonly key: string;
      readonly title: string;
      readonly owner?: string;
      readonly party?: string | null;
      readonly project?: string | null;
      readonly category?: string | null;
      readonly fields?: object;
      readonly teamShared?: number;
      readonly sensitive?: number;
      readonly markedBy?: string | null;
      readonly state?: string;
      readonly origin?: string;
      readonly by?: string;
    }) =>
      row.register === "docs"
        ? sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind,
            owner_id, party_id, project_id, category, created_by_kind, created_by_id, origin_key,
            created_at, updated_at, state, team_shared, sensitive, marked_by_person_id, fields_json)
          VALUES (${orgId}, ${row.id}, ${row.key}, ${row.title}, 'person',
            ${row.owner ?? rhea}, ${row.party ?? null}, ${row.project ?? null},
            ${row.category ?? null}, 'person', ${row.by ?? rhea},
            ${row.origin ?? `seed:${row.id}`}, ${at}, ${at}, ${row.state ?? "open"},
            ${row.teamShared ?? 0}, ${row.sensitive ?? 0}, ${row.markedBy ?? null},
            ${JSON.stringify(row.fields ?? {})})`
        : sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
            owner_id, party_id, project_id, category, created_by_kind, created_by_id, origin_key,
            created_at, updated_at, state, team_shared, sensitive, marked_by_person_id, fields_json)
          VALUES (${orgId}, ${row.id}, ${row.register}, ${row.key}, ${row.title}, 'person',
            ${row.owner ?? rhea}, ${row.party ?? null}, ${row.project ?? null},
            ${row.category ?? null}, 'person', ${row.by ?? rhea},
            ${row.origin ?? `seed:${row.id}`}, ${at}, ${at}, ${row.state ?? "open"},
            ${row.teamShared ?? 0}, ${row.sensitive ?? 0}, ${row.markedBy ?? null},
            ${JSON.stringify(row.fields ?? {})})`;
    yield* record({ id: "c1", register: "clients", key: "C-1", title: "Harbourline" });
    yield* record({
      id: "p1",
      register: "projects",
      key: "P-1",
      title: "Harbour refit",
      owner: people.lead,
      party: "c1",
      fields: {
        members: [people.member, people.memberNoClients, people.memberNoFiles].map(
          (id) => `person:${id}`,
        ),
      },
    });
    yield* record({ id: "p2", register: "projects", key: "P-2", title: "Quay lights" });
    yield* record({
      id: "t1",
      register: "work",
      key: "T-1",
      title: "Measure the slipway",
      owner: people.projectPerson,
      project: "p1",
    });
    const version = (
      id: string,
      n: number,
      by: string,
      body: string,
      file?: { readonly n: number; readonly ext: string; readonly json: object },
    ) =>
      Effect.gen(function* () {
        if (file !== undefined) {
          NodeFS.mkdirSync(attachmentsDir, { recursive: true });
          NodeFS.writeFileSync(
            NodePath.join(attachmentsDir, `${attachment(file.n, file.ext)}.${file.ext}`),
            `%PDF-invented ${id}`,
          );
        }
        yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, body,
            file_json, title, kind, summary, operations_json, actor_kind, actor_id, via,
            origin_key, created_at)
          VALUES (${orgId}, ${id}, ${n}, ${file === undefined ? "markdown" : "file"}, ${body},
            ${file === undefined ? null : fileJson(file.n, file.ext, file.json)},
            'x', ${n === 1 ? "created" : "edited"}, 'Seeded', '[]', 'person', ${by}, 'owner',
            ${`seed:${id}:${n}`}, ${at + n})`;
      });
    const doc = (
      key: DocKey,
      row: Omit<Parameters<typeof record>[0], "id" | "register" | "key">,
      body = `# ${DOCS[key]}\n`,
      file?: Parameters<typeof version>[4],
    ) =>
      Effect.gen(function* () {
        const id = `d${key.slice(2)}`;
        yield* record({ ...row, id, register: "docs", key });
        yield* version(id, 1, row.by ?? rhea, body, file);
      });
    const madeFile = (name: string, number: string | null, mail = false, privateTo?: string) => ({
      ...(mail
        ? {
            source: {
              kind: "mail",
              from: "ops@invented.example",
              date: null,
              untrusted: true,
              ...(privateTo === undefined ? {} : { privateTo }),
            },
          }
        : {}),
      name,
      mimeType: "application/pdf",
      bytes: 20,
      sha256: "0".repeat(64),
      pages: 1,
      recipe: null,
      inputsHash: "invented",
      workerId: "worker-invented",
      number,
      draft: number === null,
    });
    yield* doc("D-1", { title: "Company handbook", fields: { home: "company" } });
    yield* doc("D-2", { title: "Team notes", teamShared: 1 });
    yield* doc("D-3", { title: "Harbourline brief", party: "c1", teamShared: 1 });
    yield* doc("D-4", { title: "Refit plan", party: "c1", project: "p1" });
    yield* doc("D-5", {
      title: "Nora's draft",
      fields: { draftFor: people.memberNoClients },
      sensitive: 1,
      markedBy: people.memberNoClients,
    });
    yield* doc("D-6", {
      title: "Kai's draft",
      fields: { draftFor: people.memberNoFiles },
      sensitive: 1,
      markedBy: people.memberNoFiles,
    });
    yield* doc("D-7", {
      title: "Quote for Harbourline",
      category: "quote",
      fields: { draftFor: people.member },
      sensitive: 1,
      by: people.member,
    });
    yield* doc("D-8", { title: "Invoice 004", teamShared: 1 }, "", {
      n: 8,
      ext: "pdf",
      json: madeFile("Invoice 004.pdf", "INV-004"),
    });
    yield* doc("D-9", { title: "Freight terms", teamShared: 1 }, "", {
      n: 9,
      ext: "pdf",
      json: madeFile("Freight terms.pdf", null, true),
    });
    yield* doc("D-10", { title: "Slipway sketch", teamShared: 1, origin: "picture:seed-10" });
    yield* doc("D-11", { title: "Old notes", teamShared: 1, state: "dropped" });
    yield* doc("D-12", {
      title: "Finance's character",
      sensitive: 1,
      origin: `${STORED_ID.character}finance`,
    });
    yield* doc("D-13", { title: "Pay review", fields: { home: "company" }, sensitive: 1 });
    yield* doc("D-14", { title: "Lights spec", project: "p2" });
    yield* doc(
      "D-15",
      { title: "Berth booking", owner: people.member, fields: { draftFor: people.member } },
      "",
      { n: 15, ext: "pdf", json: madeFile("Berth booking.pdf", null, true, people.member) },
    );
  });

/** The doc keys a person reads, by the rule Docs used on main (`legacySeenBy`) or now (`seenBy`). */
export const docsSeen = (persona: Persona, rule: "main" | "now") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const personId = people[persona];
    const ownerLevel = persona === "owner" || persona === "coOwner";
    const viewer = viewerOfPeople([personId]);
    const rows =
      rule === "main"
        ? yield* sql<{
            key: string;
          }>`SELECT r.key FROM (SELECT *, 'docs' AS register_id FROM avalon_docs) r
            WHERE r.org_id = ${orgId} AND ${ownerLevel ? sql`1 = 1` : legacySeenBy(sql, viewer)}`
        : yield* sql<{ key: string }>`SELECT r.key FROM avalon_docs r
            WHERE r.org_id = ${orgId} AND ${ownerLevel ? sql`1 = 1` : docSeenBy(sql, viewer)}`;
    return new Set(rows.map((row) => row.key as DocKey));
  });
