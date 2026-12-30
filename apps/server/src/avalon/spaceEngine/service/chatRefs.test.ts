import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import { chatsShownTo } from "../../chat/recordChat.ts";
import * as AvalonChatHub from "../../chat/AvalonChatHub.ts";
import * as AvalonChatRepository from "../../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { personCanReadChat, visibleChatsForPerson } from "../../chat/memberAccess.ts";
import * as AvalonEventQueue from "../../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { handOverLeaverSpaces } from "../../people/leaver.ts";
import { reopenAsked } from "../../questions/cardTask.ts";
import { planAsk } from "../../questions/openQuestions.ts";
import {
  markSent,
  namedEntry,
  sentToClient,
  subjectClosed,
  subjectOff,
  type Attachment,
  type Prepared,
} from "../../connections/Sending.ts";
import { recordReferences } from "../../triggers/startAgain.ts";
import { followPull } from "../../work/githubEntries.ts";
import { discussSpaceRecord, pruneTaskChatsForLostAccess } from "../../work/taskDiscuss.ts";
import { unreadableBy } from "../../work/teamView.ts";
import { readCatalog, tableOf } from "../store/catalog.ts";
import {
  canPersonSeeRecord,
  emailsForRecord,
  isRecordDone,
  openAmong,
  recordsTitledIn,
  resolveRecordForViewer,
  systemWho,
  hiddenInText,
  titlesFor,
  whoFor,
} from "./chatRefs.ts";
import { markOutside } from "../../lead/OutsideContent.ts";
import { outsideIn } from "../build/outside.ts";
import { registerRecordKey } from "../search/keys.ts";
import type { Who } from "../types.ts";
import * as SpaceRecords from "./SpaceRecords.ts";

const orgId = AvalonOrgId.make("org-repoint");
const dev = AvalonPersonId.make("dev");
const TODAY = "2026-12-22";
const NOW_MS = Date.parse(`${TODAY}T10:00:00.000Z`);
const AT_ISO = `${TODAY}T10:00:00.000Z`;

const WORKSHOP_YAML = `
space: workshop
name: Workshop
kinds:
  batches:
    title: name
    words: { one: Batch, many: Batches, add: New batch }
    fields:
      name: { type: text, need: true }
  stages_box:
    title: name
    words: { one: Checkpoint, many: Checkpoints, add: New checkpoint }
    fields:
      name: { type: text, need: true }
      batch: { type: link, to: batches, need: true }
      private: { type: choice, of: ["yes", "no"], start: "'no'" }
    stages: { open: {}, closed: {} }
    moves:
      finish: { from: [open], to: closed }
    done: "stage = 'closed'"
  repairs:
    title: title
    words: { one: Repair, many: Repairs, add: New repair }
    fields:
      title: { type: text, need: true }
      tech: { type: person, start: "me" }
      helpers: { type: person, many: true }
      batch: { type: link, to: batches }
      checkpoint: { type: link, to: stages_box }
      pr_url: { type: text, as: web }
      notes: { type: text }
      private: { type: choice, of: ["yes", "no"], start: "'no'" }
    stages: { open: {}, fixed: {} }
    moves:
      complete: { from: [open], to: fixed, on: merged }
      reopen: { from: [fixed], to: open }
    values:
      finished: "if(stage = 'fixed', 'yes', 'no')"
    done: "finished = 'yes'"
    waits: { on: tech }
  loans_out:
    title: what
    words: { one: Loan, many: Loans, add: New loan }
    fields:
      what: { type: text, need: true }
      holder: { type: person }
      due: { type: date }
    stages: { open: {}, sealed: { locks: true }, back: {} }
    moves:
      seal: { from: [open], to: sealed }
      give_back: { from: [sealed], to: back }
    done: "stage = 'back'"
    waits: { on: holder, by: due }
roles:
  bench:
    batches: { see: "1 = 1", show: all, do: [add, edit] }
    stages_box: { see: "private = 'no'", show: all, do: [add, edit] }
    repairs: { see: "private = 'no' or tech = me or helpers has me", show: all, do: [add, edit, complete, reopen] }
`;

const STUDIO_YAML = `
space: studio
name: Studio
kinds:
  shoots:
    title: name
    words: { one: Shoot, many: Shoots, add: New shoot }
    fields:
      name: { type: text, need: true }
      director: { type: person }
      crew: { type: person, many: true }
    stages: { booked: {}, wrapped: {} }
    moves:
      wrap: { from: [booked], to: wrapped }
    done: "stage = 'wrapped'"
roles:
  crew:
    shoots: { see: "director = me or crew has me", show: all, do: [edit] }
`;

const BILLING_YAML = `
space: billing
name: Billing
kinds:
  accounts:
    title: name
    words: { one: Account, many: Accounts, add: New account }
    fields:
      name: { type: text, need: true }
      email: { type: text, as: email }
      terms: { type: text, long: true }
  people_there:
    title: name
    words: { one: Contact, many: Contacts, add: New contact }
    fields:
      name: { type: text, need: true }
      account: { type: link, to: accounts, need: true }
      email: { type: text, as: email }
      private: { type: choice, of: ["yes", "no"], start: "'no'" }
  slips:
    title: ref
    words: { one: Slip, many: Slips, add: New slip }
    fields:
      ref: { type: text, need: true }
      account: { type: link, to: accounts }
      amount: { type: money }
    stages: { draft: {}, issued: { locks: true }, void: { locks: true } }
    moves:
      issue: { from: [draft], to: issued }
      cancel: { from: [draft, issued], to: void }
    done: "stage != 'draft'"
  notices:
    posted: true
    title: summary
    words: { one: Contact log, many: Contact logs, add: Log contact }
    fields:
      account: { type: link, to: accounts, need: true }
      how: { type: choice, of: [email, call], need: true }
      at: { type: date, time: true, need: true }
      summary: { type: text }
    takes: { sent_mail: { about: account, how: how, how_is: email, at: at, what: summary } }
  orders:
    title: ref
    words: { one: Order, many: Orders, add: New order }
    fields:
      ref: { type: serial, pattern: "BL-{year}-{000}" }
  bills:
    title: ref
    words: { one: Bill, many: Bills, add: New bill }
    currency: own
    fields:
      ref: { type: serial, pattern: "BL-{000}" }
      account: { type: link, to: accounts }
      amount: { type: money }
      private: { type: choice, of: ["yes", "no"], start: "'no'" }
    stages:
      draft: {}
      sent: {}
      void: { locks: true }
    moves:
      send_out: { from: [draft], to: sent, on: sent }
      cancel: { from: [draft, sent], to: void }
      restore: { from: [void], to: draft }
    done: "stage = 'void'"
roles:
  clerk:
    accounts: { see: "1 = 1", show: [name, email], do: [add] }
    people_there: { see: "private = 'no'", show: all, do: [add] }
    orders: { see: all, show: all, do: [add] }
    bills: { see: "private = 'no'", show: all, do: [add, send_out] }
`;

