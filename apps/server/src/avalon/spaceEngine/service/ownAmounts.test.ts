import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../../config.ts";
import {
  canChatAudienceReadWidget,
  canPersonReadChoiceWidget,
  cardHiddenFrom,
  cardsForViewer,
  hiddenChoiceCards,
} from "../../chat/privateCards.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import { sealPlans } from "../../widgets/cardPlans.ts";
import { choiceCardState } from "../../widgets/choiceCard.ts";
import { checkActPlan, prepareActCard, runActPlan } from "../build/actCard.ts";
import type { Cmd } from "../types.ts";
import * as SpaceRecords from "./SpaceRecords.ts";

const orgId = AvalonOrgId.make("org-own");
const chatId = AvalonChatId.make("desk-chat");
const agentId = AvalonAgentId.make("bot");
const boss = AvalonPersonId.make("boss");
const desk = AvalonPersonId.make("desk");
const other = AvalonPersonId.make("other");
const AT = "2026-12-22T10:00:00.000Z";

const YARD = `space: yard
name: Yard
kinds:
  jobs:
    title: what
    words: {one: Job, many: Jobs}
    fields:
      what: {type: text, need: true}
      fee: {type: money}
      deposit: {type: money}
      note: {type: text}
      private: {type: choice, of: ["yes", "no"], start: "'no'"}
    stages: {open: {}, shut: {locks: true}}
    moves: {shut: {from: [open], to: shut}}
    values: {owed: "fee - sum(receipts.amount)"}
    done: "stage = 'shut'"
  receipts:
    posted: true
    title: day
    words: {one: Receipt, many: Receipts}
    fields:
      job: {type: link, to: jobs, need: true}
      amount: {type: money, need: true}
      day: {type: date, need: true}
      note: {type: text}
roles:
  desk:
    jobs: {see: "private = 'no'", show: [what, note, deposit], do: [edit, shut]}
    receipts: {see: all, show: all, do: [add]}
  front:
    jobs: {see: "private = 'no'", show: [what, note], do: [edit, shut]}
  manager:
    jobs: {see: all, show: all, do: [add, edit, shut]}
    receipts: {see: all, show: all, do: [add]}
screens:
  job: {of: jobs, info: {record: [what, owed], lead: [owed]}}
`;

const layer = SpaceRecords.layer.pipe(
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer({ storage: "file" })),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-own-amounts-" })),
  Layer.provideMerge(NodeServices.layer),
);

