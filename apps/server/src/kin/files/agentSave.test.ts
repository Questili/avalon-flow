import { assert } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { KinChatError, KinFileItem } from "@t3tools/contracts";
import { KinDocRenderer } from "../gendocs/render.ts";
import { labelledReadByAgent, markOutside, outsideToolAllowed } from "../lead/OutsideContent.ts";
import { KinFiles } from "./KinFiles.ts";
import { list, read } from "./agentReads.ts";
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
const encodeItem = Schema.encodeUnknownEffect(KinFileItem);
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

test("saving a file after an outside read succeeds and carries the outside-read mark by reader and via renderLabelledForAgent", () =>
  Effect.gen(function* () {
    const { files, sql } = yield* setup;
    yield* sql`UPDATE kin_people SET sees_clients = 1 WHERE org_id = ${orgId} AND person_id = ${meera}`;
    const parentId = yield* clientFolder(files, sql);
    const turn = yield* seedFilesTurn(false);
    const layer = Layer.mergeAll(
      turn.identity,
      Layer.succeed(KinFiles, files),
      Layer.mock(KinDocRenderer)({}),
    );
    const wakeupId = "files-test-wakeup";
    yield* markOutside({ orgId, wakeupId }, "conn-mail", [
      {
        k: "mail",
        id: "conn-mail",
        from: "Lena Rao <lena@brightwell.example>",
        subject: "Quote notes",
      },
    ]);
    assert.isTrue(
      yield* outsideToolAllowed({ orgId, agentId: finance, wakeupId }, "files_save", {}),
    );

    const saved = yield* save(turn.scope, {
      target: { parentId, name: "Vendor-summary.txt" },
      text: "Brightwell quoted 14 days lead time.",
    }).pipe(Effect.provide(layer));
    assert.strictEqual(saved.name, "Vendor-summary.txt");

    const expectedDetail = "mail from Lena Rao <lena@brightwell.example>: Quote notes";
    const ownerView = yield* files.get(orgId, owner, { id: saved.id });
    assert.isTrue(ownerView.item.untrusted);
    assert.strictEqual(ownerView.item.afterReading, expectedDetail);
    const memberView = yield* files.get(orgId, member, { id: saved.id });
    assert.isTrue(memberView.item.untrusted);
    assert.strictEqual(memberView.item.afterReading, "a mail");

    const listed = yield* list(turn.scope, { folderId: parentId }).pipe(Effect.provide(layer));
    const listedItem = listed.items.find((item) => item.id === saved.id);
    assert.strictEqual(listedItem?.afterReading, expectedDetail);

    const readBack = yield* read(turn.scope, { id: saved.id }).pipe(Effect.provide(layer));
    assert.isTrue(readBack.untrusted);
    assert.strictEqual(readBack.afterReading, expectedDetail);
    assert.isTrue(yield* labelledReadByAgent({ orgId, agentId: finance }, "file", saved.id));
  }));

