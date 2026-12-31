// oxlint-disable effecttsgo/node-builtin-import -- temp folder for the Files catalogue fixture.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, it } from "@effect/vitest";
import { AVALON_ASK_BLOCKS_VERSION, decodeAvalonAskBlocks } from "@t3tools/contracts/avalonAsk";
import {
  AvalonChoiceCardState,
  AvalonChatError,
  AvalonMessageId,
  type AvalonWidget,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonConnectionDetail } from "@t3tools/contracts/avalonConnections";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { AvalonFiles, make as makeFiles } from "../files/AvalonFiles.ts";
import { systemWho } from "../spaceEngine/service/chatRefs.ts";
import * as SpaceRecords from "../spaceEngine/service/SpaceRecords.ts";
import { addClients, publishStarters, writeAs } from "../spaceEngine/tasks.testkit.ts";
import { actCardVia } from "../spaceEngine/build/actCard.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as Bills from "../bills/bills.ts";
import { AvalonConnections } from "../connections/ConnectionsService.ts";
import { DAY_MS } from "../durations.ts";
import {
  arjun,
  at,
  askTurn,
  agentId,
  layer,
  meera,
  orgId,
  rhea,
  seed,
  started,
  zoya,
} from "../questions/AvalonAsks.testkit.ts";
import {
  CATALOGUE,
  type PrepareCtx,
  type TapCtx,
  define,
  drawOf,
  prepare,
  runTap,
} from "./actionCatalogue.ts";
import {
  ASK_ACTIONS,
  type ActionName,
  type CardPlan,
  AVALON_CARD_ACTIONS,
  planFor,
} from "./cardPlans.ts";

const tidewater = Effect.updateService(AvalonIdentity, (identity) => ({
  ...identity,
  owner: rhea,
}));
const withFiles = Layer.effect(
  AvalonFiles,
  Effect.gen(function* () {
    const root = yield* Effect.acquireRelease(
      Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-cat-files-"))),
      (dir) => Effect.promise(() => NodeFS.promises.rm(dir, { recursive: true, force: true })),
    );
    return yield* makeFiles({
      stateDir: root,
      attachmentsDir: NodePath.join(root, "attachments"),
    }).pipe(Effect.provide(BlobStore.layer(BlobStore.hostBlobsDir(root))));
  }),
);

/** A suggestion's tap reaches Connections only to resume one, which no fixture does. */
const withConnections = SpaceRecords.layer.pipe(
  Layer.provideMerge(
    withFiles.pipe(Layer.provideMerge(Layer.merge(layer, Layer.mock(AvalonConnections)({})))),
  ),
);

type Env = Effect.Success<ReturnType<typeof seed>> & {
  readonly lead: Effect.Success<ReturnType<typeof askTurn>>;
};
const fixtureOf = (name: ActionName) =>
  name in FIXTURES ? FIXTURES[name as keyof typeof FIXTURES] : undefined;

const widgetIn = (env: Env, id: string): AvalonWidget => ({
  orgId,
  chatId: env.direct.chatId,
  widgetId: AvalonWidgetId.make(id),
  messageId: AvalonMessageId.make(`${id}-message`),
  widgetClass: "native",
  type: "choice",
  revision: 1,
  state: {},
  source: null,
  feed: null,
  awaiting: [],
  pinnedAt: null,
  closedAt: null,
  updatedAt: at,
});

const agentCtx = (env: Env) =>
  drawOf(env.lead).pipe(
    Effect.map((drawn): PrepareCtx => ({
      by: "agent",
      lead: env.lead,
      turn: { drawn, teammates: [] },
      live: env.lead,
    })),
  );

/** The host seals Avalon's own cards' plans: it hands each one in whole. */
const hostCtx: PrepareCtx = { by: "host", orgId };

