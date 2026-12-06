import { assert, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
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

const make = Effect.fnUntraced(function* (action: SimRule["action"]) {
  const incoming: Array<FromClientEncoded> = [];
  const outgoing: Array<FromServerEncoded> = [];
  let receive!: (client: number, request: FromClientEncoded) => Effect.Effect<void>;
  const protocol: RpcServer.Protocol["Service"] = {
    run: (callback) => {
      receive = callback;
      return Effect.never;
    },
    send: (_client, frame) =>
      Effect.sync(() => {
        outgoing.push(frame);
      }),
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
    const lane = yield* make({ kind: "replace", value: [1, 2] });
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
