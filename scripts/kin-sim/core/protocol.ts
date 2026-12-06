import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Latch from "effect/Latch";
import * as Semaphore from "effect/Semaphore";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type {
  FromClientEncoded,
  RequestEncoded,
  ResponseChunkEncoded,
  ResponseExitEncoded,
  FromServerEncoded,
} from "effect/rpc/RpcMessage";
import { isStreamSchema } from "effect/rpc/RpcSchema";
import type * as RpcServer from "effect/rpc/RpcServer";
import { makeSynthPlug, type SynthPlug } from "./synth-plug.ts";
import type { TapeResponse } from "./tape.ts";
import { rpcMethods } from "./methods.ts";
import { installSocketSilence } from "./socket-silence.ts";
import { delayFor } from "./rules.ts";
import { matchesInjection, type Simulator } from "./state.ts";
import type { SimRule, SimState } from "../types.ts";

export type WebSocketFactory = typeof RpcServer.makeProtocolWithHttpEffectWebsocket;
type Protocol = RpcServer.Protocol["Service"];
type Action = SimRule["action"];
type Connection = SimState["connections"][number];

const failure = (reason: { _tag: "Fail"; error: unknown } | { _tag: "Die"; defect: unknown }) =>
  ({ _tag: "Failure", cause: [reason] }) as const;
const encodeFrame = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const success = (value: unknown) => ({ _tag: "Success", value }) as const;

const newRequest = (
  client: number,
  request: RequestEncoded,
  action: Action | undefined,
  delay: number,
) => {
  const rpc = rpcMethods.get(request.tag);
  return {
    client,
    request,
    action,
    delay,
    stream: rpc !== undefined && isStreamSchema(rpc.successSchema),
    began: performance.now(),
    semaphore: Semaphore.makeUnsafe(1),
    cancel: Latch.makeUnsafe(false),
    ackAvailable: Latch.makeUnsafe(true),
    acks: [] as Array<boolean | "drop">,
    items: 0,
    forwarded: false,
    acceptsInjection: false,
    ended: false,
    awaitingDrop: false,
  };
};
type Pending = ReturnType<typeof newRequest>;

