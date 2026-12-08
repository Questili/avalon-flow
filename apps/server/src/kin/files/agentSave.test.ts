import { assert } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { KinChatError } from "@t3tools/contracts";
import { KinDocRenderer } from "../gendocs/render.ts";
import { KinFiles } from "./KinFiles.ts";
import { read } from "./agentReads.ts";
import { save, SaveInput, SaveResult } from "./agentSave.ts";
import { seedFilesTurn } from "./agentTurn.testkit.ts";

import {
  agent,
  filesTest,
  makeFilesTestLayer,
  member,
  finance,
  meera,
  orgId,
  owner,
  ravi,
  rhea,
  setup,
  teamAgent,
} from "./files.testkit.ts";
import type { FilesActor } from "./visibility.ts";

const freshFiles = makeFilesTestLayer();
const test = filesTest(freshFiles);
const isKinChatError = Schema.is(KinChatError);
const decodeSave = Schema.decodeUnknownSync(SaveResult);
const clientFolder = Effect.fn("test.clientFolder")(function* (
  files: KinFiles["Service"],
  sql: SqlClient.SqlClient,
) {
  yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, created_at)
    VALUES (${orgId}, 'clients', 'Clients', 'C', 1)`;
  yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
    created_by_kind, origin_key, created_at, updated_at, state)
    VALUES (${orgId}, 'c1', 'clients', 'C-1', 'Copper', 'person', ${rhea},
      'person', 'seed:c1', 1, 1, 'open')`;
  return yield* files.folderFor(orgId, "client:c1");
});

