import {
  avalonWorkNewest,
  type AvalonWorkAnswers,
  type AvalonWorkNames,
} from "@t3tools/client-runtime/avalon/avalonWork";
import {
  avalonWorkApplied,
  avalonWorkItemNotice,
  avalonWorkListNotice,
  avalonWorkNoticeLine,
  type AvalonWorkChanges,
  type AvalonWorkChangesState,
} from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonRecord } from "@t3tools/contracts";

/** The state and its available actions travel together in the host's answer, not the pending patch. */
export function avalonTaskShown<R extends AvalonRecord>(
  record: R,
  changed: AvalonWorkChangesState,
): R {
  return avalonWorkApplied(
    record,
    changed.pending[record.key]?.state === undefined ? changed : { ...changed, pending: {} },
  );
}

/** A stream can remove a completed row before its answer, or a later edit can supersede Undo. */
export function avalonTaskFeedback(
  changed: AvalonWorkChangesState,
  changes: AvalonWorkChanges,
  names: AvalonWorkNames,
  answers: AvalonWorkAnswers,
  records: () => ReadonlyArray<AvalonRecord>,
) {
  const offered = avalonWorkListNotice(changed, null);
  if (!offered) return null;
  const answer = changed.answers[offered.key];
  const latest = () => {
    const row = records().find((record) => record.key === offered.key) ?? answer;
    return row === undefined ? undefined : avalonWorkNewest(row, answers);
  };
  const current = latest();
  if (current && !avalonWorkItemNotice(changed, current)) return null;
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
    text: avalonWorkNoticeLine(offered, current ? [current] : []),
    undo: offered.undo === null ? null : undo,
    dismiss,
  };
}
