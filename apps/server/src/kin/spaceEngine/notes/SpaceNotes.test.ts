import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  KinAgentId,
  KinChatId,
  KinEngineActInput,
  KinOrgId,
  KinPersonId,
  type KinAttachment,
  type KinChat,
  type KinEngineActResult,
  type KinEngineCommand,
  type KinMessage,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { sessionUploadOwner } from "../../../assets/AttachmentUpload.ts";
import { ServerConfig } from "../../../config.ts";
import type { KinChatService } from "../../chat/KinChatServiceKey.ts";
import * as KinPersistence from "../../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { starterSources } from "../starters/starters.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import * as SpaceNotes from "./SpaceNotes.ts";

const orgId = KinOrgId.make("org");
const TODAY = "2026-12-22";
const sources = starterSources();
const readAct = Schema.decodeEffect(KinEngineActInput);
const agentId = KinAgentId.make("agent-chief");
const chatId = KinChatId.make("chat-chief");

const makeTestLayer = () => {
  const sentMessages: Array<{ readonly chatId: KinChatId; readonly body: string }> = [];
  const database = KinPersistence.layer.pipe(
    Layer.provideMerge(makeMigratedSqliteLayer()),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-space-notes-" })),
    Layer.provideMerge(NodeServices.layer),
  );
  const attachments: SpaceNotes.SpaceNotesDeps["attachments"] = {
    claim: (files) =>
      Effect.succeed({
        attachments: files.map((file, index) => ({
          ...file,
          id: `kin-chat-claimed-${index}-${file.id}`,
        })),
        claimed: { attachments: [], claimedPaths: [], moved: [] },
      }),
    release: () => Effect.void,
    discardPending: () => Effect.void,
  };
  const chatService: SpaceNotes.SpaceNotesDeps["chatService"] = {
    createDirect: (
      _caller: Parameters<KinChatService["Service"]["createDirect"]>[0],
      input: Parameters<KinChatService["Service"]["createDirect"]>[1],
    ) =>
      Effect.succeed({
        orgId: input.orgId,
        chatId,
        kind: "direct",
        title: "Chief",
        teamId: null,
        directKey: null,
        lastMessageAt: null,
        createdAt: `${TODAY}T00:00:00.000Z`,
        archivedAt: null,
        leadAgentId: input.agentId,
        defaultAnswerer: true,
        taskRecordId: null,
      } as unknown as KinChat),
    send: (
      _caller: Parameters<KinChatService["Service"]["send"]>[0],
      input: Parameters<KinChatService["Service"]["send"]>[1],
    ) =>
      Effect.sync(() => {
        sentMessages.push({ chatId: input.chatId, body: input.body });
        return { messageId: input.clientMessageId } as unknown as KinMessage;
      }),
  };
  const engineLayer = SpaceEngine.layer.pipe(
    Layer.provideMerge(SpaceRecords.layer),
    Layer.provideMerge(database),
  );
  const notesLayer = Layer.effect(
    SpaceNotes.SpaceNotes,
    Effect.gen(function* () {
      return yield* SpaceNotes.makeSpaceNotes({
        engine: yield* SpaceEngine.SpaceEngine,
        store: yield* SpaceRecords.SpaceRecords,
        sql: yield* SqlClient.SqlClient,
        attachments,
        chatService,
      });
    }),
  ).pipe(Layer.provideMerge(engineLayer));
  return { layer: notesLayer, sentMessages };
};

const as = (name: string, org = orgId) => [
  { _tag: "person" as const, orgId: org, personId: KinPersonId.make(name) },
];

const idOf = (result: KinEngineActResult, name: string) => {
  if (result._tag !== "done") throw new Error(JSON.stringify(result));
  return result.wrote.find((one) => one.as === name)!.id;
};

