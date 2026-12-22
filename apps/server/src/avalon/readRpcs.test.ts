import { layerAvalonAuthTest, pairSession } from "./auth/ProofKeySessions.testkit.ts";
import { assert, it } from "@effect/vitest";
import {
  AuthAvalonChatScope,
  AuthSessionId,
  AuthStandardClientScopes,
  type EnvironmentAuthorizationError,
  type AvalonChatError,
  AvalonAgentId,
  type AvalonAskId,
  AvalonPersonId,
  type AvalonRpcs,
  type AvalonWorkEvent,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Rpc from "effect/rpc/Rpc";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";
import type * as Tracer from "effect/Tracer";

import * as Chat from "./chat/layer.ts";
import { AvalonChatService } from "./chat/AvalonChatService.ts";
import { AvalonIdentity } from "./chat/AvalonIdentity.ts";
import * as Avalon from "./layer.ts";
import { avalonHostDependencies } from "./lead/layer.testkit.ts";
import { AVALON_READ_RPCS, type AvalonReadRpc } from "./readRpcs.ts";
import { makeAvalonHandlers } from "./rpcHandlers.ts";
import * as AvalonPulse from "./pulse/AvalonPulse.ts";

// A file database with real auth + SessionStore, so the WAL reader pool runs as on a host.
const database = layerAvalonAuthTest("avalon-read-rpcs-");
const root = Avalon.layer.pipe(
  Layer.provideMerge(avalonHostDependencies),
  Layer.provideMerge(Chat.layer),
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(database),
);

const ownerSession = {
  sessionId: AuthSessionId.make("owner-session"),
  subject: "browser",
  method: "browser-session-cookie" as const,
  scopes: AuthStandardClientScopes,
};
const memberId = AvalonPersonId.make("zoya");
const memberSession = {
  sessionId: AuthSessionId.make("zoya-session"),
  subject: "zoya",
  method: "browser-session-cookie" as const,
  scopes: [AuthAvalonChatScope],
};

type AvalonRpc = (typeof AvalonRpcs)[number];
type Refusal = EnvironmentAuthorizationError | AvalonChatError;
type Handlers = Effect.Success<ReturnType<typeof makeAvalonHandlers>>;
/** Handlers ignore the RPC server's options, so a case passes its payload alone. */
const call = (handlers: Handlers, tag: string, payload: unknown): unknown =>
  Reflect.apply(handlers[tag as keyof Handlers], undefined, [payload]);

/** Where each statement ran: its own acquisition, or the transaction's it ran in. */
const connectionOf = (span: Tracer.AnySpan): unknown => {
  for (let at: Option.Option<Tracer.AnySpan> = Option.some(span); Option.isSome(at);) {
    if (at.value._tag !== "Span") return undefined;
    const seen = at.value.attributes.get("db.connection");
    if (seen !== undefined) return seen;
    at = at.value.parent;
  }
  return undefined;
};

/** Records each statement run where it is provided, and where it ran. */
const recorder = () => {
  const ran: Array<{ readonly sql: string; readonly span: Tracer.Span }> = [];
  const transformer: Statement.Transformer = (statement, _sql, _fiber, span) =>
    Effect.sync(() => {
      ran.push({ sql: statement.compile()[0].replace(/\s+/g, " ").slice(0, 80), span });
      return statement;
    });
  return {
    transformer,
    /** In order, with `reader`, `writer`, or undefined for neither. */
    ran: () => ran.map((one) => ({ sql: one.sql, on: connectionOf(one.span) })),
  };
};

/** Runs `effect`, then names every statement it ran that did not run on a reader. */
const onWriter = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const { transformer, ran } = recorder();
    const value = yield* effect.pipe(
      Effect.provideService(Statement.CurrentTransformer, transformer),
      Effect.provideService(Statement.SpanPropagationEnabled, true),
    );
    assert.isAbove(ran().length, 0);
    return { value, writer: ran().flatMap((one) => (one.on === "reader" ? [] : [one.sql])) };
  });

