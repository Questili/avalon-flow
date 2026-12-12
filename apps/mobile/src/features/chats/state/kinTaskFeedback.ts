import {
  kinWorkNewest,
  type KinWorkAnswers,
  type KinWorkNames,
} from "@t3tools/client-runtime/kin/kinWork";
import {
  kinWorkApplied,
  kinWorkItemNotice,
  kinWorkListNotice,
  kinWorkNoticeLine,
  type KinWorkChanges,
  type KinWorkChangesState,
} from "@t3tools/client-runtime/kin/kinWorkChanges";
import type { KinRecord } from "@t3tools/contracts";

/** The state and its available actions travel together in the host's answer, not the pending patch. */
export function kinTaskShown<R extends KinRecord>(record: R, changed: KinWorkChangesState): R {
  return kinWorkApplied(
    record,
    changed.pending[record.key]?.state === undefined ? changed : { ...changed, pending: {} },
  );
}

/** A stream can remove a completed row before its answer, or a later edit can supersede Undo. */
export function kinTaskFeedback(
  changed: KinWorkChangesState,
  changes: KinWorkChanges,
  names: KinWorkNames,
  answers: KinWorkAnswers,
  records: () => ReadonlyArray<KinRecord>,
) {
  const offered = kinWorkListNotice(changed, null);
  if (!offered) return null;
  const answer = changed.answers[offered.key];
  const latest = () => {
    const row = records().find((record) => record.key === offered.key) ?? answer;
    return row === undefined ? undefined : kinWorkNewest(row, answers);
  };
  const current = latest();
  if (current && !kinWorkItemNotice(changed, current)) return null;
  const dismiss = () => {
    if (changes.getState().notice === offered) changes.dismiss();
  };
  const undo = () => {
    if (changes.getState().notice !== offered || !answer) return;
    if ((latest()?.rev ?? 0) > answer.rev) return dismiss();
    void changes.undo(names);
  };
  return {
    notice: offered,
    key: `${offered.key}:${answer?.rev}`,
    text: kinWorkNoticeLine(offered, current ? [current] : []),
    undo: offered.undo === null ? null : undo,
    dismiss,
  };
}
