import * as Effect from "effect/Effect";
import type { RequestEncoded, ResponseExitEncoded } from "effect/rpc/RpcMessage";
import type * as RpcServer from "effect/rpc/RpcServer";
import { delayFor } from "./rules.ts";
import type { Simulator } from "./state.ts";

export type WebSocketFactory = typeof RpcServer.makeProtocolWithHttpEffectWebsocket;
type Protocol = RpcServer.Protocol["Service"];

const response = (
  { id }: RequestEncoded,
  reason: { _tag: "Fail"; error: unknown } | { _tag: "Die"; defect: unknown },
): ResponseExitEncoded => ({
  _tag: "Exit",
  requestId: id,
  exit: { _tag: "Failure", cause: [reason] },
});

export const interpose = (
  factory: WebSocketFactory,
  sim: Simulator,
  people: ReadonlyArray<string>,
): WebSocketFactory =>
  Effect.map(factory, ({ protocol, httpEffect }) => {
    const delays = new Map<string, number>();
    const hanging = new Set<string>();
    const wrapped: Protocol = {
      ...protocol,
      run: (write) =>
        protocol.run((client, request) =>
          Effect.suspend(() => {
            if (request._tag === "Interrupt") {
              const id = String(request.requestId);
              delays.delete(id);
              if (hanging.delete(id)) return Effect.void;
            }
            if (request._tag !== "Request") return write(client, request);
            const match = sim.rules.take(request.tag, people, request.payload);
            if (match === undefined) return write(client, request);
            const { rule, hit } = match;
            const respond = (exit: ResponseExitEncoded) =>
              request.isNotification ? Effect.void : protocol.send(client, exit);
            switch (rule.action.kind) {
              case "delay":
                delays.set(
                  String(request.id),
                  delayFor(rule.action.ms, rule.action.jitterMs ?? 0, rule.id, hit),
                );
                return write(client, request);
              case "fail":
                return respond(response(request, { _tag: "Fail", error: rule.action.error }));
              case "defect":
                return respond(response(request, { _tag: "Die", defect: rule.action.message }));
              case "hang":
                if (!request.isNotification) hanging.add(String(request.id));
                return Effect.void;
              default:
                return write(client, request);
            }
          }),
        ),
      send: (client, frame, transferables) =>
        Effect.suspend(() => {
          const send = () => protocol.send(client, frame, transferables);
          if (frame._tag !== "Exit" && frame._tag !== "Chunk") return send();
          const id = String(frame.requestId);
          const delay = delays.get(id);
          if (delay === undefined) return send();
          delays.delete(id);
          return Effect.sleep(delay).pipe(Effect.andThen(send));
        }),
    };
    return {
      protocol: wrapped,
      httpEffect: Effect.acquireUseRelease(
        Effect.sync(() => sim.open(people[0])),
        () => httpEffect,
        (conn) => Effect.sync(() => sim.close(conn)),
      ),
    };
  });