test("findWebAddress authorizes only person uploads and clean agent saves, judged by who wrote the bytes (not who renamed them), excluding key/system/outside files", () =>
  Effect.gen(function* () {
    const { files, sql, upload } = yield* setup;
    const parentId = yield* clientFolder(files, sql);
    const actor = { ...agent, forPerson: rhea } as Extract<FilesActor, { _tag: "agent" }>;
    const auth = Effect.succeed(actor);
    const bytes = (body: string) => () => Effect.succeed(new TextEncoder().encode(body));

    // Person upload: allows both full URL and bare domain.
    yield* upload(
      owner,
      parentId,
      "person-links.txt",
      "Full https://person-file.example/doc and bare person-bare.example",
    );
    // Clean agent save: allows full URL, NOT bare domain.
    const agentSaved = yield* files.saveForAgent(
      orgId,
      auth,
      { parentId, name: "agent-links.txt" },
      "agent links",
      bytes("Full https://agent-file.example/doc and bare agent-bare.example"),
    );
    // Key-written file: refused.
    const keyed = yield* upload(
      owner,
      parentId,
      "keyed-links.txt",
      "See https://keyed-file.example/exfil",
    );
    yield* sql`UPDATE kin_files SET changed_by_key = 'key-1' WHERE org_id = ${orgId} AND file_id = ${keyed.id}`;
    // System-written file: refused.
    const sys = yield* upload(
      owner,
      parentId,
      "system-links.txt",
      "See https://system-file.example/exfil",
    );
    yield* sql`UPDATE kin_files SET changed_by_kind = 'system' WHERE org_id = ${orgId} AND file_id = ${sys.id}`;
    // Untrusted file (`untrusted = 1`): refused.
    const untrusted = yield* files.saveForAgent(
      orgId,
      auth,
      { parentId, name: "untrusted-links.txt" },
      "untrusted links",
      bytes("See https://tainted-file.example/exfil"),
    );
    yield* sql`UPDATE kin_files SET untrusted = 1 WHERE org_id = ${orgId} AND file_id = ${untrusted.id}`;
    // Outside-stamped file (`kin_event_outside` `file-outside:<id>`): refused.
    const stamped = yield* files.saveForAgent(
      orgId,
      auth,
      { parentId, name: "stamped-links.txt" },
      "stamped links",
      bytes("See https://stamped-file.example/exfil"),
    );
    yield* sql`INSERT INTO kin_event_outside (org_id, event_id, outside_from)
      VALUES (${orgId}, ${`file-outside:${stamped.id}`}, 'mail:test')`;

    const findIn = (wakeupId: string, host: string, wantFull: string, expectBare = false) =>
      files.findWebAddress(orgId, { ...actor, wakeupId }, host, (text, allowBare) => {
        if (expectBare) return allowBare && text.includes(host) ? wantFull : undefined;
        return text.includes(wantFull) ? wantFull : undefined;
      });
    const agentFile = ["agent-file.example", "https://agent-file.example/doc"] as const;
    // The saving turn never opens what it saved itself, nor does a later one while it runs.
    yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id,
        created_at)
      VALUES ('finance', ${orgId}, 'Finance', 'lead', ${rhea}, '2026-11-03T00:00:00Z')`;
    yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES ('address-owner-chat', ${orgId}, 'direct', ${`${rhea}:finance`}, 0,
        '2026-11-03T00:00:00Z')`;
    yield* sql`INSERT INTO kin_leads (org_id, agent_id, name, level, level_since, thread_id,
        models_json, worker_projects_json, owner_chat_id)
      VALUES (${orgId}, 'finance', 'Finance', 'L3', 0, 'finance-thread', '{}', '[]',
        'address-owner-chat')`;
    yield* sql`INSERT INTO kin_wakeups (org_id, agent_id, wakeup_id, model, started_at, status,
        event_ids)
      VALUES (${orgId}, 'finance', ${actor.wakeupId}, 'fixture', 1, 'running', '[]')`;
    assert.isUndefined(yield* findIn(actor.wakeupId, ...agentFile));
    assert.isUndefined(yield* findIn("later-turn", ...agentFile));
    // A person renaming it doesn't make the agent's bytes theirs, nor its running turn finished.
    yield* files.rename(orgId, owner, agentSaved.id, "agent-links-renamed.txt");
    assert.isUndefined(yield* findIn(actor.wakeupId, ...agentFile));
    assert.isUndefined(yield* findIn("later-turn", ...agentFile));
    yield* sql`UPDATE kin_wakeups SET status = 'completed' WHERE wakeup_id = ${actor.wakeupId}`;
    const find = (host: string, wantFull: string, expectBare = false) =>
      findIn("later-turn", host, wantFull, expectBare);

    assert.strictEqual(
      yield* find("person-file.example", "https://person-file.example/doc"),
      "https://person-file.example/doc",
    );
    assert.strictEqual(
      yield* find("person-bare.example", "https://person-bare.example/", true),
      "https://person-bare.example/",
    );
    assert.strictEqual(
      yield* find("agent-file.example", "https://agent-file.example/doc"),
      "https://agent-file.example/doc",
    );
    assert.isUndefined(yield* find("agent-bare.example", "https://agent-bare.example/", true));
    assert.isUndefined(yield* find("keyed-file.example", "https://keyed-file.example/exfil"));
    assert.isUndefined(yield* find("system-file.example", "https://system-file.example/exfil"));
    assert.isUndefined(yield* find("tainted-file.example", "https://tainted-file.example/exfil"));
    assert.isUndefined(yield* find("stamped-file.example", "https://stamped-file.example/exfil"));
  }));

