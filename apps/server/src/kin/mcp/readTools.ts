import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { toolCallAround } from "./toolPolicy.ts";
import * as KinBlocks from "../blocks/KinBlocks.ts";
import { KinServer } from "../KinServer.ts";
import { heldOutsideMarks, markOutside, type OutsideMark } from "../lead/OutsideContent.ts";
import {
  heldLabelledMarks,
  markLabelledRead,
  type LabelledReadMark,
} from "../lead/outsideLabels.ts";
import { heldSensitiveMarks, sensitiveShown, type SensitiveMark } from "../work/sensitiveReads.ts";

/**
 * Agents' read tools, served on SQLite's reader pool so an agent's turn and a person's save don't
 * wait on each other. None may write (a write on a reader fails as readonly), except the turn's
 * sensitive, outside and labelled-read marks, held and written on the writer before the answer goes back.
 * `readTools.test.ts` runs each on a database with readers.
 */
const READS = [
  "records_query",
  "record_get",
  "client_read",
  "money_summary",
  "money_query",
  "dates_query",
  "deal_stages",
  "pulse_read",
  "pipeline_read",
  "people_read",
  "kin_leads",
  "kin_computer",
  "kin_why_read",
  "docs_search",
  "doc_read",
  "doc_history",
] as const;
export const KIN_READ_TOOLS: ReadonlySet<string> = new Set(READS);

export const onToolReader = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    const marks: Array<SensitiveMark> = [];
    const outside: Array<OutsideMark> = [];
    const labelled: Array<LabelledReadMark> = [];
    const blocks: Array<KinBlocks.BlockHit> = [];
    const writer = Effect.map(Effect.serviceOption(KinServer), (kin) =>
      Option.map(
        Option.flatMap(kin, (one) => one.services),
        (services) => Context.get(services, SqlClient.SqlClient),
      ),
    );
    const flushBlocks = Effect.gen(function* () {
      if (blocks.length === 0) return;
      const sql = yield* writer;
      if (Option.isNone(sql)) {
        yield* Effect.logWarning("Avalon Flow couldn't record blocked actions", {
          dropped: blocks.length,
        });
        return;
      }
      yield* Effect.forEach(blocks, KinBlocks.record, { discard: true }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql.value),
      );
    });
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(
        NodeSqliteClient.readOnly(
          effect.pipe(
            Effect.provideService(heldSensitiveMarks, marks),
            Effect.provideService(heldOutsideMarks, outside),
            Effect.provideService(heldLabelledMarks, labelled),
            Effect.provideService(KinBlocks.heldBlocks, blocks),
          ),
        ),
      );
      if (marks.length > 0 || outside.length > 0 || labelled.length > 0) {
        const sql = yield* writer;
        // No answer without its mark: one that can't be written fails the call.
        if (Option.isNone(sql)) return yield* Effect.die("Avalon Flow is unavailable.");
        yield* Effect.all([
          Effect.forEach(marks, sensitiveShown, { discard: true }),
          Effect.forEach(
            outside,
            (mark) => markOutside(mark.turn, mark.source, mark.reads, mark.scope),
            { discard: true },
          ),
          Effect.forEach(labelled, (mark) => markLabelledRead(mark.turn, mark.kind, mark.id), {
            discard: true,
          }),
        ]).pipe(Effect.provideService(SqlClient.SqlClient, sql.value), Effect.orDie);
      }
      return yield* exit;
    }).pipe(Effect.ensuring(flushBlocks));
  });

/** Every Kin MCP call to a listed tool runs on a reader, its gates included. */
export const layer = toolCallAround((effect, { target }) =>
  KIN_READ_TOOLS.has(target) ? onToolReader(effect) : effect,
);
