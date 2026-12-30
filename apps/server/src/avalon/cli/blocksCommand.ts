import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";

import { authLocationFlags, resolveCliAuthConfig } from "../../cli/config.ts";
import * as ServerConfig from "../../config.ts";
import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";

export const blocksCommand = Command.make("blocks", {
  ...authLocationFlags,
  org: Flag.String("org").pipe(Flag.withSchema(AvalonOrgId), Flag.optional),
  days: Flag.Int("days").pipe(
    Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 7 }))),
    Flag.withDefault(7),
  ),
}).pipe(
  Command.withDescription("Print recent rule blocks for this host (read-only)."),
  Command.withHandler(
    Effect.fn("avalon.blocks")(function* (flags) {
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel, {
        quietLogs: true,
      });
      const { dbPath } = yield* ServerConfig.ServerConfig.pipe(
        Effect.provide(ServerConfig.layer(config)),
      );
      const sqlite = NodeSqliteClient.layer({ filename: dbPath, readonly: true });
      const rows = yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const blocks = yield* AvalonBlocks.AvalonBlocks;
        // The read-only host CLI may list its companies; each count stays company-scoped.
        const orgs = Option.isSome(flags.org)
          ? [{ orgId: flags.org.value }]
          : yield* sql<{
              orgId: AvalonOrgId;
            }>`SELECT org_id AS "orgId" FROM avalon_orgs ORDER BY org_id`;
        return yield* Effect.forEach(orgs, ({ orgId }) =>
          blocks.top(orgId, flags.days).pipe(Effect.map((groups) => ({ orgId, groups }))),
        );
      }).pipe(Effect.provide(Layer.provideMerge(AvalonBlocks.layer, sqlite)));
      yield* Console.log("Company\tRule\tDetail\tAttempted\tWhere\tCount");
      for (const { orgId, groups } of rows)
        for (const { rule, detail, attempted, place, count } of groups)
          yield* Console.log(
            `${orgId}\t${rule}\t${detail ?? ""}\t${attempted}\t${place}\t${count}`,
          );
    }),
  ),
);
