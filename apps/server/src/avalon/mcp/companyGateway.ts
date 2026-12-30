import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpGateway from "../../mcp/McpGateway.ts";
import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { companyWork } from "../lead/AgentSession.ts";
import { AvalonServer } from "../AvalonServer.ts";

/**
 * Company work (`companyWork`: a lead's own thread, a task it delegated at any depth, a dream, or
 * one Avalon ended) reaches tools only through Avalon's gate. Outside MCP servers from T3's settings would run beside it, so such a
 * thread is offered none, direct or through `/mcp/up`, and a request there is refused and recorded.
 * A person's own coding threads keep T3's gateway and servers unchanged.
 */
export const companyGateway = <E, R>(base: Layer.Layer<McpGateway.McpGateway, E, R>) =>
  Layer.effect(
    McpGateway.McpGateway,
    Effect.gen(function* () {
      const gateway = yield* McpGateway.McpGateway;
      const avalon = yield* AvalonServer;
      if (Option.isNone(avalon.services)) return gateway;
      const services = avalon.services.value;
      const identity = Context.get(services, AvalonIdentity);
      const sql = Context.get(services, SqlClient.SqlClient);
      const workOf = (threadId: ThreadId) =>
        companyWork(threadId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      const company = Effect.fn("AvalonMcp.companyThread")(function* (threadId: ThreadId) {
        return (yield* workOf(threadId)).work !== "none";
      });
      // What a refusal records: the turn, its agent and the person it acted for, and only that it
      // was an outside tool server; never the server's name, address, token or arguments.
      const refuse = Effect.fn("AvalonMcp.refuseOutsideServer")(
        function* (threadId: ThreadId) {
          const { work, turn } = yield* workOf(threadId);
          const delegated = work === "task";
          const [running] =
            turn === undefined
              ? []
              : yield* sql<{ audience: string }>`SELECT audience FROM avalon_wakeups
                  WHERE org_id = ${turn.orgId} AND wakeup_id = ${turn.wakeupId}`;
          yield* AvalonBlocks.record({
            orgId: turn?.orgId ?? identity.owner.orgId,
            agentId: turn?.agentId,
            wakeupId: turn?.wakeupId,
            personId: turn === undefined ? undefined : yield* AvalonBlocks.turnAsker(turn),
            threadId,
            rule: delegated ? "tool.worker" : "tool.hidden",
            attempted: "outside_server",
            place: delegated
              ? "delegated"
              : running === undefined
                ? "unknown"
                : running.audience === "owner_only"
                  ? "owner"
                  : "shared",
          });
        },
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.catchCause(() =>
          Effect.logWarning("Avalon Flow couldn't record a blocked MCP call"),
        ),
      );
      return McpGateway.McpGateway.of({
        ...gateway,
        route: Effect.fn("AvalonMcp.routeGateway")(function* (input) {
          if (!(yield* company(input.threadId))) return yield* gateway.route(input);
          yield* gateway.forgetThread(input.threadId);
          return { ...input.tools, servers: [] };
        }),
        stdio: Effect.fn("AvalonMcp.gatewayStdio")(function* (threadId, credentialId) {
          return (yield* company(threadId))
            ? undefined
            : yield* gateway.stdio(threadId, credentialId);
        }),
        upstream: Effect.fn("AvalonMcp.gatewayUpstream")(function* (scope, name) {
          if (!(yield* company(scope.thread.threadId))) return yield* gateway.upstream(scope, name);
          yield* refuse(scope.thread.threadId);
          return undefined;
        }),
      });
    }),
  ).pipe(Layer.provide(base));