/** Avalon's own cards' actions, each sealed by the host from its card's record. */
const AVALON_CARD_FIXTURES = {
  "bills.duplicate": Effect.fn("test.duplicate")(function* (env: Env) {
    const { card, next } = yield* possibleBill(env);
    const sealed = yield* planFor({
      orgId,
      chatId: env.direct.chatId,
      widgetId: card.widgetId,
      optionId: "option-1",
    });
    const input = { plan: sealed!.plan! };
    const change = (at: number | null) => env.sql`UPDATE avalon_bill_reads SET dismissed_at = ${at}
      WHERE org_id = ${orgId} AND sha256 = ${next}`;
    return {
      ready: { input, ctx: hostCtx },
      change: change(started),
      again: change(null).pipe(Effect.as({ input, ctx: hostCtx })),
      witness: env.sql`SELECT dismissed_at FROM avalon_bill_reads WHERE org_id = ${orgId} AND sha256 = ${next}`,
    };
  }),
  "bills.sender": Effect.fn("test.billSender")(function* (env: Env) {
    const address = "bills@inkspot.example";
    const sender = (state: string, widgetId: string | null) =>
      env.sql`INSERT INTO avalon_bill_senders (org_id, address, state, widget_id, seen_count,
          first_seen_at, last_seen_at, created_at)
        VALUES (${orgId}, ${address}, ${state}, ${widgetId}, 1, ${started}, ${started}, ${started})
        ON CONFLICT (org_id, address) DO UPDATE SET state = excluded.state,
          widget_id = excluded.widget_id`;
    yield* sender("candidate", null);
    const input = {
      plan: { kind: "bill_sender" as const, address, state: "approved" as const },
    };
    return {
      ready: { input, ctx: hostCtx },
      change: sender("declined", null),
      again: sender("candidate", "run-bills.sender").pipe(Effect.as({ input, ctx: hostCtx })),
      witness: env.sql`SELECT state FROM avalon_bill_senders WHERE org_id = ${orgId}`,
    };
  }),
  "people.leaver": Effect.fn("test.leaver")(function* (env: Env) {
    const [client] = yield* addClients(
      orgId,
      rhea.personId,
      ["Bluefin Cold Stores"],
      [arjun.personId],
    );
    const store = yield* SpaceRecords.SpaceRecords;
    const removedAt = started - DAY_MS;
    const gone = (at: number | null) =>
      env.sql`UPDATE avalon_people SET removed_at = ${at}
        WHERE org_id = ${orgId} AND person_id = ${arjun.personId}`;
    yield* gone(removedAt);
    const input = {
      plan: {
        kind: "leaver" as const,
        personId: arjun.personId,
        personName: "Arjun",
        removedAt,
        to: { personId: meera.personId, name: "Meera" },
      },
    };
    return {
      ready: { input, ctx: hostCtx },
      change: gone(null),
      again: gone(removedAt).pipe(Effect.as({ input, ctx: hostCtx })),
      witness: store
        .record(orgId, systemWho(), client!)
        .pipe(Effect.map((row) => row?.cells.looks_after)),
    };
  }),
  "files.filing": Effect.fn("test.filing")(function* (env: Env) {
    yield* env.sql`DELETE FROM avalon_handovers WHERE org_id = ${orgId} AND thing = 'files'`;
    const files = yield* AvalonFiles;
    const unfiled = (yield* files.list(orgId, { _tag: "system" }, {})).items.find(
      (item) => item.kind === "folder" && item.name === "Unfiled",
    )!;
    const folderId = yield* files.newFolderId(orgId);
    const changes = [{ op: "make" as const, parentId: unfiled.id, name: "Filed", id: folderId }];
    const actor = {
      _tag: "agent" as const,
      agentId: env.lead.agentId,
      wakeupId: env.lead.wakeupId,
      people: [rhea.personId],
    };
    const draw = () =>
      files.filing(orgId, actor, rhea.personId, changes).pipe(
        Effect.map(({ seal }) => ({
          input: {
            plan: {
              kind: "filing" as const,
              agentId: env.lead.agentId,
              wakeupId: env.lead.wakeupId,
              people: [rhea.personId],
              changes,
              seal,
              apply: true,
            },
          },
          ctx: hostCtx,
        })),
      );
    const ready = yield* draw();
    return {
      ready,
      change: env.sql`UPDATE avalon_files SET name = 'Inbox'
        WHERE org_id = ${orgId} AND file_id = ${unfiled.id}`.pipe(Effect.asVoid),
      again: draw(),
      witness: env.sql`SELECT file_id FROM avalon_files WHERE org_id = ${orgId} AND file_id = ${folderId}`,
    };
  }),
  "people.handover": Effect.fn("test.handover")(function* (env: Env) {
    yield* env.sql`DELETE FROM avalon_handovers WHERE org_id = ${orgId}`;
    const away = (at: number | null) =>
      env.sql`UPDATE avalon_people SET removed_at = ${at}
        WHERE org_id = ${orgId} AND person_id = ${zoya.personId}`;
    const input = {
      plan: {
        kind: "handover" as const,
        give: true,
        personId: zoya.personId,
        personName: "Zoya",
        // No other card's tapper reads files, so Zoya keeping it changes no later entry.
        thing: "files" as const,
        thingName: "files",
      },
    };
    return {
      ready: { input, ctx: hostCtx },
      change: away(started),
      again: away(null).pipe(Effect.as({ input, ctx: hostCtx })),
      witness: env.sql`SELECT thing, given_by FROM avalon_handovers
        WHERE org_id = ${orgId} AND person_id = ${zoya.personId}`,
    };
  }),
  "connections.reach": Effect.fn("test.serviceReach")(function* (env: Env) {
    yield* env.sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind,
        url, url_host, auth, reach, teammates_allowed, state, created_at, updated_at)
      VALUES (${orgId}, 'conn-courier', 'posthog', 'Courier', 'remote', 'https://courier.example/mcp',
        'courier.example', 'key', 'closed', 1, 'active', 0, 0) ON CONFLICT DO NOTHING`;
    yield* env.sql`UPDATE avalon_connections SET teammates_allowed = 1
      WHERE connection_id = 'conn-courier'`;
    const removed = (at: number | null) =>
      env.sql`UPDATE avalon_connections SET removed_at = ${at} WHERE connection_id = 'conn-courier'`;
    const input = {
      plan: {
        kind: "service_reach" as const,
        open: false,
        connectionId: "conn-courier",
        service: "Courier",
      },
    };
    return {
      ready: { input, ctx: hostCtx },
      change: removed(started),
      again: removed(null).pipe(Effect.as({ input, ctx: hostCtx })),
      witness: env.sql`SELECT teammates_allowed FROM avalon_connections
        WHERE connection_id = 'conn-courier'`,
    };
  }),
  "relay.send": (env: Env) => {
    const plan = {
      kind: "relay_send" as const,
      send: true,
      agentId: env.lead.agentId,
      wakeupId: env.lead.wakeupId,
      asker: meera.personId,
      to: { personId: zoya.personId, name: "Zoya" },
      chatId: env.direct.chatId,
      messageId: "relay-card-test",
      body: "Send the revised pilot quote today.",
      relay: { personId: meera.personId, personName: "Meera" },
    };
    const key = "relay:card:relay-card-test";
    const input = { plan };
    return Effect.succeed({
      ready: { input, ctx: hostCtx },
      change: env.sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
        VALUES (${orgId}, ${plan.wakeupId}, ${key}, 'declined')`,
      again:
        env.sql`DELETE FROM avalon_lead_tool_calls WHERE org_id = ${orgId} AND call_key = ${key}`.pipe(
          Effect.as({ input, ctx: hostCtx }),
        ),
      witness: env.sql`SELECT request_hash FROM avalon_lead_tool_calls
        WHERE org_id = ${orgId} AND call_key = ${key}`,
    });
  },
};

/**
 * One entry's records, by its name: drawn as offered (`ready`), changed under the card (`change`),
 * then restored and offered again (`again`); `witness` is what a run changes.
 */
