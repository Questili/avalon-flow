import {
  KIN_BLOCKS_PAGE_MAX,
  KinAgentId,
  KinBlocksRpcs,
  KinChatError,
  KinChatId,
  KinPersonId,
  KinWakeupId,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as SqlClient from "effect/sql/SqlClient";

import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinServer } from "../KinServer.ts";
import * as KinBlocks from "./KinBlocks.ts";

const group = RpcGroup.make(...KinBlocksRpcs);
const isKinError = Schema.is(KinChatError);
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const notFound = new KinChatError({ reason: "not_found", message: "No such org here." });
const PAGE = 50;

/**
 * Thin transport: the session's person in that org, then one block read. Who may call is
 * `KIN_RPC_ACCESS` (owner level), checked before this runs, on the reader pool (`readRpcs.ts`).
 */
export const makeKinBlocksHandlers = Effect.fn("makeKinBlocksHandlers")(function* (
  session: AuthenticatedSession,
) {
  const kin = yield* Effect.serviceOption(KinServer);
  const run = Effect.fn("KinBlocks.rpc")(
    function* <A, E>(
      orgId: KinOrgId,
      read: (blocks: KinBlocks.KinBlocks["Service"]) => Effect.Effect<A, E>,
    ) {
      const services = Option.flatMap(kin, (k) => k.services);
      if (Option.isNone(services)) return yield* unavailable;
      const people = yield* Context.get(services.value, KinIdentity).resolve(session);
      if (!people.some((one) => one.orgId === orgId)) return yield* notFound;
      return yield* KinBlocks.KinBlocks.use(read).pipe(
        Effect.provide(KinBlocks.layer),
        Effect.provideService(
          SqlClient.SqlClient,
          Context.get(services.value, SqlClient.SqlClient),
        ),
      );
    },
    Effect.mapError((error) => (isKinError(error) ? error : unavailable)),
  );
  return group.of({
    "kin.blocks.top": (input) =>
      run(input.orgId, (blocks) =>
        Effect.map(blocks.top(input.orgId, input.days), (groups) => ({
          groups: groups.slice(0, 500),
        })),
      ),
    "kin.blocks.recent": (input) =>
      run(input.orgId, (blocks) =>
        Effect.map(
          blocks.recent(input.orgId, {
            ...input,
            limit: Math.min(input.limit ?? PAGE, KIN_BLOCKS_PAGE_MAX),
          }),
          ({ rows, next }) => ({
            next,
            blocks: rows.map((row) => ({
              seq: row.seq,
              at: DateTime.makeUnsafe(row.at),
              rule: row.rule,
              attempted: row.attempted,
              place: row.place,
              chatId: row.chatId === null ? null : KinChatId.make(row.chatId),
              detail: row.detail,
              releaseAt: row.releaseAt === null ? null : DateTime.makeUnsafe(row.releaseAt),
              agent:
                row.agentId === null
                  ? null
                  : { agentId: KinAgentId.make(row.agentId), name: row.agentName },
              person:
                row.personId === null
                  ? null
                  : { personId: KinPersonId.make(row.personId), name: row.personName },
              wakeupId: row.wakeupId === null ? null : KinWakeupId.make(row.wakeupId),
            })),
          }),
        ),
      ),
  });
});
