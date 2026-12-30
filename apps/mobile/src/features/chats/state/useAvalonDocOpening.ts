import {
  AVALON_FILES,
  avalonFilesWidenLabel,
  avalonFilesWiderTitle,
  type AvalonFilesOutcome,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonDocSightChange } from "@t3tools/client-runtime/avalon/react/avalonDocsHooks";
import type { AvalonDocDetail } from "@t3tools/contracts/avalonDocs";
import type { AvalonFilePlanId } from "@t3tools/contracts/avalonFiles";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { useAvalonDocSight } from "./useAvalonDocs";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** "Who would see it", as every screen asks it before anyone is let in. */
export const askAvalonWider = (
  outcome: Extract<AvalonFilesOutcome, { readonly _tag: "wider" }>,
  m: ReturnType<typeof useMessages>,
  onWiden: () => void,
  onCancel?: () => void,
) =>
  Dialog.alert(
    avalonFilesWiderTitle(outcome.gains, m),
    outcome.text,
    [
      { text: m(AVALON_FILES.cancel), style: "cancel", onPress: onCancel },
      { text: avalonFilesWidenLabel(outcome.gains, m), onPress: onWiden },
    ],
    // Android's Back is Cancel here; without this it does nothing at all.
    { cancelable: true, onDismiss: onCancel },
  );

/**
 * Who can open a doc, changed from its page as Files changes it: the same question before anyone is
 * let in, the same Undo after (`done`), for the page to show.
 */
export function useAvalonDocOpening(
  target: AvalonWorkTarget,
  doc: Pick<AvalonDocDetail, "key" | "title" | "version" | "latest">,
  /** The page's own read of the doc, asked again once it changed. */
  onChanged: () => void,
) {
  const m = useMessages();
  const { canLabel, change, undo } = useAvalonDocSight(target, doc, m);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<{
    readonly text: string;
    readonly batchId: string | null;
  } | null>(null);
  const settle = (refused: string | null, said: typeof done) => {
    setPending(false);
    setProblem(refused);
    setDone(said);
    onChanged();
  };
  const run = async (to: AvalonDocSightChange, plan?: AvalonFilePlanId) => {
    setProblem(null);
    setDone(null);
    setPending(true);
    const outcome = await change(to, plan);
    if (outcome._tag === "refused") return settle(outcome.text, null);
    if (outcome._tag === "done") return settle(null, outcome.batchId === null ? null : outcome);
    setPending(false);
    askAvalonWider(outcome, m, () => void run(to, outcome.planId));
  };
  return {
    canLabel,
    pending,
    problem,
    dismiss: () => setProblem(null),
    /** What was just opened, with its Undo; closing a doc says nothing, as its page shows it. */
    done,
    dismissDone: () => setDone(null),
    undo:
      done === null || done.batchId === null || pending
        ? null
        : async () => {
            if (done.batchId === null) return;
            setPending(true);
            const outcome = await undo(done.batchId);
            settle(
              outcome._tag === "done" ? null : outcome.text,
              outcome._tag === "done" ? outcome : null,
            );
          },
    change: (to: AvalonDocSightChange) => void run(to),
  };
}