const database = AvalonPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-repoint-chat-" })),
  Layer.provideMerge(NodeServices.layer),
);
const stubChatService = Layer.succeed(AvalonChatService, {
  createDirect: (_person: unknown, _input: unknown) =>
    Effect.succeed({ chatId: AvalonChatId.make("direct-stub") }),
  notice: () => Effect.void,
  closeReplaced: () => Effect.void,
} as unknown as AvalonChatService["Service"]);
const testLayer = Layer.mergeAll(
  SpaceRecords.layer,
  AvalonChatHub.layer,
  stubChatService,
  AvalonEventQueue.layer,
).pipe(Layer.provideMerge(AvalonChatRepository.layer), Layer.provideMerge(database));

const seedCompany = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* TestClock.setTime(NOW_MS);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Workshop', ${AT_ISO})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${AT_ISO}, 'owner'),
      ('dev', ${orgId}, 'dev', 'Dev', ${AT_ISO}, NULL),
      ('zoya', ${orgId}, 'zoya', 'Zoya', ${AT_ISO}, NULL),
      ('gone', ${orgId}, 'gone', 'Gone', ${AT_ISO}, NULL)`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, owner_person_id, role, created_at)
    VALUES ('bot1', ${orgId}, 'Shop Lead', 'rhea', 'lead', ${AT_ISO})`;

  const store = yield* SpaceRecords.SpaceRecords;
  const { definition } = yield* store.company(orgId);
  const pub = yield* store.publish(orgId, {
    sources: [
      { space: "workshop", version: 1, body: WORKSHOP_YAML },
      { space: "studio", version: 1, body: STUDIO_YAML },
      { space: "billing", version: 1, body: BILLING_YAML },
    ],
    over: definition,
    checkId: "test-check",
    by: "rhea",
  });
  assert.isTrue(pub.ok);

  for (const person of ["dev", "gone"]) {
    yield* store.setRoles(orgId, { space: "workshop", person, roles: ["bench"], by: "rhea" });
  }
  yield* store.setRoles(orgId, { space: "studio", person: "gone", roles: ["crew"], by: "rhea" });
  yield* store.setRoles(orgId, { space: "billing", person: "dev", roles: ["clerk"], by: "rhea" });
});

