import { assert, it } from "@effect/vitest";
import {
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
  type AvalonMessage,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import { AVALON_DOC_CARD, type AvalonDocCardState } from "@t3tools/contracts/avalonDocs";
import { AvalonRecordId } from "@t3tools/contracts/avalonWork";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as Team from "../questions/AvalonAsks.testkit.ts";
import { addTask, worksInTasks, writeAs } from "../spaceEngine/tasks.testkit.ts";
import { docsForViewer, PRIVATE_DOC, viewportRefs } from "./privateDocs.ts";

// Invented org, people and doc only.
const orgId = AvalonOrgId.make("org");
const ownerId = AvalonPersonId.make("owner");
const mateId = AvalonPersonId.make("mate");
const chatId = AvalonChatId.make("room");
const at = "2026-11-12T00:00:00.000Z";
const layer = AvalonPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
);

const message: AvalonMessage = {
  orgId,
  chatId,
  messageId: AvalonMessageId.make("ask"),
  seq: 1,
  author: { _tag: "human", personId: ownerId, memberId: AvalonMemberId.make("owner-member") },
  authorRole: "owner",
  kind: "text",
  body: "Can we lower this?",
  refs: [
    {
      _tag: "doc",
      key: "D-1",
      version: 1,
      section: "pricing",
      title: "Invented plan",
      sectionTitle: "Pricing",
    },
  ],
  intent: null,
  mentions: [],
  replyTo: null,
  widgetId: null,
  floorRunId: null,
  status: "posted",
  sentBy: null,
  createdAt: at,
  editedAt: null,
} satisfies AvalonMessage;
const card = {
  orgId,
  chatId,
  widgetId: AvalonWidgetId.make("doc:card"),
  messageId: AvalonMessageId.make("card"),
  widgetClass: "native",
  type: AVALON_DOC_CARD,
  revision: 1,
  state: {
    recordId: AvalonRecordId.make("doc-plan"),
    key: "D-1",
    title: "Invented plan",
    version: 1,
    change: {
      at,
      by: { _tag: "person", personId: ownerId },
      kind: "created",
      summary: "Priced the starter plan",
    },
    previousVersion: null,
    file: {
      attachmentId: "private-invoice",
      name: "Invented plan.pdf",
      mimeType: "application/pdf",
      bytes: 1024,
      sha256: "a".repeat(64),
      pages: 1,
      recipe: null,
      inputsHash: "b".repeat(64),
      workerId: "rd-1",
      number: null,
      draft: true,
    },
    draft: {
      kind: "post",
      text: "Invented launch line",
      sendTo: { personId: ownerId, name: "Owner" },
    },
  },
  source: null,
  feed: null,
  awaiting: [],
  pinnedAt: null,
  closedAt: null,
  updatedAt: at,
} satisfies AvalonWidget;

