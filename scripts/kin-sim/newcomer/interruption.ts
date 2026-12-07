import type { Truth } from "./journal.ts";
import { isAction } from "./protocol.ts";

export function interruptions(rows: readonly Truth[]) {
  const events: Array<{
    seq: number;
    text: string;
    address: string | null;
    began: string;
    source?: "notification";
    left: boolean;
    actions: number;
    resumedSeq?: number;
    elapsedMs?: number;
  }> = [];
  for (const row of rows) {
    if (row.interruption !== undefined) {
      events.push({
        seq: row.seq,
        text: row.interruption,
        address: row.before?.address ?? null,
        began: row.time,
        ...(row.interruptionSource ? { source: row.interruptionSource } : {}),
        left: false,
        actions: 0,
      });
    }
    for (const event of events) {
      if (event.resumedSeq !== undefined || row.refused) continue;
      if (isAction(row.command)) event.actions++;
      const after = row.after?.address;
      if (event.address && after && after !== event.address) event.left = true;
      if (event.address && row.before?.address && row.before.address !== event.address)
        event.left = true;
      if (row.command === "resumed" || (event.left && after === event.address)) {
        event.resumedSeq = row.seq;
        event.elapsedMs = Date.parse(row.finishedAt ?? row.time) - Date.parse(event.began);
      }
    }
  }
  return events.map(({ seq, text, address, actions, resumedSeq, elapsedMs, source }) => ({
    seq,
    ...(source ? { source } : {}),
    text,
    address,
    actions,
    resumedSeq: resumedSeq ?? null,
    elapsedMs: elapsedMs ?? null,
  }));
}