/** A company mailbox's proposal waiting on its card, as `AvalonConnections.askFor` stores it. */
const mailFixture = Effect.fn("test.mailFixture")(function* (env: Env, name: ActionName) {
  const askId = `ask_${name.replace(".", "_")}`;
  const read = name === "mail.read";
  yield* env.sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind,
      url_host, auth, reach, state, created_at, updated_at)
    VALUES (${orgId}, 'juniper-mail', 'google', 'Gmail', 'builtin', '', 'oauth', 'closed',
      'active', ${started}, ${started})
    ON CONFLICT DO NOTHING`;
  yield* env.sql`INSERT INTO avalon_connection_asks (org_id, ask_id, connection_id, tool_name,
      pin_digest, payload_json, agent_id, wakeup_id, chat_id, widget_id, proposed_at)
    VALUES (${orgId}, ${askId}, 'juniper-mail', ${read ? "mail_search" : "mail_send"}, 'pin',
      ${read ? JSON.stringify({ _tag: "call", mailboxPerson: meera.personId, args: { query: "venue" } }) : "{}"}, ${env.lead.agentId},
      ${env.lead.wakeupId}, ${env.direct.chatId}, ${`guard-${name}`}, ${started})`;
  const ctx: PrepareCtx = { by: "host", orgId };
  return {
    ready: { input: { connectionAskId: askId }, ctx },
    change: env.sql`UPDATE avalon_connection_asks SET state = 'stale',
        reason = 'The mailbox it would go from was disconnected, so nothing was sent.'
      WHERE org_id = ${orgId} AND ask_id = ${askId}`.pipe(Effect.asVoid),
    again: env.sql`UPDATE avalon_connection_asks SET state = 'open', reason = NULL,
        widget_id = ${`run-${name}`}
      WHERE org_id = ${orgId} AND ask_id = ${askId}`.pipe(
      Effect.as({ input: { connectionAskId: askId }, ctx }),
    ),
    witness: env.sql`SELECT state, decided_by AS "decidedBy" FROM avalon_connection_asks
      WHERE org_id = ${orgId} AND ask_id = ${askId}`,
  };
});
/**
 * The connection's own Confirm, as far as a mail entry reaches it: the proposal moves once, as the
 * person who tapped. Its checks are `MailEndToEnd.test.ts`'s.
 */
const connectionsStub = Layer.unwrap(
  Effect.map(SqlClient.SqlClient, (sql) =>
    Layer.mock(AvalonConnections)({
      setTeammatesAllowed: (_, input) =>
        sql`UPDATE avalon_connections SET teammates_allowed = ${input.teammatesAllowed ? 1 : 0}
          WHERE connection_id = ${input.connectionId}`.pipe(
          Effect.orDie,
          Effect.as({} as AvalonConnectionDetail),
        ),
      answerAsk: (input) =>
        sql<{ askId: string }>`UPDATE avalon_connection_asks
            SET state = ${input.confirmed ? "sending" : "declined"}, decided_by = ${input.personId}
          WHERE org_id = ${input.orgId} AND ask_id = ${input.askId ?? ""}
            AND widget_id = ${input.widgetId} AND state = 'open'
          RETURNING ask_id AS "askId"`.pipe(
          Effect.orDie,
          Effect.flatMap(([moved]) =>
            moved === undefined
              ? Effect.fail(new AvalonChatError({ reason: "widget_changed", message: "Answered." }))
              : Effect.succeed({
                  _tag: input.confirmed ? ("send" as const) : ("declined" as const),
                  askId: moved.askId,
                }),
          ),
        ),
    }),
  ),
);

/** Left out here: a feed's question needs its feed, and a stale company card is asked again. */
// A yes to a change to a Space writes nothing itself: the turn it wakes may then draft it.
const ELSEWHERE = {
  "space.which": "SpaceFeeds.test.ts",
  "space.open": "askToOpen.test.ts",
  "space.build": "AvalonAsks.test.ts",
  "company.change": "companyChange.test.ts",
};

const FIXTURES = {
  ...AVALON_CARD_FIXTURES,
  "mail.read": (env: Env) => mailFixture(env, "mail.read"),
  "mail.send": (env: Env) => mailFixture(env, "mail.send"),
  "mail.cancel": (env: Env) => mailFixture(env, "mail.cancel"),
  "space.act": Effect.fn("test.spaceAct")(function* (env: Env) {
    const store = yield* SpaceRecords.SpaceRecords;
    const body = `space: orders
name: Orders
kinds:
  orders:
    title: name
    words: {one: Order, many: Orders}
    fields:
      name: {type: text, need: true}
      amount: {type: money, need: true}
      note: {type: text}
    stages: {draft: {}, approved: {locks: true}}
    moves:
      approve: {words: Approve, from: [draft], to: approved, tap: true}
    done: "stage = 'approved'"
`;
    const company = yield* store.company(orgId);
    yield* store.publish(orgId, {
      sources: [{ space: "orders", version: 1, body }],
      over: company.definition,
      checkId: "cat-check-1",
      by: rhea.personId,
    });
    const who = yield* store.who(orgId, { id: rhea.personId, owner: true });
    const added = yield* store.act(orgId, who, {
      requestId: "cat-seed-order",
      via: "app",
      commands: [{ do: "add", kind: "orders", with: { name: "Paper stock", amount: 50000 } }],
    });
    if (!("ok" in added))
      return yield* new AvalonChatError({ reason: "invalid_state", message: "seed failed" });
    const id = added.wrote[0]!.id;
    const ctx = yield* agentCtx(env);
    const input = { commands: [{ do: "move" as const, id, by: "approve" }] };
    return {
      ready: { input, ctx },
      change: store.act(orgId, who, {
        requestId: "cat-mutate-order",
        via: "app",
        commands: [{ do: "edit", id, with: { note: "Changed before tap" } }],
      }),
      again: Effect.succeed({ input, ctx }),
      witness: store.record(orgId, who, id).pipe(Effect.map((row) => [row?.stage, row?.rev])),
    };
  }),
} satisfies Record<Exclude<ActionName, keyof typeof ELSEWHERE>, unknown>;

/** Meera's tap, as the co-owner, on a card in Rhea's chat. */
const tapCtx = (env: Env, widget: AvalonWidget, plan: CardPlan): TapCtx => ({
  tap: {
    orgId,
    widget,
    // Only the person a Space card was drawn for may tap it.
    personId: plan.kind === "space_act" ? rhea.personId : meera.personId,
    memberId: undefined,
    now: started,
  },
  chat: env.chat,
  owner: true,
  draws: "draw" in plan ? [plan.draw] : [],
  answering: [widget.widgetId],
});

const decodeCard = Schema.decodeUnknownSync(AvalonChoiceCardState);
it.effect("every catalogue entry prepares a card, refuses a stale record, and runs once", () =>
  Effect.gen(function* () {
    const seeded = yield* seed();
    const sql = yield* SqlClient.SqlClient;
    const lead = yield* askTurn("Sort out Juniper's money", seeded.direct.chatId);
    const env: Env = { ...seeded, lead };
    assert.sameMembers([...CATALOGUE.keys()], Object.keys(ASK_ACTIONS));
    for (const [name, entry] of CATALOGUE) {
      if (name in ELSEWHERE) continue;
      const fixture = fixtureOf(name);
      if (fixture === undefined) return assert.fail(`${name} needs a fixture`);
      const { ready, change, again, witness } = yield* fixture(env);
      const drawn = yield* prepare(name, ready.input, ready.ctx);
      assert.isNotEmpty(drawn.button, name);
      // Sending words is its question, the words and Send: a line under them would say it twice.
      assert.strictEqual(drawn.line === "", name === "relay.send", name);
      assert.strictEqual(drawn.plan.kind, entry.kind, name);
      assert.deepStrictEqual(entry.shown(drawn.plan), { button: drawn.button, line: drawn.line });

      const widget = widgetIn(env, `guard-${name}`);
      if (entry.tapper !== "turn_people") {
        const member = tapCtx(env, widget, drawn.plan);
        const notTheirs = yield* entry
          .check(drawn.plan, {
            ...member,
            owner: false,
            tap: { ...member.tap, personId: zoya.personId },
          })
          .pipe(Effect.flip);
        assert.include(notTheirs, { reason: "not_allowed" }, name);
      }

      yield* change;
      const refused = yield* entry
        .check(drawn.plan, tapCtx(env, widget, drawn.plan))
        .pipe(Effect.flip);
      assert.oneOf(
        (refused as { readonly _tag?: string })._tag,
        ["AvalonCardStale", "AvalonChatError"],
        name,
      );
      const staleTap = yield* runTap(entry, drawn.plan, tapCtx(env, widget, drawn.plan)).pipe(
        Effect.result,
      );
      if (staleTap._tag === "Success")
        assert.match(staleTap.success.title, /^(Nothing was done|Not recorded|Not sent)$/, name);

      const fresh = yield* again;
      const offered = yield* prepare(name, fresh.input, fresh.ctx);
      const ctx = tapCtx(env, widgetIn(env, `run-${name}`), offered.plan);
      yield* entry.check(offered.plan, ctx);
      const before = JSON.stringify(yield* witness);
      yield* sql.withTransaction(entry.run(offered.plan, ctx));
      const once = JSON.stringify(yield* witness);
      assert.notStrictEqual(once, before, `${name} applied`);
      yield* sql.withTransaction(entry.run(offered.plan, ctx)).pipe(Effect.exit);
      assert.strictEqual(JSON.stringify(yield* witness), once, `${name} applied once`);
    }
  }).pipe(
    tidewater,
    Effect.provide(
      SpaceRecords.layer.pipe(
        Layer.provideMerge(
          withFiles.pipe(Layer.provideMerge(connectionsStub.pipe(Layer.provideMerge(layer)))),
        ),
      ),
    ),
  ),
);

// Avalon's own cards' actions are the host's alone: no agent turn seals one, through the catalogue
// or by carrying the host's own plan on an agent's ask.
it.effect("no agent turn reaches an action of Avalon's own cards", () =>
  Effect.gen(function* () {
    const seeded = yield* seed();
    const lead = yield* askTurn("Sort out the cards", seeded.direct.chatId, rhea);
    const env: Env = { ...seeded, lead };
    const asks = env.sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_asks`;
    for (const name of Object.keys(AVALON_CARD_ACTIONS)) {
      if (name in ELSEWHERE) continue;
      const { ready } = yield* fixtureOf(name as ActionName)!(env);
      const refused = yield* prepare(name as ActionName, ready.input, yield* agentCtx(env)).pipe(
        Effect.flip,
      );
      assert.strictEqual(refused.message, "This action can't be offered from here.", name);
      const before = yield* asks;
      const sealed = yield* prepare(name as ActionName, ready.input, ready.ctx);
      const carried = yield* env.asks
        .open({
          source: "agent",
          wakeupId: lead.wakeupId,
          orgId,
          agentId: lead.agentId,
          askerChatId: env.direct.chatId,
          to: rhea.personId,
          about: [],
          clientId: `carry-${name}`,
          question: "Go ahead?",
          options: [{ label: "Yes" }, { label: "No" }],
          plans: [{ plan: sealed.plan, label: sealed.button, line: sealed.line }],
        })
        .pipe(Effect.flip);
      assert.strictEqual(carried.message, "This action can't run from an ask.", name);
      assert.deepStrictEqual(yield* asks, before, name);
    }
  }).pipe(tidewater, Effect.provide(withConnections)),
);