it.effect("shows a doc labelled sensitive since as a private document to all but the owner", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Co', ${at})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${ownerId}, ${orgId}, 'owner', 'Owner', ${at}, 'owner'),
        (${mateId}, ${orgId}, 'mate', 'Mate', ${at}, 'member')`;
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES ('lead', ${orgId}, 'Lead', 'lead', ${ownerId}, ${at})`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES ('lead-chat', ${orgId}, 'direct', 'owner:lead', 0, ${at})`;
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
        worker_projects_json, owner_chat_id)
      VALUES ('lead', ${orgId}, 'Lead', 0, '{}', '[]', 'lead-chat')`;
    yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
      VALUES (${orgId}, 'docs', 'Docs', 'D', 1, 0)`;
    yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
        VALUES (${orgId}, 'doc-plan', 'D-1', 'Invented plan', 'agent', 'lead', 0, 'agent', 'doc-plan', 0, 0)`;
    const page = { messages: [message], widgets: [card] };
    const seenBy = (personId: AvalonPersonId) => docsForViewer(orgId, { personId }, page);
    // Not sensitive: everyone in the chat sees it as it was sent.
    assert.deepStrictEqual(yield* seenBy(mateId), page);

    yield* sql`UPDATE avalon_docs SET sensitive = 1 WHERE org_id = ${orgId} AND key = 'D-1'`;
    const mate = yield* seenBy(mateId);
    assert.deepStrictEqual(mate.messages[0]!.refs, [
      {
        _tag: "doc",
        key: "D-1",
        version: 1,
        section: null,
        title: PRIVATE_DOC,
        sectionTitle: null,
      },
    ]);
    assert.include(mate.widgets[0]!.state, { title: PRIVATE_DOC });
    assert.notInclude(JSON.stringify(mate), "Invented plan");
    assert.notInclude(JSON.stringify(mate), "Pricing");
    assert.notInclude(JSON.stringify(mate), "starter plan");
    // A draft's card carries none of the draft: no text to copy, nothing to send up.
    assert.notProperty(mate.widgets[0]!.state, "draft");
    assert.notProperty(mate.widgets[0]!.state, "file");
    // The owner still sees it normally.
    assert.deepStrictEqual(yield* seenBy(ownerId), page);

    // A teammate's own priced draft keeps its label: she sees her card whole, no one else does,
    // until a person marks it themselves.
    const otherId = AvalonPersonId.make("other");
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${otherId}, ${orgId}, 'other', 'Other', ${at}, 'member')`;
    yield* sql`UPDATE avalon_docs SET category = 'proposal',
        fields_json = json_object('draftFor', ${mateId})
      WHERE org_id = ${orgId} AND key = 'D-1'`;
    assert.deepStrictEqual(yield* seenBy(mateId), page);
    assert.include((yield* seenBy(otherId)).widgets[0]!.state, { title: PRIVATE_DOC });
    // Her read lasts while every version is hers: her agent's in a turn she reads, or her own hand.
    // The owner's hand, or an agent's in a turn only owners read, ends it, and her card blanks.
    for (const [actor, by, audience, keeps] of [
      ["agent", "lead", "shared", true],
      ["person", mateId, null, true],
      ["agent", "lead", "owner_only", false],
      ["person", ownerId, null, false],
      ["system", null, null, false],
    ] as const) {
      yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, title, kind, summary,
          operations_json, actor_kind, actor_id, via, audience, origin_key, created_at)
        VALUES (${orgId}, 'doc-plan', 2, 'Invented plan', 'edited', 'Edited', '[]', ${actor},
          ${by}, 'lead', ${audience}, 'v2', 0)`;
      const state = (yield* seenBy(mateId)).widgets[0]!.state;
      assert.strictEqual("draft" in (state as object), keeps, `${actor} ${by} ${audience}`);
      yield* sql`DELETE FROM avalon_doc_versions WHERE org_id = ${orgId} AND version = 2`;
    }
    assert.deepStrictEqual(yield* seenBy(mateId), page);
    yield* sql`UPDATE avalon_docs SET marked_by_person_id = ${ownerId}
      WHERE org_id = ${orgId} AND key = 'D-1'`;
    assert.notProperty((yield* seenBy(mateId)).widgets[0]!.state, "draft");

    // Stored ref/card pointing at an owner-only version shows PRIVATE_DOC even after sharing,
    // without leaking the old title, section, summary, draft, file, or previousVersion;
    // a teammate's own priced draft still keeps its full card while it remains theirs.
    yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, title, kind, summary,
        operations_json, actor_kind, actor_id, via, audience, origin_key, created_at, owner_only)
      VALUES (${orgId}, 'doc-plan', 1, 'Invented plan', 'created', 'Secret summary', '[]',
        'agent', 'lead', 'lead', 'shared', 'v1-priv', 0, 1)`;
    yield* sql`UPDATE avalon_docs SET marked_by_person_id = NULL WHERE org_id = ${orgId} AND key = 'D-1'`;
    assert.deepStrictEqual(yield* seenBy(mateId), page);
    assert.include((yield* seenBy(otherId)).widgets[0]!.state, { title: PRIVATE_DOC });
    assert.notProperty((yield* seenBy(otherId)).widgets[0]!.state, "draft");

    yield* sql`UPDATE avalon_docs SET title = 'Team update', sensitive = 0, category = 'other',
        fields_json = '{}', marked_by_person_id = NULL WHERE org_id = ${orgId} AND key = 'D-1'`;
    const afterShare = yield* seenBy(mateId);
    assert.deepStrictEqual(afterShare.messages[0]!.refs, [
      {
        _tag: "doc",
        key: "D-1",
        version: 1,
        section: null,
        title: PRIVATE_DOC,
        sectionTitle: null,
      },
    ]);
    assert.include(afterShare.widgets[0]!.state, { title: PRIVATE_DOC, previousVersion: null });
    assert.notInclude(JSON.stringify(afterShare), "Invented plan");
    assert.notInclude(JSON.stringify(afterShare), "Pricing");
    assert.notInclude(JSON.stringify(afterShare), "starter plan");
    assert.notProperty(afterShare.widgets[0]!.state, "draft");
    assert.notProperty(afterShare.widgets[0]!.state, "file");
    // Shared turns also get PRIVATE_DOC for marked versions.
    const sharedTurn = yield* docsForViewer(orgId, { sharedTurn: true }, page);
    assert.strictEqual(sharedTurn.messages[0]!.refs![0]!.title, PRIVATE_DOC);
    assert.include(sharedTurn.widgets[0]!.state, { title: PRIVATE_DOC, previousVersion: null });
    // Owner still sees the saved ref and card as sent.
    assert.deepStrictEqual(yield* seenBy(ownerId), page);
    // First public edit card after an owner-only version drops its dead previousVersion link.
    const v2Card = {
      ...page.widgets[0]!,
      state: {
        ...(page.widgets[0]!.state as AvalonDocCardState),
        title: "Team update",
        version: 2,
        previousVersion: 1,
        change: {
          ...(page.widgets[0]!.state as AvalonDocCardState).change,
          summary: "Public edit",
        },
      },
    };
    const seenV2 = yield* docsForViewer(
      orgId,
      { personId: mateId },
      { messages: [], widgets: [v2Card] },
    );
    assert.include(seenV2.widgets[0]!.state, {
      title: "Team update",
      version: 2,
      previousVersion: null,
    });
  }).pipe(Effect.provide(layer)),
);

it.effect("a record or Space pointed at in a chat needs everyone in it to be able to open it", () =>
  Effect.gen(function* () {
    yield* Team.seed();
    const id = yield* addTask(Team.orgId, Team.rhea.personId, {
      title: "Plan routes",
      ownerId: Team.zoya.personId,
      also: { shared: "yes" },
    });
    const view = viewportRefs(Team.orgId, { chatId: Team.groupId, author: Team.rhea.personId }, [
      { _tag: "record", key: id },
      { _tag: "space", space: "tasks" },
    ]);
    // Arjun reads this chat too, and has no place in Tasks yet.
    const before = yield* view;
    assert.strictEqual(before.records.size + before.spaces.size, 0);
    yield* worksInTasks(Team.orgId, Team.arjun.personId, Team.rhea.personId);
    const open = yield* view;
    assert.strictEqual(open.spaces.get("tasks"), "Tasks");
    assert.deepStrictEqual(open.records.get(id)?.ref, {
      _tag: "record",
      key: id,
      kind: "record",
      space: "tasks",
      title: "Plan routes",
    });
    yield* writeAs(Team.orgId, Team.rhea.personId, [
      { do: "edit", id, with: { private: "yes", owner: Team.rhea.personId } },
    ]);
    const hidden = yield* view;
    assert.strictEqual(hidden.records.size, 0);
    assert.strictEqual(hidden.spaces.size, 1);
  }).pipe(Effect.provide(Team.layer)),
);