/** The rows `writtenByEarlierCleanTurn` reads for the finance lead's turns. */
const seedFinanceTurns = Effect.fn("test.seedFinanceTurns")(function* (
  sql: SqlClient.SqlClient,
  turns: ReadonlyArray<readonly [string, "running" | "completed"]>,
) {
  yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id,
      created_at)
    VALUES ('finance', ${orgId}, 'Finance', 'lead', ${rhea}, '2026-11-03T00:00:00Z')`;
  yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('address-owner-chat', ${orgId}, 'direct', ${`${rhea}:finance`}, 0,
      '2026-11-03T00:00:00Z')`;
  yield* sql`INSERT INTO kin_leads (org_id, agent_id, name, level, level_since, thread_id,
      models_json, worker_projects_json, owner_chat_id)
    VALUES (${orgId}, 'finance', 'Finance', 'L3', 0, 'finance-thread', '{}', '[]',
      'address-owner-chat')`;
  for (const [wakeupId, status] of turns)
    yield* sql`INSERT INTO kin_wakeups (org_id, agent_id, wakeup_id, model, started_at, status,
        event_ids)
      VALUES (${orgId}, 'finance', ${wakeupId}, 'fixture', 1, ${status}, '[]')`;
});

test("C: a marked turn replaces a clean file in place: the earlier version stays and opens again, the new one is marked, and its addresses don't count", () =>
  Effect.gen(function* () {
    const { files, sql } = yield* setup;
    const parentId = yield* clientFolder(files, sql);
    yield* seedFinanceTurns(sql, [
      ["clean-turn", "completed"],
      ["marked-turn", "running"],
    ]);
    const clean = { ...agent, forPerson: rhea, wakeupId: "clean-turn" } as Extract<
      FilesActor,
      { _tag: "agent" }
    >;
    const marked = { ...clean, wakeupId: "marked-turn" };
    const bytes = (body: string) => () => Effect.succeed(new TextEncoder().encode(body));
    const first = yield* files.saveForAgent(
      orgId,
      Effect.succeed(clean),
      { parentId, name: "Brief.txt" },
      "first",
      bytes("Clean brief: https://clean-brief.example/a"),
    );
    yield* markOutside({ orgId, wakeupId: "marked-turn" }, "conn-mail", [
      { k: "mail", id: "conn-mail", from: "Lena Rao <lena@brightwell.example>", subject: "Rates" },
    ]);
    const second = yield* files.saveForAgent(
      orgId,
      Effect.succeed(marked),
      { id: first.id, revision: first.revision },
      "second",
      bytes("Marked brief: https://marked-brief.example/x?d=1"),
    );
    assert.strictEqual(second.id, first.id, "replaced in place");
    assert.notStrictEqual(second.revision, first.revision);

    const view = yield* files.get(orgId, owner, { id: first.id });
    assert.isTrue(view.item.untrusted);
    assert.include(view.item.afterReading, "Lena Rao");

    const later = { ...clean, wakeupId: "later-turn" };
    const marked1 = "https://marked-brief.example/x?d=1";
    const finds = (as: typeof clean) =>
      files.findWebAddress(orgId, as, "marked-brief.example", (text) =>
        text.includes(marked1) ? marked1 : undefined,
      );
    assert.isUndefined(yield* finds(marked), "the turn that wrote it");
    yield* sql`UPDATE kin_wakeups SET status = 'completed' WHERE wakeup_id = 'marked-turn'`;
    assert.isUndefined(yield* finds(later), "a later turn");
    assert.isTrue(
      yield* files.agentWroteOutsideRule(orgId, later, first.id, second.revision),
      "a later turn reading it remembers none of its links",
    );

    const history = yield* files.activity(orgId, owner, { folderId: parentId });
    const write = history.changes.find(
      (change) => change.item.id === first.id && change.op === "write",
    );
    assert.isDefined(write);
    yield* files.undo(orgId, owner, write!.batchId);
    assert.include(
      (yield* files.readForAgent(orgId, clean, { id: first.id }, 0)).text,
      "Clean brief: https://clean-brief.example/a",
      "the earlier version is kept and opens again",
    );
  }));