it("an entry without check can't be defined", () => {
  const entry = CATALOGUE.get("relay.send")!;
  assert.throws(
    () =>
      // @ts-expect-error: an entry needs its check, so the type refuses it too.
      define({
        name: entry.name,
        kind: entry.kind,
        protected: entry.protected,
        tapper: entry.tapper,
        sealedBy: entry.sealedBy,
        input: entry.input,
        prepare: entry.prepare,
        shown: entry.shown,
        run: entry.run,
      }),
    /needs check/,
  );
});

it("each action names its handover, owner level or the turn’s people", () => {
  assert.deepStrictEqual(
    Object.fromEntries(
      [...CATALOGUE].map(([name, entry]) => [name, [entry.tapper, entry.protected]]),
    ),
    {
      "bills.sender": ["books", false],
      "bills.duplicate": ["books", true],
      "people.leaver": ["people", true],
      "files.filing": ["files", true],
      // Giving or taking back a handover is never itself handed over.
      "people.handover": ["owner_level", true],
      "connections.reach": ["owner_level", true],
      "relay.send": ["turn_people", false],
      "mail.read": ["turn_people", false],
      "mail.send": ["owner_level", true],
      "mail.cancel": ["owner_level", true],
      "space.act": ["turn_people", false],
      "space.build": ["owner_level", true],
      "space.which": ["owner_level", true],
      "space.open": ["owner_level", true],
      "company.change": ["company", true],
    },
  );
});

