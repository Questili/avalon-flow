import { assert, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type { FromClientEncoded, FromServerEncoded } from "effect/rpc/RpcMessage";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import type * as RpcServer from "effect/rpc/RpcServer";
import * as TestClock from "effect/testing/TestClock";
import type { SimRule } from "../types.ts";
import { SimClock } from "./clock.ts";
import { interpose } from "./protocol.ts";
import { Simulator } from "./state.ts";
import type { SynthPlug } from "./synth-plug.ts";

const make = Effect.fnUntraced(function* (action: SimRule["action"], generate?: SynthPlug) {
  const incoming: Array<FromClientEncoded> = [];
  const outgoing: Array<FromServerEncoded> = [];
  const exit = yield* Deferred.make<FromServerEncoded>();
  let receive!: (client: number, request: FromClientEncoded) => Effect.Effect<void>;
  const protocol: RpcServer.Protocol["Service"] = {
    run: (callback) => {
      receive = callback;
      return Effect.never;
    },
    send: (_client, frame) =>
      Effect.sync(() => {
        outgoing.push(frame);
      }).pipe(
        Effect.andThen(frame._tag === "Exit" ? Deferred.succeed(exit, frame) : Effect.void),
        Effect.asVoid,
      ),
    disconnects: yield* Queue.make<number>(),
    end: () => Effect.void,
    clientIds: Effect.succeed(new Set([1])),
    initialMessage: Effect.succeedNone,
    supportsAck: true,
    supportsNotifications: true,
    supportsSpanPropagation: true,
    supportsTransferables: false,
    codecFor: RpcSerialization.json.codecFor,
  };
  const clock = yield* Clock.Clock;
  const sim = new Simulator("test", new SimClock(clock.currentTimeMillisUnsafe));
  sim.rules.replace([{ id: "test", match: { method: "kin.work.*" }, action }]);
  const wrapped = yield* interpose(
    Effect.succeed({
      protocol,
      httpEffect: Effect.succeed(HttpServerResponse.empty()),
    }),
    sim,
    ["test-person"],
    generate,
  ).pipe(Effect.provide(RpcSerialization.layerJson));
  yield* Effect.forkChild(
    wrapped.protocol.run((_client, frame) =>
      Effect.sync(() => {
        incoming.push(frame);
      }),
    ),
  );
  return {
    sim,
    exit,
    incoming,
    outgoing,
    request: (tag: string) =>
      receive(1, { _tag: "Request", id: "x", tag, payload: {}, headers: [] }),
    send: (frame: FromServerEncoded) => wrapped.protocol.send(1, frame),
    ack: () => receive(1, { _tag: "Ack", requestId: "x" }),
    interrupt: () => receive(1, { _tag: "Interrupt", requestId: "x" }),
  };
});

const done = { _tag: "Exit", requestId: "x", exit: { _tag: "Success", value: null } } as const;

it.effect("splits paced batches, scales the gap, and forwards only the final acknowledgement", () =>
  Effect.gen(function* () {
    const lane = yield* make({ kind: "pace", itemMs: 20 });
    lane.sim.setScale(0.5);
    yield* lane.request("kin.work.subscribe");
    const blocked = yield* Effect.forkChild(
      lane.send({ _tag: "Chunk", requestId: "x", values: ["one", "two"] }),
    );
    yield* TestClock.adjust(39);
    assert.deepStrictEqual(lane.outgoing, [{ _tag: "Chunk", requestId: "x", values: ["one"] }]);
    yield* lane.ack();
    assert.deepStrictEqual(
      lane.incoming.map(({ _tag }) => _tag),
      ["Request"],
    );
    yield* TestClock.adjust(1);
    yield* Fiber.join(blocked);
    assert.deepStrictEqual(lane.outgoing[1], { _tag: "Chunk", requestId: "x", values: ["two"] });
    yield* lane.ack();
    assert.deepStrictEqual(
      lane.incoming.map(({ _tag }) => _tag),
      ["Request", "Ack"],
    );
  }),
);

it.effect("pauses and resumes an in-flight delay, and cancels one while paused", () =>
  Effect.gen(function* () {
    const lane = yield* make({ kind: "delay", ms: 100 });
    yield* lane.request("kin.work.list");
    const delayed = yield* Effect.forkChild(lane.send(done));
    yield* TestClock.adjust(25);
    lane.sim.setScale(0);
    yield* TestClock.adjust(10_000);
    assert.deepStrictEqual(lane.outgoing, []);
    lane.sim.setScale(0.5);
    yield* TestClock.adjust(149);
    assert.deepStrictEqual(lane.outgoing, []);
    yield* TestClock.adjust(1);
    yield* Fiber.join(delayed);
    assert.deepStrictEqual(lane.outgoing, [done]);
    lane.sim.setScale(0);
    yield* lane.request("kin.work.list");
    const again = yield* Effect.forkChild(lane.send(done));
    yield* lane.interrupt();
    yield* Fiber.join(again);
    assert.deepStrictEqual(lane.outgoing, [done]);
  }),
);

it.effect(
  "cuts a stream partway through a batch, cancels the handler, and suppresses its terminal frame",
  () =>
    Effect.gen(function* () {
      const lane = yield* make({ kind: "cut", afterItems: 2 });
      yield* lane.request("kin.work.subscribe");
      yield* lane.send({ _tag: "Chunk", requestId: "x", values: [1, 2, 3] });
      yield* lane.send(done);
      assert.deepStrictEqual(lane.outgoing, [
        { _tag: "Chunk", requestId: "x", values: [1, 2] },
        done,
      ]);
      assert.deepStrictEqual(
        lane.incoming.map(({ _tag }) => _tag),
        ["Request", "Interrupt"],
      );
    }),
);

it.effect("replaces unary or stream replies without forwarding the request", () =>
  Effect.gen(function* () {
    const lane = yield* make({ kind: "replace", value: [1, 2], end: true });
    yield* lane.request("kin.work.subscribe");
    yield* lane.request("kin.work.list");
    assert.deepStrictEqual(lane.outgoing, [
      { _tag: "Chunk", requestId: "x", values: [1, 2] },
      done,
      { ...done, exit: { _tag: "Success", value: [1, 2] } },
    ]);
    assert.deepStrictEqual(lane.incoming, []);
  }),
);

it.effect("sends generated schema answers as a stream without calling the live handler", () =>
  Effect.gen(function* () {
    const lane = yield* make(
      { kind: "synth", profile: "empty", end: true },
      async (method, payload, profile, stream) => {
        assert.strictEqual(method, "kin.work.subscribe");
        assert.deepStrictEqual(payload, {});
        assert.strictEqual(profile, "empty");
        assert.isTrue(stream);
        return [{ _tag: "changed", seq: 0 }];
      },
    );
    yield* lane.request("kin.work.subscribe");
    assert.deepStrictEqual(yield* Deferred.await(lane.exit), done);
    assert.deepStrictEqual(lane.outgoing, [
      { _tag: "Chunk", requestId: "x", values: [{ _tag: "changed", seq: 0 }] },
      done,
    ]);
    assert.deepStrictEqual(lane.incoming, []);
  }),
);

it.effect("keeps replacement open by default, then cancels without forwarding", () =>
  Effect.gen(function* () {
    const lane = yield* make({ kind: "replace", value: [1, 2] });
    yield* lane.request("kin.work.subscribe");
    yield* TestClock.adjust(100);
    assert.deepStrictEqual(lane.outgoing, [{ _tag: "Chunk", requestId: "x", values: [1, 2] }]);
    yield* lane.interrupt();
    yield* TestClock.adjust(100);
    assert.deepStrictEqual(lane.incoming, []);
    assert.strictEqual(lane.outgoing.length, 1);
  }),
);

it.effect("caps live items, paces each then sends a delayed declared failure and interrupts", () =>
  Effect.gen(function* () {
    const error = { _tag: "KinChatError", reason: "unavailable", message: "fixture" };
    const lane = yield* make({ kind: "fail", error, afterItems: 2, afterMs: 50, itemMs: 20 });
    yield* lane.request("kin.work.subscribe");
    const send = yield* Effect.forkChild(
      lane.send({
        _tag: "Chunk",
        requestId: "x",
        values: [1, 2, 3],
      }),
    );
    yield* TestClock.adjust(19);
    assert.deepStrictEqual(lane.outgoing, [{ _tag: "Chunk", requestId: "x", values: [1] }]);
    yield* TestClock.adjust(1);
    assert.deepStrictEqual(lane.outgoing[1], { _tag: "Chunk", requestId: "x", values: [2] });
    yield* TestClock.adjust(49);
    assert.strictEqual(lane.outgoing.length, 2);
    yield* TestClock.adjust(1);
    yield* Fiber.join(send);
    yield* lane.send(done);
    assert.deepStrictEqual(lane.outgoing.at(-1), {
      _tag: "Exit",
      requestId: "x",
      exit: { _tag: "Failure", cause: [{ _tag: "Fail", error }] },
    });
    assert.deepStrictEqual(
      lane.incoming.map(({ _tag }) => _tag),
      ["Request", "Interrupt"],
    );
  }),
);