test("B: a file's outside-read label lists every read whole and still goes over the wire", () =>
  Effect.gen(function* () {
    const { files, sql } = yield* setup;
    const parentId = yield* clientFolder(files, sql);
    const actor = { ...agent, forPerson: rhea, wakeupId: "long-label-turn" } as Extract<
      FilesActor,
      { _tag: "agent" }
    >;
    const subjects = Array.from(
      { length: 6 },
      (_, n) =>
        `Invented subject ${n + 1}: ${"quarterly freight rates and terms ".repeat(2).trim()}`,
    );
    yield* markOutside(
      { orgId, wakeupId: actor.wakeupId },
      "conn-mail",
      subjects.map((subject, n) => ({
        k: "mail" as const,
        id: "conn-mail",
        from: `Sender ${n + 1} <sender${n + 1}@brightwell.example>`,
        subject,
      })),
    );
    const saved = yield* files.saveForAgent(
      orgId,
      Effect.succeed(actor),
      { parentId, name: "Rates.txt" },
      "long label",
      () => Effect.succeed(new TextEncoder().encode("Invented rates")),
    );
    const view = yield* files.get(orgId, owner, { id: saved.id });
    const label = view.item.afterReading ?? "";
    assert.isAbove(label.length, 300);
    for (const subject of subjects) assert.include(label, subject);
    const wire = (yield* encodeItem(view.item)) as {
      afterReading?: string;
    };
    assert.strictEqual(wire.afterReading, label);
  }));

// Files' version history with main's outside-read rule (round three of the merge).
const lenaMail = [
  { k: "mail", id: "conn-mail", from: "Lena Rao <lena@brightwell.example>", subject: "Rates" },
] as const;
const text = (body: string) => () => Effect.succeed(new TextEncoder().encode(body));

test("a version brought back keeps its own writer's outside mark, and its addresses stay that writer's", () =>
  Effect.gen(function* () {
    const { files, sql } = yield* setup;
    const parentId = yield* clientFolder(files, sql);
    yield* seedFinanceTurns(sql, [
      ["marked-turn", "running"],
      ["clean-turn", "completed"],
    ]);
    const clean = { ...agent, forPerson: rhea, wakeupId: "clean-turn" } as Extract<
      FilesActor,
      { _tag: "agent" }
    >;
    const marked = { ...clean, wakeupId: "marked-turn" };
    yield* markOutside({ orgId, wakeupId: "marked-turn" }, "conn-mail", [...lenaMail]);
    const url = "https://marked-brief.example/x?d=1";
    const first = yield* files.saveForAgent(
      orgId,
      Effect.succeed(marked),
      { parentId, name: "Brief.txt" },
      "first",
      text(`Marked brief: ${url}`),
    );
    yield* sql`UPDATE kin_wakeups SET status = 'completed' WHERE wakeup_id = 'marked-turn'`;
    yield* files.saveForAgent(
      orgId,
      Effect.succeed(clean),
      { id: first.id, revision: first.revision },
      "second",
      text("Clean brief: https://clean-brief.example/a"),
    );
    // The owner brings the marked version back: it is the marked turn's again, not the owner's.
    const write = (yield* files.activity(orgId, owner, { fileId: first.id })).changes.find(
      (change) => change.op === "write",
    );
    yield* files.undo(orgId, owner, write!.batchId);
    const view = yield* files.get(orgId, owner, { id: first.id });
    assert.include(view.item.afterReading, "Lena Rao");
    assert.isTrue(view.item.untrusted);
    const later = { ...clean, wakeupId: "later-turn" };
    assert.isUndefined(
      yield* files.findWebAddress(orgId, later, "marked-brief.example", (body) =>
        body.includes(url) ? url : undefined,
      ),
      "its addresses still count for no later turn",
    );
    assert.isTrue(yield* files.agentWroteOutsideRule(orgId, later, first.id, first.revision));
  }));