const seed = Effect.gen(function* () {
  const avalon = yield* Avalon.AvalonServer;
  const services = Option.getOrThrow(avalon.services);
  const sql = yield* SqlClient.SqlClient;
  yield* pairSession(ownerSession.sessionId);
  const [owner] = yield* Context.get(services, AvalonIdentity).resolve(ownerSession);
  assert.isDefined(owner);
  const { orgId } = owner;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${memberId}, ${orgId}, 'zoya', 'Zoya', '2026-01-01T00:00:00.000Z', 'member')`;
  yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
    VALUES (${memberSession.sessionId}, ${orgId}, ${memberId}, 0)`;
  // A lead of the owner's, so `avalon.leads.list` reads past its empty-list return.
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES ('growth', ${orgId}, 'Growth', 'lead', ${owner.personId}, '2026-01-01T00:00:00.000Z')`;
  const { chatId } = yield* Context.get(services, AvalonChatService).createDirect(owner, {
    orgId,
    agentId: AvalonAgentId.make("growth"),
  });
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
      worker_projects_json, owner_chat_id)
    VALUES ('growth', ${orgId}, 'Growth', 0, '{"instanceId":"codex","model":"gpt-5.1"}', '[]',
      ${chatId})`;
  const handlers = yield* makeAvalonHandlers(ownerSession);
  const create = (title: string) =>
    call(handlers, "avalon.work.create", {
      orgId,
      clientRequestId: `read-rpcs:${title}`,
      title,
    }) as Effect.Effect<{ readonly key: string; readonly rev: number }, Refusal>;
  const mine = yield* create("Invented: book the venue");
  const theirs = yield* create("Invented: send the floor plan");
  yield* call(handlers, "avalon.work.assign", {
    orgId,
    key: theirs.key,
    to: { _tag: "person", personId: memberId },
  }) as Effect.Effect<unknown, Refusal>;
  return {
    orgId,
    mine,
    owner: handlers,
    member: yield* makeAvalonHandlers(memberSession),
  };
});

type Payload<Tag extends AvalonReadRpc> = Rpc.Payload<Extract<AvalonRpc, { readonly _tag: Tag }>>;
/** One case per routed method: what a screen asks, and whether a teammate may ask it too. */
const cases = (
  orgId: Payload<"avalon.work.summary">["orgId"],
): { readonly [Tag in AvalonReadRpc]: { payload: Payload<Tag>; member: boolean } } => ({
  "avalon.work.summary": { payload: { orgId }, member: true },
  "avalon.work.list": { payload: { orgId, open: true, acceptCompactRows: true }, member: true },
  "avalon.work.subscribe": { payload: { orgId, acceptRows: true }, member: true },
  "avalon.pulse.read": { payload: { orgId, includeHandled: true, limit: 8 }, member: true },
  "avalon.pulse.subscribe": { payload: { orgId, includeHandled: true, limit: 8 }, member: true },
  "avalon.people.list": { payload: { orgId }, member: true },
  "avalon.access.me": { payload: { orgId }, member: true },
  "avalon.money.subscribe": {
    payload: {
      orgId,
      parts: ["summary", "cash", "outlook", "budgets", "receipts", "goals", "lists"],
    },
    member: false,
  },
  "avalon.work.money": { payload: { orgId, upcomingRows: false }, member: false },
  "avalon.work.cash": { payload: { orgId }, member: false },
  "avalon.work.outlook": { payload: { orgId }, member: false },
  "avalon.work.budgets": { payload: { orgId }, member: false },
  "avalon.work.receipts": { payload: { orgId }, member: false },
  "avalon.work.lists": { payload: { orgId }, member: false },
  "avalon.refreshes.subscribe": { payload: { orgId }, member: true },
  "avalon.org.get": { payload: { orgId }, member: true },
  "avalon.leads.list": { payload: { orgId }, member: true },
  "avalon.host.statusList": { payload: { orgId }, member: false },
  "avalon.asks.get": { payload: { askId: "ASK-999" satisfies AvalonAskId }, member: true },
});

/** An answer, or a stream's first frame. */
const firstAnswer = (tag: string, result: unknown) =>
  tag.endsWith(".subscribe")
    ? Stream.runHead(result as Stream.Stream<unknown, Refusal>).pipe(Effect.map(Option.getOrThrow))
    : (result as Effect.Effect<unknown, Refusal>);

