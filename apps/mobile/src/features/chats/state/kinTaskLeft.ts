import type { KinScreenTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
import type { KinWorkAnswers } from "@t3tools/client-runtime/kin/kinWork";
import type { KinWorkAction } from "@t3tools/client-runtime/kin/kinWorkChanges";
import type { KinPersonId, KinRecord } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

interface KinTaskLeft extends KinScreenTarget {
  readonly viewer: KinPersonId;
  readonly key: KinRecord["key"];
  readonly recordId: KinRecord["recordId"];
  readonly rev: number;
  /** Null where the host won't put the reader back: they were only on it. */
  readonly undo: KinWorkAction | null;
  readonly text: string;
}

export const kinTaskLeftAtom = Atom.make<KinTaskLeft | null>(null).pipe(Atom.keepAlive);

/** Undo restores the entire earlier membership, so never rebase it on a later answer. */
export function kinTaskLeftFor(
  left: KinTaskLeft | null,
  target: KinScreenTarget,
  viewer: KinPersonId | null,
  canChange: boolean,
  answers: KinWorkAnswers,
  records: ReadonlyArray<KinRecord>,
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
