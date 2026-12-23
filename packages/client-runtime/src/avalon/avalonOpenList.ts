import {
  avalonChatWaiting,
  type AvalonChatSummary,
  type AvalonOpenRead,
  type AvalonPulseScreenRead,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { avalonSpaceWaitDetail } from "./engine/waits.ts";
import { avalonCount } from "./avalonCount.ts";
import { avalonWorkDueText, type AvalonWorkNames } from "./avalonWork.ts";
import { avalonNeedsWaitingRow, type AvalonNeedsYouRow } from "./avalonWorkHome.ts";

export {
  avalonInboxScreenWithOpen,
  avalonInboxWithOpen,
  avalonOpenShown,
  avalonOpenTasksCount,
} from "./avalonOpenCounts.ts";

/**
 * Every place that shows or counts what waits on a person reads one list, the host's
 * `avalon.open.subscribe`: each shows a filter of it, and each count is the count of that filter.
 */

/** The list as a pulse page of its facts, for the screens that draw facts (`avalonAttention`). */
function avalonOpenFacts(read: AvalonOpenRead): AvalonPulseScreenRead {
  const facts = read.rows.flatMap((row) => (row.item._tag === "fact" ? [row.item.fact] : []));
  return { asOf: read.asOf, total: facts.length, facts };
}

/**
 * Needs attention, or On me, from the list: its facts as attention rows (`facts`), and its tasks,
 * overdue money and what waits on the viewer as rows, in the list's order. `owed` is Money's own
 * row for overdue invoices, in Money's words, when Money has been read. `hidden` counts what the
 * host counted past the rows it sent.
 */
export function avalonOpenNeeds(
  read: AvalonOpenRead,
  input: {
    readonly owed: AvalonNeedsYouRow | null;
    readonly chats: ReadonlyArray<AvalonChatSummary>;
    readonly agentNames: ReadonlyMap<string, string>;
    readonly names: AvalonWorkNames;
    readonly now: Date;
  },
): {
  readonly facts: AvalonPulseScreenRead;
  readonly needs: ReadonlyArray<AvalonNeedsYouRow>;
  readonly hidden: number;
} {
  const needs: Array<AvalonNeedsYouRow> = [];
  let sent = 0;
  for (const row of read.rows) {
    const { item } = row;
    if (item._tag === "waiting" && item.waiting.waitsFor !== undefined) continue;
    sent += 1;
    if (item._tag === "task") {
      const day = avalonWorkDueText(
        {
          dueAt: item.dueAt === undefined ? null : DateTime.formatIso(item.dueAt),
          dueAllDay: item.dueAllDay === true,
        },
        input.names,
        input.now,
      );
      needs.push({
        id: row.id,
        kind: "task",
        title: item.title,
        detail: [
          item.key,
          item.projectTitle ?? item.clientTitle ?? null,
          row.late ? "Late" : null,
          day === null ? null : `Due ${day}`,
        ]
          .filter((part) => part !== null)
          .join(" · "),
        late: row.late,
        open: { type: "task", key: item.key },
      });
    } else if (item._tag === "money")
      needs.push(
        input.owed ?? {
          id: row.id,
          kind: "money",
          title: "Invoices overdue",
          detail: avalonCount(item.invoices, "invoice"),
          late: true,
          open: { type: "money" },
        },
      );
    else if (item._tag === "waiting" && avalonChatWaiting(item.waiting))
      needs.push(avalonNeedsWaitingRow(item.waiting, input.chats, input.agentNames));
    else if (item._tag === "spaceWait")
      needs.push({
        id: row.id,
        kind: "space",
        title: item.wait.title,
        detail: avalonSpaceWaitDetail(item.wait, input.now),
        late: row.late,
        open: { type: "space", space: item.wait.space, recordId: item.wait.recordId },
      });
  }
  return {
    facts: avalonOpenFacts(read),
    needs,
    hidden: Math.max(0, read.counts.needsYou - sent),
  };
}

/**
 * Needs attention as a screen reads it, its open facts the list's: what was handled or set aside,
 * and what the host counted past its cap, stay the attention read's, since none of them waits.
 */
export function avalonOpenAttention(
  read: AvalonPulseScreenRead | null,
  open: AvalonOpenRead,
): AvalonPulseScreenRead | null {
  if (read === null) return null;
  const kept = read.facts.filter(
    (fact) => fact.handled !== null || fact.sense === "sense_overflow",
  );
  const facts = [...avalonOpenFacts(open).facts, ...kept];
  return { ...read, total: facts.length, facts };
}