export const interpose = (
  factory: WebSocketFactory,
  sim: Simulator,
  people: ReadonlyArray<string>,
  generate: SynthPlug = makeSynthPlug(),
  surface?: string,
): WebSocketFactory =>
  Effect.map(factory, ({ protocol, httpEffect }) => {
    // Effect creates this protocol once per authenticated upgrade, not once per host.
    const pending = new Map<string, Pending>();
    const replayScope = Scope.makeUnsafe();
    let connection: Connection | undefined;
    let forward: Parameters<Protocol["run"]>[0];

    const metadata = ({ request }: Pending) => ({
      ...(connection === undefined ? {} : { conn: connection.conn, person: connection.person }),
      id: String(request.id),
      method: request.tag,
    });

    const wireSend = (active: Pending, frame: FromServerEncoded, observe: () => void) =>
      Effect.suspend(() => {
        const action = active.action;
        const delay =
          action?.kind === "bandwidth"
            ? (Buffer.byteLength(encodeFrame(frame)) * 1000) / action.bytesPerSecond
            : 0;
        return wait(active, delay).pipe(
          Effect.andThen(() => {
            if (active.cancel.isOpen()) return Effect.void;
            observe();
            return protocol.send(active.client, frame);
          }),
        );
      });

    const finish = (active: Pending, exit: ResponseExitEncoded["exit"]) =>
      Effect.suspend(() => {
        if (active.ended || active.cancel.isOpen()) return Effect.void;
        active.ended = true;
        if (active.request.isNotification) return Effect.void;
        return wireSend(active, { _tag: "Exit", requestId: active.request.id, exit }, () =>
          sim.emit({
            ...metadata(active),
            kind: "exit",
            payload: exit,
            ok: exit._tag === "Success",
            ms: Math.round(performance.now() - active.began),
          }),
        );
      });

    const sendItems = (
      active: Pending,
      values: ResponseChunkEncoded["values"],
      ack: boolean | "drop",
    ) =>
      Effect.suspend(() => {
        if (active.ended || active.cancel.isOpen()) return Effect.void;
        active.acks.push(ack);
        if (active.acks.length >= 32) active.ackAvailable.closeUnsafe();
        active.items += values.length;
        return wireSend(active, { _tag: "Chunk", requestId: active.request.id, values }, () => {
          for (const item of values) sim.emit({ ...metadata(active), kind: "item", payload: item });
        });
      });

    const wait = (active: Pending, ms: number, pauseAtZero = false) =>
      ms <= 0 && !pauseAtZero
        ? Effect.void
        : Effect.raceFirst(sim.clock.wait(ms, pauseAtZero), active.cancel.await);

    const failAfter = (active: Pending, action: Extract<Action, { kind: "fail" }>) =>
      wait(active, action.afterMs ?? 0).pipe(
        Effect.andThen(finish(active, failure({ _tag: "Fail", error: action.error }))),
      );

    const sendCapped = Effect.fnUntraced(function* (
      active: Pending,
      values: ResponseChunkEncoded["values"],
      ack: boolean,
    ) {
      if (active.ended || active.cancel.isOpen()) return;
      const action = active.action;
      if (
        (action?.kind === "cut" || action?.kind === "drop" || action?.kind === "fail") &&
        action.afterItems !== undefined
      ) {
        const remaining = action.afterItems - active.items;
        if (values.length >= remaining) {
          const [first, ...rest] = values.slice(0, remaining);
          if (action.kind === "drop") {
            active.awaitingDrop = true;
            if (remaining > 0) yield* sendItems(active, [first, ...rest], "drop");
            active.ended = true;
            return;
          }
          if (remaining > 0) yield* sendItems(active, [first, ...rest], false);
          yield* action.kind === "fail" ? failAfter(active, action) : finish(active, success(null));
          if (!active.forwarded || active.cancel.isOpen()) return;
          return yield* forward(active.client, {
            _tag: "Interrupt",
            requestId: active.request.id,
          });
        }
      }
      yield* sendItems(active, values, ack);
    });

    const sendShapedChunk = Effect.fnUntraced(function* (
      active: Pending,
      frame: ResponseChunkEncoded,
    ) {
      const action = active.action;
      const itemMs = action?.kind === "pace" || action?.kind === "fail" ? action.itemMs : undefined;
      if (itemMs !== undefined) {
        yield* active.semaphore.withPermit(
          Effect.gen(function* () {
            for (const [index, item] of frame.values.entries()) {
              if (active.ended || active.cancel.isOpen()) return;
              if (active.items > 0) yield* wait(active, itemMs);
              yield* sendCapped(active, [item], index === frame.values.length - 1);
            }
          }),
        );
        return;
      }
      yield* active.semaphore.withPermit(sendCapped(active, frame.values, true));
    });

    const sendReplacement = Effect.fnUntraced(function* (
      active: Pending,
      value: unknown,
      end: boolean,
    ) {
      if (active.stream && !active.request.discard && !active.request.isNotification) {
        const items: ReadonlyArray<unknown> = Array.isArray(value) ? value : [value];
        const [first, ...rest] = items;
        yield* active.semaphore.withPermit(
          Effect.gen(function* () {
            active.acceptsInjection = !end;
            if (items.length > 0) yield* sendItems(active, [first, ...rest], false);
          }),
        );
        if (!end) return yield* active.cancel.await;
      }
      yield* finish(active, success(active.stream || active.request.discard ? null : value));
    });

    const replay = Effect.fnUntraced(function* (
      active: Pending,
      responses: ReadonlyArray<TapeResponse>,
    ) {
      let previous = 0;
      active.acceptsInjection = true;
      for (const frame of responses) {
        yield* wait(active, frame.t - previous, true);
        if (active.cancel.isOpen()) return;
        previous = frame.t;
        if (frame.kind === "exit") {
          return yield* active.semaphore.withPermit(finish(active, frame.exit));
        }
        if (active.request.discard || active.request.isNotification) continue;
        yield* Effect.raceFirst(active.ackAvailable.await, active.cancel.await);
        if (active.cancel.isOpen()) return;
        yield* active.semaphore.withPermit(sendItems(active, [frame.value], false));
      }
      // A live subscription normally had no exit at the end of the recording.
      if (!active.request.isNotification && !active.cancel.isOpen()) yield* active.cancel.await;
    });

    const simulated = (active: Pending, reply: Effect.Effect<void>) =>
      reply.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            const id = String(active.request.id);
            if (pending.get(id) === active) pending.delete(id);
          }),
        ),
        Effect.forkIn(replayScope),
        Effect.asVoid,
      );

    const begin = (client: number, request: RequestEncoded): Effect.Effect<void> =>
      Effect.suspend(() => {
        const id = String(request.id);
        if (pending.has(id)) return forward(client, request);
        const match = sim.rules.take(request.tag, people, request.payload);
        const action = match?.rule.action;
        const delay =
          action?.kind === "delay" && match !== undefined
            ? delayFor(action.ms, action.jitterMs ?? 0, match.rule.id, match.hit)
            : 0;
        const active = newRequest(client, request, action, delay);
        if (!request.isNotification) pending.set(id, active);
        sim.emit({ ...metadata(active), kind: "request", payload: request.payload });
        if (match !== undefined) {
          sim.emit({
            ...metadata(active),
            kind: "rule",
            rule: match.rule.id,
            hit: match.hit,
            note: match.rule.action.kind,
          });
        }

        let reply: Effect.Effect<void> | undefined;
        if (action?.kind === "fail" && !(active.stream && (action.afterItems ?? 0) > 0)) {
          return simulated(active, failAfter(active, action));
        } else if (action?.kind === "defect") {
          reply = finish(active, failure({ _tag: "Die", defect: action.message }));
        } else if (action?.kind === "hang") {
          return Effect.void;
        } else if (action?.kind === "tape") {
          try {
            const frames = sim.tape.take(people[0], request.tag, request.payload);
            if (frames === undefined) throw new Error(`No taped request matches ${request.tag}`);
            return simulated(active, replay(active, frames));
          } catch (error) {
            const defect = error instanceof Error ? error.message : String(error);
            reply = finish(active, failure({ _tag: "Die", defect }));
          }
        } else if (action?.kind === "synth") {
          const reply = Effect.tryPromise({
            try: () =>
              generate(
                request.tag,
                request.payload,
                action.profile,
                active.stream && action.profile !== "each-error",
                action.errorIndex ?? match!.hit - 1,
              ),
            catch: (error) => (error instanceof Error ? error.message : String(error)),
          }).pipe(
            Effect.matchEffect({
              onSuccess: (value) =>
                action.profile === "each-error"
                  ? finish(active, failure({ _tag: "Fail", error: value }))
                  : sendReplacement(active, value, action.end === true),
              onFailure: (defect) => finish(active, failure({ _tag: "Die", defect })),
            }),
          );
          return simulated(active, Effect.raceFirst(reply, active.cancel.await));
        } else if (action?.kind === "replace" || action?.kind === "malformed") {
          const replacement = sendReplacement(active, action.value, action.end === true);
          return active.stream && action.end !== true
            ? simulated(active, replacement)
            : replacement.pipe(Effect.ensuring(Effect.sync(() => pending.delete(id))));
        } else if (action?.kind === "drop" && active.stream && action.afterItems === 0) {
          if (connection !== undefined) sim.drop(connection.conn);
          return Effect.void;
        } else if (action?.kind === "cut" && active.stream && action.afterItems === 0) {
          reply = finish(active, success(null));
        }
        if (reply !== undefined)
          return reply.pipe(Effect.ensuring(Effect.sync(() => pending.delete(id))));
        active.forwarded = true;
        return forward(client, request);
      });

    const receive = (client: number, request: FromClientEncoded): Effect.Effect<void> =>
      Effect.suspend(() => {
        if (
          connection !== undefined &&
          sim.isStalled(connection.conn) &&
          request._tag !== "Interrupt"
        )
          return Effect.void;
        if (request._tag === "Request") return begin(client, request);
        if (request._tag === "Ack") {
          const active = pending.get(String(request.requestId));
          if (active === undefined) return Effect.void;
          const relay = active.acks.shift();
          if (relay === "drop") {
            if (connection !== undefined) sim.drop(connection.conn);
            return Effect.void;
          }
          if (active.acks.length < 32) active.ackAvailable.openUnsafe();
          return relay === true ? forward(client, request) : Effect.void;
        }
        if (request._tag === "Interrupt") {
          const id = String(request.requestId);
          const active = pending.get(id);
          if (active !== undefined) {
            active.cancel.openUnsafe();
            if (!active.forwarded) {
              pending.delete(id);
              return Effect.void;
            }
          }
        }
        return forward(client, request);
      });

    const wrapped: Protocol = {
      ...protocol,
      run: (write) => {
        forward = write;
        return protocol.run(receive);
      },
      send: (client, frame, transferables) =>
        Effect.suspend(() => {
          if (frame._tag !== "Exit" && frame._tag !== "Chunk") {
            return protocol.send(client, frame, transferables);
          }
          const id = String(frame.requestId);
          const active = pending.get(id);
          if (active === undefined) return protocol.send(client, frame, transferables);
          const delay = active.delay;
          active.delay = 0;
          if (frame._tag === "Chunk") {
            return wait(active, delay).pipe(Effect.andThen(() => sendShapedChunk(active, frame)));
          }
          if (active.awaitingDrop) return Effect.void;
          return wait(active, delay).pipe(
            Effect.andThen(active.semaphore.withPermit(finish(active, frame.exit))),
            Effect.ensuring(Effect.sync(() => pending.delete(id))),
          );
        }),
    };

    return {
      protocol: wrapped,
      httpEffect: Effect.gen(function* () {
        if (sim.offlineUntil === null && sim.delayUpgradeMs > 0)
          yield* Effect.sleep(sim.delayUpgradeMs);
        if (sim.offlineUntil !== null) {
          sim.emit({ kind: "connection", note: "upgrade refused offline" });
          return HttpServerResponse.empty({ status: 503 });
        }
        const request = yield* HttpServerRequest.HttpServerRequest;
        const socket = NodeHttpServerRequest.toIncomingMessage(request).socket;
        return yield* Effect.acquireUseRelease(
          Effect.sync(
            () =>
              (connection = sim.open(
                people[0],
                () => {
                  socket.destroy();
                },
                (injection) =>
                  Effect.forEach(
                    pending.values(),
                    (active) =>
                      active.semaphore.withPermit(
                        Effect.suspend(() => {
                          if (
                            !active.stream ||
                            (!active.forwarded && !active.acceptsInjection) ||
                            active.ended ||
                            active.cancel.isOpen() ||
                            active.acks.length >= 32 ||
                            !matchesInjection(active.request.tag, active.request.payload, injection)
                          )
                            return Effect.succeed(0);
                          return sendCapped(active, [injection.item], false).pipe(
                            Effect.as(1),
                            Effect.catchCause(() => Effect.succeed(0)),
                          );
                        }),
                      ),
                    { concurrency: "unbounded" },
                  ).pipe(Effect.map((counts) => counts.reduce((sum, n) => sum + n, 0))),
                surface,
              )),
          ),
          ({ conn }) =>
            Effect.acquireUseRelease(
              Effect.sync(() => installSocketSilence(socket, () => sim.isStalled(conn))),
              () => httpEffect,
              (restore) => Effect.sync(restore),
            ),
          ({ conn }) =>
            Effect.sync(() => {
              for (const active of pending.values()) active.cancel.openUnsafe();
              pending.clear();
              sim.close(conn);
            }).pipe(Effect.andThen(Scope.close(replayScope, Exit.void))),
        );
      }),
    };
  });
