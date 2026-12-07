import type { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpGateway from "../../mcp/McpGateway.ts";
import * as KinBlocks from "../blocks/KinBlocks.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { threadPrefix as dreamThreadPrefix } from "../dreaming/DreamIsolation.ts";
import { delegatedTurn } from "../lead/AgentSession.ts";
import { KinServer } from "../KinServer.ts";

/**
 * A company turn (a lead's own thread, a task it delegated at any depth, a dream) reaches tools
 * only through Kin's gate. Outside MCP servers from T3's settings would run beside it, so such a
 * thread is offered none, direct or through `/mcp/up`, and a request there is refused and recorded.
 * A person's own coding threads keep T3's gateway and servers unchanged.
 */
export const companyGateway = <E, R>(base: Layer.Layer<McpGateway.McpGateway, E, R>) =>
  Layer.effect(
    McpGateway.McpGateway,
    Effect.gen(function* () {
      const gateway = yield* McpGateway.McpGateway;
      const kin = yield* KinServer;
      if (Option.isNone(kin.services)) return gateway;
      const services = kin.services.value;
      const identity = Context.get(services, KinIdentity);
      const sql = Context.get(services, SqlClient.SqlClient);
      const lineage = (threadId: ThreadId) =>
        delegatedTurn(threadId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      const company = Effect.fn("KinMcp.companyThread")(function* (threadId: ThreadId) {
        if (threadId.startsWith(dreamThreadPrefix) || identity.isAgentThread(threadId)) return true;
        return (yield* lineage(threadId)).delegated;
      });
      // What a refusal records: the turn, its agent and the person it acted for, and only that it
      // was an outside tool server; never the server's name, address, token or arguments.
      const refuse = Effect.fn("KinMcp.refuseOutsideServer")(
        function* (threadId: ThreadId) {
          const { delegated, turn } = yield* lineage(threadId);
          const [running] =
            turn === undefined
              ? []
              : yield* sql<{ audience: string }>`SELECT audience FROM kin_wakeups
                  WHERE org_id = ${turn.orgId} AND wakeup_id = ${turn.wakeupId}`;
          yield* KinBlocks.record({
            orgId: turn?.orgId ?? identity.owner.orgId,
            agentId: turn?.agentId,
            wakeupId: turn?.wakeupId,
            personId: turn === undefined ? undefined : yield* KinBlocks.turnAsker(turn),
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
        route: Effect.fn("KinMcp.routeGateway")(function* (input) {
          if (!(yield* company(input.threadId))) return yield* gateway.route(input);
          yield* gateway.forgetThread(input.threadId);
          return { ...input.tools, servers: [] };
        }),
        upstream: Effect.fn("KinMcp.gatewayUpstream")(function* (scope, name) {
          if (!(yield* company(scope.thread.threadId))) return yield* gateway.upstream(scope, name);
          yield* refuse(scope.thread.threadId);
          return undefined;
        }),
      });
    }),
  ).pipe(Layer.provide(base));
