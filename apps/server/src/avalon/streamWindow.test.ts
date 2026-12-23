import { AVALON_STREAM_METHODS } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import { RpcSerialization, type RpcServer } from "effect/rpc";
import { withOutputWindow } from "../terminal/OutputProtocol.ts";

it.effect.each([
  { tag: "avalon.files.subscribe", synthetic: true },
  { tag: "avalon.open.subscribe", synthetic: true },
  { tag: "avalon.push.watch", synthetic: false },
])("$tag uses synthetic acks: $synthetic", ({ tag, synthetic }) =>
  Effect.gen(function* () {
    const received: string[] = [];
    const ready = yield* Deferred.make<Parameters<RpcServer.Protocol["Service"]["run"]>[0]>();
    const protocol = withOutputWindow({
      clientIds: Effect.succeed(new Set([0])),
      disconnects: yield* Queue.unbounded<number>(),
      send: () => Effect.void,
      end: () => Effect.void,
      initialMessage: Effect.succeedNone,
      supportsAck: true,
      supportsTransferables: false,
      supportsSpanPropagation: false,
      supportsNotifications: true,
      codecFor: RpcSerialization.json.codecFor,
      run: (receive) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(ready, receive);
          return yield* Effect.never;
        }),
    });
    yield* protocol
      .run((_clientId, message) => Effect.sync(() => void received.push(message._tag)))
      .pipe(Effect.forkScoped);
    const receive = yield* Deferred.await(ready);
    yield* receive(0, { _tag: "Request", id: "1", tag, payload: {}, headers: [] });
    yield* protocol.send(0, { _tag: "Chunk", requestId: "1", values: ["update"] });
    const beforeClientAck = [...received];
    yield* receive(0, { _tag: "Ack", requestId: "1" });
    assert.deepEqual(
      [beforeClientAck, received],
      [synthetic ? ["Request", "Ack"] : ["Request"], ["Request", "Ack"]],
    );
  }),
);

// A new stream must be placed on purpose: a heartbeat here would never see a real client ack.
it("windows exactly the streams nothing paces by acks", () => {
  assert.deepEqual([...AVALON_STREAM_METHODS].sort(), [
    "avalon.chat.subscribe",
    "avalon.chats.subscribe",
    "avalon.engine.build.watch",
    "avalon.engine.check",
    "avalon.engine.live",
    "avalon.files.subscribe",
    "avalon.money.subscribe",
    "avalon.open.subscribe",
    "avalon.pulse.subscribe",
    "avalon.push.desktopNotices",
    "avalon.refreshes.subscribe",
    "avalon.spaces.subscribe",
    "avalon.ui.subscribe",
    "avalon.work.subscribe",
  ]);
});