const billEnv = Effect.gen(function* () {
  const seeded = yield* seed();
  return { ...seeded, lead: yield* askTurn("Review expenses", seeded.direct.chatId) };
});

/** Whether the bill before this one is on a record, paid already, or read and not yet kept. */
type PriorBill = "open" | "paid" | "suggested";

const possibleBill = Effect.fn("test.possibleBill")(function* (
  env: Env,
  automatic = false,
  prior: PriorBill = "open",
) {
  const { sql, direct } = env;
  const { definition } = yield* (yield* SpaceRecords.SpaceRecords).company(orgId);
  if (definition === 0) yield* publishStarters(orgId, rhea.personId);
  const entered = {
    vendor: "Harbor Cafe",
    date: "2026-11-20",
    amount: "12.00",
    currency: "INR",
    number: "HC-12",
    paymentStatus: "unpaid" as const,
  };
  const first = "a".repeat(64);
  const next = "b".repeat(64);
  const message = yield* env.chat.send(rhea, {
    chatId: direct.chatId,
    clientMessageId: "bill-files",
    body: "Check these two invoices.",
  });
  for (const hash of [first, next])
    yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
      VALUES (${hash}, ${orgId}, ${direct.chatId}, ${message.messageId})`;
  for (const [hash, address] of [
    [first, "invoice@harbor.example"],
    [next, "sales@harbor.example"],
  ] as const) {
    const read = hash === first && prior === "suggested";
    yield* sql`INSERT INTO avalon_bill_reads (org_id,sha256,attachment_id,chat_id,message_id,name,file_type,
      mime_type,size_bytes,batch_id,position,agent_id,card_chat_id,widget_id,added_by_person_id,added_at,state,
      record_id,read_json,mail_from,mail_at)
      VALUES (${orgId},${hash},${hash},${direct.chatId},${message.messageId},'bill.pdf','file','application/pdf',10,
        ${hash},1,'finance',${direct.chatId},'batch',${rhea.personId},${started},${read ? "read" : "unreadable"},
        NULL,${read ? JSON.stringify(entered) : null},${address},${started})`;
  }
  let recorded = `bill:${first}`;
  if (prior !== "suggested") {
    const kept = yield* Bills.keepEntered([rhea], {
      orgId,
      sha256: first,
      clientRequestId: "recorded",
      entered,
    });
    if (!("expense" in kept)) return yield* Effect.die("the first bill was not recorded");
    recorded = kept.expense;
  }
  if (prior === "paid")
    yield* writeAs(orgId, rhea.personId, [
      {
        do: "add",
        kind: "money_out",
        with: {
          expense: recorded,
          how: "company paid",
          amount: { minor: 1200, currency: "INR" },
          paid_on: "2026-11-20",
        },
      },
    ]);
  if (automatic) {
    yield* sql`INSERT INTO avalon_events (event_id,org_id,agent_id,tag,priority,json,received_at,queued_at,state,wakeup_id)
        VALUES ('reader',${orgId},'finance','bills.read','P2',${JSON.stringify({ bills: [next] })},${started},${started},'claimed',${env.lead.wakeupId})`;
    yield* sql`UPDATE avalon_bill_reads SET state='reading', event_id='reader',
        said_json=${JSON.stringify({ values: { amount: "12.00" }, by: { amount: rhea.personId } })}
      WHERE org_id=${orgId} AND sha256=${next}`;
    const answer = yield* Bills.answer(env.lead, {
      bill: "B1",
      readable: true,
      read: { ...entered, number: "HC-13", amount: "120.00" },
    });
    assert.include(answer.result, "looks like an expense already recorded");
  } else {
    const matched = yield* Bills.keepEntered([rhea], {
      orgId,
      sha256: next,
      clientRequestId: "entered",
      entered: { ...entered, number: "HC-13" },
    });
    assert.deepStrictEqual(matched, { duplicateOf: recorded });
  }
  const [card] = yield* sql<{
    widgetId: AvalonWidgetId;
    state: string;
    recipient: string;
    silent: number;
  }>`SELECT a.widget_id AS "widgetId", w.state_json AS state, a.recipient,m.silent
    FROM avalon_asks a JOIN avalon_widgets w ON a.org_id=w.org_id AND a.widget_id=w.widget_id
    JOIN avalon_messages m ON w.org_id=m.org_id AND w.message_id=m.message_id
    WHERE a.org_id=${orgId} AND a.ending IS NULL AND w.state_json LIKE '%HC-13%'`;
  assert.isDefined(card);
  return { card: card!, recorded, next };
});

/** The bills on record, by id, voided ones left out. */
const expenses = Effect.gen(function* () {
  const store = yield* SpaceRecords.SpaceRecords;
  const rows = yield* Effect.forEach(["expenses:1", "expenses:2", "expenses:3"], (id) =>
    store.record(orgId, systemWho(), id),
  );
  return rows.flatMap((row) => (row === undefined || row.stage === "void" ? [] : [row.id]));
});

/** The payments on record, taken-back ones left out. */
const paid = Effect.gen(function* () {
  const store = yield* SpaceRecords.SpaceRecords;
  const rows = yield* Effect.forEach(["money_out:1", "money_out:2"], (id) =>
    store.record(orgId, systemWho(), id),
  );
  return rows.flatMap((row) => (row === undefined || row.stage === "void" ? [] : [row.cells]));
});

it.effect.each(["existing", "both", "new", "changed"] as const)(
  "a possible second bill shows both sides and waits for the owner's tap: %s",
  (choice) =>
    Effect.gen(function* () {
      const env = yield* billEnv;
      const { card, recorded, next } = yield* possibleBill(env, choice === "both");
      const { chat, sql } = env;
      const state = JSON.parse(card.state) as {
        blocks: { show: Array<{ rows: Array<{ label: string; value: string }> }> };
        options: Array<{ label: string }>;
      };
      assert.deepStrictEqual(state.blocks.show[0]?.rows, [
        { label: "Recorded", value: "New bill" },
        { label: "HC-12", value: "HC-13" },
        { label: "2026-11-20", value: "2026-11-20" },
        { label: "INR 12.00", value: "INR 12.00" },
        { label: "To pay", value: "To pay" },
        { label: "invoice@harbor.example", value: "sales@harbor.example" },
      ]);
      assert.deepStrictEqual(
        state.options.map((o) => o.label),
        ["Keep recorded bill", "Keep both", "Keep new bill"],
      );
      assert.strictEqual(card.recipient, "owner_level");
      assert.strictEqual(card.silent, 1);
      const decision = sql`SELECT state, dismissed_at IS NOT NULL AS dismissed, record_id IS NOT NULL AS added
      FROM avalon_bill_reads WHERE org_id=${orgId} AND sha256=${next}`;
      const waiting = [{ state: "duplicate", dismissed: 0, added: 0 }];
      const answer = (who: typeof rhea, option: string) =>
        chat.act(who, {
          widgetId: card.widgetId,
          revision: 1,
          actionId: "choose",
          value: option,
          clientActionId: "owner-choice",
        });
      assert.isTrue(yield* Effect.isFailure(answer(zoya, "option-2")));
      assert.deepStrictEqual(yield* decision, waiting);
      assert.lengthOf(yield* expenses, 1);
      if (choice === "changed") {
        yield* writeAs(orgId, rhea.personId, [
          { do: "edit", id: recorded, with: { notes: "Updated elsewhere" } },
        ]);
        assert.isTrue(yield* Effect.isFailure(answer(rhea, "option-2")));
        assert.deepStrictEqual(yield* decision, waiting);
        assert.lengthOf(yield* expenses, 1);
        return;
      }
      const tap = answer(
        rhea,
        choice === "existing" ? "option-1" : choice === "both" ? "option-2" : "option-3",
      );
      yield* tap;
      yield* tap;
      assert.deepStrictEqual(
        yield* decision,
        choice === "existing"
          ? [{ state: "duplicate", dismissed: 1, added: 0 }]
          : [{ state: "read", dismissed: 0, added: 1 }],
      );
      const kept = yield* expenses;
      assert.lengthOf(kept, choice === "both" ? 2 : 1);
      assert.strictEqual(kept.includes(recorded), choice !== "new");
      // Neither paper says it was paid.
      assert.lengthOf(yield* paid, 0);
    }).pipe(tidewater, Effect.provide(withConnections)),
);

// The card's check admits whoever keeps the books; its answer then stores what the card says.
it.effect.each(["existing", "both", "new"] as const)(
  "a possible second bill answered on its card is stored as chosen: %s",
  (choice) =>
    Effect.gen(function* () {
      const env = yield* billEnv;
      const { card, recorded, next } = yield* possibleBill(env);
      const { chat, sql } = env;
      const option =
        choice === "existing" ? "option-1" : choice === "both" ? "option-2" : "option-3";
      yield* chat.act(rhea, {
        widgetId: card.widgetId,
        revision: 1,
        actionId: "choose",
        value: option,
        clientActionId: "card-choice",
      });
      assert.deepStrictEqual(
        yield* sql`SELECT state, dismissed_at IS NOT NULL AS dismissed, record_id IS NOT NULL AS added
          FROM avalon_bill_reads WHERE org_id=${orgId} AND sha256=${next}`,
        choice === "existing"
          ? [{ state: "duplicate", dismissed: 1, added: 0 }]
          : [{ state: "read", dismissed: 0, added: 1 }],
      );
      const kept = yield* expenses;
      assert.lengthOf(kept, choice === "both" ? 2 : 1);
      assert.strictEqual(kept.includes(recorded), choice !== "new");
    }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect("whoever keeps the books still can't add or dismiss a second bill outside its card", () =>
  Effect.gen(function* () {
    const env = yield* billEnv;
    const { next } = yield* possibleBill(env);
    yield* env.sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
      VALUES (${orgId}, ${zoya.personId}, 'books', '', ${rhea.personId}, ${started})`;
    const add = Bills.addAnyway([zoya], { orgId, sha256: next, clientRequestId: "outside" });
    assert.isTrue(yield* Effect.isFailure(add));
    assert.isTrue(yield* Effect.isFailure(Bills.dismiss([zoya], { orgId, sha256: next })));
  }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect("a possible second bill cannot replace one already paid", () =>
  Effect.gen(function* () {
    const env = yield* billEnv;
    const { card, recorded } = yield* possibleBill(env, false, "paid");
    const state = JSON.parse(card.state) as {
      options: Array<{ label: string }>;
      blocks: { show: Array<{ text?: string }> };
    };
    assert.deepStrictEqual(
      state.options.map((o) => o.label),
      ["Keep recorded bill", "Keep both"],
    );
    assert.strictEqual(
      state.blocks.show.at(-1)?.text,
      "The recorded bill can't be voided right now, so it stays.",
    );
    const option = (optionId: string) =>
      planFor({ orgId, chatId: env.direct.chatId, widgetId: card.widgetId, optionId });
    assert.isUndefined(yield* option("option-3"));
    const plan = (yield* option("option-1"))?.plan;
    if (plan?.kind !== "bill_duplicate") return yield* Effect.die("missing comparison");
    assert.isTrue(
      yield* Effect.isFailure(
        Bills.answerDuplicate(orgId, rhea.personId, { ...plan, keep: "new" }),
      ),
    );
    assert.deepStrictEqual(yield* expenses, [recorded]);
  }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect.each(["add", "dismiss"] as const)(
  "Review ends a possible second bill question: %s",
  (action) =>
    Effect.gen(function* () {
      const env = yield* billEnv;
      const { card, next } = yield* possibleBill(env);
      if (action === "add")
        yield* Bills.addAnyway([rhea], { orgId, sha256: next, clientRequestId: "from-review" });
      else yield* Bills.dismiss([rhea], { orgId, sha256: next });
      assert.deepStrictEqual(
        yield* env.sql`SELECT ending FROM avalon_asks WHERE org_id=${orgId} AND widget_id=${card.widgetId}`,
        [{ ending: "moot" }],
      );
    }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect("a possible second bill calls one read and not yet kept a suggestion", () =>
  Effect.gen(function* () {
    const env = yield* billEnv;
    const { card } = yield* possibleBill(env, false, "suggested");
    const state = JSON.parse(card.state) as { options: Array<{ label: string }> };
    assert.strictEqual(state.options[0]?.label, "Keep suggested bill");
    yield* env.chat.act(rhea, {
      widgetId: card.widgetId,
      revision: 1,
      actionId: "choose",
      value: "option-1",
      clientActionId: "suggestion",
    });
    assert.lengthOf(yield* expenses, 1);
  }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect.each(["tapped", "paid by hand first"] as const)(
  "a receipt asks about the closest open bill, and keeping that bill marks it paid once: %s",
  (how) =>
    Effect.gen(function* () {
      const env = yield* billEnv;
      const { chat, direct, sql } = env;
      const { definition } = yield* (yield* SpaceRecords.SpaceRecords).company(orgId);
      if (definition === 0) yield* publishStarters(orgId, rhea.personId);
      const message = yield* chat.send(rhea, {
        chatId: direct.chatId,
        clientMessageId: "reused-num-files",
        body: "Open bills and receipt.",
      });
      for (const hash of ["open-oct", "open-nov", "rcpt-nov"] as const) {
        yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
          VALUES (${hash}, ${orgId}, ${direct.chatId}, ${message.messageId})`;
        yield* sql`INSERT INTO avalon_bill_reads (org_id,sha256,attachment_id,chat_id,message_id,name,file_type,
          mime_type,size_bytes,batch_id,position,agent_id,card_chat_id,widget_id,added_by_person_id,added_at,state,
          record_id,read_json,mail_from,mail_at)
          VALUES (${orgId},${hash},${hash},${direct.chatId},${message.messageId},'bill.pdf','file','application/pdf',10,
            ${hash},1,'finance',${direct.chatId},'batch',${rhea.personId},${started},'unreadable',
            NULL,NULL,'billing@courier.example',${started})`;
      }
      const k1 = yield* Bills.keepEntered([rhea], {
        orgId,
        sha256: "open-oct",
        clientRequestId: "k-oct",
        entered: {
          vendor: "Courier Co",
          date: "2026-10-05",
          amount: "150.00",
          currency: "INR",
          number: "1",
          paymentStatus: "unpaid",
        },
      });
      assert.isTrue("expense" in k1);
      const k2 = yield* Bills.keepEntered([rhea], {
        orgId,
        sha256: "open-nov",
        clientRequestId: "k-nov",
        entered: {
          vendor: "Courier Co",
          date: "2026-11-05",
          amount: "150.00",
          currency: "INR",
          number: "1",
          paymentStatus: "unpaid",
        },
      });
      assert.isTrue("duplicateOf" in k2);
      yield* Bills.addAnyway([rhea], {
        orgId,
        sha256: "open-nov",
        clientRequestId: "k-nov-anyway",
      });
      const r = yield* Bills.keepEntered([rhea], {
        orgId,
        sha256: "rcpt-nov",
        clientRequestId: "k-rcpt",
        entered: {
          vendor: "Courier Co",
          date: "2026-11-12",
          amount: "150.00",
          currency: "INR",
          number: "1",
          paymentStatus: "paid",
        },
      });
      assert.isTrue("duplicateOf" in r);
      const cards = yield* sql<{ widgetId: AvalonWidgetId; state: string }>`
        SELECT a.widget_id AS "widgetId", w.state_json AS state
        FROM avalon_asks a JOIN avalon_widgets w ON a.org_id=w.org_id AND a.widget_id=w.widget_id
        WHERE a.org_id=${orgId} AND a.ending IS NULL AND w.state_json LIKE '%2026-11-12%'`;
      assert.lengthOf(cards, 1);
      const state = JSON.parse(cards[0]!.state) as {
        options: Array<{ label: string }>;
        blocks: { show: Array<{ text?: string; rows?: Array<{ label: string; value: string }> }> };
      };
      assert.deepStrictEqual(state.blocks.show[0]?.rows, [
        { label: "Recorded", value: "New bill" },
        { label: "1", value: "1" },
        { label: "2026-11-05", value: "2026-11-12" },
        { label: "INR 150.00", value: "INR 150.00" },
        { label: "To pay", value: "Paid" },
        { label: "billing@courier.example", value: "billing@courier.example" },
      ]);
      assert.deepStrictEqual(
        state.options.map((o) => o.label),
        ["Keep recorded bill, mark it paid", "Keep both", "Keep new bill"],
      );
      assert.strictEqual(
        state.blocks.show.at(-1)?.text,
        "The new one is a receipt, paid on 2026-11-12. Keeping the recorded bill also marks it paid that day.",
      );
      if (how === "paid by hand first")
        yield* writeAs(orgId, rhea.personId, [
          {
            do: "add",
            kind: "money_out",
            with: {
              expense: "expenses:2",
              how: "company paid",
              amount: { minor: 15000, currency: "INR" },
              paid_on: "2026-11-13",
            },
          },
        ]);
      const tap = chat.act(rhea, {
        widgetId: cards[0]!.widgetId,
        revision: 1,
        actionId: "choose",
        value: "option-1",
        clientActionId: "keep-nov-5",
      });
      if (how === "tapped") {
        yield* tap;
        yield* tap;
      } else assert.isTrue(yield* Effect.isFailure(tap));
      assert.lengthOf(yield* expenses, 2);
      const payments = yield* paid;
      assert.lengthOf(payments, 1);
      assert.deepInclude(payments[0], {
        expense: "expenses:2",
        paid_on: how === "tapped" ? "2026-11-12" : "2026-11-13",
        amount: { INR: 15000 },
        proof: how === "tapped" ? "rcpt-nov" : null,
      });
      assert.deepStrictEqual(
        yield* sql`SELECT dismissed_at IS NOT NULL AS dismissed, record_id IS NOT NULL AS added
          FROM avalon_bill_reads WHERE org_id=${orgId} AND sha256='rcpt-nov'`,
        [{ dismissed: how === "tapped" ? 1 : 0, added: 0 }],
      );
      yield* writeAs(orgId, rhea.personId, [{ do: "reverse", id: "money_out:1" }]);
      assert.lengthOf(yield* paid, 0);
      assert.lengthOf(yield* expenses, 2);
    }).pipe(tidewater, Effect.provide(withConnections)),
);

it.effect(
  "space.act works end to end through AvalonAsks, AvalonChatService.act, AvalonAskBlocks and SqlSpaceStore",
  () =>
    Effect.gen(function* () {
      const seeded = yield* seed();
      const { asks, chat } = seeded;
      const store = yield* SpaceRecords.SpaceRecords;
      const services = yield* Effect.context<
        | SpaceRecords.SpaceRecords
        | SqlClient.SqlClient
        | AvalonIdentity
        | typeof AvalonConnections
        | AvalonChatHub
        | AvalonChatRepository
        | AvalonChatService
        | AvalonEventQueue
      >();
      // Bind choice answers with SpaceRecords in scope, matching avalon/layer.ts.
      yield* chat.attachChoiceAnswers((input) =>
        input.plan === undefined
          ? Effect.undefined
          : Effect.flatMap(Effect.succeed(input.plan), (plan) =>
              runTap(CATALOGUE.get("space.act")!, plan, {
                tap: {
                  orgId: input.orgId,
                  widget: input.widget,
                  personId: input.personId,
                  memberId: input.memberId,
                  now: input.now,
                },
                chat,
                owner: input.personId === rhea.personId || input.personId === meera.personId,
                draws: "draw" in plan ? [plan.draw] : [],
                answering: [input.widget.widgetId],
              }),
            ).pipe(Effect.provide(services)),
      );
      const lead = yield* askTurn("Propose a Space act", seeded.direct.chatId, rhea);
      const env: Env = { ...seeded, lead };
      const { ready } = yield* FIXTURES["space.act"](env);
      const prepared = yield* prepare("space.act", ready.input, ready.ctx);
      const opened = yield* asks.open({
        source: "agent",
        orgId,
        agentId,
        wakeupId: lead.wakeupId,
        askerChatId: seeded.direct.chatId,
        to: rhea.personId,
        about: [],
        clientId: "space-act-e2e",
        question: "Approve order Paper stock?",
        options: [{ label: prepared.button }, { label: "Not now" }],
        blocks: {
          v: AVALON_ASK_BLOCKS_VERSION,
          show: [...(prepared.show ?? [])],
          ask: [],
          buttons: [
            {
              id: "option-1",
              label: prepared.button,
              line: prepared.line,
              main: true,
              does: { action: "space.act" },
            },
            { id: "option-2", label: "Not now", does: "answer" },
          ],
        },
        plans: [{ plan: prepared.plan, label: prepared.button, line: prepared.line }],
      });
      const { widget } = yield* chat.readAsk([rhea], opened.askId);
      const blocks = decodeAvalonAskBlocks(decodeCard(widget.state).blocks)!;
      assert.isAbove(blocks.show.length, 0);
      const table = blocks.show.find((b) => b.type === "table");
      assert.isDefined(table);
      if (table !== undefined && "rows" in table) {
        assert.deepStrictEqual(table.rows[0], { label: "Stage", was: "Draft", value: "Approved" });
      }
      // Rhea taps once: applies to real SQLite SpaceStore and records agent in history.
      yield* chat.act([rhea], {
        widgetId: widget.widgetId,
        revision: widget.revision,
        actionId: "choose",
        value: "option-1",
        clientActionId: "space-act-tap-1",
      });
      // Tapping a second time is rejected as already answered -> acts once.
      const second = yield* chat
        .act([rhea], {
          widgetId: widget.widgetId,
          revision: widget.revision,
          actionId: "choose",
          value: "option-1",
          clientActionId: "space-act-tap-2",
        })
        .pipe(Effect.flip);
      assert.propertyVal(second, "reason", "widget_changed");
      const orderId = ready.input.commands[0]!.id;
      const rheaWho = yield* store.who(orgId, { id: rhea.personId, owner: true });
      const row = yield* store.record(orgId, rheaWho, orderId);
      assert.strictEqual(row?.stage, "approved");
      const hist = yield* store.history(orgId, rheaWho, orderId);
      const tapEntry = (hist ?? []).filter(
        (h) => h.via === actCardVia(lead.wakeupId, agentId, "Finance"),
      );
      assert.lengthOf(tapEntry, 1);
      assert.strictEqual(tapEntry[0]?.by, rhea.personId);
    }).pipe(tidewater, Effect.provide(withConnections)),
);
