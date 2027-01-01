import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { AvalonFilePlanId } from "@t3tools/contracts/avalonFiles";
import { useMessages } from "gt-react-native";
import { useEffect } from "react";

import { appAtomRegistry } from "../../../state/atom-registry";
import { askAvalonWider } from "../state/useAvalonDocOpening";
import {
  avalonFilesDoneAtom,
  avalonFilesReportDone,
  avalonFilesUndoingAtom,
  useAvalonFilesChanges,
} from "../state/useAvalonFiles";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { avalonRowsMove } from "./avalonRowMotion";
import { AvalonUndoToast } from "./AvalonUndoToast";

// One function for every draw, so a redraw of the page never restarts the toast's eight seconds.
const dismissAvalonFilesDone = () => appAtomRegistry.set(avalonFilesDoneAtom, null);

/** The last change made in Files with its Undo, on whichever of its pages is in front. */
export function AvalonFilesDoneToast(
  props: AvalonWorkTarget & {
    readonly bottom: number;
    readonly over?: boolean;
    /** Where this page says why an Undo was refused; the toast says it where absent. */
    readonly onProblem?: (problem: string | null) => void;
    readonly onUndone?: () => void;
  },
) {
  const { environmentId, orgId } = props;
  const navigation = useNavigation();
  const m = useMessages();
  const focused = useIsFocused();
  const changes = useAvalonFilesChanges(props, m);
  const done = useAtomValue(avalonFilesDoneAtom);
  const toast =
    focused && done !== null && done.environmentId === environmentId && done.orgId === orgId
      ? done
      : null;
  const undoing = useAtomValue(avalonFilesUndoingAtom);
  // Another company's Files is on screen: its people never see, or take back, this one's change.
  const elsewhere = focused && done !== null && toast === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the app-wide Undo once another company's Files opens; within one company it stays through folders and sheets until it is used, dismissed, replaced or timed out
  useEffect(() => {
    if (elsewhere) dismissAvalonFilesDone();
  }, [elsewhere]);

  const undo = async (change: NonNullable<typeof toast>, plan?: AvalonFilePlanId) => {
    const { batchId } = change;
    if (batchId === null || appAtomRegistry.get(avalonFilesDoneAtom) !== change) return;
    appAtomRegistry.set(avalonFilesUndoingAtom, change);
    avalonRowsMove();
    const resume = () => {
      if (appAtomRegistry.get(avalonFilesUndoingAtom) === change)
        appAtomRegistry.set(avalonFilesUndoingAtom, null);
    };
    const outcome = await changes.undo(batchId, plan);
    if (appAtomRegistry.get(avalonFilesDoneAtom) !== change) return resume();
    // Undo puts back what was: it widens or it doesn't happen, nothing to keep narrow. Its
    // toast stays while the question is up, so Cancel leaves Undo where it was.
    if (outcome._tag === "wider")
      return askAvalonWider(outcome, m, () => void undo(change, outcome.planId), resume);
    resume();
    appAtomRegistry.set(avalonFilesDoneAtom, null);
    // Another page may be in front by now: the toast says a refusal there, with nothing to undo.
    const refused = avalonFilesReportDone(
      props,
      outcome._tag === "refused" && (props.onProblem === undefined || !navigation.isFocused())
        ? { _tag: "done", text: outcome.text, batchId: null }
        : outcome,
    );
    props.onProblem?.(refused);
    if (outcome._tag === "done") props.onUndone?.();
  };

  if (toast === null) return null;
  return (
    <AvalonUndoToast
      id={toast.at}
      paused={undoing === toast}
      text={toast.text}
      bottom={props.bottom}
      {...(props.over === undefined ? {} : { over: props.over })}
      onUndo={toast.batchId === null || undoing === toast ? null : () => void undo(toast)}
      onDismiss={dismissAvalonFilesDone}
    />
  );
}