test("an agent files once for its requester and keeps the old copy when it saves a new version", () =>
  Effect.gen(function* () {
    const { files, sql } = yield* setup;
    const parentId = yield* clientFolder(files, sql);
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
    // Her client labelled, Meera opens nothing under it: her agent saves nothing there either.
    yield* sql`UPDATE kin_records SET sensitive = 1 WHERE org_id = ${orgId} AND record_id = 'c1'`;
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
    yield* sql`UPDATE kin_records SET sensitive = 0 WHERE org_id = ${orgId} AND record_id = 'c1'`;
    const updated = yield* files.saveForAgent(orgId, as, next, "replace", text("Second"));
    assert.strictEqual(updated.id, created.id);
    assert.notStrictEqual(updated.revision, created.revision);
    const stale = yield* Effect.flip(
      files.saveForAgent(orgId, as, next, "stale", () => Effect.die("Stale before generating")),
    );
    assert.strictEqual(stale.reason, "conflict");
    const checks = yield* Ref.make(0);
    yield* sql`UPDATE kin_records SET sensitive = 1 WHERE org_id = ${orgId} AND record_id = 'c1'`;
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
    yield* sql`UPDATE kin_records SET sensitive = 0 WHERE org_id = ${orgId} AND record_id = 'c1'`;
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
    // Another requester's agent saves over it the same way: one file, its next version.
    const anotherRequester = yield* files.saveForAgent(
      orgId,
      Effect.succeed({ ...actor, people: [ravi], forPerson: ravi }),
      { id: updated.id, revision: updated.revision },
      "different requester",
      text("Another person's draft"),
    );
    assert.strictEqual(anotherRequester.id, updated.id);
    assert.include(
      (yield* files.readForAgent(orgId, actor, { id: updated.id }, 0)).text,
      "Another person's draft",
    );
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
    const parentId = yield* clientFolder(files, sql);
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

test("one real lead-tool turn reads and revises its client file, but cannot write team files after reading Money", () =>
  Effect.gen(function* () {
    const { files, sql, upload, roleOf } = yield* setup;
    const parentId = yield* clientFolder(files, sql);
    const turn = yield* seedFilesTurn(false);
    const layer = Layer.mergeAll(
      turn.identity,
      Layer.succeed(KinFiles, files),
      Layer.mock(KinDocRenderer)({}),
    );
    const saveText = (target: (typeof SaveInput.Type)["target"], text: string) =>
      save(turn.scope, { target, text }).pipe(Effect.provide(layer));
    const readFile = (id: string) => read(turn.scope, { id }).pipe(Effect.provide(layer));

    const first = yield* saveText({ parentId, name: "Brief.txt" }, "Starts Monday");
    const readBrief = yield* readFile(first.id);
    assert.strictEqual(readBrief.text, "Starts Monday");
    const updated = yield* saveText(
      { id: readBrief.id, revision: readBrief.revision },
      "Starts Tuesday",
    );
    assert.strictEqual(updated.id, first.id);
    assert.notStrictEqual(updated.revision, readBrief.revision);
    assert.strictEqual((yield* readFile(first.id)).text, "Starts Tuesday");

    const privateFile = yield* upload(owner, yield* roleOf("money"), "Totals.txt", "Owner figures");
    assert.isTrue((yield* readFile(privateFile.id)).sensitive);
    const refused = yield* Effect.flip(
      saveText({ parentId, name: "Not saved.txt" }, "Owner figures"),
    );
    assert.strictEqual(isKinChatError(refused) && refused.reason, "not_allowed");
    const replaceRefused = yield* Effect.flip(
      saveText({ id: updated.id, revision: updated.revision }, "Owner figures"),
    );
    assert.strictEqual(isKinChatError(replaceRefused) && replaceRefused.reason, "not_allowed");
    assert.strictEqual((yield* readFile(first.id)).text, "Starts Tuesday");
  }));

const meeraAgent = {
  _tag: "agent",
  agentId: finance,
  people: [meera],
  forPerson: meera,
  wakeupId: "turn-meera",
} as Extract<FilesActor, { _tag: "agent" }>;
const words = (body: string) => () => Effect.succeed(new TextEncoder().encode(body));

test("an agent saves over a person's upload as its next version, and the person's version comes back", () =>
  Effect.gen(function* () {
    const { files, sql, upload } = yield* setup;
    const parentId = yield* clientFolder(files, sql);
    const original = yield* upload(member, parentId, "Brief.txt", "Original upload");
    const before = yield* files.readForAgent(orgId, meeraAgent, { id: original.id }, 0);
    const byId = yield* files.saveForAgent(
      orgId,
      Effect.succeed(meeraAgent),
      { id: original.id, revision: before.revision },
      "by id",
      words("Agent's version"),
    );
    assert.strictEqual(byId.id, original.id);
    assert.isUndefined(byId.message);
    assert.strictEqual(
      (yield* files.readForAgent(orgId, meeraAgent, { id: original.id }, 0)).text,
      "Agent's version",
    );
    const { changes } = yield* files.activity(orgId, member, { fileId: original.id });
    assert.deepStrictEqual(
      changes.map((line) => [line.op, line.by]),
      [
        ["write", { _tag: "agent", agentId: finance, for: meera }],
        ["make", { _tag: "person", personId: meera }],
      ],
    );
    // Meera takes the agent's save back: her own upload is the file again.
    yield* files.undo(orgId, member, changes[0]!.batchId);
    const back = yield* files.readForAgent(orgId, meeraAgent, { id: original.id }, 0);
    assert.strictEqual(back.text, "Original upload");
    assert.strictEqual(back.revision, before.revision);
    // Saved by name, a file already called that is the one saved over.
    const byName = yield* files.saveForAgent(
      orgId,
      Effect.succeed(meeraAgent),
      { parentId, name: "brief.txt" },
      "by name",
      words("Agent's by name"),
    );
    assert.strictEqual(byName.id, original.id);
    assert.strictEqual(byName.name, "Brief.txt");
    assert.strictEqual(
      (yield* files.readForAgent(orgId, meeraAgent, { id: original.id }, 0)).text,
      "Agent's by name",
    );
  }));

test("a teammate's agent can't save over a file the teammate can't open", () =>
  Effect.gen(function* () {
    const { files, sql, upload } = yield* setup;
    const parentId = yield* clientFolder(files, sql);
    const kept = yield* upload(owner, parentId, "Terms.txt", "Owner's terms");
    yield* files.label(orgId, owner, kept.id, "owners");
    const revision = (yield* files.own.chainOf(orgId, kept.id)).at(-1)!.sha256!;
    const byId = yield* Effect.flip(
      files.saveForAgent(
        orgId,
        Effect.succeed(meeraAgent),
        { id: kept.id, revision },
        "hidden",
        () => Effect.die("Refused before writing"),
      ),
    );
    assert.strictEqual(byId.reason, "not_found");
    // By name it is a new file of hers; the owners' file, which she can't see, is untouched.
    const byName = yield* files.saveForAgent(
      orgId,
      Effect.succeed(meeraAgent),
      { parentId, name: "Terms.txt" },
      "hidden by name",
      words("Meera's terms"),
    );
    assert.notStrictEqual(byName.id, kept.id);
    assert.strictEqual(byName.name, "Terms.txt");
    assert.strictEqual((yield* files.own.chainOf(orgId, kept.id)).at(-1)!.sha256, revision);
  }));

test("an agent saves task output directly on the task, linked and visible to everyone who sees the task", () =>
  Effect.gen(function* () {
    const { files, sql } = yield* setup;
    yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, created_at)
      VALUES (${orgId}, 'work', 'Work', 'W', 1)`;
    yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
        created_by_kind, origin_key, created_at, updated_at, state, sensitive) VALUES
      (${orgId}, 'w1', 'work', 'W-1', 'Supplier research', 'person', ${meera},
        'person', 'seed:w1', 1, 1, 'doing', 0),
      (${orgId}, 'w2', 'work', 'W-2', 'Private board brief', 'person', ${rhea},
        'person', 'seed:w2', 1, 1, 'doing', 1)`;
    const turn = yield* seedFilesTurn(true);
    const layer = Layer.mergeAll(
      turn.identity,
      Layer.succeed(KinFiles, files),
      Layer.mock(KinDocRenderer)({}),
    );
    const saveText = (target: (typeof SaveInput.Type)["target"], text: string) =>
      save(turn.scope, { target, text }).pipe(Effect.provide(layer));

    const saved = yield* saveText(
      { task: "W-1", name: "Research.md" },
      "Three suppliers quoted under budget.",
    );
    assert.strictEqual(saved.name, "Research.md");
    assert.strictEqual(decodeSave(saved).task, "W-1");

    const links = yield* sql<{ kind: string; target: string; relation: string; label: string }>`
      SELECT kind, target, relation, label FROM kin_record_links
      WHERE org_id = ${orgId} AND record_id = 'w1'`;
    assert.deepStrictEqual(links, [
      {
        kind: "url",
        target: `kin://file/${saved.id}`,
        relation: "evidence",
        label: "Research.md",
      },
    ]);

    // Everyone who can see W-1 (owner and teammate) can open the saved file.
    assert.strictEqual((yield* files.get(orgId, owner, { id: saved.id })).item.name, "Research.md");
    assert.strictEqual(
      (yield* files.get(orgId, member, { id: saved.id })).item.name,
      "Research.md",
    );

    // A private task that a teammate in the turn cannot see cannot be targeted.
    const refused = yield* Effect.flip(
      saveText({ task: "W-2", name: "Secret.md" }, "Private notes"),
    );
    assert.strictEqual(isKinChatError(refused) && refused.reason, "not_found");
  }));
