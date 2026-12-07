import { assert } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

import {
  agent,
  filesTest,
  finance,
  meera,
  orgId,
  owner,
  rhea,
  setup,
  teamAgent,
} from "./files.testkit.ts";
import type { FilesActor } from "./visibility.ts";

const test = filesTest();

test("an agent files once for its requester and keeps the old copy when it saves a new version", () =>
  Effect.gen(function* () {
    const { files, sql } = yield* setup;
    yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, created_at)
      VALUES (${orgId}, 'clients', 'Clients', 'C', 1)`;
    yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
        created_by_kind, origin_key, created_at, updated_at, state) VALUES
      (${orgId}, 'c1', 'clients', 'C-1', 'Copper', 'person', ${rhea}, 'person', 'seed:c1', 1, 1, 'open')`;
    const parentId = yield* files.folderFor(orgId, "client:c1");
    const actor = { ...agent, forPerson: rhea } as Extract<FilesActor, { _tag: "agent" }>;
    const as = Effect.succeed(actor);
    const text = (body: string) => () => Effect.succeed(new TextEncoder().encode(body));
    const created = yield* files.saveForAgent(
      orgId,
      as,
      { parentId, name: "Brief.txt" },
      "create",
      text("First"),
    );
    const replay = yield* files.saveForAgent(
      orgId,
      as,
      { parentId, name: "Brief.txt" },
      "create",
      () => Effect.die("Retry must not regenerate"),
    );
    assert.deepStrictEqual(replay, created);
    const next = { id: created.id, revision: created.revision };
    const unauthorized = yield* Effect.flip(
      files.saveForAgent(
        orgId,
        Effect.succeed({ ...teamAgent, forPerson: meera } as typeof actor),
        next,
        "deny",
        () => Effect.die("Denied before generating"),
      ),
    );
    assert.strictEqual(unauthorized.reason, "not_found");
    const updated = yield* files.saveForAgent(orgId, as, next, "replace", text("Second"));
    assert.strictEqual(updated.id, created.id);
    assert.notStrictEqual(updated.revision, created.revision);
    const stale = yield* Effect.flip(
      files.saveForAgent(orgId, as, next, "stale", () => Effect.die("Stale before generating")),
    );
    assert.strictEqual(stale.reason, "conflict");
    const checks = yield* Ref.make(0);
    const late = yield* Effect.flip(
      files.saveForAgent(
        orgId,
        Ref.updateAndGet(checks, (n) => n + 1).pipe(
          Effect.map((n) => (n === 3 ? { ...actor, people: [meera], forPerson: meera } : actor)),
        ),
        { id: created.id, revision: updated.revision },
        "revoked while putting bytes down",
        text("Do not commit"),
      ),
    );
    assert.strictEqual(late.reason, "not_found");
    const still = yield* files.get(orgId, owner, { id: updated.id });
    assert.strictEqual(still.item.bytes, new TextEncoder().encode("Second").length);
    const [history, copies] = yield* Effect.all([
      files.activity(orgId, owner, { folderId: parentId }),
      sql<{ sha256: string }>`SELECT sha256 FROM kin_file_copies WHERE org_id = ${orgId}`,
    ]);
    assert.includeMembers(
      copies.map(({ sha256 }) => sha256),
      [created.revision, updated.revision],
    );
    assert.sameMembers(
      history.changes.filter((change) => change.item.id === created.id).map(({ op }) => op),
      ["make", "write"],
    );
    assert.deepStrictEqual(history.changes[0]?.by, {
      _tag: "agent",
      agentId: finance,
      for: rhea,
    });
  }));

test("saving refuses a sensitive turn's wider destination and stops if its actor loses access before commit", () =>
  Effect.gen(function* () {
    const { files, sql, roleOf } = yield* setup;
    const company = yield* roleOf("company");
    const actor = { ...agent, forPerson: rhea } as Extract<FilesActor, { _tag: "agent" }>;
    const result = yield* Effect.flip(
      files.saveForAgent(
        orgId,
        Effect.succeed(actor),
        { parentId: company, name: "Not filed.txt" },
        "company",
        () => Effect.die("Refuse wrong filing destination before generating"),
      ),
    );
    assert.strictEqual(result.reason, "not_allowed");
    yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, created_at)
      VALUES (${orgId}, 'clients', 'Clients', 'C', 1)`;
    yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
      created_by_kind, origin_key, created_at, updated_at, state) VALUES
      (${orgId}, 'c1', 'clients', 'C-1', 'Copper', 'person', ${rhea}, 'person', 'seed:c1', 1, 1, 'open')`;
    const parentId = yield* files.folderFor(orgId, "client:c1");
    yield* sql`INSERT INTO kin_wakeup_sensitive_reads (org_id, wakeup_id, read_at)
      VALUES (${orgId}, ${actor.wakeupId}, 1)`;
    const save = (render: Effect.Effect<Uint8Array>, key: string) =>
      files.saveForAgent(
        orgId,
        Effect.succeed(actor),
        { parentId, name: "Private.txt" },
        key,
        () => render,
      );
    const privateRefusal = yield* Effect.flip(
      save(Effect.die("Refuse before rendering"), "sensitive"),
    );
    assert.strictEqual(privateRefusal.reason, "not_allowed");
    yield* sql`DELETE FROM kin_wakeup_sensitive_reads WHERE org_id = ${orgId}`;
    const lost = yield* Effect.flip(
      save(
        sql`UPDATE kin_people SET removed_at = '2026-11-02T00:00:00Z'
      WHERE org_id = ${orgId} AND person_id = ${rhea}`.pipe(
          Effect.orDie,
          Effect.as(new Uint8Array([97])),
        ),
        "lost",
      ),
    );
    assert.strictEqual(lost.reason, "not_found");
    const records =
      yield* sql`SELECT 1 FROM kin_file_changes WHERE org_id = ${orgId} AND actor_kind = 'agent'`;
    assert.lengthOf(records, 0);
  }));
