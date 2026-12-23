import { type KinOpenRead, type KinPulseScreenRead } from "@t3tools/contracts";

export {
  kinInboxScreenWithOpen,
  kinInboxWithOpen,
  kinOpenShown,
  kinOpenTasksCount,
} from "./kinOpenCounts.ts";

/**
 * Every place that shows or counts what waits on a person reads one list, the host's
 * `kin.open.subscribe`: each shows a filter of it, and each count is the count of that filter.
 */

/** The list as a pulse page of its facts, for the screens that draw facts (`kinAttention`). */
function kinOpenFacts(read: KinOpenRead): KinPulseScreenRead {
  const facts = read.rows.flatMap((row) => (row.item._tag === "fact" ? [row.item.fact] : []));
  return { asOf: read.asOf, total: facts.length, facts };
}

/**
 * Needs attention as a screen reads it, its open facts the list's: what was handled or set aside,
 * and what the host counted past its cap, stay the attention read's, since none of them waits.
 */
export function kinOpenAttention(
  read: KinPulseScreenRead | null,
  open: KinOpenRead,
): KinPulseScreenRead | null {
  if (read === null) return null;
  const kept = read.facts.filter(
    (fact) => fact.handled !== null || fact.sense === "sense_overflow",
  );
  const facts = [...kinOpenFacts(open).facts, ...kept];
  return { ...read, total: facts.length, facts };
}
