import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import type { AvalonWorkAnswers } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonWorkAction } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonPersonId, AvalonRecord } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

interface AvalonTaskLeft extends AvalonScreenTarget {
  readonly viewer: AvalonPersonId;
  readonly key: AvalonRecord["key"];
  readonly recordId: AvalonRecord["recordId"];
  readonly rev: number;
  /** Null where the host won't put the reader back: they were only on it. */
  readonly undo: AvalonWorkAction | null;
  readonly text: string;
}

export const avalonTaskLeftAtom = Atom.make<AvalonTaskLeft | null>(null).pipe(Atom.keepAlive);

/** Undo restores the entire earlier membership, so never rebase it on a later answer. */
export function avalonTaskLeftFor(
  left: AvalonTaskLeft | null,
  target: AvalonScreenTarget,
  viewer: AvalonPersonId | null,
  canChange: boolean,
  answers: AvalonWorkAnswers,
  records: ReadonlyArray<AvalonRecord>,
) {
  if (
    left === null ||
    left.viewer !== viewer ||
    left.environmentId !== target.environmentId ||
    left.orgId !== target.orgId
  )
    return null;
  const record = answers.get(left.key);
  if (
    !record ||
    record.recordId !== left.recordId ||
    record.rev !== left.rev ||
    records.some(
      (row) => row.key === left.key && (row.recordId !== left.recordId || row.rev > left.rev),
    )
  )
    return null;
  return {
    record,
    text: left.text,
    undo: canChange && record.can?.edit !== false ? left.undo : null,
  };
}
