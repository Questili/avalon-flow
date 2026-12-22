import {
  AVALON_DOC_CARD,
  AvalonChatError,
  AvalonDocCardState,
  AvalonRecordId,
  AvalonWakeupId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { makeCardWriter } from "../lead/LeadDelivery.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import { laneFor } from "../reply/replyLane.ts";
import { capText } from "../text.ts";
import * as Docs from "../work/docs.ts";
import { shown } from "../work/leadDocs.ts";
import type { Lead } from "../work/leadWork.ts";
import type { RecordRow } from "../work/recordRows.ts";

const readCard = Schema.decodeUnknownOption(AvalonDocCardState);

export const showNumberedDocuments = Effect.fn("AvalonInvoiceCards.show")(function* (
  lead: Lead,
  entry: RecordRow | undefined,
  number: string | null,
  documents: ReadonlyArray<Docs.Written>,
) {
  if (entry?.registerId !== "invoices") {
    for (const written of documents) yield* shown(lead, written, true);
    return;
  }
  const filed = documents.map((one) => ({ row: one.row, version: Docs.toVersion(one.version) }));
  const written = filed.find((one) => one.version.file?.mimeType === "application/pdf") ?? filed[0];
  if (written === undefined) return;
  const turn = { ...lead, wakeupId: AvalonWakeupId.make(lead.wakeupId) };
  const lane = yield* laneFor(turn);
  if (Option.isNone(lane)) return;
  const suffix = ` · ${number ?? entry.key}`;
  const { version } = written;
  const state = {
    recordId: AvalonRecordId.make(written.row.recordId),
    key: written.row.key,
    title: capText(entry.title, 200 - suffix.length) + suffix,
    version: version.version,
    change: {
      at: version.at,
      by: version.provenance.by,
      kind: version.kind,
      summary: version.summary,
    },
    previousVersion: version.baseVersion,
    ...(version.file === undefined ? {} : { file: version.file }),
  } satisfies AvalonDocCardState;
  const gate = yield* AvalonLevelGate;
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      // Edits and issue share one card within a turn. Earlier turns keep their own snapshots.
      const widget = yield* gate.showCard(turn, {
        chatId: lane.value.chatId,
        clientMessageId: `${STORED_ID.invoice}${turn.wakeupId}:${entry.recordId}`,
        type: AVALON_DOC_CARD,
        intent: lane.value.mode === "reply" ? "answer" : "evidence",
        state,
      });
      const prior = Option.getOrUndefined(readCard(widget.state));
      if (
        prior === undefined ||
        prior.change.at > state.change.at ||
        (prior.recordId === state.recordId && prior.version >= state.version)
      )
        return;
      const repository = yield* Effect.serviceOption(AvalonChatRepository);
      if (Option.isNone(repository))
        return yield* new AvalonChatError({
          reason: "unavailable",
          message: "The invoice was filed, but its card couldn't be updated.",
        });
      const cards = yield* makeCardWriter.pipe(
        Effect.provideService(AvalonChatRepository, repository.value),
      );
      yield* cards.update(widget, state, yield* Clock.currentTimeMillis);
    }),
  );
});