// Live: the reader pool is worker threads, and a stream's first frame waits out its batch window.
it.live("serves every routed method on a reader, for the owner and a teammate", () =>
  Effect.gen(function* () {
    const { orgId, owner, member } = yield* seed;
    assert.sameMembers([...AVALON_READ_RPCS], Object.keys(cases(orgId)));
    const onWriterBy: Record<string, ReadonlyArray<string>> = {};
    for (const [tag, one] of Object.entries(cases(orgId))) {
      const asking = one.member ? { owner, member } : { owner };
      for (const [who, handlers] of Object.entries(asking)) {
        const read = firstAnswer(tag, call(handlers, tag, one.payload));
        const { writer, value } = yield* onWriter(
          tag === "avalon.asks.get"
            ? read.pipe(
                Effect.match({
                  onFailure: (error) => error,
                  onSuccess: () => assert.fail("The fixture has no ask at this id"),
                }),
              )
            : read,
        );
        if (tag === "avalon.asks.get") assert.propertyVal(value, "reason", "not_found");
        if (writer.length > 0) onWriterBy[`${who} ${tag}`] = writer;
      }
    }
    assert.deepStrictEqual(onWriterBy, {});

    const sql = yield* SqlClient.SqlClient;
    const hits = sql`SELECT rule, attempted, place, person_id, detail FROM avalon_gate_hits ORDER BY rowid`;
    assert.isEmpty(yield* hits);
    const ownerOnly = [
      "avalon.work.cash",
      "avalon.money.subscribe",
      "avalon.host.statusList",
    ] as const;
    for (const tag of ownerOnly) {
      const denied = firstAnswer(tag, call(member, tag, cases(orgId)[tag].payload));
      const refusal = yield* Effect.match(denied, {
        onFailure: (error) => error,
        onSuccess: () => assert.fail("Expected a role refusal"),
      });
      assert.include(refusal, { message: "Only an owner can do that." });
    }
    assert.deepStrictEqual(
      yield* hits,
      ownerOnly.map((attempted) => ({
        rule: "role",
        attempted,
        place: "member",
        person_id: memberId,
        detail: "owner_level",
      })),
    );

    // The tick senses on a reader before its transaction; the transaction stays on the writer.
    const { transformer, ran } = recorder();
    yield* AvalonPulse.tick(orgId, yield* Clock.currentTimeMillis).pipe(
      Effect.provideService(Statement.CurrentTransformer, transformer),
      Effect.provideService(Statement.SpanPropagationEnabled, true),
    );
    const firstWrite = ran().findIndex((one) => one.on !== "reader");
    assert.isAbove(firstWrite, 0);
    assert.isTrue(
      ran()
        .slice(firstWrite)
        .every((one) => one.on !== "reader"),
    );
  }).pipe(Effect.provide(root)),
);