let seqAsk = 0;
const act = Effect.fnUntraced(function* (name: string, commands: ReadonlyArray<KinEngineCommand>) {
  const engine = yield* SpaceEngine.SpaceEngine;
  const input = yield* readAct({ orgId, requestId: `req-${(seqAsk += 1)}`, commands });
  return yield* engine.act(as(name), input);
});

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = `${TODAY}T00:00:00.000Z`;
  yield* TestClock.setTime(1_797_919_200_000);
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      ('dev', ${orgId}, 'dev-k', 'Dev', ${at}, NULL),
      ('nita', ${orgId}, 'nita', 'Nita', ${at}, NULL)`;
  const store = yield* SpaceRecords.SpaceRecords;
  const { definition } = yield* store.company(orgId);
  assert.isTrue(
    (yield* store.publish(orgId, { sources, over: definition, checkId: "check", by: "rhea" })).ok,
  );
  for (const person of ["dev", "nita"]) {
    yield* store.setRoles(orgId, {
      space: "tasks",
      person,
      roles: ["team", "task_worker"],
      by: "rhea",
    });
    yield* store.setRoles(orgId, { space: "projects", person, roles: ["team"], by: "rhea" });
  }
  const made = yield* act("rhea", [
    { do: "add", kind: "clients", as: "client", with: { name: "HIDDEN Lumen" } },
    {
      do: "add",
      kind: "projects",
      as: "app",
      with: { name: "Booking app", client: "$client", lead: "dev" },
    },
    {
      do: "add",
      kind: "tasks",
      as: "api",
      with: { what: "Build the API", owner: "dev", project: "$app", due: "2026-12-25" },
    },
  ]);
  return { client: idOf(made, "client"), app: idOf(made, "app"), api: idOf(made, "api") };
});

describe("SpaceNotes", () => {
  it.effect("comments, @mentions, files, access revocation, removal, pause and talk", () => {
    const { layer, sentMessages } = makeTestLayer();
    return Effect.gen(function* () {
      const { api, client } = yield* seed;
      const notes = yield* SpaceNotes.SpaceNotes;
      const engine = yield* SpaceEngine.SpaceEngine;
      const store = yield* SpaceRecords.SpaceRecords;

      // Dev can open `api` (task), so he can list and see only people who can open `api` (Rhea & Dev, not Nita).
      const initial = yield* notes.list(as("dev"), { orgId, recordId: api });
      assert.strictEqual(initial.count, 0);
      assert.isTrue(initial.canPost);
      assert.sameMembers(
        initial.mentionable.map((m) => m.personId),
        [KinPersonId.make("rhea"), KinPersonId.make("dev")],
      );

      // Nita cannot open `api`, and Dev cannot open `client`: same error as a missing record.
      const missingErr = yield* Effect.flip(
        notes.list(as("nita"), { orgId, recordId: "tasks:999" }),
      );
      assert.deepEqual(
        yield* Effect.flip(notes.list(as("nita"), { orgId, recordId: api })),
        missingErr,
      );
      assert.deepEqual(
        yield* Effect.flip(notes.list(as("dev"), { orgId, recordId: client })),
        missingErr,
      );

      // Dev adds a comment mentioning @Rhea and @Nita (Nita can't open the record, so she is ignored) plus a file.
      const file: KinAttachment = {
        type: "file",
        id: "pending-upload-1",
        name: "spec.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1200,
      };
      const added = yield* notes.add(
        as("dev"),
        {
          orgId,
          recordId: api,
          requestId: "note-1",
          body: "Hey @Rhea and @Nita, please check this spec.",
          files: [file],
        },
        sessionUploadOwner({ sessionId: "sess-dev" }),
      );
      assert.strictEqual(added.seq, 1);
      assert.strictEqual(added.author.name, "Dev");
      assert.deepEqual(
        added.mentions.map((m) => m.personId),
        [KinPersonId.make("rhea")],
      );
      assert.lengthOf(added.files, 1);
      const claimedFileId = added.files[0]!.id;
      assert.isTrue(added.canRemove);

      // Idempotent retry returns the same note without duplicating.
      const retried = yield* notes.add(
        as("dev"),
        {
          orgId,
          recordId: api,
          requestId: "note-1",
          body: "Hey @Rhea and @Nita, please check this spec.",
          files: [file],
        },
        sessionUploadOwner({ sessionId: "sess-dev" }),
      );
      assert.strictEqual(retried.noteId, added.noteId);
      assert.strictEqual((yield* notes.list(as("rhea"), { orgId, recordId: api })).count, 1);

      // Attachment access matches record sight: Rhea & Dev can read; Nita cannot.
      assert.isTrue(yield* notes.attachmentReadable(as("rhea"), claimedFileId));
      assert.isTrue(yield* notes.attachmentReadable(as("dev"), claimedFileId));
      assert.isFalse(yield* notes.attachmentReadable(as("nita"), claimedFileId));

      // Rhea posts a reply mentioning @dev-k (handle) and tests "Talk it through".
      const reply = yield* notes.add(as("rhea"), {
        orgId,
        recordId: api,
        requestId: "note-2",
        body: "Looks good @dev-k!",
      });
      assert.deepEqual(
        reply.mentions.map((m) => m.personId),
        [KinPersonId.make("dev")],
      );

      // Dev cannot remove Rhea's comment.
      const removeDenied = yield* Effect.flip(
        notes.remove(as("dev"), { orgId, recordId: api, noteId: reply.noteId }),
      );
      assert.strictEqual(removeDenied.reason, "not_allowed");

      // Talk it through opens a chat with the agent and names the exact record (without leaking hidden fields).
      const talk = yield* notes.talk(as("dev"), {
        orgId,
        recordId: api,
        agentId,
        message: "What edge cases should we cover?",
        requestId: "talk-1",
      });
      assert.strictEqual(talk.chatId, chatId);
      assert.strictEqual(talk.recordId, api);
      assert.strictEqual(talk.space, "tasks");
      assert.isTrue(talk.sent);
      assert.lengthOf(sentMessages, 1);
      assert.include(sentMessages[0]!.body, api);
      assert.include(sentMessages[0]!.body, "Build the API");
      assert.include(sentMessages[0]!.body, "What edge cases should we cover?");
      assert.notInclude(sentMessages[0]!.body, "HIDDEN");

      // Nita cannot talk through a record she cannot open.
      assert.deepEqual(
        yield* Effect.flip(notes.talk(as("nita"), { orgId, recordId: api, agentId })),
        missingErr,
      );

      // When Dev loses sight of the record (role revoked), comments and files immediately hide from him.
      yield* store.setRoles(orgId, { space: "tasks", person: "dev", roles: [], by: "rhea" });
      assert.deepEqual(
        yield* Effect.flip(notes.list(as("dev"), { orgId, recordId: api })),
        missingErr,
      );
      assert.isFalse(yield* notes.attachmentReadable(as("dev"), claimedFileId));
      // Rhea still sees both comments and the file.
      assert.isTrue(yield* notes.attachmentReadable(as("rhea"), claimedFileId));

      // Pausing the Space allows reading but refuses new comments and removals.
      yield* engine.pause(as("rhea"), { orgId, space: "tasks", paused: true });
      const pausedList = yield* notes.list(as("rhea"), { orgId, recordId: api });
      assert.isFalse(pausedList.canPost);
      assert.strictEqual(pausedList.count, 2);
      const pausedAdd = yield* Effect.flip(
        notes.add(as("rhea"), { orgId, recordId: api, requestId: "note-3", body: "Paused?" }),
      );
      assert.strictEqual(pausedAdd.reason, "not_allowed");
      yield* engine.pause(as("rhea"), { orgId, space: "tasks", paused: false });

      // Removing a comment leaves a tombstone line and immediately revokes its file's access.
      const removed = yield* notes.remove(as("rhea"), {
        orgId,
        recordId: api,
        noteId: added.noteId,
      });
      assert.isTrue(removed.removed);
      assert.strictEqual(removed.body, "");
      assert.deepEqual(removed.files, []);
      assert.deepEqual(removed.mentions, []);
      assert.isFalse(yield* notes.attachmentReadable(as("rhea"), claimedFileId));
      const afterRemove = yield* notes.list(as("rhea"), { orgId, recordId: api });
      assert.strictEqual(afterRemove.count, 1);
      assert.lengthOf(afterRemove.notes, 2);
      assert.isTrue(afterRemove.notes[0]!.removed);
    }).pipe(Effect.provide(layer));
  });
});