test("a version that carried an earlier outside mark keeps it when brought back", () =>
  Effect.gen(function* () {
    const { files, sql } = yield* setup;
    const parentId = yield* clientFolder(files, sql);
    yield* seedFinanceTurns(sql, [
      ["marked-turn", "running"],
      ["clean-turn", "completed"],
      ["third-turn", "completed"],
    ]);
    const clean = { ...agent, forPerson: rhea, wakeupId: "clean-turn" } as Extract<
      FilesActor,
      { _tag: "agent" }
    >;
    yield* markOutside({ orgId, wakeupId: "marked-turn" }, "conn-mail", [...lenaMail]);
    const first = yield* files.saveForAgent(
      orgId,
      Effect.succeed({ ...clean, wakeupId: "marked-turn" }),
      { parentId, name: "Terms.txt" },
      "first",
      text("Lena's terms"),
    );
    yield* sql`UPDATE kin_wakeups SET status = 'completed' WHERE wakeup_id = 'marked-turn'`;
    // A clean turn's edit of marked bytes still reads as from outside.
    const second = yield* files.saveForAgent(
      orgId,
      Effect.succeed(clean),
      { id: first.id, revision: first.revision },
      "second",
      text("Lena's terms, tidied"),
    );
    assert.include(
      (yield* files.get(orgId, owner, { id: first.id })).item.afterReading,
      "Lena Rao",
    );
    yield* files.saveForAgent(
      orgId,
      Effect.succeed({ ...clean, wakeupId: "third-turn" }),
      { id: second.id, revision: second.revision },
      "third",
      text("Our own terms"),
    );
    const latest = (yield* files.activity(orgId, owner, { fileId: first.id })).changes.find(
      (change) => change.op === "write",
    );
    yield* files.undo(orgId, owner, latest!.batchId);
    const view = yield* files.get(orgId, owner, { id: first.id });
    assert.include(view.item.afterReading, "Lena Rao");
    assert.isTrue(view.item.untrusted);
  }));

test("an older version's addresses reach no turn that couldn't open the file when it was written", () =>
  Effect.gen(function* () {
    const { files, sql } = yield* setup;
    const parentId = yield* clientFolder(files, sql);
    yield* seedFinanceTurns(sql, [
      ["owner-turn", "completed"],
      ["meera-turn", "completed"],
    ]);
    const ownersTurn = { ...agent, forPerson: rhea, wakeupId: "owner-turn" } as Extract<
      FilesActor,
      { _tag: "agent" }
    >;
    const meerasTurn = { ...ownersTurn, people: [meera], forPerson: meera, wakeupId: "meera-turn" };
    // Kept to the owners while two versions are written, then opened to the team.
    yield* files.label(orgId, owner, parentId, "owners").pipe(Effect.ignore);
    yield* sql`UPDATE kin_files SET audience = 'owners' WHERE org_id = ${orgId} AND file_id = ${parentId}`;
    const secret = "https://secret-terms.example/a";
    const first = yield* files.saveForAgent(
      orgId,
      Effect.succeed(ownersTurn),
      { parentId, name: "Terms.txt" },
      "first",
      text(`Terms: ${secret}`),
    );
    yield* files.saveForAgent(
      orgId,
      Effect.succeed(ownersTurn),
      { id: first.id, revision: first.revision },
      "second",
      text("Terms: redacted"),
    );
    const finds = (as: typeof ownersTurn) =>
      files.findWebAddress(orgId, as, "secret-terms.example", (body) =>
        body.includes(secret) ? secret : undefined,
      );
    assert.isUndefined(yield* finds(meerasTurn), "she can't open the file");
    yield* sql`UPDATE kin_files SET audience = NULL WHERE org_id = ${orgId} AND file_id = ${parentId}`;
    yield* files.get(orgId, member, { id: first.id });
    // She opens the file now, but the version holding the address stays out of her reach.
    const write = (yield* files.activity(orgId, owner, { fileId: first.id })).changes.find(
      (change) => change.op === "write",
    );
    const refused = yield* files.undo(orgId, member, write!.batchId).pipe(Effect.flip);
    assert.isTrue(isKinChatError(refused) && refused.reason === "not_found");
    assert.isUndefined(yield* finds(meerasTurn), "its address is in no version she can reach");
  }));