it.live("a screen reads its own write at once, and the row stream sends each change in order", () =>
  Effect.gen(function* () {
    const { orgId, owner, mine } = yield* seed;
    const update = (rev: number, title: string) =>
      call(owner, "avalon.work.update", { orgId, key: mine.key, rev, title }) as Effect.Effect<
        { readonly rev: number },
        Refusal
      >;
    const list = call(owner, "avalon.work.list", {
      orgId,
      open: true,
      acceptCompactRows: true,
    }) as Effect.Effect<{ readonly rows?: ReadonlyArray<{ key: string; title: string }> }, Refusal>;
    let rev = mine.rev;
    for (const round of [1, 2, 3, 4, 5]) {
      const title = `Invented: book the venue, take ${round}`;
      rev = (yield* update(rev, title)).rev;
      const read = yield* onWriter(list);
      assert.deepStrictEqual(read.writer, []);
      assert.strictEqual(read.value.rows?.find((row) => row.key === mine.key)?.title, title);
    }

    const { transformer, ran } = recorder();
    const rows = (
      call(owner, "avalon.work.subscribe", { orgId, acceptRows: true }) as Stream.Stream<
        AvalonWorkEvent,
        Refusal
      >
    ).pipe(
      Stream.provideService(Statement.CurrentTransformer, transformer),
      Stream.provideService(Statement.SpanPropagationEnabled, true),
    );
    const pull = yield* Stream.toPull(rows);
    const titleOf = (event: AvalonWorkEvent) =>
      event._tag === "upsert" && event.record.key === mine.key ? event.record.title : undefined;
    const heard: Array<string> = [];
    const until = Effect.fn("test.until")(function* (title: string) {
      while (!heard.includes(title))
        for (const event of yield* pull) {
          const seen = titleOf(event);
          if (seen !== undefined) heard.push(seen);
        }
    });
    yield* pull;
    rev = (yield* update(rev, "Invented: first change")).rev;
    yield* until("Invented: first change");
    rev = (yield* update(rev, "Invented: second change")).rev;
    yield* until("Invented: second change");
    assert.deepStrictEqual(heard, ["Invented: first change", "Invented: second change"]);
    assert.deepStrictEqual(
      ran().filter((one) => one.on !== "reader"),
      [],
    );
  }).pipe(Effect.scoped, Effect.provide(root)),
);

it.live(
  "a removed person or revoked session is refused on the very next read-only resolve and RPC",
  () =>
    Effect.gen(function* () {
      const { orgId, member } = yield* seed;
      const avalon = yield* Avalon.AvalonServer;
      const services = Option.getOrThrow(avalon.services);
      const identity = Context.get(services, AvalonIdentity);
      const sql = yield* SqlClient.SqlClient;

      // Confirm member resolves on a WAL reader and passes avalon.people.list + avalon.access.me.
      const before = yield* onWriter(identity.resolve(memberSession));
      assert.deepStrictEqual(before.writer, []);
      assert.lengthOf(before.value, 1);

      // Access change on the writer is seen on the very next read-only avalon.access.me.
      yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE org_id = ${orgId} AND person_id = ${memberId}`;
      const promoted = yield* onWriter(
        call(member, "avalon.access.me", { orgId }) as Effect.Effect<
          { readonly access: string },
          Refusal
        >,
      );
      assert.deepStrictEqual(promoted.writer, []);
      assert.strictEqual(promoted.value.access, "co_owner");

      // Demote back to member and verify immediate visibility on the reader.
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE org_id = ${orgId} AND person_id = ${memberId}`;
      const demoted = yield* onWriter(
        call(member, "avalon.access.me", { orgId }) as Effect.Effect<
          { readonly access: string },
          Refusal
        >,
      );
      assert.deepStrictEqual(demoted.writer, []);
      assert.strictEqual(demoted.value.access, "member");

      // Removing the person on the writer refuses the very next resolve and read RPC on the reader.
      yield* sql`UPDATE avalon_people SET removed_at = '2026-01-02T00:00:00.000Z'
      WHERE org_id = ${orgId} AND person_id = ${memberId}`;
      const afterRemove = yield* onWriter(identity.resolve(memberSession));
      assert.deepStrictEqual(afterRemove.writer, []);
      assert.deepStrictEqual(afterRemove.value, []);
      const refusedList = yield* Effect.match(
        call(member, "avalon.people.list", { orgId }) as Effect.Effect<unknown, Refusal>,
        {
          onFailure: (e) => e,
          onSuccess: () => assert.fail("Expected refusal for removed person"),
        },
      );
      assert.include(refusedList, { reason: "not_allowed" });

      // Re-add and revoke the session itself: refused on the very next reader resolve.
      yield* sql`UPDATE avalon_people SET removed_at = NULL WHERE org_id = ${orgId} AND person_id = ${memberId}`;
      yield* sql`UPDATE avalon_session_bindings SET revoked_at = 123 WHERE org_id = ${orgId} AND session_id = ${memberSession.sessionId}`;
      const afterRevoke = yield* onWriter(identity.resolve(memberSession));
      assert.deepStrictEqual(afterRevoke.writer, []);
      assert.deepStrictEqual(afterRevoke.value, []);
    }).pipe(Effect.provide(root)),
);