const roles = Effect.fnUntraced(function* (
  person: AvalonPersonId,
  ...given: ReadonlyArray<string>
) {
  const store = yield* SpaceRecords.SpaceRecords;
  yield* store.setRoles(orgId, { space: "yard", person, roles: given, by: boss });
});

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Yard', ${AT})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${boss}, ${orgId}, 'boss', 'Boss', ${AT}, 'owner'),
      (${desk}, ${orgId}, 'desk', 'Desk', ${AT}, NULL),
      (${other}, ${orgId}, 'other', 'Other', ${AT}, NULL)`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, owner_person_id, role, created_at)
    VALUES (${agentId}, ${orgId}, 'Mira', ${boss}, 'lead', ${AT})`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES (${chatId}, ${orgId}, 'direct', 'desk-bot', 9, ${AT})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('desk-member', ${orgId}, ${chatId}, 'person', ${desk}, 'member', ${AT})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
    VALUES ('bot-member', ${orgId}, ${chatId}, 'agent', ${agentId}, 'member', ${AT})`;
  const store = yield* SpaceRecords.SpaceRecords;
  const { definition } = yield* store.company(orgId);
  const live = yield* store.publish(orgId, {
    sources: [{ space: "yard", version: 1, body: YARD }],
    over: definition,
    checkId: "c",
    by: boss,
  });
  assert.isTrue(live.ok, JSON.stringify(live));
  yield* roles(desk, "desk");
  yield* roles(other, "desk");
  const who = yield* store.who(orgId, { id: boss, owner: true });
  const made = yield* store.act(orgId, who, {
    requestId: "seed",
    via: "test",
    commands: [
      { do: "add", kind: "jobs", with: { what: "Fix the gate", fee: 1_300_000, deposit: 50_000 } },
      { do: "add", kind: "jobs", with: { what: "Paint the shed", fee: 450_000 } },
    ],
  });
  if (!("ok" in made)) throw new Error(JSON.stringify(made));
  return { sql, store, who, job: made.wrote[0]!.id, shed: made.wrote[1]!.id };
});

let cards = 0;
/** A card as the chat holds it, made for `person` by their own rights. */
const post = Effect.fnUntraced(function* (
  person: AvalonPersonId,
  commands: ReadonlyArray<Cmd>,
  ownChat = true,
) {
  const sql = yield* SqlClient.SqlClient;
  const made = yield* prepareActCard({
    orgId,
    askerId: person,
    owner: false,
    draw: { agentId, wakeupId: "wake", ceiling: "team", people: [person], askers: [person] },
    commands,
    ownChat,
  });
  const card = choiceCardState({
    question: made.question,
    detail: made.detail,
    options: [{ label: made.button }, { label: "Not now" }],
    actions: [{ label: made.button, line: made.line }, undefined],
  });
  cards += 1;
  const widgetId = AvalonWidgetId.make(`card-${cards}`);
  yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_agent_id,
      author_owner_person_id, author_thread_id, author_member_id, author_role, kind, body,
      mentions_json, status, created_at)
    VALUES (${`m-${widgetId}`}, ${orgId}, ${chatId}, ${cards}, 'agent', ${agentId}, ${boss}, 'thread',
      'bot-member', 'member', 'text', '', '[]', 'posted', ${AT})`;
  yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
      revision, state_json, awaiting_json, updated_at)
    VALUES (${widgetId}, ${orgId}, ${chatId}, ${`m-${widgetId}`}, 'native', 'choice', 1,
      ${JSON.stringify(card)}, '[]', ${AT})`;
  yield* sealPlans({
    orgId,
    chatId,
    widgetId,
    now: 0,
    plans: [{ optionId: "option-1", plan: made.plan }],
  });
  return { made, card, widgetId };
});
type Posted = Effect.Success<ReturnType<typeof post>>;

/** What every reader of a chat says of this card: the chat, a push, Home and the agent's own turn. */
const read = Effect.fnUntraced(function* ({ card, widgetId }: Posted, personId = desk) {
  const page = yield* cardsForViewer(
    orgId,
    { personId },
    {
      messages: [],
      widgets: [{ widgetId, chatId, type: "choice", state: card } as never],
    },
  );
  const seen = [
    page.widgets.length === 1,
    yield* canPersonReadChoiceWidget(orgId, personId, widgetId),
    (yield* hiddenChoiceCards(orgId, personId, [widgetId])).size === 0,
    yield* canChatAudienceReadWidget({ orgId, chatId, widgetId }),
  ];
  assert.lengthOf(new Set(seen), 1, `the readers disagree: ${seen.join()}`);
  return seen[0]!;
});
const why = ({ card, made }: Posted, personId = desk) =>
  cardHiddenFrom({ orgId, personId, isOwner: false, card, ask: undefined, plans: [made.plan] });

const receipt = (job: string, more: Record<string, string> = {}): Cmd => ({
  do: "add",
  kind: "receipts",
  with: { job, amount: 100_000, day: "2026-12-22", ...more },
});

it.effect(
  "a person reads the amounts on their own card that their role gives them, everywhere",
  () =>
    Effect.gen(function* () {
      const { job, sql } = yield* seed;
      const paid = yield* post(desk, [receipt(job)]);
      assert.include(paid.made.detail, "₹1,000");
      assert.isTrue(yield* read(paid), yield* why(paid));
      // An amount before and after, both in a field they read.
      const more = yield* post(desk, [{ do: "edit", id: job, with: { deposit: 70_000 } }]);
      assert.include(more.made.detail, "₹500 → ₹700");
      assert.isTrue(yield* read(more), yield* why(more));

      // Once saved it says so with the amount, and is still theirs.
      const tap = { orgId, personId: desk, owner: false };
      assert.isTrue((yield* checkActPlan(tap, paid.made.plan)).ok);
      const done = yield* runActPlan({ ...tap, widgetId: paid.widgetId }, paid.made.plan);
      assert.include(done.outcome.text, "₹1,000");
      const settled = { ...paid, card: { ...paid.card, outcome: done.outcome } };
      yield* sql`UPDATE avalon_widgets SET state_json = ${JSON.stringify(settled.card)}
      WHERE widget_id = ${paid.widgetId}`;
      assert.isTrue(yield* read(settled as never), yield* why(settled as never));

      // A role taken away since hides both, answered or not; given back, they show again.
      yield* roles(desk, "front");
      assert.isFalse(yield* read(settled as never));
      assert.isFalse(yield* read(more));
      yield* roles(desk, "desk");
      assert.isTrue(yield* read(more));
      // Nobody else reads it, whatever their own role gives them, nor does someone who left.
      assert.isDefined(yield* why(more, other));
      yield* sql`UPDATE avalon_people SET removed_at = ${AT} WHERE person_id = ${desk}`;
      assert.isDefined(yield* why(more));
    }).pipe(Effect.provide(layer)),
);

it.effect("what a card may not show a person keeps it from them, however it got there", () =>
  Effect.gen(function* () {
    const { job, shed, sql, store, who } = yield* seed;
    // Their own amount beside one the agent wrote in words.
    for (const note of ["Leaves ₹12,000 of the fee", "the shed is 4,500", "Amount: ₹13,000"]) {
      const told = yield* post(desk, [receipt(job, { note })]);
      assert.isFalse(yield* read(told), note);
    }
    // Even a note that repeats the amount is the agent's own text, not the field.
    assert.isFalse(yield* read(yield* post(desk, [receipt(job, { note: "₹1,000 by hand" })])));
    assert.isTrue(yield* read(yield* post(desk, [receipt(job, { note: "by hand" })])));

    // The card never works out for them what their role hides: neither the fee nor what is owed.
    const shut = yield* post(desk, [{ do: "move", id: job, by: "shut" }]);
    assert.notMatch(JSON.stringify(shut.card), /₹|Fee|Owed/);
    assert.isTrue(yield* read(shut));

    // Made while they could read the fee: gone with the role, on both sides of the arrow.
    yield* roles(desk, "manager");
    const fee = yield* post(desk, [{ do: "edit", id: shed, with: { fee: 500_000 } }]);
    assert.include(fee.made.detail, "₹4,500 → ₹5,000");
    const total = yield* post(desk, [{ do: "move", id: shed, by: "shut" }]);
    assert.include(total.made.detail, "₹4,500");
    assert.isTrue(yield* read(fee), yield* why(fee));
    assert.isTrue(yield* read(total), yield* why(total));
    yield* roles(desk, "desk");
    assert.isFalse(yield* read(fee));
    assert.isFalse(yield* read(total));

    // The record itself was hidden from them since.
    const deposit = yield* post(desk, [{ do: "move", id: job, by: "shut" }, receipt(shed)]);
    assert.isTrue(yield* read(deposit), yield* why(deposit));
    yield* store.act(orgId, who, {
      requestId: "hide",
      via: "test",
      commands: [{ do: "edit", id: job, with: { private: "yes", what: "New name" } }],
    });
    assert.isFalse(yield* read(shut));
    assert.isFalse(yield* read(deposit));

    // In a chat that isn't one person's own, and on a card from before, the old rule stands.
    assert.isFalse(yield* read(yield* post(desk, [receipt(shed)], false)));
    const old = yield* post(desk, [receipt(shed)]);
    yield* sql`UPDATE avalon_card_plans SET plan_json = json_remove(plan_json, '$.own')
      WHERE widget_id = ${old.widgetId}`;
    assert.isFalse(yield* read(old));
  }).pipe(Effect.provide(layer)),
);

it.effect("a tap that came too late tells a teammate what changed and no amount", () =>
  Effect.gen(function* () {
    const { job, store, who } = yield* seed;
    const more = yield* post(desk, [{ do: "edit", id: job, with: { deposit: 70_000 } }]);
    yield* store.act(orgId, who, {
      requestId: "first",
      via: "test",
      commands: [{ do: "edit", id: job, with: { deposit: 90_000 } }],
    });
    const late = yield* checkActPlan({ orgId, personId: desk, owner: false }, more.made.plan);
    if (late.ok) throw new Error("It should have been too late.");
    assert.include(late.text, "deposit changed");
    assert.notInclude(late.text, "₹");
    const settled = { ...more, card: { ...more.card, outcome: { title: "x", text: late.text } } };
    assert.isUndefined(yield* why(settled as never));
  }).pipe(Effect.provide(layer)),
);