describe("repoint-chat: generic Space record integration (zero kind names)", () => {
  it.effect(
    "PR merge closes any Space record whose definition declares on: merged, returns linked issues, and skips paused Spaces",
    () =>
      Effect.gen(function* () {
        yield* seedCompany;
        const store = yield* SpaceRecords.SpaceRecords;
        const added = yield* store.act(orgId, systemWho("rhea"), {
          requestId: "seed-repairs",
          via: "test",
          commands: [
            {
              do: "add",
              kind: "repairs",
              as: "linked",
              with: {
                title: "Fix lens motor",
                tech: "dev",
                pr_url: "https://github.com/acme/gear/pull/42",
                notes: "Closes https://github.com/acme/gear/issues/7",
              },
            },
            {
              do: "add",
              kind: "repairs",
              as: "other",
              with: { title: "Clean sensor", tech: "dev" },
            },
          ],
        });
        if (!("ok" in added)) throw new Error(JSON.stringify(added));
        const linkedId = added.wrote.find((w) => w.as === "linked")!.id;
        const otherId = added.wrote.find((w) => w.as === "other")!.id;

        // Pull request 4 is not 42.
        const event = { did: "merged", at: "" } as const;
        const four = yield* followPull({ orgId, repo: "acme/gear", number: 4, event });
        assert.strictEqual(four.entries, 0);
        const closed = yield* followPull({ orgId, repo: "acme/gear", number: 42, event });
        assert.strictEqual(closed.entries, 1);
        assert.deepStrictEqual(closed.issues, [{ repo: "acme/gear", number: 7 }]);

        const afterLinked = yield* store.record(orgId, systemWho(), linkedId);
        const afterOther = yield* store.record(orgId, systemWho(), otherId);
        assert.strictEqual(afterLinked?.stage, "fixed");
        assert.strictEqual(afterOther?.stage, "open");
        assert.isTrue(yield* isRecordDone(orgId, linkedId));
        assert.isFalse(yield* isRecordDone(orgId, otherId));
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "leaver handover moves unfinished records across every Space at once and filters receiver notice by sight",
    () =>
      Effect.gen(function* () {
        yield* seedCompany;
        const store = yield* SpaceRecords.SpaceRecords;
        const added = yield* store.act(orgId, systemWho("rhea"), {
          requestId: "seed-leaver",
          via: "test",
          commands: [
            {
              do: "add",
              kind: "repairs",
              as: "openRepair",
              with: { title: "Calibrate shutter", tech: "gone", helpers: ["gone", "dev"] },
            },
            {
              do: "add",
              kind: "repairs",
              as: "doneRepair",
              with: { title: "Already fixed", tech: "gone" },
            },
            { do: "move", id: "$doneRepair", by: "complete" },
            {
              do: "add",
              kind: "shoots",
              as: "openShoot",
              with: { name: "Autumn lookbook", director: "gone", crew: ["gone"] },
            },
          ],
        });
        if (!("ok" in added)) throw new Error(JSON.stringify(added));
        const openRepairId = added.wrote.find((w) => w.as === "openRepair")!.id;
        const doneRepairId = added.wrote.find((w) => w.as === "doneRepair")!.id;
        const openShootId = added.wrote.find((w) => w.as === "openShoot")!.id;

        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_people SET removed_at = ${NOW_MS} WHERE org_id = ${orgId} AND person_id = 'gone'`;

        const { moved, given } = yield* handOverLeaverSpaces({
          orgId,
          by: AvalonPersonId.make("rhea"),
          from: AvalonPersonId.make("gone"),
          to: AvalonPersonId.make("dev"),
        });

        assert.deepStrictEqual(
          moved.map((m) => m.label),
          ["1 shoot", "1 repair"],
        );
        // Dev has no role in `studio`, so the notice to Dev hides `studio` records.
        assert.deepStrictEqual(
          given.map((g) => g.label),
          ["1 repair"],
        );

        const repairAfter = yield* store.record(orgId, systemWho(), openRepairId);
        const doneAfter = yield* store.record(orgId, systemWho(), doneRepairId);
        const shootAfter = yield* store.record(orgId, systemWho(), openShootId);
        assert.strictEqual(repairAfter?.cells.tech, "dev");
        assert.deepStrictEqual(repairAfter?.cells.helpers, ["dev"]);
        assert.strictEqual(doneAfter?.cells.tech, "gone");
        assert.strictEqual(shootAfter?.cells.director, "dev");
        assert.deepStrictEqual(shootAfter?.cells.crew, ["dev"]);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "questions detect money kinds, hide secret records from teammates, and reopen done records asked in the same turn",
    () =>
      Effect.gen(function* () {
        yield* seedCompany;
        const sql = yield* SqlClient.SqlClient;
        const store = yield* SpaceRecords.SpaceRecords;
        const added = yield* store.act(orgId, systemWho("rhea"), {
          requestId: "seed-q",
          via: "test",
          commands: [
            {
              do: "add",
              kind: "bills",
              as: "bill",
              with: { amount: 5000, private: "yes" },
            },
            {
              do: "add",
              kind: "repairs",
              as: "rep",
              with: { title: "Check battery", tech: "bot1" },
            },
          ],
        });
        if (!("ok" in added)) throw new Error(JSON.stringify(added));
        const billId = added.wrote.find((w) => w.as === "bill")!.id;
        const repId = added.wrote.find((w) => w.as === "rep")!.id;

        // Direct chat between rhea and bot1 for planAsk.
        const repo = yield* AvalonChatRepository.AvalonChatRepository;
        const chatId = AvalonChatId.make("direct-rhea-bot1");
        yield* repo.createChat({
          orgId,
          chatId,
          kind: "direct",
          title: "Shop Lead",
          teamId: null,
          directKey: "rhea:bot1",
          lastMessageAt: null,
          createdAt: AT_ISO,
          archivedAt: null,
          leadAgentId: AvalonAgentId.make("bot1"),
          defaultAnswerer: true,
        });
        yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, member_id, role, joined_at, left_at, principal_kind, person_id, agent_id, joined_seq)
        VALUES (${orgId}, ${chatId}, 'm-rhea', 'owner', ${AT_ISO}, NULL, 'person', 'rhea', NULL, 0),
               (${orgId}, ${chatId}, 'm-bot1', 'member', ${AT_ISO}, NULL, 'agent', NULL, 'bot1', 0)`;

        const planned = yield* planAsk({
          orgId,
          agentId: AvalonAgentId.make("bot1"),
          chatId,
          key: "q-bill-1",
          question: "Should I proceed with this?",
          labels: ["Proceed", "Wait"],
          default: "Proceed",
          about: [billId],
          now: NOW_MS,
        });
        assert.strictEqual(planned?.untaken, "money");

        // Hidden record detection: `bill` is private, so dev cannot read text naming it; rhea can.
        assert.strictEqual(
          yield* hiddenInText(orgId, "dev", `Please check ${billId}`),
          `${billId} is something they can't see`,
        );
        assert.isUndefined(yield* hiddenInText(orgId, "rhea", `Please check ${billId}`));

        // Agent finishes `rep` during wakeup w-1, then asks a card about it -> reopenAsked moves it back to open.
        const moved = yield* store.act(orgId, systemWho("rhea"), {
          requestId: "agent-finish",
          via: "turn:w-1",
          commands: [{ do: "move", id: repId, by: "complete" }],
        });
        assert.isTrue("ok" in moved);
        assert.isTrue(yield* isRecordDone(orgId, repId));

        yield* reopenAsked({
          orgId,
          agentId: "bot1",
          wakeupId: "w-1",
          personId: "rhea",
          about: [repId],
        });
        assert.isFalse(yield* isRecordDone(orgId, repId));
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "record chats, link matching, schedules, and mail work on custom Space records with viewer isolation",
    () =>
      Effect.gen(function* () {
        yield* seedCompany;
        const store = yield* SpaceRecords.SpaceRecords;
        const added = yield* store.act(orgId, systemWho("rhea"), {
          requestId: "seed-all",
          via: "test",
          commands: [
            { do: "add", kind: "batches", as: "b", with: { name: "Spring intake" } },
            {
              do: "add",
              kind: "stages_box",
              as: "cpOpen",
              with: { name: "Lens calibration", batch: "$b" },
            },
            {
              do: "add",
              kind: "stages_box",
              as: "cpSecret",
              with: { name: "Secret audit", batch: "$b", private: "yes" },
            },
            {
              do: "add",
              kind: "repairs",
              as: "r",
              with: {
                title: "Lens calibration check",
                tech: "dev",
                helpers: ["rhea"],
                batch: "$b",
              },
            },
            {
              do: "add",
              kind: "accounts",
              as: "acc",
              with: { name: "Orbit Studio", email: "billing@orbit.example" },
            },
            {
              do: "add",
              kind: "bills",
              as: "bill",
              with: { account: "$acc", amount: 12000 },
            },
          ],
        });
        if (!("ok" in added)) throw new Error(JSON.stringify(added));
        const repairId = added.wrote.find((w) => w.as === "r")!.id;
        const billId = added.wrote.find((w) => w.as === "bill")!.id;

        // 1. Schedule / follow-up reference extraction finds Space record ids.
        const refs = recordReferences({ title: `Follow up on ${repairId}`, links: [billId] });
        assert.isTrue(refs.has(repairId));
        assert.isTrue(refs.has(billId));

        // 2. Record chat opens for custom Space record, refuses hidden teammate (zoya), and prunes dev when role revoked.
        const rheaPerson = [
          { _tag: "person" as const, orgId, personId: AvalonPersonId.make("rhea") },
        ];
        const opened = yield* discussSpaceRecord(rheaPerson, {
          orgId,
          record: { space: "workshop", kind: "repairs", id: repairId },
        });
        assert.strictEqual(opened._tag, "chat");
        if (opened._tag !== "chat") throw new Error("expected chat");
        const repo = yield* AvalonChatRepository.AvalonChatRepository;
        const beforeMembers = (yield* repo.listMembers({
          orgId,
          chatId: opened.chat.chatId,
        })).filter((m) => m.leftAt === null);
        assert.isTrue(
          beforeMembers.some(
            (m) => m.principal._tag === "person" && m.principal.personId === "dev",
          ),
        );

        // Dev can open the record, so dev reads its chat, which names it as it is now.
        const reader = { _tag: "person" as const, orgId, personId: dev };
        const { chatId } = opened.chat;
        assert.isTrue(yield* personCanReadChat(orgId, dev, chatId));
        assert.isTrue((yield* visibleChatsForPerson(reader, [chatId])).has(chatId));
        const kept = Option.getOrThrow(yield* repo.getChat({ orgId, chatId }));
        const [told] = yield* chatsShownTo(orgId, dev, [kept]);
        assert.deepInclude(told!.task, { key: repairId, space: "workshop", state: "open" });

        // Revoke dev's role in workshop and prune -> dev reads it no more, and is removed from the record chat.
        yield* store.setRoles(orgId, { space: "workshop", person: "dev", roles: [], by: "rhea" });
        assert.isFalse(yield* personCanReadChat(orgId, dev, chatId));
        assert.isFalse((yield* visibleChatsForPerson(reader, [chatId])).has(chatId));
        assert.isFalse(yield* canPersonSeeRecord(orgId, "dev", repairId));
        yield* pruneTaskChatsForLostAccess(orgId, [AvalonPersonId.make("dev")]);
        const afterMembers = (yield* repo.listMembers({
          orgId,
          chatId: opened.chat.chatId,
        })).filter((m) => m.leftAt === null);
        assert.isFalse(
          afterMembers.some((m) => m.principal._tag === "person" && m.principal.personId === "dev"),
        );

        // 3. Outgoing mail: sentToClient logs email contact, markSent runs `on: sent`, subjectOff/subjectClosed enforce Space pause & locked terminal stage.
        yield* markOutside({ orgId, wakeupId: "wake-mail" }, "web:evil.example");
        yield* sentToClient({
          orgId,
          wakeupId: "wake-mail",
          askId: "ask-1",
          personId: "rhea",
          to: ["billing@orbit.example"],
          subject: "Your bill is ready, and here is how to pay it before the end of the month",
          now: NOW_MS,
        });
        const logs = yield* store.list(orgId, systemWho(), { kind: "notices" });
        assert.strictEqual(logs?.rows.length, 1);
        assert.strictEqual(logs?.rows[0]?.cells.how, "email");
        assert.lengthOf(yield* outsideIn(store, orgId, systemWho(), [logs!.rows[0]!.id]), 1);

        const billBeforeSend = yield* resolveRecordForViewer(orgId, systemWho(), billId);
        const fakeAttachment: Attachment = {
          key: billId,
          recordId: billId,
          version: 1,
          attachmentId: "att-1",
          sha256: "abc",
          name: "bill.pdf",
          mimeType: "application/pdf",
          bytes: 100,
          label: null,
          entryRecordId: billId,
          entryRev: billBeforeSend!.row.rev,
        };
        const email: Prepared = {
          _tag: "email",
          to: ["billing@orbit.example"],
          cc: [],
          subject: "Bill",
          body: "Attached",
          threadId: null,
          inReplyTo: null,
          references: null,
          attachments: [fakeAttachment],
        };

        assert.isNull(yield* subjectOff(orgId, email));
        assert.isNull(yield* subjectClosed(orgId, email));

        // markSent triggers `on: sent` move on `bills`.
        yield* markSent({
          orgId,
          personId: "rhea",
          wakeupId: "w-send",
          attachments: [fakeAttachment],
        });
        const billAfterSend = yield* resolveRecordForViewer(orgId, systemWho(), billId);
        assert.strictEqual(billAfterSend?.row.stage, "sent");

        // Cancel -> locked done stage with no self-moves -> subjectClosed refuses.
        yield* store.act(orgId, systemWho("rhea"), {
          requestId: "cancel-bill",
          via: "test",
          commands: [{ do: "move", id: billId, by: "cancel" }],
        });
        assert.isNotNull(yield* subjectClosed(orgId, email));

        // Pause Space -> subjectOff refuses.
        yield* store.pause(orgId, "billing", true, "rhea");
        assert.isNotNull(yield* subjectOff(orgId, email));

        // namedEntry respects chat visibility (rhea's chat resolves billId when recipient matches account email).
        const directChatId = opened.chat.chatId;
        const named = yield* namedEntry(
          { orgId, wakeupId: "w-mail", chatId: directChatId },
          { words: [`See ${repairId}`], recipients: ["billing@orbit.example"] },
        );
        assert.strictEqual(named, repairId);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a mail's own address is one everyone in the chat can see, and never a guess", () =>
    Effect.gen(function* () {
      yield* seedCompany;
      const store = yield* SpaceRecords.SpaceRecords;
      const added = yield* store.act(orgId, systemWho("rhea"), {
        requestId: "seed-mail",
        via: "test",
        commands: [
          { do: "add", kind: "accounts", as: "acc", with: { name: "Orbit" } },
          {
            do: "add",
            kind: "people_there",
            with: { name: "Asha", account: "$acc", email: "asha@orbit.example" },
          },
          {
            do: "add",
            kind: "people_there",
            with: {
              name: "Hidden",
              account: "$acc",
              email: "hidden@orbit.example",
              private: "yes",
            },
          },
          { do: "add", kind: "bills", as: "bill", with: { account: "$acc", amount: 500 } },
        ],
      });
      if (!("ok" in added)) throw new Error(JSON.stringify(added));
      const id = added.wrote.find((one) => one.as === "bill")!.id;
      const seenBy = Effect.fnUntraced(function* (who: Who) {
        const record = (yield* resolveRecordForViewer(orgId, who, id))!;
        return (yield* emailsForRecord(orgId, who, record)).toSorted();
      });
      assert.deepStrictEqual(yield* seenBy(yield* whoFor(orgId, "dev")), ["asha@orbit.example"]);
      assert.deepStrictEqual(yield* seenBy(systemWho()), [
        "asha@orbit.example",
        "hidden@orbit.example",
      ]);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "a name in a message links by what its reader is shown, and says nothing of the rest",
    () =>
      Effect.gen(function* () {
        yield* seedCompany;
        const store = yield* SpaceRecords.SpaceRecords;
        const { definition, sources } = yield* store.company(orgId);
        const body = `
space: rooms
name: Rooms
kinds:
  suites:
    title: [name, tier]
    fields: { name: { type: text, need: true }, tier: { type: text, need: true } }
    stages: { open: {}, closed: {} }
    moves: { close: { from: [open], to: closed } }
    done: "stage = 'closed'"
roles:
  named: { suites: { see: all, show: [name] } }
  staged: { suites: { see: all, show: [name, stage] } }
  tiers: { suites: { see: all, show: [tier, stage] } }
`;
        const published = yield* store.publish(orgId, {
          sources: [...sources, { space: "rooms", version: 1, body }],
          over: definition,
          checkId: "rooms",
          by: "rhea",
        });
        assert.isTrue(published.ok);
        const add = (name: string, tier: string) =>
          ({ do: "add", kind: "suites", with: { name, tier } }) as const;
        const added = yield* store.act(orgId, systemWho("rhea"), {
          requestId: "seed-suites",
          via: "test",
          commands: [
            add("Lake House", "Gold Plus"),
            { ...add("Hill House", "Basic"), as: "old" },
            add("Hill House", "Basic"),
            { do: "move", id: "$old", by: "close" },
          ],
        });
        assert.isTrue("ok" in added, JSON.stringify(added));
        const linked = Effect.fnUntraced(function* (role: string, text: string) {
          const who = { id: "dev", owner: false, roles: [`rooms/${role}`] };
          const found = yield* titlesFor(orgId, who, yield* recordsTitledIn(orgId, text));
          return found.map((one) => one.id);
        });
        for (const text of ["Clean Lake House today", "Clean Lake House, the Gold Plus one"])
          assert.deepStrictEqual(yield* linked("named", text), ["suites:1"]);
        assert.isEmpty(yield* linked("tiers", "Clean Lake House, the Gold Plus one"));
        // Two by one name: only someone shown the step may be told which is still open.
        assert.isEmpty(yield* linked("named", "Clean Hill House"));
        assert.deepStrictEqual(yield* linked("staged", "Clean Hill House"), ["suites:3"]);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("an issued slip can still be mailed; one cancelled since its card can't", () =>
    Effect.gen(function* () {
      yield* seedCompany;
      const store = yield* SpaceRecords.SpaceRecords;
      const added = yield* store.act(orgId, systemWho("rhea"), {
        requestId: "seed-slip",
        via: "test",
        commands: [
          { do: "add", kind: "slips", as: "s", with: { ref: "S1", amount: 500 } },
          { do: "move", id: "$s", by: "issue" },
        ],
      });
      if (!("ok" in added)) throw new Error(JSON.stringify(added));
      const id = added.wrote[0]!.id;
      const drawn = (yield* store.record(orgId, systemWho(), id))!;
      const mail: Prepared = {
        _tag: "email",
        to: ["asha@orbit.example"],
        cc: [],
        subject: "Slip",
        body: "Attached",
        threadId: null,
        inReplyTo: null,
        references: null,
        attachments: [
          {
            key: id,
            recordId: id,
            version: 1,
            attachmentId: "att-s",
            sha256: "abc",
            name: "slip.pdf",
            mimeType: "application/pdf",
            bytes: 1,
            label: null,
            entryRecordId: id,
            entryRev: drawn.rev,
          },
        ],
      };
      assert.isNull(yield* subjectClosed(orgId, mail));
      yield* store.act(orgId, systemWho("rhea"), {
        requestId: "cancel-slip",
        via: "test",
        commands: [{ do: "move", id, by: "cancel" }],
      });
      assert.include(yield* subjectClosed(orgId, mail), "void now");
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a sent mail is logged on its account past the first page of accounts", () =>
    Effect.gen(function* () {
      yield* seedCompany;
      const store = yield* SpaceRecords.SpaceRecords;
      const seed = (from: number) =>
        store.act(orgId, systemWho("rhea"), {
          requestId: `seed-many-${from}`,
          via: "test",
          commands: Array.from({ length: 50 }, (_, n) => ({
            do: "add" as const,
            kind: "accounts",
            with: { name: `Account ${from + n}`, email: `desk${from + n}@many.example` },
          })),
        });
      for (const from of [0, 50, 100, 150, 200]) assert.isTrue("ok" in (yield* seed(from)));
      for (const n of [0, 120, 249])
        yield* sentToClient({
          orgId,
          wakeupId: "wake-mail",
          askId: `ask-many-${n}`,
          personId: "rhea",
          to: [`desk${n}@many.example`],
          subject: `Note ${n}`,
          now: NOW_MS,
        });
      const logged = yield* store.list(orgId, systemWho(), { kind: "notices" });
      assert.deepStrictEqual(logged?.rows.map((row) => row.cells.summary).toSorted(), [
        "Note 0",
        "Note 120",
        "Note 249",
      ]);
      // Dev's own mailbox logs only what Dev may add, and a teammate with no role logs nothing.
      yield* sentToClient({
        orgId,
        wakeupId: "wake-mail",
        askId: "ask-own",
        personId: "rhea",
        to: ["desk1@many.example"],
        subject: "Private words",
        now: NOW_MS,
        own: "zoya",
      });
      assert.strictEqual((yield* store.list(orgId, systemWho(), { kind: "notices" }))?.count, 3);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a leaver's record its Space won't change is counted as left, not dropped", () =>
    Effect.gen(function* () {
      yield* seedCompany;
      const store = yield* SpaceRecords.SpaceRecords;
      const added = yield* store.act(orgId, systemWho("rhea"), {
        requestId: "seed-left",
        via: "test",
        commands: [
          { do: "add", kind: "repairs", with: { title: "Free", tech: "gone" } },
          { do: "add", kind: "loans_out", as: "stuck", with: { what: "Tripod", holder: "gone" } },
          { do: "move", id: "$stuck", by: "seal" },
        ],
      });
      if (!("ok" in added)) throw new Error(JSON.stringify(added));
      const { moved, left } = yield* handOverLeaverSpaces({
        orgId,
        by: AvalonPersonId.make("rhea"),
        from: AvalonPersonId.make("gone"),
        to: AvalonPersonId.make("dev"),
      });
      assert.deepStrictEqual(
        [moved, left].map((list) => list.map((one) => one.label)),
        [["1 repair"], ["1 loan"]],
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("old ids and keys in text still find their record, and still hide a private one", () =>
    Effect.gen(function* () {
      yield* seedCompany;
      const store = yield* SpaceRecords.SpaceRecords;
      const sql = yield* SqlClient.SqlClient;
      const added = yield* store.act(orgId, systemWho("rhea"), {
        requestId: "seed-moved",
        via: "test",
        commands: [
          { do: "add", kind: "accounts", as: "acc", with: { name: "Orbit" } },
          { do: "add", kind: "people_there", as: "open", with: { name: "Asha", account: "$acc" } },
          {
            do: "add",
            kind: "people_there",
            as: "hidden",
            with: { name: "Hidden", account: "$acc", private: "yes" },
          },
        ],
      });
      if (!("ok" in added)) throw new Error(JSON.stringify(added));
      const open = added.wrote.find((one) => one.as === "open")!.id;
      const hidden = added.wrote.find((one) => one.as === "hidden")!.id;
      const rids = yield* sql<{ id: string; rid: number }>`SELECT id, rid FROM avalon_engine_ids
        WHERE org_id = ${orgId}`;
      const ridOf = (id: string) => rids.find((one) => one.id === id)!.rid;
      yield* sql`INSERT INTO avalon_engine_moved (org_id, old_id, rid)
        VALUES (${orgId}, 'rec_0a1b2c', ${ridOf(open)}), (${orgId}, 'rec_9f8e7d', ${ridOf(hidden)})`;
      yield* registerRecordKey(orgId, open, "P-1");
      yield* registerRecordKey(orgId, hidden, "P-2");

      const dev = yield* whoFor(orgId, "dev");
      for (const said of ["rec_0a1b2c", "P-1", "p-1"])
        assert.strictEqual((yield* resolveRecordForViewer(orgId, dev, said))?.id, open);
      for (const said of ["rec_9f8e7d", "P-2"]) {
        assert.isUndefined(yield* resolveRecordForViewer(orgId, dev, said));
        assert.strictEqual(
          yield* hiddenInText(orgId, "dev", `Did ${said} sign the terms?`),
          `${said} is something they can't see`,
        );
      }

      // A question asked about the old key is the same question under the new id.
      const repo = yield* AvalonChatRepository.AvalonChatRepository;
      const chatId = AvalonChatId.make("direct-rhea-bot1");
      yield* repo.createChat({
        orgId,
        chatId,
        kind: "direct",
        title: "Shop Lead",
        teamId: null,
        directKey: "rhea:bot1",
        lastMessageAt: null,
        createdAt: AT_ISO,
        archivedAt: null,
        leadAgentId: AvalonAgentId.make("bot1"),
        defaultAnswerer: true,
      });
      yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, member_id, role, joined_at, left_at, principal_kind, person_id, agent_id, joined_seq)
        VALUES (${orgId}, ${chatId}, 'm-rhea', 'owner', ${AT_ISO}, NULL, 'person', 'rhea', NULL, 0),
               (${orgId}, ${chatId}, 'm-bot1', 'member', ${AT_ISO}, NULL, 'agent', NULL, 'bot1', 0)`;
      yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
          question, options_json, safe, about, intent, asked_at, due_at, act_at, state)
        VALUES ('q-old', ${orgId}, 'bot1', 'rhea', ${chatId}, 'text', 'Did they sign?', '[]', 0,
          'P-1', 'sign term', ${NOW_MS}, ${NOW_MS}, ${NOW_MS}, 'open')`;
      const again = yield* planAsk({
        orgId,
        agentId: AvalonAgentId.make("bot1"),
        chatId,
        key: "wake-2:again",
        question: "Have they signed?",
        labels: ["Yes", "No"],
        default: "none",
        about: [open],
        intent: "sign terms",
        now: NOW_MS,
      }).pipe(Effect.flip);
      assert.include(again.message, "Already asked by");
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a private record's title and amount count as hidden words, an open one's don't", () =>
    Effect.gen(function* () {
      yield* seedCompany;
      const store = yield* SpaceRecords.SpaceRecords;
      const added = yield* store.act(orgId, systemWho("rhea"), {
        requestId: "seed-words",
        via: "test",
        commands: [
          {
            do: "add",
            kind: "accounts",
            as: "acc",
            with: { name: "Orbit", terms: "Pays in\nsixty days, 5,500 a visit" },
          },
          {
            do: "add",
            kind: "accounts",
            with: { name: "Lumen", terms: "Pays only after two reminders" },
          },
          { do: "add", kind: "accounts", with: { name: "Quiet Harbour" } },
          { do: "add", kind: "orders", with: {} },
          {
            do: "add",
            kind: "people_there",
            with: { name: "Österreich Holding", account: "$acc", private: "yes" },
          },
          { do: "add", kind: "people_there", with: { name: "Asha Verma", account: "$acc" } },
          {
            do: "add",
            kind: "people_there",
            with: { name: "Kabir Anand", account: "$acc", private: "yes" },
          },
          { do: "add", kind: "bills", with: { account: "$acc", amount: 730000 } },
          { do: "add", kind: "loans_out", with: { what: "Drill", holder: "rhea", due: TODAY } },
          { do: "add", kind: "bills", with: { account: "$acc", amount: 910000, private: "yes" } },
          { do: "add", kind: "bills", with: { account: "$acc", amount: 25000000, private: "yes" } },
          {
            do: "add",
            kind: "bills",
            with: { account: "$acc", amount: 150000000, private: "yes" },
          },
          { do: "add", kind: "bills", with: { account: "$acc", amount: 23000000, private: "yes" } },
        ],
      });
      if (!("ok" in added)) throw new Error(JSON.stringify(added));
      assert.isUndefined(yield* unreadableBy(orgId, dev, "Did Asha Verma reply about 7,300?"));
      assert.include(
        (yield* unreadableBy(orgId, dev, "Did kabir anand reply?")) ?? "",
        "a private record",
      );
      const hidden = yield* Effect.forEach(["BL-002", "BL-2026-001"], (token) =>
        hiddenInText(orgId, "zoya", "Check " + token),
      );
      assert.deepEqual(hidden, [
        "BL-002 is something they can't see",
        "BL-2026-001 is something they can't see",
      ]);
      assert.include(
        (yield* unreadableBy(orgId, dev, "Ask Österreich Holding")) ?? "",
        "a private record",
      );
      assert.isUndefined(yield* hiddenInText(orgId, dev, "Check BL-001"));
      assert.include((yield* unreadableBy(orgId, dev, "Is it 9,100 now?")) ?? "", "a sum");
      for (const hiddenAmount of [
        "Does 250 thousand work?",
        "Does 250k work?",
        "Does 0.25 million work?",
        "Does 1.5 million work?",
        "Does 1,5 million work?",
        "Does 0.23 million work?",
      ])
        assert.include((yield* unreadableBy(orgId, dev, hiddenAmount)) ?? "", "a sum");
      // Counts, phone numbers, years, and sub-thousand or unit-suffixed figures are not flagged.
      assert.isUndefined(
        yield* unreadableBy(
          orgId,
          dev,
          "4 thousand users, 2 million views, 250km away, ref ab250k, 0.5k leaflets, call +91 98765 43210.",
        ),
      );
      // A field of a record she opens, but may not read, says no more than one she can't open.
      const repeated = "Orbit pays in sixty days, 5,500 a visit, ok?";
      assert.include((yield* unreadableBy(orgId, dev, repeated)) ?? "", "a field they can't see");
      assert.include((yield* unreadableBy(orgId, dev, "Is it 5500 each?")) ?? "", "a field they");
      assert.isUndefined(yield* unreadableBy(orgId, dev, repeated, dev));
      // Words without a figure count too, and a record that came again with that field empty is no error.
      const table = tableOf((yield* readCatalog(orgId)).get("accounts")!.kind);
      const sql = yield* SqlClient.SqlClient;
      yield* sql.unsafe(
        `UPDATE ${table} SET repeated = 1 WHERE rid = (SELECT max(rid) FROM ${table})`,
      );
      assert.include(
        (yield* unreadableBy(orgId, dev, "Lumen pays only after two reminders, ok?")) ?? "",
        "it repeats a field",
      );
      // A date is no secret figure: a hidden record due this year doesn't stop words about the year.
      assert.isUndefined(yield* unreadableBy(orgId, dev, `Do we open in 2026, by ${TODAY}?`));
      // Her own words never tell the asker that a record hidden from her exists.
      assert.isUndefined(yield* unreadableBy(orgId, dev, "Did Kabir Anand reply?", dev));
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("a record due today is not late in its chat until tomorrow", () =>
    Effect.gen(function* () {
      yield* seedCompany;
      const store = yield* SpaceRecords.SpaceRecords;
      const added = yield* store.act(orgId, systemWho("rhea"), {
        requestId: "seed-due",
        via: "test",
        commands: [TODAY, "2026-12-21"].map((due) => ({
          do: "add" as const,
          kind: "loans_out",
          with: { what: `Due ${due}`, holder: "rhea", due },
        })),
      });
      if (!("ok" in added)) throw new Error(JSON.stringify(added));
      const late = yield* Effect.forEach(added.wrote, ({ id }) =>
        discussSpaceRecord([{ _tag: "person", orgId, personId: AvalonPersonId.make("rhea") }], {
          orgId,
          record: id,
        }).pipe(Effect.map((opened) => (opened._tag === "solo" ? opened.task.late : undefined))),
      );
      assert.deepStrictEqual(late, [false, true]);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "reversing a record hides its discussion chat from owners until putBack, while done, archived-Space, and legacy ids stay open",
    () =>
      Effect.gen(function* () {
        yield* seedCompany;
        const sql = yield* SqlClient.SqlClient;
        const store = yield* SpaceRecords.SpaceRecords;
        const added = yield* store.act(orgId, systemWho("rhea"), {
          requestId: "seed-reverse-chat",
          via: "test",
          commands: [
            { do: "add", kind: "repairs", as: "gone", with: { title: "Bad lens", tech: "dev" } },
            { do: "add", kind: "repairs", as: "done", with: { title: "Fixed lens", tech: "dev" } },
            { do: "move", id: "$done", by: "complete" },
            { do: "add", kind: "shoots", as: "arch", with: { name: "Winter shoot" } },
          ],
        });
        if (!("ok" in added)) throw new Error(JSON.stringify(added));
        const goneId = added.wrote.find((w) => w.as === "gone")!.id;
        const doneId = added.wrote.find((w) => w.as === "done")!.id;
        const archId = added.wrote.find((w) => w.as === "arch")!.id;
        yield* registerRecordKey(orgId, goneId, "R-99");

        const rhea = AvalonPersonId.make("rhea");
        const rheaReader = { _tag: "person" as const, orgId, personId: rhea };
        const devReader = { _tag: "person" as const, orgId, personId: dev };
        const opened = yield* discussSpaceRecord([rheaReader], {
          orgId,
          record: { space: "workshop", kind: "repairs", id: goneId },
        });
        assert.strictEqual(opened._tag, "chat");
        if (opened._tag !== "chat") throw new Error("expected chat");
        const { chatId } = opened.chat;

        // Archive studio so archId belongs to an archived Space (not reversed).
        const comp = yield* store.company(orgId);
        const pub = yield* store.publish(orgId, {
          sources: comp.sources.filter((s) => s.space !== "studio"),
          over: comp.definition,
          checkId: "archive-studio",
          by: "rhea",
        });
        assert.isTrue(pub.ok);

        // Before reversing: owner sees the chat and all ids; dev sees active + done.
        assert.isTrue(yield* personCanReadChat(orgId, rhea, chatId));
        assert.isTrue((yield* visibleChatsForPerson(rheaReader, [chatId])).has(chatId));
        assert.isTrue((yield* visibleChatsForPerson(devReader, [chatId])).has(chatId));

        // Reverse the record -> chat disappears for both owner and teammate; aliases too.
        const rev = yield* store.act(orgId, systemWho("rhea"), {
          requestId: "reverse-gone",
          via: "test",
          commands: [{ do: "reverse", id: goneId }],
        });
        if (!("ok" in rev)) throw new Error(JSON.stringify(rev));
        const revEntry = rev.wrote[0]!;

        assert.isFalse(yield* personCanReadChat(orgId, rhea, chatId));
        assert.isFalse((yield* visibleChatsForPerson(rheaReader, [chatId])).has(chatId));
        assert.isFalse((yield* visibleChatsForPerson(devReader, [chatId])).has(chatId));
        const repo = yield* AvalonChatRepository.AvalonChatRepository;
        const unread = yield* repo.unreadCounts({ orgId, personId: rhea });
        assert.isFalse(unread.has(chatId));

        // Done record, archived-Space record, and unknown legacy id stay open to owner; reversed id and its alias don't.
        const seen = yield* openAmong(orgId, rhea, [
          goneId,
          "R-99",
          doneId,
          archId,
          "rec_legacy999",
        ]);
        assert.isFalse(seen.has(goneId));
        assert.isFalse(seen.has("R-99"));
        assert.isTrue(seen.has(doneId));
        assert.isTrue(seen.has(archId));
        assert.isTrue(seen.has("rec_legacy999"));
        // Non-owner still sees done record and not reversed/archived/unknown.
        const devSeen = yield* openAmong(orgId, dev, [goneId, doneId, archId, "rec_legacy999"]);
        assert.isFalse(devSeen.has(goneId));
        assert.isTrue(devSeen.has(doneId));
        assert.isFalse(devSeen.has(archId));

        // Put the reversed record back -> owner (and teammate) see the chat again with its title.
        const restored = yield* store.putBack(orgId, systemWho("rhea"), {
          via: "test",
          records: [{ id: revEntry.id, rev: revEntry.rev }],
        });
        assert.isTrue("gone" in restored);
        if (!("gone" in restored)) throw new Error(JSON.stringify(restored));
        assert.deepStrictEqual(restored.gone, [goneId]);
        assert.isTrue(yield* personCanReadChat(orgId, rhea, chatId));
        assert.isTrue((yield* visibleChatsForPerson(rheaReader, [chatId])).has(chatId));
        const backChats = yield* repo.listChats({ orgId, chatIds: [chatId] });
        const [shown] = yield* chatsShownTo(orgId, rhea, backChats);
        assert.strictEqual(shown?.title, "Bad lens");
        const [revCount] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_engine_changes
          WHERE org_id = ${orgId} AND op = 'reverse'`;
        assert.strictEqual(revCount?.n, 1);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            SpaceRecords.layer,
            AvalonChatHub.layer,
            stubChatService,
            AvalonEventQueue.layer,
          ).pipe(
            Layer.provideMerge(AvalonChatRepository.layer),
            Layer.provideMerge(
              AvalonPersistence.layer.pipe(
                Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
                Layer.provideMerge(
                  ServerConfig.layerTest(process.cwd(), { prefix: "avalon-chatrefs-file-" }),
                ),
                Layer.provideMerge(NodeServices.layer),
              ),
            ),
          ),
        ),
      ),
  );

  it.effect(
    "withholds a private doc's title past 2,000 qualifying sensitive docs on a database file",
    () => {
      const fileDb = AvalonPersistence.layer.pipe(
        Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-doc-titles-" })),
        Layer.provideMerge(NodeServices.layer),
      );
      return Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Workshop', ${AT_ISO})`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${AT_ISO}, 'owner'),
            ('dev', ${orgId}, 'dev', 'Dev', ${AT_ISO}, NULL)`;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            for (let i = 1; i <= 2005; i += 1) {
              const title = i === 2005 ? "Harbourline Q4 Retainer" : `Private Proposal ${i}`;
              yield* sql`INSERT INTO avalon_docs (
                  org_id, record_id, key, title, owner_kind, owner_id,
                  sensitive, team_shared, created_by_kind, origin_key, created_at, updated_at
                ) VALUES (
                  ${orgId}, ${`doc-${i}`}, ${`D-${i}`}, ${title}, 'person', 'rhea',
                  1, 0, 'person', ${`origin-${i}`}, ${NOW_MS}, ${NOW_MS}
                )`;
            }
          }),
        );
        assert.strictEqual(
          yield* unreadableBy(orgId, dev, "Ask about Private Proposal 1 tomorrow."),
          "it names a private doc they can't see",
        );
        assert.strictEqual(
          yield* unreadableBy(orgId, dev, "Let us discuss harbourline   q4 retainer tomorrow."),
          "it names a private doc they can't see",
        );
        assert.isUndefined(yield* unreadableBy(orgId, dev, "Let us meet tomorrow morning."));
      }).pipe(Effect.provide(fileDb));
    },
  );
});
